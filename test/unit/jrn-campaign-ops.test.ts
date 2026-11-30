import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import type { Transporter } from 'nodemailer';

process.env.OVELIO_DEV_PREVIEW = 'true';
delete process.env.DATABASE_URL;

const { db } = await import('../../src/server/db');
const { emitEvent, listEvents } = await import('../../src/server/events');
const { drainPlatformJobs, runPlatformJob } = await import('../../src/server/platform/jobs');
const { upsertContact } = await import('../../src/server/directory');
const { sendDesign, setMailTransport, unsubscribe } = await import('../../src/server/mailer');
const { handlePlatformEvent } = await import('../../src/server/journeys/engine');
const flows = await import('../../src/server/journeys/flows');
const campaigns = await import('../../src/server/journeys/campaigns');
const ops = await import('../../src/server/journeys/campaign-ops');
const { campaignEndpoints } = await import('../../src/server/journeys/campaign-routes');
const { createForm } = await import('../../src/server/sites/forms');
const { createPage } = await import('../../src/server/sites/pages');
type FlowNode = import('../../src/contracts/journeys').FlowNode;
type FlowGraph = import('../../src/contracts/journeys').FlowGraph;

after(async () => { setMailTransport(undefined); await db.close(); });

const ADMIN = { id: '00000000-0000-4000-8000-000000000001', role: 'admin' as const };
const MAYA = { id: '00000000-0000-4000-8000-000000000002', role: 'marketer' as const };
const ADMIN_USER = { ...ADMIN, email: 'dev@ovelio.test', name: 'Developer' };

async function drainAll() {
  for (let i = 0; i < 40; i += 1) if (!await drainPlatformJobs({ maxJobs: 50, budgetMs: 10_000 })) break;
}
const node = (id: string, type: FlowNode['type'], config: Record<string, unknown> = {}): FlowNode => ({ id, type, position: { x: 0, y: 0 }, config });
const graphOf = (nodes: FlowNode[], links: [string, string][]): FlowGraph => ({
  nodes: [node('start', 'start'), ...nodes], edges: links.map(([source, target]) => ({ id: `${source}-${target}`, source, target, sourceHandle: 'next' as const })),
});
async function design(name: string) {
  return (await db.query<{ id: string }>(`INSERT INTO designs (kind, name, subject, html, status) VALUES ('email', $1, 'Hello {{contact.first_name}}', '<p>Hi {{contact.first_name}}</p>', 'ready') RETURNING id`, [name])).rows[0].id;
}
async function auditActions(id: string) {
  return (await db.query<{ action: string; summary: string }>(`SELECT action, summary FROM audit_log WHERE entity_type = 'campaign' AND entity_id = $1 ORDER BY id`, [id])).rows;
}
const approved = async (name: string, extra: Partial<import('../../src/contracts/journeys').CampaignInput> = {}) => {
  const campaign = await campaigns.createCampaign({ name, currency: 'GBP', ...extra }, ADMIN.id);
  await campaigns.transitionCampaign(campaign.id, 'submit', MAYA, { note: 'Ready for review' });
  return campaigns.transitionCampaign(campaign.id, 'approve', ADMIN, { comment: 'Looks good' });
};

