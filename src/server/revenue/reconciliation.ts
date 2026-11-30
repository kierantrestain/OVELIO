// Accounting reconciliation (REV-10..12). Stripe balance transactions (charges, refunds, fees and payouts) come from
// the REST API, without an SDK, and bank statements from a CSV export. Both become statement lines, matched to recorded
// payments and invoices: Stripe lines by payment intent, bank lines by an invoice number in the reference or by a
// single recorded payment of the same amount, and bank credits to the Stripe payout they received. Whatever stays
// unmatched waits in a queue; every manual match, unmatch and ignore is written to the audit log.
import { createHash } from 'node:crypto';
import Papa from 'papaparse';
import type { ImportResult, MatchCandidates, Reconciliation, StatementImport, StatementLine, StatementSource, StatementStatus } from '@/contracts/revenue';
import { fromMinorUnits, round2 } from '@/contracts/revenue';
import { AppError } from '../config';
import { db, transaction } from '../db';
import type { Sql } from '../db';
import { audit } from '../events';
import { recordPayment } from './invoices';
import { invoiceSelect, paymentSelect, stripeConfig, toInvoiceSummary, toPayment } from './shared';
import type { InvoiceRow, PaymentRow } from './shared';

export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;
type Actor = { id: string | null; name: string };

/** Most Stripe pages (100 transactions each) one import reads. */
export const STRIPE_PAGE_LIMIT = 10;
/** Largest bank CSV accepted, in rows. */
export const BANK_ROW_LIMIT = 5000;

type LineRow = {
  id: string; source: StatementSource; kind: string; occurred_at: Date; available_on: string | null; description: string; reference: string;
  provider_ref: string; amount: string; fee: string; net: string; currency: string; status: StatementStatus; match_method: string;
  payment_id: string | null; invoice_id: string | null; invoice_number: string | null; counterpart_id: string | null; note: string;
  matched_at: Date | null; matched_by_name: string | null;
};
const lineSelect = `SELECT l.*, l.available_on::text AS available_on, i.number AS invoice_number, u.name AS matched_by_name FROM rev_statement_lines l
  LEFT JOIN rev_invoices i ON i.id = l.invoice_id LEFT JOIN users u ON u.id = l.matched_by`;

function toLine(row: LineRow, suggestion: StatementLine['suggestion'] = null): StatementLine {
  return {
    id: row.id, source: row.source, kind: row.kind, occurredAt: new Date(row.occurred_at).toISOString(), description: row.description, reference: row.reference,
    providerRef: row.provider_ref, amount: Number(row.amount), fee: Number(row.fee), net: Number(row.net), currency: row.currency, status: row.status,
    matchMethod: row.match_method, paymentId: row.payment_id, invoiceId: row.invoice_id, invoiceNumber: row.invoice_number, counterpartId: row.counterpart_id,
    note: row.note, matchedAt: row.matched_at ? new Date(row.matched_at).toISOString() : null, matchedBy: row.matched_by_name, suggestion,
  };
}

type NewLine = {
  externalId: string; kind: string; occurredAt: Date; availableOn?: string | null; description: string; reference: string; providerRef: string;
  amount: number; fee: number; net: number; currency: string; raw: unknown;
};

