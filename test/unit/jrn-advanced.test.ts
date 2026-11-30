import assert from 'node:assert/strict';
import { after, test } from 'node:test';

process.env.OVELIO_DEV_PREVIEW = 'true';
delete process.env.DATABASE_URL;
delete process.env.OVELIO_WEBHOOK_ALLOW_PRIVATE;

const { db } = await import('../../src/server/db');
const { emitEvent, listEvents } = await import('../../src/server/events');
const { drainPlatformJobs } = await import('../../src/server/platform/jobs');
const { getContact, tagContact } = await import('../../src/server/directory');
const { setMailTransport } = await import('../../src/server/mailer');
const engine = await import('../../src/server/journeys/engine');
const { runSchedule } = await import('../../src/server/journeys/schedules');
const flows = await import('../../src/server/journeys/flows');
const contract = await import('../../src/contracts/journeys');
type FlowGraph = import('../../src/contracts/journeys').FlowGraph;
type FlowNode = import('../../src/contracts/journeys').FlowNode;
type FlowHandle = import('../../src/contracts/journeys').FlowHandle;
type FlowTrigger = import('../../src/contracts/journeys').FlowTrigger;

after(async () => { await db.close(); });

const ADMIN = '00000000-0000-4000-8000-000000000001';
const actor = { id: ADMIN, name: 'Developer Test' };

async function drainAll() {
  let total = 0;
  for (let i = 0; i < 40; i += 1) {
    const ran = await drainPlatformJobs({ maxJobs: 50, budgetMs: 10_000 });
    total += ran;
    if (!ran) break;
  }
  return total;
}
async function fastForward() {
  await db.query(`UPDATE jobs SET run_at = now() - interval '1 second' WHERE kind = 'platform' AND status = 'pending'`);
}
const node = (id: string, type: FlowNode['type'], config: Record<string, unknown> = {}): FlowNode => ({ id, type, position: { x: 0, y: 0 }, config });
function graphOf(nodes: FlowNode[], links: [string, string, FlowHandle?][]): FlowGraph {
  return { nodes: [node('start', 'start'), ...nodes], edges: links.map(([source, target, sourceHandle = 'next']) => ({ id: `${source}-${target}-${sourceHandle}`, source, target, sourceHandle })) };
}
async function published(name: string, graph: FlowGraph, extra: { triggers?: FlowTrigger[]; reentry?: 'once' | 'every_time' } = {}) {
  const flow = await flows.createFlow({ name, graph, reentry: extra.reentry ?? 'every_time', triggers: extra.triggers ?? [] }, ADMIN);
  await flows.publishFlow(flow.id, ADMIN);
  return flow;
}
async function enrolmentsOf(flowId: string) {
  return (await db.query<{ id: string; status: string; contact_id: string; error: string; version: number; depth: number; parent_enrolment_id: string | null; quota_day: string | null }>(
    'SELECT *, quota_day::text AS quota_day FROM journey_enrolments WHERE flow_id = $1 ORDER BY enrolled_at, contact_id', [flowId])).rows;
}
async function logsOf(enrolmentId: string) {
  return (await db.query<{ node_id: string; node_type: string; status: string; detail: string; action: string }>('SELECT * FROM journey_step_logs WHERE enrolment_id = $1 ORDER BY id', [enrolmentId])).rows;
}
const tagsOf = async (id: number) => (await getContact(id))!.tags;

