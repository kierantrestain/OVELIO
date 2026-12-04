import assert from 'node:assert/strict';
import { after, test } from 'node:test';

process.env.OVELIO_DEV_PREVIEW = 'true';
delete process.env.DATABASE_URL;

const { db } = await import('../../src/server/db');
const { crmModule } = await import('../../src/server/crm/module');
const { searchContacts } = await import('../../src/server/directory');
const { emitEvent, listEvents } = await import('../../src/server/events');
const { drainPlatformJobs } = await import('../../src/server/platform/jobs');
type Lead = import('../../src/contracts/crm').Lead;
type LeadPage = import('../../src/contracts/crm').LeadPage;
type LeadConversion = import('../../src/contracts/crm').LeadConversion;
type MyWork = import('../../src/contracts/crm').MyWork;
type CrmTask = import('../../src/contracts/crm').CrmTask;

after(async () => { await db.close(); });

const DEV = { id: '00000000-0000-4000-8000-000000000001', email: 'dev@ovelio.test', name: 'Developer Test', role: 'admin' as const };
const MAYA = { id: '00000000-0000-4000-8000-000000000002', email: 'maya@ovelio.test', name: 'Maya Chen', role: 'marketer' as const };
type Caller = typeof DEV | typeof MAYA;

async function call<T>(method: string, path: string, body?: unknown, query = '', user: Caller = DEV): Promise<{ status: number; body: T }> {
  const entry = crmModule.endpoints.find(item => item.method === method && item.path.test(path));
  assert.ok(entry, `${method} ${path} is routed`);
  const match = entry.path.exec(path)!;
  const request = new Request('http://localhost/api/console/' + path + (query ? '?' + query : ''), {
    method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  try {
    const result = await entry.handler({ request, user, params: match.slice(1), query: new URL(request.url).searchParams });
    if (result instanceof Response) return { status: result.status, body: (result.status === 204 ? undefined : await result.json()) as T };
    return { status: 200, body: result as T };
  } catch (error) {
    const status = (error as { status?: number }).status ?? 500;
    return { status, body: { error: (error as Error).message } as T };
  }
}

const roleOf = (method: string, path: string) => crmModule.endpoints.find(item => item.method === method && item.path.test(path))?.role;

test('O3B-01 lead and My Work endpoints: analysts read My Work only; every lead write needs marketer', () => {
  assert.equal(roleOf('GET', 'crm/my-work'), 'analyst');
  for (const [method, path] of [['GET', 'crm/leads'], ['POST', 'crm/leads'], ['PATCH', 'crm/leads/1'], ['POST', 'crm/leads/1/convert'], ['POST', 'crm/leads/bulk']]) {
    assert.equal(roleOf(method, path), 'marketer', `${method} ${path}`);
  }
});

test('O3B-02 form submissions become leads once, with their form as the source', async () => {
  const [hannah] = await searchContacts('hannah');
  await emitEvent({ type: 'form.submitted', contactId: hannah.id, entityType: 'form', entityId: 'o3b-form', properties: { formName: 'O3B pricing form' }, utm: { source: 'newsletter' } });
  await emitEvent({ type: 'form.submitted', contactId: hannah.id, entityType: 'form', entityId: 'o3b-form-2', properties: { formName: 'Second form' } });
  await drainPlatformJobs();
  const lead = (await call<Lead>('GET', `crm/leads/${hannah.id}`)).body;
  assert.equal(lead.contactId, hannah.id);
  assert.equal(lead.source, 'form');
  const rows = await db.query('SELECT count(*)::int AS n FROM lead_qualifications WHERE contact_id = $1', [hannah.id]);
  assert.equal((rows.rows[0] as { n: number }).n, 1);
  assert.ok(lead.scoreFactors.some(factor => /form submission/.test(factor.label)), 'recorded submissions show as score factors');
});

test('O3B-03 disqualifying needs a reason; other statuses clear it and emit lead.status_changed', async () => {
  const [sam] = await searchContacts('sam');
  assert.equal((await call('POST', 'crm/leads', { contactIds: [sam.id] })).status, 201);
  const refused = await call<{ error: string }>('PATCH', `crm/leads/${sam.id}`, { status: 'disqualified' });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /reason/);
  const out = await call<Lead>('PATCH', `crm/leads/${sam.id}`, { status: 'disqualified', disqualifyReason: 'No budget this year' });
  assert.equal(out.body.status, 'disqualified');
  assert.equal(out.body.disqualifyReason, 'No budget this year');
  const back = await call<Lead>('PATCH', `crm/leads/${sam.id}`, { status: 'working', nextAction: 'Call back in January', nextActionAt: new Date(Date.now() - 3_600_000).toISOString() });
  assert.equal(back.body.disqualifyReason, '');
  assert.equal(back.body.nextActionOverdue, true);
  const events = await listEvents({ contactId: sam.id, types: ['lead.status_changed'], limit: 10 });
  assert.ok(events.length >= 2);
  const bulkRefused = await call('POST', 'crm/leads/bulk', { contactIds: [sam.id], status: 'disqualified' });
  assert.equal(bulkRefused.status, 400);
});

test('O3B-04 converting a lead is idempotent: a second call or a double click links the same deal', async () => {
  const [wen] = await searchContacts('wen');
  await call('POST', 'crm/leads', { contactIds: [wen.id] });
  const [first, second] = await Promise.all([
    call<LeadConversion>('POST', `crm/leads/${wen.id}/convert`, { name: 'O3B conversion', amount: 2500 }),
    call<LeadConversion>('POST', `crm/leads/${wen.id}/convert`, { name: 'O3B conversion', amount: 2500 }),
  ]);
  const ok = [first, second].filter(result => result.status < 300);
  assert.ok(ok.length >= 1);
  const again = await call<LeadConversion>('POST', `crm/leads/${wen.id}/convert`, {});
  assert.equal(again.status, 200);
  assert.equal(again.body.created, false);
  for (const result of ok) assert.equal(result.body.deal.id, again.body.deal.id);
  const deals = await db.query(`SELECT count(*)::int AS n FROM deals WHERE contact_id = $1 AND name = 'O3B conversion'`, [wen.id]);
  assert.equal((deals.rows[0] as { n: number }).n, 1, 'exactly one deal');
  const lead = (await call<Lead>('GET', `crm/leads/${wen.id}`)).body;
  assert.equal(lead.status, 'qualified');
  assert.equal(lead.dealId, again.body.deal.id);
  assert.equal(again.body.deal.contactId, wen.id);
});

test('O3B-05 a lead whose contact already has an open deal is linked to it, not duplicated', async () => {
  const [claire] = await searchContacts('claire');
  const open = await db.query<{ id: string }>(`SELECT id FROM deals WHERE contact_id = $1 AND status = 'open' AND archived_at IS NULL ORDER BY created_at DESC LIMIT 1`, [claire.id]);
  assert.ok(open.rows[0], 'the sample data gives Claire an open deal');
  await call('POST', 'crm/leads', { contactIds: [claire.id] });
  const before = await db.query('SELECT count(*)::int AS n FROM deals WHERE contact_id = $1', [claire.id]);
  const result = await call<LeadConversion>('POST', `crm/leads/${claire.id}/convert`, {});
  assert.equal(result.body.created, false);
  assert.equal(result.body.deal.id, open.rows[0].id);
  const afterCount = await db.query('SELECT count(*)::int AS n FROM deals WHERE contact_id = $1', [claire.id]);
  assert.deepEqual(afterCount.rows, before.rows);
});

test('O3B-06 My Work shows only the viewer\'s own deals, tasks and leads', async () => {
  const mine = await call<CrmTask>('POST', 'sales/tasks', { title: 'O3B mine overdue', dueAt: new Date(Date.now() - 2 * 3_600_000).toISOString(), assigneeId: DEV.id });
  const theirs = await call<CrmTask>('POST', 'sales/tasks', { title: 'O3B Maya today', dueAt: new Date(Date.now() + 60_000).toISOString(), assigneeId: MAYA.id });
  assert.equal(mine.status, 201);
  const dev = (await call<MyWork>('GET', 'crm/my-work', undefined, '', DEV)).body;
  const maya = (await call<MyWork>('GET', 'crm/my-work', undefined, '', MAYA)).body;
  assert.ok(dev.priorities.some(task => task.id === mine.body.id));
  assert.ok(!dev.priorities.some(task => task.id === theirs.body.id), 'another user\'s task is not on my list');
  assert.ok(maya.priorities.every(task => task.assigneeId === MAYA.id));
  const devDeals = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM deals WHERE owner_id = $1 AND status = 'open' AND archived_at IS NULL`, [DEV.id]);
  assert.equal(dev.kpis.openDeals, devDeals.rows[0].n);
  assert.ok(dev.atRiskDeals.every(deal => deal.ownerId === DEV.id && deal.health === 'at_risk'));
  assert.ok(dev.leads.every(lead => lead.ownerId === DEV.id && (lead.status === 'new' || lead.status === 'working')));
  assert.ok(dev.kpis.weightedPipeline <= dev.kpis.openPipeline);
  assert.ok(dev.kpis.tasksOverdue >= 1);
});

test('O3B-07 rescheduling and completing a task is durable, and completing twice is harmless', async () => {
  const created = (await call<CrmTask>('POST', 'sales/tasks', { title: 'O3B reschedule', dueAt: new Date(Date.now() - 86_400_000).toISOString() })).body;
  assert.equal(created.overdue, true);
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
  const moved = (await call<CrmTask>('PATCH', `sales/tasks/${created.id}`, { dueAt: tomorrow })).body;
  assert.equal(moved.overdue, false);
  assert.equal(new Date(moved.dueAt!).toISOString(), tomorrow);
  const done = await call<CrmTask>('POST', `sales/tasks/${created.id}/complete`);
  const twice = await call<CrmTask>('POST', `sales/tasks/${created.id}/complete`);
  assert.equal(done.body.status, 'done');
  assert.equal(twice.body.completedAt, done.body.completedAt, 'the first completion time is kept');
  const events = await listEvents({ types: ['task.completed'], limit: 500 });
  assert.equal(events.filter(event => event.entityId === created.id).length, 1);
});

test('O3B-08 leads list filters by status and owner and counts every status', async () => {
  const page = (await call<LeadPage>('GET', 'crm/leads', undefined, 'status=open')).body;
  assert.ok(page.items.every(lead => lead.status === 'new' || lead.status === 'working'));
  assert.equal(page.counts.all, page.counts.new + page.counts.working + page.counts.qualified + page.counts.disqualified);
  const none = (await call<LeadPage>('GET', 'crm/leads', undefined, 'ownerId=none')).body;
  assert.ok(none.items.every(lead => lead.ownerId === null));
  const [first] = none.items;
  if (first) {
    await call('POST', 'crm/leads/bulk', { contactIds: [first.contactId], ownerId: MAYA.id });
    const mine = (await call<LeadPage>('GET', 'crm/leads', undefined, 'ownerId=me', MAYA)).body;
    assert.ok(mine.items.some(lead => lead.contactId === first.contactId));
  }
});