async function saveImport(source: StatementSource, label: string, lines: NewLine[], actorId: string | null) {
  return transaction(async client => {
    const batch = (await client.query<{ id: string }>(
      'INSERT INTO rev_statement_imports (source, label, rows, created_by) VALUES ($1, $2, $3, $4) RETURNING id', [source, label, lines.length, actorId])).rows[0];
    const inserted: string[] = [];
    for (const line of lines) {
      const row = (await client.query<{ id: string }>(
        `INSERT INTO rev_statement_lines (import_id, source, external_id, kind, occurred_at, available_on, description, reference, provider_ref, amount, fee, net, currency, raw)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) ON CONFLICT (source, external_id) DO NOTHING RETURNING id`,
        [batch.id, source, line.externalId, line.kind, line.occurredAt.toISOString(), line.availableOn ?? null, line.description.slice(0, 500), line.reference.slice(0, 200),
          line.providerRef, line.amount, line.fee, line.net, line.currency, JSON.stringify(line.raw ?? {})])).rows[0];
      if (row) inserted.push(row.id);
    }
    const matched = await autoMatch(client, inserted);
    await client.query('UPDATE rev_statement_imports SET inserted = $2, duplicates = $3, matched = $4 WHERE id = $1',
      [batch.id, inserted.length, lines.length - inserted.length, matched]);
    await audit(actorId, 'import', 'statement', batch.id, `${label}: ${lines.length} rows, ${inserted.length} new, ${matched} matched automatically`, client);
    const saved = (await client.query<ImportRow>('SELECT * FROM rev_statement_imports WHERE id = $1', [batch.id])).rows[0];
    return toImport(saved);
  });
}

type ImportRow = { id: string; source: StatementSource; label: string; rows: number; inserted: number; duplicates: number; matched: number; created_at: Date };
const toImport = (row: ImportRow): StatementImport => ({
  id: row.id, source: row.source, label: row.label, rows: row.rows, inserted: row.inserted, duplicates: row.duplicates, matched: row.matched,
  createdAt: new Date(row.created_at).toISOString(),
});

/* ── Stripe (REV-10) ───────────────────────────────────────────────────── */

type StripeBalanceTransaction = {
  id: string; amount: number; fee: number; net: number; currency: string; created: number; available_on?: number; description?: string | null;
  type: string; reporting_category?: string; source?: string | { id: string; object?: string; payment_intent?: string | { id: string } | null; arrival_date?: number; charge?: string | null } | null;
};

const idOf = (value: unknown) => typeof value === 'string' ? value : value && typeof value === 'object' && 'id' in value ? String((value as { id: unknown }).id) : '';

async function stripeGet<T>(path: string, params: URLSearchParams, fetcher: Fetcher): Promise<T> {
  const config = stripeConfig();
  if (!config.configured) throw new AppError(409, 'Stripe is not connected: add STRIPE_SECRET_KEY (a test key starts sk_test_) to import balance transactions.');
  let response: Response;
  try {
    response = await fetcher(`https://api.stripe.com/v1/${path}?${params}`, { headers: { authorization: `Bearer ${config.key}` }, signal: AbortSignal.timeout(15_000) });
  } catch (error) {
    throw new AppError(502, `Could not reach Stripe: ${(error as Error).message}`);
  }
  const data = await response.json().catch(() => ({})) as T & { error?: { message?: string } };
  if (!response.ok) throw new AppError(502, `Stripe refused the request: ${data.error?.message ?? `HTTP ${response.status}`}`);
  return data;
}