test('JRN-15 a wait for event resumes on the matching event through the event router, else takes the timeout path once', async () => {
  const flow = await published('JRN15 wait for form', graphOf([
    node('wait', 'wait_for_event', { eventType: 'form.submitted', filters: { formId: 'form-jrn15' }, amount: 2, unit: 'days' }),
    node('yes', 'add_tag', { tags: ['jrn15-matched'] }), node('late', 'add_tag', { tags: ['jrn15-timeout'] }),
  ], [['start', 'wait'], ['wait', 'yes', 'matched'], ['wait', 'late', 'timeout']]));
  await flows.enrolContacts(flow.id, [1, 2], ADMIN);
  await drainAll();
  let [first, second] = await enrolmentsOf(flow.id);
  assert.equal(first.status, 'waiting');
  assert.equal((await db.query('SELECT 1 FROM journey_event_waits WHERE enrolment_id = ANY($1::uuid[])', [[first.id, second.id]])).rows.length, 2);
  const timeouts = await db.query(`SELECT 1 FROM jobs WHERE dedupe_key LIKE 'platform:journeys.wait_timeout:%' AND status = 'pending'`);
  assert.equal(timeouts.rows.length, 2, 'each wait schedules its timeout; nothing polls');

  await emitEvent({ type: 'form.submitted', contactId: 1, entityType: 'form', entityId: 'another-form', idempotencyKey: 'jrn15-other' });
  await drainAll();
  assert.equal((await enrolmentsOf(flow.id))[0].status, 'waiting', 'a different form does not match the filter');

  await emitEvent({ type: 'form.submitted', contactId: 1, entityType: 'form', entityId: 'form-jrn15', idempotencyKey: 'jrn15-match' });
  await drainAll();
  [first, second] = await enrolmentsOf(flow.id);
  assert.equal(first.status, 'completed');
  assert.ok((await tagsOf(1)).includes('jrn15-matched'));
  assert.ok(!(await tagsOf(1)).includes('jrn15-timeout'));
  const firstLogs = await logsOf(first.id);
  assert.ok(firstLogs.some(log => log.node_id === 'wait' && /^Happened/.test(log.detail)), 'the run log says what happened');
  assert.equal(second.status, 'waiting');

  await fastForward();
  await drainAll();
  [first, second] = await enrolmentsOf(flow.id);
  assert.equal(second.status, 'completed');
  assert.ok((await tagsOf(2)).includes('jrn15-timeout'));
  assert.ok((await logsOf(second.id)).some(log => /^Timed out/.test(log.detail)));
  assert.equal((await logsOf(first.id)).filter(log => log.node_id === 'late').length, 0, 'the cancelled timeout never ran for the matched contact');

  // A late event after the timeout changes nothing.
  await emitEvent({ type: 'form.submitted', contactId: 2, entityType: 'form', entityId: 'form-jrn15', idempotencyKey: 'jrn15-late' });
  await drainAll();
  assert.ok(!(await tagsOf(2)).includes('jrn15-matched'));
  assert.equal(contract.nodeIssues(node('w', 'wait_for_event', { eventType: 'contact.tagged', filters: {}, amount: 0 })).length, 2, 'tag and timeout are required');
});

test('JRN-16 meeting a goal anywhere skips the remaining steps, records one conversion and reports it; condition goals are checked before each step', async () => {
  const graph = graphOf([
    node('pause', 'wait', { mode: 'duration', amount: 3, unit: 'days' }), node('skipme', 'add_tag', { tags: ['jrn16-should-skip'] }),
    node('goal', 'goal', { name: 'Meeting booked', kind: 'event', eventType: 'appointment.booked', filters: {} }),
    node('after', 'add_tag', { tags: ['jrn16-converted'] }),
  ], [['start', 'pause'], ['pause', 'skipme'], ['goal', 'after']]);
  assert.deepEqual(contract.validateFlow(graph, []).filter(issue => issue.level === 'error'), [], 'a goal needs no incoming connection');
  const flow = await published('JRN16 goal', graph);
  await flows.enrolContacts(flow.id, [3], ADMIN);
  await drainAll();
  await emitEvent({ type: 'appointment.booked', contactId: 3, entityType: 'appointment', entityId: 'appt-16', idempotencyKey: 'jrn16-booked' });
  await emitEvent({ type: 'appointment.booked', contactId: 3, entityType: 'appointment', entityId: 'appt-16b', idempotencyKey: 'jrn16-booked-again' });
  await drainAll();
  const [enrolment] = await enrolmentsOf(flow.id);
  assert.equal(enrolment.status, 'completed');
  const tags = await tagsOf(3);
  assert.ok(tags.includes('jrn16-converted'));
  assert.ok(!tags.includes('jrn16-should-skip'), 'the remaining steps were skipped');
  const logs = await logsOf(enrolment.id);
  assert.ok(logs.some(log => log.status === 'skipped' && /Goal “Meeting booked” met/.test(log.detail)));
  assert.equal((await db.query('SELECT 1 FROM journey_goal_conversions WHERE enrolment_id = $1', [enrolment.id])).rows.length, 1);
  assert.equal((await listEvents({ types: ['flow.goal_reached'], entityId: flow.id })).length, 1, 'one conversion event for reporting');
  const detail = await flows.getFlow(flow.id);
  assert.deepEqual(detail.goals.map(goal => [goal.name, goal.conversions]), [['Meeting booked', 1]]);
  await fastForward();
  await drainAll();
  assert.ok(!(await tagsOf(3)).includes('jrn16-should-skip'), 'the stale wait job does nothing');

  const byCondition = await published('JRN16 condition goal', graphOf([
    node('pause', 'wait', { mode: 'duration', amount: 1, unit: 'days' }), node('skipme', 'add_tag', { tags: ['jrn16-cond-skip'] }),
    node('vip', 'goal', { name: 'Became VIP', kind: 'condition', condition: { check: 'tag', operator: 'has', value: 'jrn16-vip' } }),
  ], [['start', 'pause'], ['pause', 'skipme']]));
  await flows.enrolContacts(byCondition.id, [2], ADMIN);
  await drainAll();
  await tagContact(2, ['jrn16-vip']);
  await fastForward();
  await drainAll();
  const [vip] = await enrolmentsOf(byCondition.id);
  assert.equal(vip.status, 'completed', 'a goal without a next step completes the run as converted');
  assert.ok(!(await tagsOf(2)).includes('jrn16-cond-skip'));
  assert.equal((await flows.getFlow(byCondition.id)).goals[0].conversions, 1);
});

