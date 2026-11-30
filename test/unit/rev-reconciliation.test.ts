import assert from 'node:assert/strict';
import { after, test } from 'node:test';

process.env.OVELIO_DEV_PREVIEW = 'true';
process.env.CONTACT_HMAC_KEY ||= 'test-hmac-key-for-revenue-tests-000000';
delete process.env.DATABASE_URL;
delete process.env.STRIPE_SECRET_KEY;

const { db } = await import('../../src/server/db');
const { listEvents } = await import('../../src/server/events');
const { drainPlatformJobs } = await import('../../src/server/platform/jobs');
const { setMailTransport } = await import('../../src/server/mailer');
const { revenueModule } = await import('../../src/server/revenue/module');
const { issueInvoice, recordPayment } = await import('../../src/server/revenue/invoices');
const { importStripeBalance, parseDay, parseMoney } = await import('../../src/server/revenue/reconciliation');
const { priceLine } = await import('../../src/contracts/revenue');
const { runOverdueSweep } = await import('../../src/server/revenue/receivables');
const flows = await import('../../src/server/journeys/flows');
type Reconciliation = import('../../src/contracts/revenue').Reconciliation;
type StatementLine = import('../../src/contracts/revenue').StatementLine;
type ImportResult = import('../../src/contracts/revenue').ImportResult;
type MatchCandidates = import('../../src/contracts/revenue').MatchCandidates;
type AgedReceivables = import('../../src/contracts/revenue').AgedReceivables;
type Invoice = import('../../src/contracts/revenue').Invoice;

after(async () => { await db.close(); });

const user = { id: '00000000-0000-4000-8000-000000000001', email: 'dev@ovelio.test', name: 'Developer Test', role: 'admin' as const };
const actor = { id: user.id, name: user.name };