/** Imports Stripe balance transactions created since `since` (charges, refunds, fees and payouts), newest pages first. */
export async function importStripeBalance(input: { since: string }, actor: Actor, fetcher: Fetcher = fetch): Promise<ImportResult> {
  const created = Math.floor(new Date(input.since + 'T00:00:00Z').getTime() / 1000);
  if (!Number.isFinite(created)) throw new AppError(400, 'Choose the date to import from.');
  const all: StripeBalanceTransaction[] = [];
  let after = '';
  let more = false;
  for (let page = 0; page < STRIPE_PAGE_LIMIT; page += 1) {
    const params = new URLSearchParams({ limit: '100', 'created[gte]': String(created) });
    params.append('expand[]', 'data.source');
    if (after) params.set('starting_after', after);
    const result = await stripeGet<{ data?: StripeBalanceTransaction[]; has_more?: boolean }>('balance_transactions', params, fetcher);
    const data = Array.isArray(result.data) ? result.data : [];
    all.push(...data);
    more = Boolean(result.has_more) && data.length > 0;
    if (!more) break;
    after = data[data.length - 1].id;
  }
  const lines: NewLine[] = all.filter(item => item && typeof item.id === 'string' && Number.isFinite(item.amount)).map(item => {
    const currency = String(item.currency ?? '').toUpperCase();
    const source = item.source && typeof item.source === 'object' ? item.source : null;
    const isPayout = item.type === 'payout' || item.type === 'payout_cancel' || item.type === 'payout_failure';
    const providerRef = isPayout ? idOf(item.source) : idOf(source?.payment_intent) || idOf(item.source);
    const arrival = isPayout && source?.arrival_date ? new Date(source.arrival_date * 1000).toISOString().slice(0, 10) : null;
    return {
      externalId: item.id, kind: item.type, occurredAt: new Date(item.created * 1000),
      availableOn: arrival ?? (item.available_on ? new Date(item.available_on * 1000).toISOString().slice(0, 10) : null),
      description: item.description ?? item.reporting_category ?? item.type, reference: idOf(item.source), providerRef,
      amount: fromMinorUnits(item.amount, currency), fee: fromMinorUnits(item.fee ?? 0, currency), net: fromMinorUnits(item.net ?? item.amount, currency),
      currency, raw: { id: item.id, type: item.type, reporting_category: item.reporting_category, source: idOf(item.source) },
    };
  });
  const saved = await saveImport('stripe', `Stripe balance since ${input.since}`, lines, actor.id);
  return { ...saved, issues: [], more };
}

/* ── Bank CSV (REV-11) ─────────────────────────────────────────────────── */

const headerNames = {
  date: ['date', 'transaction date', 'posted date', 'posting date', 'value date', 'booking date', 'completed date'],
  description: ['description', 'details', 'narrative', 'memo', 'payee', 'name', 'transaction description', 'counterparty'],
  reference: ['reference', 'ref', 'payment reference', 'transaction reference'],
  amount: ['amount', 'value', 'transaction amount'],
  credit: ['credit', 'paid in', 'money in', 'credit amount', 'in'],
  debit: ['debit', 'paid out', 'money out', 'debit amount', 'out'],
  currency: ['currency', 'ccy'],
  id: ['id', 'transaction id', 'fitid', 'unique id'],
};

export function parseMoney(raw: string): number | null {
  const text = raw.trim();
  if (!text) return null;
  const negative = /^\(.*\)$/.test(text) || /^-/.test(text.replace(/[^\d.,()-]/g, '')) || /\bDR\b/i.test(text);
  const digits = text.replace(/[^\d.,]/g, '');
  // "1.234,56" (comma decimals) or "1,234.56" (dot decimals): the last separator followed by two digits is the decimal point.
  const normalised = /,\d{2}$/.test(digits) && !/\.\d{2}$/.test(digits) ? digits.replace(/\./g, '').replace(',', '.') : digits.replace(/,/g, '');
  const value = Number(normalised);
  if (!normalised || !Number.isFinite(value)) return null;
  return round2(negative ? -value : value);
}

export function parseDay(raw: string, format: 'dmy' | 'mdy' | 'ymd'): string | null {
  const text = raw.trim().slice(0, 10);
  let y: number, m: number, d: number;
  const parts = text.split(/[-/. ]/).map(Number);
  if (parts.length < 3 || parts.some(part => !Number.isFinite(part))) return null;
  if (/^\d{4}/.test(text) || format === 'ymd') [y, m, d] = parts;
  else if (format === 'mdy') [m, d, y] = parts;
  else [d, m, y] = parts;
  if (y < 100) y += 2000;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return date.toISOString().slice(0, 10);
}