test('JRN-17 nested AND/OR condition groups evaluate, validate and describe; single rules still work', async () => {
  const group = { match: 'all', rules: [
    { check: 'tag', operator: 'has', value: 'vip' },
    { match: 'any', rules: [{ check: 'score', operator: 'gte', value: '90' }, { check: 'field', field: 'stageName', operator: 'equals', value: 'Marketing Qualified' }] },
  ] };
  const claire = await getContact(1);
  const hannah = await getContact(3);
  const yes = await engine.evaluateCondition({ group }, { contact: claire, event: null, dealId: null });
  assert.equal(yes.yes, true);
  assert.match(yes.detail, /^Yes: all of 2/);
  const no = await engine.evaluateCondition({ group }, { contact: hannah, event: null, dealId: null });
  assert.equal(no.yes, false);
  assert.equal((await engine.evaluateCondition({ check: 'tag', operator: 'has', value: 'vip' }, { contact: claire, event: null, dealId: null })).yes, true, 'the original single-rule config still works');
  assert.match(contract.describeNode(node('c', 'condition', { group })), /^All of: Has tag “vip” and \(Any of:/);
  assert.deepEqual(contract.nodeIssues(node('c', 'condition', { group: { match: 'any', rules: [] } })), ['Add at least one rule to each group.']);
  const deep = { match: 'all', rules: [{ match: 'all', rules: [{ match: 'all', rules: [{ match: 'all', rules: [{ check: 'consent', operator: 'yes' }] }] }] }] };
  assert.ok(contract.nodeIssues(node('c', 'condition', { group: deep })).some(issue => /at most 3 levels/.test(issue)));

  const flow = await published('JRN17 branch', graphOf([
    node('check', 'condition', { group }), node('hit', 'add_tag', { tags: ['jrn17-yes'] }), node('miss', 'add_tag', { tags: ['jrn17-no'] }),
  ], [['start', 'check'], ['check', 'hit', 'yes'], ['check', 'miss', 'no']]));
  await flows.enrolContacts(flow.id, [1, 3], ADMIN);
  await drainAll();
  assert.ok((await tagsOf(1)).includes('jrn17-yes'));
  assert.ok((await tagsOf(3)).includes('jrn17-no'));
});

test('JRN-18 a sub-workflow step enrols the contact in another workflow, with self, cycle and depth protection', async () => {
  const child = await published('JRN18 child', graphOf([node('tag', 'add_tag', { tags: ['jrn18-child'] })], [['start', 'tag']]));
  const parent = await published('JRN18 parent', graphOf([
    node('run', 'run_flow', { flowId: child.id, flowName: 'JRN18 child' }), node('tag', 'add_tag', { tags: ['jrn18-parent'] }),
  ], [['start', 'run'], ['run', 'tag']]));
  await flows.enrolContacts(parent.id, [1], ADMIN);
  await drainAll();
  const tags = await tagsOf(1);
  assert.ok(tags.includes('jrn18-child') && tags.includes('jrn18-parent'));
  const [parentRun] = await enrolmentsOf(parent.id);
  const [childRun] = await enrolmentsOf(child.id);
  assert.equal(childRun.parent_enrolment_id, parentRun.id);
  assert.equal(childRun.depth, 1);

  const self = await flows.createFlow({ name: 'JRN18 self', graph: graphOf([node('run', 'run_flow', { flowId: '' })], [['start', 'run']]) }, ADMIN);
  await flows.updateFlow(self.id, { graph: graphOf([node('run', 'run_flow', { flowId: self.id, flowName: 'JRN18 self' })], [['start', 'run']]) }, ADMIN);
  await assert.rejects(flows.publishFlow(self.id, ADMIN), /cannot start itself/);

  // A → B → A: the second start of A is refused as a loop, and logged.
  const loopA = await flows.createFlow({ name: 'JRN18 loop A', graph: graphOf([node('run', 'run_flow', { flowId: '' })], [['start', 'run']]) }, ADMIN);
  const loopB = await published('JRN18 loop B', graphOf([node('run', 'run_flow', { flowId: loopA.id, flowName: 'JRN18 loop A' })], [['start', 'run']]));
  await flows.updateFlow(loopA.id, { graph: graphOf([node('run', 'run_flow', { flowId: loopB.id, flowName: 'JRN18 loop B' })], [['start', 'run']]) }, ADMIN);
  await flows.publishFlow(loopA.id, ADMIN);
  await flows.enrolContacts(loopA.id, [2], ADMIN);
  await drainAll();
  const [bRun] = await enrolmentsOf(loopB.id);
  assert.equal((await enrolmentsOf(loopA.id)).length, 1, 'A was not entered a second time');
  assert.ok((await logsOf(bRun.id)).some(log => log.status === 'skipped' && /would loop/.test(log.detail)));

  // Five workflows in a chain: the fourth may not start a fifth level.
  const chain: string[] = [];
  let next = (await published('JRN18 depth 5', graphOf([node('tag', 'add_tag', { tags: ['jrn18-depth5'] })], [['start', 'tag']]))).id;
  chain.unshift(next);
  for (const level of [4, 3, 2, 1]) {
    next = (await published(`JRN18 depth ${level}`, graphOf([node('run', 'run_flow', { flowId: next, flowName: `depth ${level + 1}` })], [['start', 'run']]))).id;
    chain.unshift(next);
  }
  await flows.enrolContacts(chain[0], [3], ADMIN);
  await drainAll();
  const [fourth] = await enrolmentsOf(chain[3]);
  assert.equal(fourth.depth, 3);
  assert.equal(fourth.status, 'failed');
  assert.match(fourth.error, /at most 3 levels deep/);
  assert.equal((await enrolmentsOf(chain[4])).length, 0);
});

test('JRN-19 schedules compute local run times across daylight saving and enrol the tagged audience once per run key', async () => {
  const daily = { frequency: 'daily', time: '09:00', timezone: 'Europe/London', audienceTag: 'newsletter' };
  assert.equal(contract.nextScheduledRun(daily, new Date('2026-11-30T10:00:00Z'))!.at.toISOString(), '2026-12-01T09:00:00.000Z');
  assert.equal(contract.nextScheduledRun(daily, new Date('2026-06-01T07:30:00Z'))!.at.toISOString(), '2026-06-01T08:00:00.000Z', 'BST is UTC+1');
  const weekly = contract.nextScheduledRun({ ...daily, frequency: 'weekly', weekday: '1' }, new Date('2026-12-01T10:00:00Z'))!;
  assert.equal(weekly.key, '2026-12-07T09:00', 'next Monday');
  assert.equal(contract.nextScheduledRun({ ...daily, timezone: 'Mars/Base' }, new Date()), null);
  assert.ok(contract.validateFlow(graphOf([node('t', 'add_tag', { tags: ['x'] })], [['start', 't']]), [{ id: 's', type: 'schedule', filters: { frequency: 'daily', time: '9am', timezone: 'UTC' } }])
    .some(issue => issue.triggerId === 's' && /HH:MM/.test(issue.message)));

  const trigger: FlowTrigger = { id: 'sched', type: 'schedule', filters: { frequency: 'daily', time: '09:00', timezone: 'UTC', audienceTag: 'newsletter' } };
  const flow = await published('JRN19 daily newsletter', graphOf([node('tag', 'add_tag', { tags: ['jrn19-ran'] })], [['start', 'tag']]), { triggers: [trigger] });
  const queued = await db.query<{ payload: { data: { runKey: string; version: number } } }>(`SELECT payload FROM jobs WHERE dedupe_key LIKE $1 AND status = 'pending'`, [`platform:journeys.schedule:${flow.id}:%`]);
  assert.equal(queued.rows.length, 1, 'publishing queues the next run');
  const data = { flowId: flow.id, triggerId: 'sched', runKey: queued.rows[0].payload.data.runKey, version: 1 };
  await fastForward();
  await drainAll();
  const runs = await enrolmentsOf(flow.id);
  assert.deepEqual(runs.map(run => Number(run.contact_id)).sort(), [1, 2, 3], 'everyone tagged newsletter, nobody else');
  await runSchedule(data);
  assert.equal((await enrolmentsOf(flow.id)).length, 3, 'the same run key never enrols twice');
  const [record] = (await db.query<{ enrolled: number; matched: number; finished_at: Date | null }>('SELECT * FROM journey_schedule_runs WHERE flow_id = $1', [flow.id])).rows;
  assert.equal(record.enrolled, 3);
  assert.ok(record.finished_at);
  const nextRun = await db.query<{ payload: { data: { runKey: string } } }>(`SELECT payload FROM jobs WHERE dedupe_key LIKE $1 AND status = 'pending'`, [`platform:journeys.schedule:${flow.id}:%`]);
  assert.equal(nextRun.rows.length, 1);
  assert.notEqual(nextRun.rows[0].payload.data.runKey, data.runKey, 'the following run is queued');
  const detail = await flows.getFlow(flow.id);
  assert.equal(detail.schedules[0].lastRun?.enrolled, 3);
  assert.ok(detail.schedules[0].nextRunAt);
});

test('JRN-20 a daily enrolment limit defers extra contacts to the next free day or skips them with a logged reason', async () => {
  const graph = graphOf([node('tag', 'add_tag', { tags: ['jrn20'] })], [['start', 'tag']]);
  const flow = await flows.createFlow({ name: 'JRN20 capped', graph, reentry: 'once' }, ADMIN);
  await flows.updateFlow(flow.id, { dailyEnrolmentCap: 1, capAction: 'wait' }, ADMIN);
  await flows.publishFlow(flow.id, ADMIN);
  const result = await flows.enrolContacts(flow.id, [1, 2], ADMIN);
  assert.equal(result.enrolled, 2);
  const [today, deferred] = await enrolmentsOf(flow.id);
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  assert.equal(deferred.status, 'waiting');
  assert.equal(deferred.quota_day, tomorrow);
  assert.match((await logsOf(deferred.id))[0].detail, new RegExp(`daily limit of 1 enrolments was reached, so the first step runs on ${tomorrow}`));
  assert.equal(today.status, 'active');

  await flows.updateFlow(flow.id, { capAction: 'skip' }, ADMIN);
  const skipped = await flows.enrolContacts(flow.id, [3], ADMIN);
  assert.equal(skipped.enrolled, 0);
  assert.match(skipped.skipped[0].reason, /daily limit of 1 enrolment was reached/);
  const turnedAway = (await enrolmentsOf(flow.id)).find(row => Number(row.contact_id) === 3)!;
  assert.equal(turnedAway.status, 'exited', 'kept in the run history, never dropped silently');
  assert.equal((await logsOf(turnedAway.id))[0].status, 'skipped');

  await flows.updateFlow(flow.id, { dailyEnrolmentCap: null }, ADMIN);
  assert.equal((await flows.enrolContacts(flow.id, [3], ADMIN)).enrolled, 1, 'a contact turned away by the limit can still enter a once-only workflow');
});

test('JRN-21 a per-contact daily limit on workflow emails holds or skips extra sends with the reason', async () => {
  const sent: string[] = [];
  setMailTransport({ sendMail: async (mail: { subject: string }) => { sent.push(mail.subject); return { messageId: `<${sent.length}@test>` }; } } as never);
  try {
    const designs = await Promise.all(['First', 'Second'].map(async name => (await db.query<{ id: string }>(
      `INSERT INTO designs (kind, name, subject, html, status) VALUES ('email', $1, $1, '<p>Hello</p>', 'ready') RETURNING id`, [`JRN21 ${name}`])).rows[0].id));
    const graph = graphOf([node('one', 'send_email', { designId: designs[0], designName: 'First' }), node('two', 'send_email', { designId: designs[1], designName: 'Second' })],
      [['start', 'one'], ['one', 'two']]);
    await engine.saveAutomationSettings({ maxFlowEmailsPerContactPerDay: 1, emailCapAction: 'wait' }, ADMIN);
    const holding = await published('JRN21 hold', graph);
    await flows.enrolContacts(holding.id, [1], ADMIN);
    await drainAll();
    assert.deepEqual(sent, ['JRN21 First']);
    const [held] = await enrolmentsOf(holding.id);
    assert.equal(held.status, 'waiting');
    assert.ok((await logsOf(held.id)).some(log => log.node_id === 'two' && log.status === 'waiting' && /Held: the contact has already had 1 workflow email today \(limit 1/.test(log.detail)));
    const retry = await db.query<{ run_at: Date }>(`SELECT run_at FROM jobs WHERE dedupe_key LIKE $1 AND status = 'pending'`, [`platform:journeys.step:${held.id}:%`]);
    assert.equal(new Date(retry.rows[0].run_at).toISOString().slice(11), '00:00:00.000Z', 'tries again at the start of the next UTC day');

    await engine.saveAutomationSettings({ maxFlowEmailsPerContactPerDay: 1, emailCapAction: 'skip' }, ADMIN);
    const skipping = await published('JRN21 skip', graph);
    await flows.enrolContacts(skipping.id, [2], ADMIN);
    await drainAll();
    const [done] = await enrolmentsOf(skipping.id);
    assert.equal(done.status, 'completed');
    assert.ok((await logsOf(done.id)).some(log => log.node_id === 'two' && log.status === 'skipped' && /^Skipped: the contact has already had 1 workflow email/.test(log.detail)));
    assert.deepEqual(sent, ['JRN21 First', 'JRN21 First']);
  } finally {
    setMailTransport(undefined);
    await engine.saveAutomationSettings({ maxFlowEmailsPerContactPerDay: null, emailCapAction: 'wait' }, ADMIN);
  }
});

async function failingFlow(name: string) {
  const graph = graphOf([node('hook', 'webhook', { url: 'http://127.0.0.1:9/hook', secret: 'jrn-replay-secret-000001' }), node('done', 'add_tag', { tags: [`${name}-done`] })],
    [['start', 'hook'], ['hook', 'done']]);
  const flow = await published(name, graph);
  return { flow, graph };
}

test('JRN-22 a failed run replays from its failed step on the fixed live version, logged and audited', async () => {
  const { flow, graph } = await failingFlow('jrn22');
  await flows.enrolContacts(flow.id, [1], ADMIN);
  await drainAll();
  const [failed] = await enrolmentsOf(flow.id);
  assert.equal(failed.status, 'failed');
  assert.match(failed.error, /private or internal network/);
  await assert.rejects(engine.replayEnrolment(failed.id, actor, { version: 'latest' }).then(() => drainAll()).then(async () => {
    const [again] = await enrolmentsOf(flow.id);
    if (again.status === 'failed') throw new Error('failed again on the unfixed version');
  }), /failed again/);

  // The fix: the failing step becomes a tag step in version 2 (same step id).
  await flows.updateFlow(flow.id, { graph: { ...graph, nodes: graph.nodes.map(item => item.id === 'hook' ? node('hook', 'add_tag', { tags: ['jrn22-fixed'] }) : item) } }, ADMIN);
  await flows.publishFlow(flow.id, ADMIN);
  await engine.replayEnrolment(failed.id, actor, { version: 'latest' });
  await drainAll();
  const [replayed] = await enrolmentsOf(flow.id);
  assert.equal(replayed.status, 'completed');
  assert.equal(replayed.version, 2, 'moved to the fixed version');
  assert.ok((await tagsOf(1)).includes('jrn22-fixed'));
  const logs = await logsOf(failed.id);
  assert.ok(logs.some(log => log.node_type === 'replay' && /Replayed from “Add tag: Add jrn22-fixed” by Developer Test on version 2 \(entered on version 1\)/.test(log.detail)));
  const audits = await db.query<{ summary: string }>(`SELECT summary FROM audit_log WHERE action = 'replay' AND entity_id = $1`, [failed.id]);
  assert.equal(audits.rows.length, 2, 'each replay is audited');
  await assert.rejects(engine.replayEnrolment(failed.id, actor), /Only failed runs/);
  assert.equal((await flows.getFlow(flow.id)).nodeStats.hook.ok, 1, 'replay rows do not count as step results');
});

test('JRN-23 bulk replay replays every failed run of a workflow and reports the ones it could not', async () => {
  const { flow, graph } = await failingFlow('jrn23');
  await flows.enrolContacts(flow.id, [2, 3], ADMIN);
  await drainAll();
  assert.deepEqual((await enrolmentsOf(flow.id)).map(row => row.status), ['failed', 'failed']);
  await flows.updateFlow(flow.id, { graph: { ...graph, nodes: graph.nodes.filter(item => item.id !== 'hook'), edges: [{ id: 's-d', source: 'start', target: 'done', sourceHandle: 'next' }] } }, ADMIN);
  await flows.publishFlow(flow.id, ADMIN);
  const notInLive = await engine.replayFailed(flow.id, actor, 'latest');
  assert.equal(notInLive.replayed, 0);
  assert.match(notInLive.skipped[0].reason, /not in the live version 2/);

  const result = await engine.replayFailed(flow.id, actor, 'original');
  assert.deepEqual(result, { replayed: 2, skipped: [] });
  assert.deepEqual((await enrolmentsOf(flow.id)).map(row => row.status), ['active', 'active']);
  const batch = await db.query<{ summary: string }>(`SELECT summary FROM audit_log WHERE action = 'replay' AND entity_type = 'flow' AND entity_id = $1 ORDER BY id`, [flow.id]);
  assert.match(batch.rows.at(-1)!.summary, /replayed 2 failed runs on the original version/);
});

test('JRN-24 the recipe library covers the core journeys with the new steps, and every recipe opens as a valid draft', async () => {
  const categories = new Set(contract.flowTemplates.map(template => template.category));
  for (const needed of ['Lead nurturing', 'Lead qualification', 'Sales', 'Onboarding', 'Renewals', 'Re-engagement']) assert.ok(categories.has(needed), needed);
  const byKey = new Map(contract.flowTemplates.map(template => [template.key, template]));
  assert.ok(byKey.has('abandoned-enquiry'));
  const types = new Set(contract.flowTemplates.flatMap(template => template.graph.nodes.map(item => item.type)));
  for (const type of ['wait_for_event', 'goal', 'run_flow'] as const) assert.ok(types.has(type), `${type} used by a recipe`);
  assert.ok(contract.flowTemplates.some(template => template.graph.nodes.some(item => item.type === 'condition' && contract.isConditionGroup(item.config.group))));
  for (const template of contract.flowTemplates) {
    const structural = contract.validateFlow(template.graph, template.triggers).filter(issue => issue.level === 'error' && !/^Choose|^Enter|^Add a signing/.test(issue.message));
    assert.deepEqual(structural, [], template.key);
  }
  const renewals = await flows.createFlow({ templateKey: 'renewals' }, ADMIN);
  assert.equal(contract.describeTrigger(renewals.triggers[0]), 'Every Monday at 09:00 (Europe/London) · tagged “renewal-due”');
  const overdue = byKey.get('overdue-invoice')!;
  assert.equal(overdue.triggers[0].type, 'invoice.overdue');
});