test('JRN-30 the lifecycle validates every move on the server and records each one in the audit log', async () => {
  const campaign = await campaigns.createCampaign({ name: 'JRN-30 lifecycle', budget: 100 }, ADMIN.id);
  assert.equal(campaign.status, 'draft');
  await assert.rejects(campaigns.transitionCampaign(campaign.id, 'launch', ADMIN), /A draft campaign cannot be launched/);
  await assert.rejects(campaigns.transitionCampaign(campaign.id, 'pause', ADMIN), /cannot be paused/);
  await assert.rejects(campaigns.transitionCampaign(campaign.id, 'approve', ADMIN), /cannot be approved/);
  const path = [['submit', 'in_review'], ['approve', 'approved'], ['launch', 'active'], ['pause', 'paused'], ['resume', 'active'], ['complete', 'completed'], ['archive', 'archived'], ['restore', 'draft']] as const;
  for (const [action, status] of path) assert.equal((await campaigns.transitionCampaign(campaign.id, action, ADMIN)).status, status, action);
  const actions = (await auditActions(campaign.id)).map(row => row.action);
  assert.deepEqual(actions.filter(action => action !== 'create'), path.map(([action]) => action));
  assert.match((await auditActions(campaign.id)).find(row => row.action === 'pause')!.summary, /Active → Paused/);
  // Rows written before the lifecycle say 'planned' and read as drafts.
  await db.query(`UPDATE marketing_campaigns SET status = 'planned' WHERE id = $1`, [campaign.id]);
  assert.equal((await campaigns.getCampaign(campaign.id)).status, 'draft');
  assert.ok((await campaigns.listCampaigns({ status: 'draft' })).some(item => item.id === campaign.id));
  const transitionRoute = campaignEndpoints.find(entry => entry.method === 'POST' && entry.path.test(`journeys/campaigns/${campaign.id}/approve`));
  assert.equal(transitionRoute?.role, 'marketer', 'analysts cannot move campaigns');
});

test('JRN-31 approvals: the requester cannot approve their own request, rejections need a comment, and asset edits after approval reopen the draft', async () => {
  const campaign = await campaigns.createCampaign({ name: 'JRN-31 approvals' }, MAYA.id);
  await campaigns.transitionCampaign(campaign.id, 'submit', MAYA, { note: 'Please check the pricing link' });
  await assert.rejects(campaigns.transitionCampaign(campaign.id, 'approve', MAYA), (error: { status: number; message: string }) => error.status === 403 && /another marketer or an admin/.test(error.message));
  await assert.rejects(campaigns.transitionCampaign(campaign.id, 'reject', ADMIN), /Add a comment/);
  const rejected = await campaigns.transitionCampaign(campaign.id, 'reject', ADMIN, { comment: 'Use the new pricing page' });
  assert.equal(rejected.status, 'draft');
  assert.match(rejected.statusReason, /Use the new pricing page/);
  assert.equal(rejected.reviews[0].decision, 'rejected');
  assert.equal(rejected.reviews[0].note, 'Please check the pricing link');

  // A marketer who did not request the review may approve it; an admin may approve their own.
  await campaigns.transitionCampaign(campaign.id, 'submit', ADMIN);
  const ok = await campaigns.transitionCampaign(campaign.id, 'approve', MAYA, { comment: 'Approved' });
  assert.equal(ok.status, 'approved');
  assert.ok(ok.approvedAt);

  // Linking an asset after approval returns the campaign to draft.
  const linked = await campaigns.linkAsset(campaign.id, { type: 'segment', id: 'seg-1', label: 'Trial users' }, MAYA.id);
  assert.equal(linked.status, 'draft');
  assert.match(linked.statusReason, /Trial users was linked after approval/);
  assert.equal(linked.approvedAt, null);
  assert.ok((await auditActions(campaign.id)).some(row => row.action === 'returned_to_draft'));

  // Editing an approved email design's content: launch refuses and the campaign goes back to draft.
  const designId = await design('JRN-31 email');
  await campaigns.linkAsset(campaign.id, { type: 'design', id: designId, label: 'JRN-31 email' }, MAYA.id);
  await campaigns.transitionCampaign(campaign.id, 'submit', MAYA);
  await campaigns.transitionCampaign(campaign.id, 'approve', ADMIN);
  await db.query(`UPDATE designs SET html = '<p>Changed</p>', updated_at = now() WHERE id = $1`, [designId]);
  assert.deepEqual((await campaigns.getCampaign(campaign.id)).changedSinceApproval, ['JRN-31 email']);
  await assert.rejects(campaigns.transitionCampaign(campaign.id, 'launch', ADMIN), /changed after approval/);
  assert.equal((await campaigns.getCampaign(campaign.id)).status, 'draft');
  assert.equal((await listEvents({ campaignId: campaign.id, types: ['campaign.launched'] })).length, 0);
});