/** Imports a bank-statement CSV. Columns are recognised by their usual names; amounts are signed or split into credit/debit. */
export async function importBankCsv(input: { csv: string; currency: string; dateFormat: 'dmy' | 'mdy' | 'ymd'; label?: string }, actor: Actor): Promise<ImportResult> {
  const parsed = Papa.parse<Record<string, string>>(input.csv.replace(/^﻿/, ''), { header: true, skipEmptyLines: 'greedy', transformHeader: header => header.trim().toLowerCase() });
  const headers = parsed.meta.fields ?? [];
  const column = (names: string[]) => headers.find(header => names.includes(header));
  const cols = Object.fromEntries(Object.entries(headerNames).map(([key, names]) => [key, column(names)])) as Record<keyof typeof headerNames, string | undefined>;
  if (!cols.date || (!cols.amount && !cols.credit && !cols.debit)) {
    throw new AppError(400, 'The CSV needs a date column and an amount column (or paid in / paid out columns). Found: ' + (headers.join(', ') || 'no header row') + '.');
  }
  if (parsed.data.length > BANK_ROW_LIMIT) throw new AppError(400, `Import at most ${BANK_ROW_LIMIT} rows at a time.`);
  const issues: ImportResult['issues'] = [];
  const seen = new Map<string, number>();
  const lines: NewLine[] = [];
  parsed.data.forEach((row, index) => {
    const at = index + 2;
    const day = parseDay(row[cols.date!] ?? '', input.dateFormat);
    const amount = cols.amount ? parseMoney(row[cols.amount] ?? '')
      : round2((parseMoney(row[cols.credit ?? ''] ?? '') ?? 0) - Math.abs(parseMoney(row[cols.debit ?? ''] ?? '') ?? 0));
    if (!day) { issues.push({ row: at, message: `“${row[cols.date!] ?? ''}” is not a date.` }); return; }
    if (amount == null || amount === 0) { issues.push({ row: at, message: 'No amount.' }); return; }
    const currency = (cols.currency ? row[cols.currency]?.trim().toUpperCase() : '') || input.currency;
    if (!/^[A-Z]{3}$/.test(currency)) { issues.push({ row: at, message: `“${currency}” is not a currency code.` }); return; }
    const description = (row[cols.description ?? ''] ?? '').trim();
    const reference = (row[cols.reference ?? ''] ?? '').trim();
    const bankId = cols.id ? (row[cols.id] ?? '').trim() : '';
    const fingerprint = bankId ? `id:${bankId}` : createHash('sha256').update([day, amount.toFixed(2), currency, description, reference].join('|')).digest('hex').slice(0, 32);
    const occurrence = (seen.get(fingerprint) ?? 0) + 1;
    seen.set(fingerprint, occurrence);
    lines.push({
      externalId: bankId ? fingerprint : `${fingerprint}#${occurrence}`, kind: amount > 0 ? 'credit' : 'debit', occurredAt: new Date(day + 'T12:00:00Z'),
      description, reference, providerRef: '', amount, fee: 0, net: amount, currency, raw: row,
    });
  });
  if (!lines.length) throw new AppError(400, issues.length ? `No rows could be read. Row ${issues[0].row}: ${issues[0].message}` : 'The CSV has no rows.');
  const saved = await saveImport('bank_csv', input.label?.trim() || 'Bank statement', lines, actor.id);
  return { ...saved, issues: issues.slice(0, 20), more: false };
}

/* ── Matching (REV-12) ─────────────────────────────────────────────────── */

const invoiceNumbers = (text: string) => [...text.matchAll(/\bINV-?\s?(\d+)\b/gi)].map(match => `INV-${match[1]}`);
const STRIPE_FEE_KINDS = new Set(['stripe_fee', 'application_fee', 'tax_fee', 'network_cost', 'contribution', 'reserve_transaction', 'reserved_funds', 'adjustment']);

