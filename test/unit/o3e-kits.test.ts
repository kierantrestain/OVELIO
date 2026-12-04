// OVELIO 3.0 workstream E: starter campaign kits. A kit's plan names real catalogue templates, applying it creates
// exactly the planned drafts (nothing published or sent), a failure part-way removes them all, a retried request is
// answered from the first run and analysts cannot apply kits.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';

process.env.OVELIO_DEV_PREVIEW = 'true';
delete process.env.DATABASE_URL;

const { db } = await import('../../src/server/db');
const { starterKits, kitTypes } = await import('../../src/templates/kits');
const { findTemplate } = await import('../../src/templates/email');
const { catalogTemplate } = await import('../../src/server/sites/templates');
const { validateFlow } = await import('../../src/contracts/journeys');
const kits = await import('../../src/server/templates/kits');
const { campaignEndpoints } = await import('../../src/server/journeys/campaign-routes');

after(async () => { await db.close(); });

const MAYA = { id: '00000000-0000-4000-8000-000000000002', role: 'marketer' as const, email: 'maya@ovelio.test', name: 'Maya' };
const ANALYST = { ...MAYA, role: 'analyst' as const };

async function counts() {
  const one = async (sql: string) => Number((await db.query<{ n: string }>(sql)).rows[0].n);
  return {
    campaigns: await one('SELECT count(*) AS n FROM marketing_campaigns'),
    pages: await one('SELECT count(*) AS n FROM landing_pages'),
    forms: await one('SELECT count(*) AS n FROM forms'),
    designs: await one(`SELECT count(*) AS n FROM designs`),
    flows: await one('SELECT count(*) AS n FROM journey_flows'),
  };
}

test('O3E-11 the starter kit catalogue: 50 kits, every kit type, real templates and a valid workflow', () => {
  assert.equal(starterKits.length, 50);
  assert.equal(new Set(starterKits.map(kit => kit.key)).size, 50);
  for (const type of kitTypes) assert.ok(starterKits.some(kit => kit.type === type.key), `no ${type.key} kit`);
  assert.equal(new Set(starterKits.map(kit => kit.industry)).size, 10);
  for (const kit of starterKits) {
    for (const email of kit.emails) assert.ok(findTemplate(email.templateKey)?.marketing, `${kit.key}: ${email.templateKey} is not a marketing template`);
    if (kit.page) {
      const page = catalogTemplate(kit.page);
      assert.ok(page, `${kit.key}: page ${kit.page} is missing`);
      if (kit.trigger.type === 'form.submitted') assert.ok(page.hasForm && page.form?.settings.consent?.enabled, `${kit.key}: the page needs a consented form`);
    }
    if (kit.thankYou) assert.ok(catalogTemplate(kit.thankYou), `${kit.key}: thank-you ${kit.thankYou} is missing`);
    const graph = kits.kitGraph(kit, kit.emails.map((email, index) => ({ id: `00000000-0000-4000-8000-00000000000${index}`, name: email.purpose, delayDays: email.delayDays })));
    const triggers = kits.kitTriggers(kit, { id: '00000000-0000-4000-8000-0000000000aa', name: 'Form' });
    assert.deepEqual(validateFlow(graph, triggers).filter(issue => issue.level === 'error'), [], kit.key);
    const plan = kits.kitPlan(kit.key);
    assert.equal(plan.steps.filter(step => step.type === 'design').length, kit.emails.length);
  }
});

test('O3E-12 applying a kit creates exactly the planned drafts, connected, and nothing is published', async () => {
  const kit = starterKits.find(item => item.key === 'professional-services-lead-generation')!;
  const plan = kits.kitPlan(kit.key);
  const before = await counts();
  const result = await kits.applyStarterKit(kit.key, { campaignName: 'O3E-12 enquiries', idempotencyKey: 'o3e-12-apply-0001', names: { page: 'O3E-12 enquiry page' } }, MAYA);
  const after = await counts();
  assert.deepEqual(result.created.map(item => item.step), plan.steps.map(step => step.step), 'one draft per planned step, in order');
  assert.deepEqual({ campaigns: after.campaigns - before.campaigns, pages: after.pages - before.pages, forms: after.forms - before.forms, designs: after.designs - before.designs, flows: after.flows - before.flows },
    { campaigns: 1, pages: 2, forms: 1, designs: 2 + 2, flows: 1 }, 'a landing page and a thank-you page each carry a design, plus two emails');
  const id = (step: string) => result.created.find(item => item.step === step)!.id;
  const campaign = (await db.query<{ status: string; utm_campaign: string }>('SELECT status, utm_campaign FROM marketing_campaigns WHERE id = $1', [result.campaignId])).rows[0];
  assert.equal(campaign.status, 'draft');
  assert.ok(campaign.utm_campaign.length > 0);
  const pages = (await db.query<{ id: string; status: string; name: string }>('SELECT id, status, name FROM landing_pages WHERE id = ANY($1::uuid[])', [[id('page'), id('thank-you')]])).rows;
  assert.ok(pages.every(page => page.status === 'draft'));
  assert.ok(pages.some(page => page.name === 'O3E-12 enquiry page'), 'an edited name from the plan is used');
  const form = (await db.query<{ status: string; settings: Record<string, unknown> }>('SELECT status, settings FROM forms WHERE id = $1', [id('form')])).rows[0];
  assert.equal(form.status, 'draft');
  assert.equal((form.settings.consent as { enabled: boolean }).enabled, true);
  assert.ok((form.settings.tags as string[]).includes(kit.tag));
  assert.equal(form.settings.thankYouPageId, id('thank-you'));
  const pageHtml = (await db.query<{ source: string }>('SELECT d.source FROM landing_pages p JOIN designs d ON d.id = p.design_id WHERE p.id = $1', [id('page')])).rows[0].source;
  assert.match(pageHtml, new RegExp(`data-ovelio-form="${id('form')}"`), 'the page is bound to the kit form');
  const flow = (await db.query<{ status: string; triggers: { type: string; filters: { formId?: string } }[]; graph: { nodes: { type: string; config: Record<string, unknown> }[] }; campaign_id: string }>(
    'SELECT status, triggers, graph, campaign_id FROM journey_flows WHERE id = $1', [id('workflow')])).rows[0];
  assert.notEqual(flow.status, 'published');
  assert.equal(flow.campaign_id, result.campaignId);
  assert.equal(flow.triggers[0].filters.formId, id('form'));
  assert.deepEqual(flow.graph.nodes.filter(node => node.type === 'send_email').map(node => node.config.designId), [id('email-1'), id('email-2')]);
  assert.ok(flow.graph.nodes.some(node => node.type === 'create_task'), 'the CRM follow-up task');
  const assets = (await db.query<{ asset_type: string; meta: { url?: string } | null }>('SELECT asset_type, meta FROM campaign_assets WHERE campaign_id = $1', [result.campaignId])).rows;
  assert.deepEqual([...new Set(assets.map(asset => asset.asset_type))].sort(), ['design', 'flow', 'form', 'link', 'page']);
  assert.match(assets.find(asset => asset.asset_type === 'link')!.meta!.url!, new RegExp(`utm_campaign=${campaign.utm_campaign}`));
  const sent = (await db.query<{ n: string }>(`SELECT count(*) AS n FROM journey_enrolments WHERE flow_id = $1`, [id('workflow')])).rows[0];
  assert.equal(Number(sent.n), 0, 'nobody is enrolled or emailed');
});