test('JRN-32 a scheduled launch runs as a platform job at launchAt and emits campaign.launched exactly once', async () => {
  const campaign = await approved('JRN-32 scheduled');
  await assert.rejects(campaigns.transitionCampaign(campaign.id, 'schedule', ADMIN, { launchAt: new Date(Date.now() - 60_000).toISOString() }), /at least a minute from now/);
  const launchAt = new Date(Date.now() + 3_600_000).toISOString();
  const scheduled = await campaigns.transitionCampaign(campaign.id, 'schedule', ADMIN, { launchAt });
  assert.equal(scheduled.status, 'scheduled');
  assert.equal(scheduled.launchAt, launchAt);
  const job = await db.query<{ run_at: Date }>(`SELECT run_at FROM jobs WHERE dedupe_key = $1 AND status = 'pending'`, [`platform:journeys.campaign_launch:${campaign.id}`]);
  assert.equal(new Date(job.rows[0].run_at).toISOString(), launchAt);
  await drainAll();
  assert.equal((await campaigns.getCampaign(campaign.id)).status, 'scheduled', 'nothing happens before launchAt');

  // Time passes: the job runs, and running it again (a retry or a duplicate delivery) changes nothing.
  await db.query(`UPDATE marketing_campaigns SET launch_at = now() - interval '1 second' WHERE id = $1`, [campaign.id]);
  await db.query(`UPDATE jobs SET run_at = now() - interval '1 second' WHERE dedupe_key = $1`, [`platform:journeys.campaign_launch:${campaign.id}`]);
  await drainAll();
  await runPlatformJob({ handler: 'journeys.campaign_launch', data: { campaignId: campaign.id } });
  await campaigns.runScheduledLaunch({ campaignId: campaign.id });
  const live = await campaigns.getCampaign(campaign.id);
  assert.equal(live.status, 'active');
  assert.ok(live.launchedAt);
  assert.equal((await listEvents({ campaignId: campaign.id, types: ['campaign.launched'] })).length, 1);
  assert.ok((await auditActions(campaign.id)).some(row => /Scheduled → Active \(scheduled launch\)/.test(row.summary)));

  // Unscheduling cancels the job; a launch whose asset disappeared fails with the reason.
  const other = await approved('JRN-32 unscheduled');
  await campaigns.transitionCampaign(other.id, 'schedule', ADMIN, { launchAt });
  assert.equal((await campaigns.transitionCampaign(other.id, 'unschedule', ADMIN)).status, 'approved');
  assert.equal((await db.query(`SELECT 1 FROM jobs WHERE dedupe_key = $1 AND status = 'pending'`, [`platform:journeys.campaign_launch:${other.id}`])).rows.length, 0);
  const designId = await design('JRN-32 email');
  const failing = await campaigns.createCampaign({ name: 'JRN-32 failing' }, ADMIN.id);
  await campaigns.linkAsset(failing.id, { type: 'design', id: designId, label: 'JRN-32 email' }, ADMIN.id);
  await campaigns.transitionCampaign(failing.id, 'submit', ADMIN);
  await campaigns.transitionCampaign(failing.id, 'approve', ADMIN);
  await campaigns.transitionCampaign(failing.id, 'schedule', ADMIN, { launchAt });
  await db.query(`UPDATE designs SET status = 'archived' WHERE id = $1`, [designId]);
  await db.query(`UPDATE designs SET updated_at = (SELECT approved_at FROM marketing_campaigns WHERE id = $2) WHERE id = $1`, [designId, failing.id]);
  await db.query(`UPDATE marketing_campaigns SET launch_at = now() - interval '1 second' WHERE id = $1`, [failing.id]);
  await campaigns.runScheduledLaunch({ campaignId: failing.id });
  const failed = await campaigns.getCampaign(failing.id);
  assert.equal(failed.status, 'failed');
  assert.match(failed.statusReason, /JRN-32 email no longer exists/);
  assert.equal((await listEvents({ campaignId: failing.id, types: ['campaign.launched'] })).length, 0);
  assert.equal((await campaigns.transitionCampaign(failing.id, 'reopen', ADMIN)).status, 'draft');
});