async function setMatched(client: Sql, lineId: string, fields: { paymentId?: string | null; invoiceId?: string | null; counterpartId?: string | null; method: string; note?: string; actorId?: string | null; status?: StatementStatus }) {
  await client.query(
    `UPDATE rev_statement_lines SET status = $2, match_method = $3, payment_id = $4, invoice_id = $5, counterpart_id = $6, note = $7, matched_by = $8, matched_at = now() WHERE id = $1`,
    [lineId, fields.status ?? 'matched', fields.method, fields.paymentId ?? null, fields.invoiceId ?? null, fields.counterpartId ?? null, fields.note ?? '', fields.actorId ?? null]);
}

async function paymentFree(client: Sql, paymentId: string) {
  return !(await client.query(`SELECT 1 FROM rev_statement_lines WHERE payment_id = $1 AND status = 'matched' AND amount > 0`, [paymentId])).rows[0];
}

/** Matches new lines automatically. Returns how many were matched or recognised as fees. */
export async function autoMatch(client: Sql, lineIds: string[]): Promise<number> {
  if (!lineIds.length) return 0;
  const lines = (await client.query<LineRow>(`${lineSelect} WHERE l.id = ANY($1::uuid[]) AND l.status = 'unmatched' ORDER BY l.occurred_at`, [lineIds])).rows;
  let matched = 0;
  for (const line of lines) {
    const amount = Number(line.amount);
    if (line.source === 'stripe') {
      if (STRIPE_FEE_KINDS.has(line.kind)) {
        await setMatched(client, line.id, { method: 'fee', status: 'ignored', note: 'Stripe fee or adjustment: nothing to match.' });
        matched += 1;
        continue;
      }
      if (line.kind.startsWith('payout')) {
        if (await matchPayout(client, line)) matched += 1;
        continue;
      }
      if (!line.provider_ref) continue;
      const payment = (await client.query<{ id: string; invoice_id: string }>(
        `SELECT id, invoice_id FROM rev_payments WHERE provider = 'stripe' AND provider_ref = $1`, [line.provider_ref])).rows[0];
      if (payment && (amount < 0 || await paymentFree(client, payment.id))) {
        await setMatched(client, line.id, { paymentId: payment.id, invoiceId: payment.invoice_id, method: 'provider_id', note: amount < 0 ? 'Refund of a recorded Stripe payment.' : '' });
        matched += 1;
      }
      continue;
    }
    if (amount <= 0) continue;
    if (await matchPayout(client, line)) { matched += 1; continue; }
    // A recorded payment on the invoice named in the reference, for the same amount.
    const text = `${line.reference} ${line.description}`;
    for (const number of invoiceNumbers(text)) {
      const payment = (await client.query<{ id: string; invoice_id: string }>(
        `SELECT p.id, p.invoice_id FROM rev_payments p JOIN rev_invoices i ON i.id = p.invoice_id
         WHERE upper(i.number) = $1 AND p.currency = $2 AND p.amount = $3
           AND NOT EXISTS (SELECT 1 FROM rev_statement_lines s WHERE s.payment_id = p.id AND s.status = 'matched' AND s.amount > 0)
         ORDER BY abs(extract(epoch FROM p.received_at - $4::timestamptz)) LIMIT 1`, [number, line.currency, amount, line.occurred_at])).rows[0];
      if (payment) {
        await setMatched(client, line.id, { paymentId: payment.id, invoiceId: payment.invoice_id, method: 'reference', note: `Reference ${number}.` });
        matched += 1;
        break;
      }
    }
    if ((await client.query(`SELECT 1 FROM rev_statement_lines WHERE id = $1 AND status = 'matched'`, [line.id])).rows[0]) continue;
    // Exactly one unmatched recorded payment (not Stripe: those arrive as payouts) of this amount within a week.
    const sameAmount = await client.query<{ id: string; invoice_id: string }>(
      `SELECT p.id, p.invoice_id FROM rev_payments p
       WHERE p.provider = 'manual' AND p.currency = $1 AND p.amount = $2 AND abs(extract(epoch FROM p.received_at - $3::timestamptz)) <= 7 * 86400
         AND NOT EXISTS (SELECT 1 FROM rev_statement_lines s WHERE s.payment_id = p.id AND s.status = 'matched' AND s.amount > 0)
       LIMIT 2`, [line.currency, amount, line.occurred_at]);
    if (sameAmount.rows.length === 1) {
      await setMatched(client, line.id, { paymentId: sameAmount.rows[0].id, invoiceId: sameAmount.rows[0].invoice_id, method: 'amount', note: 'The only recorded payment of this amount within 7 days.' });
      matched += 1;
    }
  }
  return matched;
}