async function call<T>(method: string, path: string, body?: unknown, query = ''): Promise<T> {
  const entry = revenueModule.endpoints.find(item => item.method === method && item.path.test(path));
  assert.ok(entry, `${method} ${path} is routed`);
  const match = entry.path.exec(path)!;
  const request = new Request('http://localhost/api/console/' + path + (query ? '?' + query : ''), {
    method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = await entry.handler({ request, user, params: match.slice(1), query: new URL(request.url).searchParams });
  if (result instanceof Response) {
    const type = result.headers.get('content-type') ?? '';
    return (type.includes('json') ? await result.json() : await result.text()) as T;
  }
  return result as T;
}

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const unix = (iso: string) => Math.floor(Date.parse(iso + 'T12:00:00Z') / 1000);
async function invoice(input: { total: number; currency?: string; dueDate?: string | null; contactId?: number | null; email?: string; name?: string }) {
  return issueInvoice({
    kind: 'manual', description: 'Reconciliation test', currency: input.currency ?? 'GBP', dueDate: input.dueDate === undefined ? day(14) : input.dueDate,
    lines: [priceLine({ name: 'Consulting (sample)', quantity: 1, unitPrice: input.total })], contactId: input.contactId ?? null, contactEmail: input.email ?? '',
    contactName: input.name ?? 'Sample client',
  });
}
const lines = async (query = '') => (await call<Reconciliation>('GET', 'revenue/reconciliation', undefined, query)).items;

const stripeCalls: URL[] = [];
const ids: Record<string, string> = {};

test('REV-10 Stripe balance transactions import through the REST API with pagination, match by payment intent and dedupe', async () => {
  await assert.rejects(importStripeBalance({ since: '2026-11-01' }, actor, async () => new Response('{}')), /Stripe is not connected/);
  process.env.STRIPE_SECRET_KEY = 'sk_test_fixture_only';
  const paidByCard = await invoice({ total: 120, contactId: 1, email: 'claire.bennett@northbridge.example' });
  await recordPayment({ invoiceId: paidByCard.id, provider: 'stripe', providerRef: 'pi_fixture_A', amount: 120, method: 'Stripe Checkout' });
  ids.cardInvoice = paidByCard.id;
  const pages: Record<string, unknown> = {
    first: { has_more: true, data: [
      { id: 'txn_charge_A', object: 'balance_transaction', type: 'charge', amount: 12000, fee: 194, net: 11806, currency: 'gbp', created: unix('2026-11-17'), available_on: unix('2026-11-19'),
        description: 'Invoice INV-fixture', source: { id: 'ch_A', object: 'charge', payment_intent: 'pi_fixture_A' } },
      { id: 'txn_fee_1', type: 'stripe_fee', amount: -500, fee: 0, net: -500, currency: 'gbp', created: unix('2026-11-18'), description: 'Billing fee', source: null },
    ] },
    txn_fee_1: { has_more: false, data: [
      { id: 'txn_payout_1', type: 'payout', amount: -11306, fee: 0, net: -11306, currency: 'gbp', created: unix('2026-11-18'), source: { id: 'po_fixture_1', object: 'payout', arrival_date: unix('2026-11-20') } },
      { id: 'txn_charge_X', type: 'charge', amount: 5000, fee: 100, net: 4900, currency: 'gbp', created: unix('2026-11-18'), source: { id: 'ch_X', payment_intent: 'pi_unknown' } },
    ] },
  };
  const fixture = async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    stripeCalls.push(url);
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer sk_test_fixture_only');
    return Response.json(pages[url.searchParams.get('starting_after') ?? 'first']);
  };
  const result = await importStripeBalance({ since: '2026-11-01' }, actor, fixture);
  assert.equal(stripeCalls.length, 2, 'follows has_more with starting_after');
  assert.equal(stripeCalls[0].pathname, '/v1/balance_transactions');
  assert.equal(stripeCalls[0].searchParams.get('expand[]'), 'data.source');
  assert.equal(stripeCalls[0].searchParams.get('created[gte]'), String(Date.parse('2026-11-01T00:00:00Z') / 1000));
  assert.deepEqual([result.rows, result.inserted, result.duplicates, result.matched], [4, 4, 0, 2]);

  const stripe = await lines('source=stripe');
  const charge = stripe.find(line => line.providerRef === 'pi_fixture_A')!;
  assert.equal(charge.status, 'matched');
  assert.equal(charge.matchMethod, 'provider_id');
  assert.equal(charge.invoiceId, paidByCard.id);
  assert.deepEqual([charge.amount, charge.fee, charge.net], [120, 1.94, 118.06]);
  assert.equal(stripe.find(line => line.kind === 'stripe_fee')!.status, 'ignored', 'fees need no match');
  assert.equal(stripe.find(line => line.providerRef === 'pi_unknown')!.status, 'unmatched');
  const payout = stripe.find(line => line.kind === 'payout')!;
  assert.equal(payout.providerRef, 'po_fixture_1');
  assert.equal(payout.status, 'unmatched', 'waits for the bank statement');

  const again = await importStripeBalance({ since: '2026-11-01' }, actor, fixture);
  assert.deepEqual([again.inserted, again.duplicates], [0, 4], 're-importing the same period adds nothing');
  await assert.rejects(importStripeBalance({ since: '2026-11-01' }, actor, async () => Response.json({ error: { message: 'Invalid API Key provided' } }, { status: 401 })),
    /Stripe refused the request: Invalid API Key provided/);
});

test('REV-11 a bank CSV imports with credit/debit columns, matches payouts, references and unique amounts, and reports bad rows', async () => {
  assert.equal(parseMoney('£1,234.56'), 1234.56);
  assert.equal(parseMoney('(50.00)'), -50);
  assert.equal(parseMoney('1.234,56'), 1234.56);
  assert.equal(parseMoney('-20'), -20);
  assert.equal(parseDay('2026-11-20', 'dmy'), '2026-11-20');
  assert.equal(parseDay('20/11/2026', 'dmy'), '2026-11-20');
  assert.equal(parseDay('11/20/2026', 'mdy'), '2026-11-20');
  assert.equal(parseDay('31/02/2026', 'dmy'), null);

  const byReference = await invoice({ total: 250, contactId: 3 });
  await recordPayment({ invoiceId: byReference.id, provider: 'manual', amount: 250, method: 'Bank transfer', receivedAt: '2026-11-21' });
  const byAmount = await invoice({ total: 75.5, contactId: 2 });
  await recordPayment({ invoiceId: byAmount.id, provider: 'manual', amount: 75.5, method: 'Bank transfer', receivedAt: '2026-11-23' });
  const unpaid = await invoice({ total: 99, contactId: 2 });
  Object.assign(ids, { byReference: byReference.id, unpaid: unpaid.id, unpaidNumber: unpaid.number });
  const csv = [
    'Date,Description,Reference,Paid in,Paid out',
    '20/11/2026,STRIPE PAYMENTS UK,STRIPE,113.06,',
    `21/11/2026,Kestrel Digital,${byReference.number},250.00,`,
    '22/11/2026,Harbourline,Thanks,75.50,',
    '23/11/2026,Office rent (sample),,,"1,200.00"',
    `24/11/2026,Unknown sender,Payment ${unpaid.number},99.00,`,
    'soon,Broken row,,1.00,',
  ].join('\n');
  const result = await call<ImportResult>('POST', 'revenue/reconciliation/bank', { csv, currency: 'GBP', dateFormat: 'dmy', label: 'November statement (sample)' });
  assert.deepEqual([result.rows, result.inserted, result.matched], [5, 5, 3]);
  assert.deepEqual(result.issues, [{ row: 7, message: '“soon” is not a date.' }]);
  const bank = await lines('source=bank_csv');
  const find = (text: string) => bank.find(line => line.description.startsWith(text))!;
  assert.equal(find('STRIPE').matchMethod, 'payout');
  assert.ok(find('STRIPE').counterpartId);
  assert.equal((await lines('source=stripe')).find(line => line.kind === 'payout')!.status, 'matched', 'the payout is matched from both sides');
  assert.equal(find('Kestrel').matchMethod, 'reference');
  assert.equal(find('Kestrel').invoiceId, byReference.id);
  assert.equal(find('Harbourline').matchMethod, 'amount');
  assert.equal(find('Office rent').status, 'unmatched');
  assert.equal(find('Office rent').amount, -1200);
  const unknown = find('Unknown sender');
  assert.equal(unknown.status, 'unmatched');
  assert.equal(unknown.suggestion?.invoiceId, unpaid.id, 'the reference suggests the invoice');
  ids.unknownLine = unknown.id;
  ids.rentLine = find('Office rent').id;

  const again = await call<ImportResult>('POST', 'revenue/reconciliation/bank', { csv, currency: 'GBP', dateFormat: 'dmy' });
  assert.deepEqual([again.inserted, again.duplicates], [0, 5], 'overlapping statements import each row once');
  await assert.rejects(call('POST', 'revenue/reconciliation/bank', { csv: 'When,What\n1,2', currency: 'GBP' }), /needs a date column and an amount column/);
});

test('REV-12 the unmatched queue supports manual match (recording the payment), unmatch and set aside, all audited', async () => {
  const candidates = await call<MatchCandidates>('GET', `revenue/reconciliation/lines/${ids.unknownLine}/candidates`);
  assert.equal(candidates.invoices[0].id, ids.unpaid);
  assert.equal(candidates.invoices[0].reason, 'Named in the reference');

  const matched = await call<StatementLine>('POST', `revenue/reconciliation/lines/${ids.unknownLine}/match`, { invoiceId: ids.unpaid, recordPayment: true });
  assert.equal(matched.status, 'matched');
  assert.equal(matched.matchMethod, 'manual');
  assert.ok(matched.paymentId);
  const paid = await call<Invoice>('GET', `revenue/invoices/${ids.unpaid}`);
  assert.equal(paid.status, 'paid', 'recording the line as the payment settles the invoice');
  await assert.rejects(call('POST', `revenue/reconciliation/lines/${ids.unknownLine}/match`, { invoiceId: ids.unpaid }), /already matched/);

  const unmatched = await call<StatementLine>('POST', `revenue/reconciliation/lines/${ids.unknownLine}/unmatch`);
  assert.equal(unmatched.status, 'unmatched');
  assert.equal((await call<Invoice>('GET', `revenue/invoices/${ids.unpaid}`)).payments.length, 1, 'the recorded payment stays on the invoice');
  const relinked = await call<StatementLine>('POST', `revenue/reconciliation/lines/${ids.unknownLine}/match`, { paymentId: matched.paymentId });
  assert.equal(relinked.paymentId, matched.paymentId);
  const bankLines = await lines('source=bank_csv&status=matched');
  const other = bankLines.find(line => line.description.startsWith('Kestrel'))!;
  await call('POST', `revenue/reconciliation/lines/${other.id}/unmatch`);
  await assert.rejects(call('POST', `revenue/reconciliation/lines/${other.id}/match`, { paymentId: matched.paymentId }), /already matched to another statement line/);

  const ignored = await call<StatementLine>('POST', `revenue/reconciliation/lines/${ids.rentLine}/ignore`, { reason: 'Office rent, not revenue' });
  assert.equal(ignored.status, 'ignored');
  const audits = await db.query<{ action: string }>(`SELECT action FROM audit_log WHERE entity_type = 'statement_line' ORDER BY id`);
  assert.deepEqual(audits.rows.map(row => row.action), ['match', 'unmatch', 'match', 'unmatch', 'ignore']);
  const queue = await call<Reconciliation>('GET', 'revenue/reconciliation', undefined, 'status=unmatched');
  assert.ok(queue.items.every(line => line.status === 'unmatched'));
  assert.ok(queue.counts.unmatched >= 2 && queue.counts.ignored >= 2);
});

test('REV-13 aged receivables bucket open balances by days past due, drill down to invoices and export CSV', async () => {
  const today = day(0);
  const made = await Promise.all([
    invoice({ total: 100, currency: 'USD', dueDate: day(10) }), invoice({ total: 200, currency: 'USD', dueDate: day(-10) }),
    invoice({ total: 300, currency: 'USD', dueDate: day(-45) }), invoice({ total: 400, currency: 'USD', dueDate: day(-75) }),
    invoice({ total: 500, currency: 'USD', dueDate: day(-150) }), invoice({ total: 60, currency: 'USD', dueDate: null }),
  ]);
  const partly = await invoice({ total: 1000, currency: 'USD', dueDate: day(-5) });
  await recordPayment({ invoiceId: partly.id, provider: 'manual', amount: 400 });
  const settled = await invoice({ total: 700, currency: 'USD', dueDate: day(-40) });
  await recordPayment({ invoiceId: settled.id, provider: 'manual', amount: 700 });

  const report = await call<AgedReceivables>('GET', 'revenue/receivables', undefined, `asOf=${today}`);
  const usd = report.currencies.find(item => item.currency === 'USD')!;
  assert.deepEqual([usd.current, usd['1_30'], usd['31_60'], usd['61_90'], usd['90_plus'], usd.total, usd.count], [160, 800, 300, 400, 500, 2160, 7]);
  const drill = report.invoices.filter(item => item.currency === 'USD' && item.bucket === '1_30').map(item => [item.number, item.daysOverdue, item.balance]);
  assert.deepEqual(drill.sort(), [[made[1].number, 10, 200], [partly.number, 5, 600]].sort());
  assert.ok(!report.invoices.some(item => item.id === settled.id), 'paid invoices are not receivable');

  const csv = await call<string>('GET', 'revenue/receivables/export', undefined, `asOf=${today}&bucket=90_plus`);
  const [header, ...rows] = csv.trim().split(/\r?\n/);
  assert.equal(header, 'Invoice,Client,Email,Issued,Due,DaysOverdue,Bucket,Currency,Total,Paid,Balance');
  assert.ok(rows.some(row => row.startsWith(`${made[4].number},Sample client,,`) && row.includes(',150,90_plus,USD,500,0,500')));
  assert.ok(rows.every(row => row.includes(',90_plus,')));
});

test('REV-14 the daily job marks overdue once, emits invoice.overdue for workflows and sends numbered reminders within consent rules', async () => {
  const sent: { to: string; subject: string }[] = [];
  setMailTransport({ sendMail: async (mail: { to: string; subject: string }) => { sent.push(mail); return { messageId: `<r${sent.length}@test>` }; } } as never);
  try {
    const flow = await flows.createFlow({
      name: 'REV14 overdue follow-up', reentry: 'every_time', triggers: [{ id: 't1', type: 'invoice.overdue', filters: {} }],
      graph: { nodes: [{ id: 'start', type: 'start', position: { x: 0, y: 0 }, config: {} }, { id: 'tag', type: 'add_tag', position: { x: 0, y: 0 }, config: { tags: ['rev14-overdue'] } }],
        edges: [{ id: 'e', source: 'start', target: 'tag', sourceHandle: 'next' }] },
    }, user.id);
    await flows.publishFlow(flow.id, user.id);
    const late = await invoice({ total: 480, dueDate: day(-10), contactId: 1, email: 'claire.bennett@northbridge.example', name: 'Claire Bennett' });
    const suppressed = await invoice({ total: 90, dueDate: day(-3), contactId: 5, email: 'bounce.demo@retired-domain.example', name: 'Alex Turner' });
    const notYet = await invoice({ total: 50, dueDate: day(1), contactId: 1, email: 'claire.bennett@northbridge.example' });

    const first = await runOverdueSweep();
    assert.ok(first.marked >= 2);
    const overdueEvents = await listEvents({ types: ['invoice.overdue'], entityId: late.id });
    assert.equal(overdueEvents.length, 1);
    assert.equal(overdueEvents[0].contactId, 1);
    assert.deepEqual(sent.map(mail => [mail.to, mail.subject]), [['claire.bennett@northbridge.example', `Reminder: invoice ${late.number} is overdue`]],
      'one reminder (the second, 10 days after the due date), and none to the suppressed address');
    const lateNow = await call<Invoice>('GET', `revenue/invoices/${late.id}`);
    assert.ok(lateNow.overdueAt);
    assert.equal(lateNow.remindersSent, 2);
    assert.equal(lateNow.reminderStatus, 'Reminder 2: sent');
    const blocked = await call<Invoice>('GET', `revenue/invoices/${suppressed.id}`);
    assert.equal(blocked.remindersSent, 1);
    assert.match(blocked.reminderStatus, /^Reminder 1: blocked: Not sent: This address is suppressed/);
    assert.equal((await call<Invoice>('GET', `revenue/invoices/${notYet.id}`)).overdueAt, null);
    const keys = await db.query<{ idempotency_key: string }>(`SELECT idempotency_key FROM messages WHERE source = $1`, [`invoice:${late.id}`]);
    assert.deepEqual(keys.rows.map(row => row.idempotency_key), [`invoice.reminder:${late.id}:2`]);

    await runOverdueSweep();
    assert.equal(sent.length, 1, 'running again sends nothing new');
    assert.equal((await listEvents({ types: ['invoice.overdue'], entityId: late.id })).length, 1, 'marked overdue once');
    const tomorrow = day(1);
    assert.equal((await db.query(`SELECT 1 FROM jobs WHERE dedupe_key = $1 AND status = 'pending'`, [`platform:revenue.overdue:${tomorrow}`])).rows.length, 1, 'tomorrow’s run is queued');

    for (let i = 0; i < 20 && await drainPlatformJobs({ maxJobs: 50, budgetMs: 10_000 }); i += 1) { /* drain */ }
    const enrolled = await db.query<{ contact_id: string; trigger_type: string }>('SELECT contact_id, trigger_type FROM journey_enrolments WHERE flow_id = $1', [flow.id]);
    assert.ok(enrolled.rows.some(row => Number(row.contact_id) === 1 && row.trigger_type === 'invoice.overdue'), 'invoice.overdue starts workflows');
  } finally {
    setMailTransport(undefined);
  }
});
