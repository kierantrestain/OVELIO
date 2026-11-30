// Outstanding revenue: aged receivables (REV-13) and the daily overdue job (REV-14). The job marks each open invoice
// past its due date overdue once (emitting invoice.overdue, a workflow trigger) and emails numbered reminders on the
// configured days, through the mailer as transactional mail like the other invoice emails, with one idempotency key
// per invoice and reminder number.
import type { AgedInvoice, AgedReceivables, AgingBucket } from '@/contracts/revenue';
import { agingBucket, round2 } from '@/contracts/revenue';
import { db } from '../db';
import { emitEvent } from '../events';
import { sendEmail } from '../mailer';
import { schedulePlatformJob } from '../platform/jobs';
import { formatMoney, invoiceSelect, origin, revenueSettings, toInvoiceSummary } from './shared';
import type { InvoiceRow } from './shared';

export const OVERDUE_JOB = 'revenue.overdue';

const DAY = 86_400_000;
const utcDay = (date = new Date()) => date.toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / DAY);
const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Open balances by age past the due date, per currency, with the invoices behind each bucket. */
export async function agedReceivables(asOf = utcDay()): Promise<AgedReceivables> {
  const rows = await db.query<InvoiceRow>(
    `${invoiceSelect} WHERE i.status = 'open' AND i.total - i.amount_paid > 0.005 AND i.issued_at < $1::date + 1 ORDER BY i.due_date NULLS LAST, i.issued_at`, [asOf]);
  const invoices: AgedInvoice[] = rows.rows.map(row => {
    const invoice = toInvoiceSummary(row, asOf);
    const daysOverdue = invoice.dueDate ? Math.max(0, daysBetween(invoice.dueDate, asOf)) : 0;
    return { ...invoice, daysOverdue, bucket: agingBucket(daysOverdue) };
  });
  const byCurrency = new Map<string, AgedReceivables['currencies'][number]>();
  for (const invoice of invoices) {
    const entry = byCurrency.get(invoice.currency) ?? { currency: invoice.currency, total: 0, count: 0, current: 0, '1_30': 0, '31_60': 0, '61_90': 0, '90_plus': 0 };
    entry[invoice.bucket] = round2(entry[invoice.bucket] + invoice.balance);
    entry.total = round2(entry.total + invoice.balance);
    entry.count += 1;
    byCurrency.set(invoice.currency, entry);
  }
  return { asOf, currencies: [...byCurrency.values()].sort((a, b) => b.total - a.total), invoices: invoices.sort((a, b) => b.daysOverdue - a.daysOverdue) };
}

export const agedFields = ['Invoice', 'Client', 'Email', 'Issued', 'Due', 'DaysOverdue', 'Bucket', 'Currency', 'Total', 'Paid', 'Balance'];

export function agedRows(report: AgedReceivables, bucket?: AgingBucket) {
  return report.invoices.filter(invoice => !bucket || invoice.bucket === bucket).map(invoice => [
    invoice.number, invoice.companyName || invoice.contactName, invoice.contactEmail, invoice.issuedAt.slice(0, 10), invoice.dueDate ?? '',
    invoice.daysOverdue, invoice.bucket, invoice.currency, invoice.total, invoice.amountPaid, invoice.balance,
  ]);
}

/* ── Overdue job (REV-14) ──────────────────────────────────────────────── */

/** Tomorrow's sweep at 06:00 UTC: each day has its own job key, so a running sweep never replaces itself. */
async function scheduleNext(day: string) {
  const next = utcDay(new Date(Date.parse(day + 'T00:00:00Z') + DAY));
  await schedulePlatformJob(OVERDUE_JOB, next, { day: next }, { runAt: new Date(next + 'T06:00:00Z') });
}

let ensuredFor = '';

/** Open invoices with a due date that may still need marking or a reminder: while any exist, the sweep runs daily. */
async function sweepNeeded(reminders: number) {
  return Boolean((await db.query(
    `SELECT 1 FROM rev_invoices WHERE status = 'open' AND due_date IS NOT NULL AND total - amount_paid > 0.005 AND (overdue_at IS NULL OR reminders_sent < $1) LIMIT 1`,
    [reminders])).rows[0]);
}