test('O3E-13 a failure part-way removes every draft the attempt made, and the same key can try again', async () => {
  const before = await counts();
  await assert.rejects(
    kits.applyStarterKit('retail-event', { campaignName: 'O3E-13 event', idempotencyKey: 'o3e-13-apply-0001' }, MAYA, { failAfter: 'email-2' }),
    (error: { status: number; message: string }) => error.status === 500 && /Nothing was kept/.test(error.message),
  );
  assert.deepEqual(await counts(), before, 'campaign, pages, form, designs and workflow are all gone');
  const run = (await db.query<{ status: string; error: string }>(`SELECT status, error FROM starter_kit_runs WHERE idempotency_key = 'o3e-13-apply-0001'`)).rows[0];
  assert.equal(run.status, 'rolled_back');
  assert.match(run.error, /Injected failure after email-2/);
  const retried = await kits.applyStarterKit('retail-event', { campaignName: 'O3E-13 event', idempotencyKey: 'o3e-13-apply-0001' }, MAYA);
  assert.equal(retried.replayed, false);
  assert.ok(retried.created.length > 0);
});

test('O3E-14 a retried request returns the first result without creating anything new; skipped steps are honoured', async () => {
  const input = { campaignName: 'O3E-14 retention', idempotencyKey: 'o3e-14-apply-0001', skip: ['email-2'] };
  const first = await kits.applyStarterKit('retail-retention', input, MAYA);
  assert.ok(!first.created.some(item => item.step === 'email-2'));
  assert.equal(first.created.filter(item => item.type === 'design').length, 2);
  const flow = (await db.query<{ graph: { nodes: { type: string; config: Record<string, unknown> }[] } }>('SELECT graph FROM journey_flows WHERE id = $1', [first.created.find(item => item.step === 'workflow')!.id])).rows[0];
  const waits = flow.graph.nodes.filter(node => node.type === 'wait').map(node => node.config.amount);
  assert.deepEqual(waits, [14, 42], 'a skipped email’s delay carries over to the next send');
  const before = await counts();
  const again = await kits.applyStarterKit('retail-retention', input, MAYA);
  assert.equal(again.replayed, true);
  assert.equal(again.campaignId, first.campaignId);
  assert.deepEqual(await counts(), before);
  await assert.rejects(kits.applyStarterKit('retail-event', input, MAYA), (error: { status: number }) => error.status === 409, 'a key belongs to one kit');
  await assert.rejects(kits.applyStarterKit('retail-retention', { ...input, idempotencyKey: 'o3e-14-apply-0002', skip: ['campaign'] }, MAYA), (error: { status: number }) => error.status === 400);
});

test('O3E-15 analysts can read kits and plans but cannot apply them', async () => {
  const before = await counts();
  await assert.rejects(kits.applyStarterKit('retail-retention', { campaignName: 'O3E-15', idempotencyKey: 'o3e-15-apply-0001' }, ANALYST), (error: { status: number }) => error.status === 403);
  assert.deepEqual(await counts(), before);
  const apply = campaignEndpoints.find(entry => entry.method === 'POST' && entry.path.test('journeys/campaign-kits/starter/retail-retention/apply'));
  assert.equal(apply?.role, 'marketer');
  const read = campaignEndpoints.find(entry => entry.method === 'GET' && entry.path.test('journeys/campaign-kits/starter/retail-retention'));
  assert.equal(read?.role, 'analyst');
  assert.equal(kits.listStarterKits().length, 50);
});