test('JRN-33 the ledger tracks budget lines and dated expenses, spend against budget, ROI on actual spend and a CSV export', async () => {
  const campaign = await campaigns.createCampaign({ name: 'JRN-33 ledger', budget: 1000, currency: 'GBP' }, ADMIN.id);
  await ops.addLedgerEntry(campaign.id, { kind: 'budget', date: '2026-11-01', category: 'Paid media', amount: 600 }, ADMIN.id);
  await ops.addLedgerEntry(campaign.id, { kind: 'expense', date: '2026-11-03', category: 'Paid media', amount: 250.5, note: 'Invoice 101' }, ADMIN.id);
  await ops.addLedgerEntry(campaign.id, { kind: 'expense', date: '2026-11-04', category: 'Content', amount: 149.5, note: '=HYPERLINK("x")' }, ADMIN.id);
  const ledger = await ops.addLedgerEntry(campaign.id, { kind: 'expense', date: '2026-11-05', category: 'Tools and software', amount: 30, currency: 'usd' }, ADMIN.id);
  assert.deepEqual({ ...ledger.summary, byCategory: undefined }, {
    currency: 'GBP', budget: 1000, planned: 600, spent: 400, remaining: 600, otherCurrencies: [{ currency: 'USD', amount: 30 }], byCategory: undefined,
  });
  assert.deepEqual(ledger.summary.byCategory, [{ category: 'Content', planned: 0, spent: 149.5 }, { category: 'Paid media', planned: 600, spent: 250.5 }]);

  const deal = (await db.query<{ id: string }>(
    `INSERT INTO deals (name, amount, currency, status, pipeline_id, stage_id, campaign_id) SELECT 'JRN-33 won', 1000, 'GBP', 'won', p.id, s.id, $1
     FROM pipelines p JOIN pipeline_stages s ON s.pipeline_id = p.id WHERE p.is_default ORDER BY s.position DESC LIMIT 1 RETURNING id`, [campaign.id])).rows[0];
  assert.ok(deal);
  const performance = await campaigns.campaignPerformance(campaign.id);
  assert.equal(performance.spent, 400);
  assert.equal(performance.actualRoi, 150, '(1000 − 400) ÷ 400');
  assert.equal(performance.roi, 0, 'budget ROI is unchanged');

  const entry = ledger.entries.find(item => item.currency === 'USD')!;
  assert.equal((await ops.deleteLedgerEntry(campaign.id, entry.id, ADMIN.id)).summary.otherCurrencies.length, 0);
  const csv = await (await ops.ledgerCsv(campaign.id)).text();
  const lines = csv.trim().split(/\r?\n/);
  assert.equal(lines[0], 'Type,Date,Category,Amount,Currency,Receipt note,Recorded by');
  assert.equal(lines.length, 4);
  assert.match(csv, /Expense,2026-11-03,Paid media,250\.50,GBP,Invoice 101/);
  assert.doesNotMatch(csv, /,=HYPERLINK/, 'formulas are escaped');
});