/** A bank credit and a Stripe payout of the same amount and currency, arriving within three days of each other. */
async function matchPayout(client: Sql, line: LineRow): Promise<boolean> {
  const isBank = line.source === 'bank_csv';
  const at = isBank ? new Date(line.occurred_at).toISOString().slice(0, 10) : line.available_on ?? new Date(line.occurred_at).toISOString().slice(0, 10);
  const otherDay = isBank ? 'coalesce(available_on, occurred_at::date)' : 'occurred_at::date';
  const other = (await client.query<{ id: string }>(
    `SELECT id FROM rev_statement_lines WHERE status = 'unmatched' AND currency = $1 AND amount = $2 AND id <> $3
       AND ${isBank ? `source = 'stripe' AND kind = 'payout'` : `source = 'bank_csv'`} AND abs(${otherDay} - $4::date) <= 3
     ORDER BY abs(${otherDay} - $4::date) LIMIT 2`,
    [line.currency, -Number(line.amount), line.id, at])).rows;
  if (other.length !== 1) return false;
  await setMatched(client, line.id, { counterpartId: other[0].id, method: 'payout', note: isBank ? 'Stripe payout received.' : 'Received in the bank.' });
  await setMatched(client, other[0].id, { counterpartId: line.id, method: 'payout', note: isBank ? 'Received in the bank.' : 'Stripe payout received.' });
  return true;
}

async function loadLine(client: Sql, id: string): Promise<LineRow> {
  const row = (await client.query<LineRow>(`${lineSelect} WHERE l.id = $1 FOR UPDATE OF l`, [id])).rows[0];
  if (!row) throw new AppError(404, 'That statement line was not found.');
  return row;
}

const lineLabel = (line: LineRow) => `${line.source === 'stripe' ? 'Stripe' : 'Bank'} ${Number(line.amount).toFixed(2)} ${line.currency} on ${new Date(line.occurred_at).toISOString().slice(0, 10)}`;