/**
 * Makes sure today's sweep is queued when there is something to sweep (called when an invoice is issued and when
 * receivables are viewed). Cheap after the first successful call of the day in each process.
 */
export async function ensureOverdueSweep(now = new Date()) {
  const today = utcDay(now);
  if (ensuredFor === today) return;
  if (!await sweepNeeded((await revenueSettings()).overdueReminderDays.length)) return;
  ensuredFor = today;
  await schedulePlatformJob(OVERDUE_JOB, today, { day: today }, { runAt: now });
}

type OverdueRow = InvoiceRow & { overdue_at: Date | null; reminders_sent: number };

/** The 'revenue.overdue' job: marks newly overdue invoices, sends due reminders, then queues tomorrow's run. */
export async function runOverdueSweep(data: { day?: string } = {}) {
  const today = utcDay();
  const marked = await db.query<OverdueRow>(
    `UPDATE rev_invoices SET overdue_at = now(), updated_at = now()
     WHERE status = 'open' AND overdue_at IS NULL AND due_date < $1::date AND total - amount_paid > 0.005 RETURNING *, NULL::text AS quote_number`, [today]);
  for (const row of marked.rows) {
    const invoice = toInvoiceSummary(row, today);
    await emitEvent({
      type: 'invoice.overdue', contactId: invoice.contactId, dealId: invoice.dealId, entityType: 'invoice', entityId: invoice.id,
      amount: invoice.balance, currency: invoice.currency, source: 'revenue',
      properties: { number: invoice.number, dueDate: invoice.dueDate, daysOverdue: daysBetween(invoice.dueDate!, today), balance: invoice.balance },
      idempotencyKey: 'invoice.overdue:' + invoice.id,
    });
  }
  const { overdueReminderDays } = await revenueSettings();
  const days = [...new Set(overdueReminderDays)].sort((a, b) => a - b);
  const due = await db.query<OverdueRow>(
    `SELECT *, NULL::text AS quote_number FROM rev_invoices WHERE status = 'open' AND overdue_at IS NOT NULL AND due_date < $1::date
       AND total - amount_paid > 0.005 AND contact_email <> '' AND reminders_sent < $2 ORDER BY due_date LIMIT 500`, [today, days.length]);
  let sent = 0;
  for (const row of due.rows) {
    const invoice = toInvoiceSummary(row, today);
    const overdueDays = daysBetween(invoice.dueDate!, today);
    const number = days.filter(day => overdueDays >= day).length;
    if (number <= row.reminders_sent) continue;
    const link = invoice.publicUrl ?? `${origin()}/pay`;
    const result = await sendEmail({
      to: row.contact_email, subject: `Reminder: invoice ${invoice.number} is overdue`, category: 'transactional', source: `invoice:${invoice.id}`,
      contactId: invoice.contactId, idempotencyKey: `invoice.reminder:${invoice.id}:${number}`,
      html: `<p>Hi {{contact.first_name | there}},</p><p>Invoice ${escape(invoice.number)} was due on ${invoice.dueDate} and ${formatMoney(invoice.balance, invoice.currency)} is still outstanding.</p>`
        + `<p><a href="${link}">View and pay the invoice</a></p><p>If you have already paid, thank you, and please ignore this reminder.</p>`,
    });
    await db.query(
      `UPDATE rev_invoices SET reminders_sent = $2, last_reminder_at = now(), reminder_status = $3 WHERE id = $1 AND reminders_sent < $2`,
      [invoice.id, number, `Reminder ${number}: ${result.status === 'sent' ? 'sent' : `${result.status}: ${result.reason}`}`.slice(0, 500)]);
    if (result.status === 'sent') sent += 1;
  }
  if (await sweepNeeded(days.length)) await scheduleNext(data.day && data.day > today ? data.day : today);
  else ensuredFor = '';
  return { marked: marked.rows.length, reminders: sent };
}