test('JRN-34 the calendar lists launches, scheduled launches, planned asset dates and end dates in a range', async () => {
  const campaign = await approved('JRN-34 calendar', { endsOn: '2026-12-20' });
  await campaigns.linkAsset(campaign.id, { type: 'newsletter', id: 'nl-34', label: 'December newsletter' }, ADMIN.id);
  const reopened = await campaigns.scheduleAsset(campaign.id, 'newsletter', 'nl-34', '2026-12-10T09:00:00.000Z', ADMIN.id);
  assert.equal(reopened.status, 'draft', 'the link made after approval reopened the draft');
  assert.equal(reopened.assets[0].scheduledAt, '2026-12-10T09:00:00.000Z');
  await campaigns.transitionCampaign(campaign.id, 'submit', MAYA);
  await campaigns.transitionCampaign(campaign.id, 'approve', ADMIN);
  await campaigns.transitionCampaign(campaign.id, 'schedule', ADMIN, { launchAt: '2026-12-08T08:30:00.000Z' });
  const calendar = await ops.campaignCalendar('2026-12-01', '2026-12-31');
  const mine = calendar.items.filter(item => item.campaignId === campaign.id);
  assert.deepEqual(mine.map(item => [item.kind, item.at.slice(0, 10), item.label]), [
    ['scheduled_launch', '2026-12-08', 'Launches: JRN-34 calendar'],
    ['asset', '2026-12-10', 'Newsletter: December newsletter'],
    ['end', '2026-12-20', 'Ends: JRN-34 calendar'],
  ]);
  assert.deepEqual(calendar.newsletterCampaigns['nl-34'], { id: campaign.id, name: 'JRN-34 calendar' });
  assert.equal((await ops.campaignCalendar('2027-01-01', '2027-01-31')).items.filter(item => item.campaignId === campaign.id).length, 0);
});