/** Matches a line by hand: to a recorded payment, to an invoice, or to an invoice recording the line as its payment. */
export async function matchLine(id: string, input: { paymentId?: string; invoiceId?: string; recordPayment?: boolean }, actor: Actor) {
  return transaction(async client => {
    const line = await loadLine(client, id);
    if (line.status === 'matched') throw new AppError(409, 'This line is already matched. Unmatch it first.');
    const amount = Number(line.amount);
    let paymentId: string | null = null;
    let invoiceId: string | null = null;
    let summary = '';
    if (input.paymentId) {
      const payment = (await client.query<{ id: string; invoice_id: string; currency: string; number: string }>(
        `SELECT p.id, p.invoice_id, p.currency, i.number FROM rev_payments p JOIN rev_invoices i ON i.id = p.invoice_id WHERE p.id = $1`, [input.paymentId])).rows[0];
      if (!payment) throw new AppError(404, 'That payment was not found.');
      if (payment.currency !== line.currency) throw new AppError(400, `The payment is in ${payment.currency}; this line is in ${line.currency}.`);
      if (amount > 0 && !await paymentFree(client, payment.id)) throw new AppError(409, 'That payment is already matched to another statement line.');
      paymentId = payment.id;
      invoiceId = payment.invoice_id;
      summary = `to the payment on ${payment.number}`;
    } else if (input.invoiceId) {
      const invoice = (await client.query<{ id: string; number: string; currency: string; status: string }>('SELECT id, number, currency, status FROM rev_invoices WHERE id = $1', [input.invoiceId])).rows[0];
      if (!invoice) throw new AppError(404, 'That invoice was not found.');
      if (invoice.currency !== line.currency) throw new AppError(400, `${invoice.number} is in ${invoice.currency}; this line is in ${line.currency}.`);
      invoiceId = invoice.id;
      summary = `to ${invoice.number}`;
      if (input.recordPayment) {
        if (amount <= 0) throw new AppError(400, 'Only money received can be recorded as a payment.');
        const recorded = await recordPayment({
          invoiceId: invoice.id, provider: 'manual', providerRef: `statement:${line.id}`, amount, method: line.source === 'stripe' ? 'Stripe' : 'Bank transfer',
          note: `From the bank statement: ${(line.reference || line.description).slice(0, 120)}`, receivedAt: new Date(line.occurred_at), actorId: actor.id,
        }, client);
        paymentId = recorded?.paymentId ?? (await client.query<{ id: string }>('SELECT id FROM rev_payments WHERE provider_ref = $1', [`statement:${line.id}`])).rows[0]?.id ?? null;
        summary += ', recording the payment';
      }
    } else {
      throw new AppError(400, 'Choose the payment or invoice this line belongs to.');
    }
    await setMatched(client, line.id, { paymentId, invoiceId, method: 'manual', actorId: actor.id, note: `Matched by ${actor.name}.` });
    await audit(actor.id, 'match', 'statement_line', line.id, `${lineLabel(line)} matched ${summary}`, client);
    return toLine(await loadLine(client, id));
  });
}

/** Undoes a match (both sides of a payout match). A payment recorded while matching stays on its invoice. */
export async function unmatchLine(id: string, actor: Actor) {
  return transaction(async client => {
    const line = await loadLine(client, id);
    if (line.status === 'unmatched') throw new AppError(409, 'This line is not matched.');
    const ids = [line.id, ...(line.counterpart_id ? [line.counterpart_id] : [])];
    await client.query(
      `UPDATE rev_statement_lines SET status = 'unmatched', match_method = '', payment_id = NULL, invoice_id = NULL, counterpart_id = NULL, note = '', matched_by = NULL, matched_at = NULL
       WHERE id = ANY($1::uuid[])`, [ids]);
    await audit(actor.id, 'unmatch', 'statement_line', line.id, `${lineLabel(line)} unmatched (was ${line.match_method || line.status}${line.invoice_number ? `, ${line.invoice_number}` : ''})`, client);
    return toLine(await loadLine(client, id));
  });
}

export async function ignoreLine(id: string, reason: string, actor: Actor) {
  return transaction(async client => {
    const line = await loadLine(client, id);
    if (line.status !== 'unmatched') throw new AppError(409, 'Only unmatched lines can be set aside.');
    await setMatched(client, line.id, { method: 'manual', status: 'ignored', actorId: actor.id, note: reason || `Set aside by ${actor.name}.` });
    await audit(actor.id, 'ignore', 'statement_line', line.id, `${lineLabel(line)} set aside${reason ? `: ${reason}` : ''}`, client);
    return toLine(await loadLine(client, id));
  });
}

/* ── Queue and candidates ──────────────────────────────────────────────── */