test('JRN-35 a kit saves a campaign’s structure and a new campaign gets fresh copies of its designs, pages, forms and workflows', async () => {
  const source = await campaigns.createCampaign({ name: 'JRN-35 source', objective: 'Generate leads', channels: ['Email', 'Social'], budget: 900, utmSource: 'newsletter', utmMedium: 'email' }, ADMIN.id);
  const designId = await design('JRN-35 invite');
  const form = await createForm({ name: 'JRN-35 form', fields: [{ key: 'email', label: 'Email', type: 'email', required: true, mapsTo: 'email' }], status: 'published' }, ADMIN_USER);
  const page = await createPage({ name: 'JRN-35 page', templateKey: 'live-webinar', formId: form.id }, ADMIN_USER);
  const flow = await flows.createFlow({
    name: 'JRN-35 flow', triggers: [{ id: 't1', type: 'form.submitted', filters: { formId: form.id } }],
    graph: graphOf([node('email', 'send_email', { designId, designName: 'JRN-35 invite' })], [['start', 'email']]),
  }, ADMIN.id);
  for (const [type, id, label] of [['design', designId, 'JRN-35 invite'], ['form', form.id, 'JRN-35 form'], ['page', page.id, 'JRN-35 page'], ['flow', flow.id, 'JRN-35 flow'], ['segment', 's-35', 'Webinar fans'], ['newsletter', 'n-35', 'Old newsletter']] as const) {
    await campaigns.linkAsset(source.id, { type, id, label }, ADMIN.id);
  }
  await campaigns.addTrackedLink(source.id, { name: 'Pricing', destination: 'https://ovelio.example/pricing', content: 'hero' }, ADMIN.id);
  await ops.addLedgerEntry(source.id, { kind: 'budget', date: '2026-11-01', category: 'Paid media', amount: 500 }, ADMIN.id);
  await ops.addLedgerEntry(source.id, { kind: 'expense', date: '2026-11-02', category: 'Paid media', amount: 80 }, ADMIN.id);

  const kit = await ops.saveKit(source.id, { name: 'JRN-35 webinar kit' }, ADMIN.id);
  assert.equal(kit.objective, 'Generate leads');
  assert.deepEqual(kit.channels, ['Email', 'Social']);
  assert.deepEqual(kit.budgetLines, [{ category: 'Paid media', amount: 500 }], 'budget lines, not expenses');
  assert.equal(kit.assets.length, 7);
  assert.ok((await ops.listKits()).some(item => item.id === kit.id));

  const made = await ops.createFromKit(kit.id, { name: 'JRN-35 copy', startsOn: '2027-02-01' }, ADMIN_USER);
  const copy = made.campaign;
  assert.equal(copy.status, 'draft');
  assert.equal(copy.objective, 'Generate leads');
  assert.deepEqual(copy.channels, ['Email', 'Social']);
  assert.notEqual(copy.utmCampaign, source.utmCampaign);
  const originals = new Set([designId, form.id, page.id, flow.id]);
  const copied = Object.fromEntries(made.copied.map(item => [item.type, item]));
  for (const type of ['design', 'form', 'page', 'flow'] as const) {
    assert.ok(copied[type], `${type} copied`);
    assert.ok(!originals.has(copied[type].id), `${type} is a new record`);
    assert.ok(copy.assets.some(asset => asset.type === type && asset.id === copied[type].id), `${type} copy is linked`);
    assert.ok(!copy.assets.some(asset => originals.has(asset.id)), 'originals are not linked');
  }
  const copiedFlow = await flows.getFlow(copied.flow.id);
  assert.equal(copiedFlow.status, 'draft');
  assert.equal(copiedFlow.campaignId, copy.id);
  assert.equal(copiedFlow.graph.nodes.find(item => item.type === 'send_email')!.config.designId, copied.design.id, 'the copied workflow sends the copied design');
  const pageHtml = (await db.query<{ source: string }>('SELECT d.source FROM landing_pages p JOIN designs d ON d.id = p.design_id WHERE p.id = $1', [copied.page.id])).rows[0].source;
  assert.match(pageHtml, new RegExp(`data-ovelio-form="${copied.form.id}"`), 'the copied page shows the copied form');
  assert.equal((await flows.getFlow(flow.id)).campaignId, source.id, 'the original workflow stays with its campaign');
  assert.ok(copy.assets.some(asset => asset.type === 'segment' && asset.id === 's-35'), 'audiences are linked as they are');
  assert.match(String(copy.assets.find(asset => asset.type === 'link')!.meta.url), new RegExp(`utm_campaign=${copy.utmCampaign}`));
  assert.deepEqual(made.skipped.map(item => [item.type, item.label]), [['newsletter', 'Old newsletter']]);
  const ledger = await ops.campaignLedger(copy.id);
  assert.deepEqual(ledger.entries.map(entry => [entry.kind, entry.category, entry.amount, entry.date]), [['budget', 'Paid media', 500, '2027-02-01']]);
});

test('JRN-36 a re-triggered campaign send delivers once per campaign asset and recipient, and consent is rechecked at send time', async () => {
  const sent: string[] = [];
  setMailTransport({ sendMail: async (message: { to: string }) => { sent.push(message.to); return { messageId: `<jrn36-${sent.length}@test>` }; } } as unknown as Transporter);
  try {
    const reader = (await upsertContact({ email: 'jrn36.reader@example.com', firstName: 'Ada', consent: 'opted_in', evidence: 'JRN-36 unit test', source: 'test' })).contact;
    const leaver = (await upsertContact({ email: 'jrn36.leaver@example.com', firstName: 'Ben', consent: 'opted_in', evidence: 'JRN-36 unit test', source: 'test' })).contact;
    const campaign = await campaigns.createCampaign({ name: 'JRN-36 sends' }, ADMIN.id);
    const designId = await design('JRN-36 email');
    const flow = await flows.createFlow({
      name: 'JRN-36 flow', campaignId: campaign.id, reentry: 'every_time',
      triggers: [{ id: 't1', type: 'form.submitted', filters: { formId: 'form-jrn-36' } }],
      graph: graphOf([node('email', 'send_email', { designId, designName: 'JRN-36 email' })], [['start', 'email']]),
    }, ADMIN.id);
    await flows.publishFlow(flow.id, ADMIN.id);

    const event = await emitEvent({ type: 'form.submitted', contactId: reader.id, campaignId: campaign.id, entityType: 'form', entityId: 'form-jrn-36', idempotencyKey: 'jrn36-reader' });
    await drainAll();
    // Re-trigger: the event is delivered again, emitted again with its key, and the step job runs again.
    await handlePlatformEvent(event!);
    await emitEvent({ type: 'form.submitted', contactId: reader.id, campaignId: campaign.id, entityType: 'form', entityId: 'form-jrn-36', idempotencyKey: 'jrn36-reader' });
    await drainAll();
    const [message, ...more] = (await db.query<{ id: string; idempotency_key: string; campaign_id: string; design_id: string; contact_id: string; status: string }>(
      'SELECT id, idempotency_key, campaign_id, design_id, contact_id, status FROM messages WHERE design_id = $1', [designId])).rows;
    assert.equal(more.length, 0, 'one message for this campaign, asset and recipient');
    assert.equal(message.status, 'sent');
    assert.deepEqual([message.campaign_id, message.design_id, Number(message.contact_id)], [campaign.id, designId, reader.id]);
    const [, enrolmentId, seq] = message.idempotency_key.split(':');
    const enrolment = (await db.query<{ flow_id: string; contact_id: string }>('SELECT flow_id, contact_id FROM journey_enrolments WHERE id = $1', [enrolmentId])).rows[0];
    assert.deepEqual([enrolment.flow_id, Number(enrolment.contact_id)], [flow.id, reader.id], 'the key names the workflow enrolment (campaign asset and recipient) and the step');
    await runPlatformJob({ handler: 'journeys.step', data: { enrolmentId, seq: Number(seq) } });
    const again = await sendDesign(designId, { to: reader.email, category: 'marketing', source: `flow:${flow.id}`, contactId: reader.id, campaignId: campaign.id, idempotencyKey: message.idempotency_key });
    assert.equal(again.duplicate, true);
    assert.deepEqual(sent, ['jrn36.reader@example.com'], 'delivered exactly once');

    // The leaver unsubscribes between the trigger and the send: the mailer rechecks and blocks it.
    const waiting = await flows.createFlow({
      name: 'JRN-36 delayed', campaignId: campaign.id,
      triggers: [{ id: 't1', type: 'form.submitted', filters: { formId: 'form-jrn-36b' } }],
      graph: graphOf([node('wait', 'wait', { mode: 'duration', amount: 1, unit: 'days' }), node('email', 'send_email', { designId, designName: 'JRN-36 email' })], [['start', 'wait'], ['wait', 'email']]),
    }, ADMIN.id);
    await flows.publishFlow(waiting.id, ADMIN.id);
    await emitEvent({ type: 'form.submitted', contactId: leaver.id, campaignId: campaign.id, entityType: 'form', entityId: 'form-jrn-36b', idempotencyKey: 'jrn36-leaver' });
    await drainAll();
    await unsubscribe(leaver.email, 'JRN-36 one-click unsubscribe');
    const delayed = (await db.query<{ id: string }>('SELECT id FROM journey_enrolments WHERE flow_id = $1', [waiting.id])).rows[0];
    await db.query(`UPDATE jobs SET run_at = now() - interval '1 second' WHERE status = 'pending' AND dedupe_key LIKE $1`, [`platform:journeys.step:${delayed.id}:%`]);
    await drainAll();
    const blocked = (await db.query<{ status: string; status_reason: string }>('SELECT status, status_reason FROM messages WHERE design_id = $1 AND contact_id = $2', [designId, leaver.id])).rows;
    assert.deepEqual(blocked.map(row => row.status), ['blocked']);
    assert.match(blocked[0].status_reason, /suppressed/);
    assert.deepEqual(sent, ['jrn36.reader@example.com'], 'nothing was delivered to the unsubscribed address');
  } finally {
    setMailTransport(undefined);
  }
});