export async function listReconciliation(filter: { status?: StatementStatus; source?: StatementSource }): Promise<Reconciliation> {
  const where: string[] = [];
  const values: unknown[] = [];
  if (filter.status) { values.push(filter.status); where.push(`l.status = $${values.length}`); }
  if (filter.source) { values.push(filter.source); where.push(`l.source = $${values.length}`); }
  const [rows, counts, totals, imports, open] = await Promise.all([
    db.query<LineRow>(`${lineSelect} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY l.occurred_at DESC, l.created_at DESC LIMIT 300`, values),
    db.query<{ status: StatementStatus; n: string }>('SELECT status, count(*) AS n FROM rev_statement_lines GROUP BY status'),
    db.query<{ currency: string; amount: string }>(`SELECT currency, sum(amount) AS amount FROM rev_statement_lines WHERE status = 'unmatched' GROUP BY currency ORDER BY currency`),
    db.query<ImportRow>('SELECT * FROM rev_statement_imports ORDER BY created_at DESC LIMIT 5'),
    db.query<{ id: string; number: string; currency: string; balance: string }>(`SELECT id, number, currency, total - amount_paid AS balance FROM rev_invoices WHERE status = 'open' AND total - amount_paid > 0 LIMIT 1000`),
  ]);
  const byNumber = new Map(open.rows.map(row => [row.number.toUpperCase(), row]));
  const suggest = (row: LineRow): StatementLine['suggestion'] => {
    if (row.status !== 'unmatched' || Number(row.amount) <= 0) return null;
    for (const number of invoiceNumbers(`${row.reference} ${row.description}`)) {
      const invoice = byNumber.get(number);
      if (invoice && invoice.currency === row.currency) return { invoiceId: invoice.id, invoiceNumber: invoice.number, reason: `The reference names ${invoice.number}.` };
    }
    const same = open.rows.filter(invoice => invoice.currency === row.currency && Math.abs(Number(invoice.balance) - Number(row.amount)) < 0.005);
    return same.length === 1 ? { invoiceId: same[0].id, invoiceNumber: same[0].number, reason: `The only open invoice with a balance of exactly ${Number(row.amount).toFixed(2)}.` } : null;
  };
  const config = stripeConfig();
  return {
    items: rows.rows.map(row => toLine(row, suggest(row))),
    counts: { unmatched: 0, matched: 0, ignored: 0, ...Object.fromEntries(counts.rows.map(row => [row.status, Number(row.n)])) },
    unmatchedTotals: totals.rows.map(row => ({ currency: row.currency, amount: round2(Number(row.amount)) })),
    imports: imports.rows.map(toImport),
    stripe: { configured: config.configured, mode: config.mode },
  };
}

/** Open invoices and unmatched recorded payments in the line's currency, closest amount first. */
export async function matchCandidates(id: string): Promise<MatchCandidates> {
  const line = (await db.query<LineRow>(`${lineSelect} WHERE l.id = $1`, [id])).rows[0];
  if (!line) throw new AppError(404, 'That statement line was not found.');
  const amount = Number(line.amount);
  const [invoices, payments] = await Promise.all([
    db.query<InvoiceRow>(`${invoiceSelect} WHERE i.status = 'open' AND i.currency = $1 ORDER BY abs((i.total - i.amount_paid) - $2), i.issued_at DESC LIMIT 20`, [line.currency, amount]),
    db.query<PaymentRow>(`${paymentSelect} WHERE p.currency = $1 AND NOT EXISTS (SELECT 1 FROM rev_statement_lines s WHERE s.payment_id = p.id AND s.status = 'matched' AND s.amount > 0)
      ORDER BY abs(p.amount - $2), abs(extract(epoch FROM p.received_at - $3::timestamptz)) LIMIT 20`, [line.currency, Math.abs(amount), line.occurred_at]),
  ]);
  const named = new Set(invoiceNumbers(`${line.reference} ${line.description}`));
  return {
    invoices: invoices.rows.map(row => {
      const invoice = toInvoiceSummary(row);
      return { ...invoice, reason: named.has(invoice.number.toUpperCase()) ? 'Named in the reference' : Math.abs(invoice.balance - amount) < 0.005 ? 'Same amount as the balance' : '' };
    }),
    payments: payments.rows.map(row => {
      const payment = toPayment(row);
      return { ...payment, reason: Math.abs(payment.amount - Math.abs(amount)) < 0.005 ? 'Same amount' : '' };
    }),
  };
}
