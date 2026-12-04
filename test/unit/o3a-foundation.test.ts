import assert from 'node:assert/strict';
import test from 'node:test';

process.env.OVELIO_DEV_PREVIEW = 'true';

const { allowed, entryHref, locate, workspaces, createActions } = await import('../../src/components/nav');

test('O3A-01 seven workspaces; every 2.0 route is still listed exactly once', () => {
  assert.deepEqual(workspaces.map(space => space.label), ['Home', 'CRM', 'Marketing', 'Sites & Forms', 'Automation', 'Reports', 'Settings']);
  const hrefs = workspaces.flatMap(space => space.items.map(item => item.href));
  assert.equal(new Set(hrefs).size, hrefs.length, 'no route is listed twice');
  for (const route of ['/overview', '/crm', '/crm/companies', '/crm/segments', '/crm/lifecycle', '/crm/scoring', '/crm/fields', '/crm/consent',
    '/sales', '/sales/tasks', '/sales/sequences', '/sales/inbox', '/sales/calendar', '/sales/proposals', '/sales/invoices', '/sales/revenue',
    '/sales/forecast', '/sales/products', '/sales/pipelines', '/marketing', '/marketing/emails', '/marketing/templates', '/marketing/transactional',
    '/marketing/brand', '/marketing/deliverability', '/marketing/media', '/marketing/lists', '/sites', '/sites/funnels', '/sites/forms',
    '/sites/domains', '/sites/assets', '/sites/popups', '/sites/dynamic-content', '/automations', '/automations/templates', '/automations/runs',
    '/automations/emails', '/automations/webhooks', '/automations/categories', '/analytics', '/analytics/sales', '/analytics/marketing',
    '/analytics/attribution', '/analytics/funnels', '/analytics/website', '/analytics/reports', '/settings', '/settings/team',
    '/settings/mailboxes', '/settings/channels', '/settings/connections', '/settings/privacy']) {
    assert.ok(hrefs.includes(route), `${route} is reachable from the navigation`);
  }
});

test('O3A-02 locate files a page under the workspace that lists it, including detail pages', () => {
  assert.equal(locate('/sales/pipelines').workspace?.id, 'settings');
  assert.equal(locate('/crm/fields').workspace?.id, 'settings');
  assert.equal(locate('/sales').workspace?.id, 'crm');
  assert.equal(locate('/sales/deals/abc').workspace?.id, 'crm');
  assert.equal(locate('/sales/deals/abc').leaf?.label, 'Deals');
  assert.equal(locate('/sales/deals/abc').isDetail, true);
  assert.equal(locate('/crm/contacts/12').leaf?.label, 'Contacts');
  assert.equal(locate('/analytics/website').workspace?.label, 'Reports');
  assert.equal(locate('/my-work').isDetail, false);
});

test('O3A-03 a marketer opening Settings lands on a page their role may open', () => {
  const settings = workspaces.find(space => space.id === 'settings')!;
  assert.equal(entryHref(settings, 'admin'), '/settings');
  const target = entryHref(settings, 'marketer');
  const leaf = settings.items.find(item => item.href === target)!;
  assert.ok(allowed('marketer', leaf.role ?? settings.role), `${target} is open to marketers`);
  assert.ok(createActions.every(action => action.href.startsWith('/')));
});

test('O3A-04 setup state comes from real workspace data; skipping is limited to non-essential steps', async () => {
  const { db } = await import('../../src/server/db');
  const { chooseSetupStep, setupState } = await import('../../src/server/setup');
  const admin = (await db.query<{ id: string; email: string; name: string; role: 'admin' }>("SELECT id, email, name, role FROM users WHERE role = 'admin' LIMIT 1")).rows[0];
  const user = { ...admin, role: 'admin' as const };
  const before = await setupState(user as never, 'http://localhost');
  assert.equal(before.total, 7);
  const sending = before.steps.find(step => step.key === 'sending')!;
  assert.notEqual(sending.status, 'done', 'the preview never reports a working sending provider');
  assert.equal(sending.essential, true);
  await assert.rejects(chooseSetupStep('sending', 'skip', user as never), /cannot be skipped/);
  await assert.rejects(chooseSetupStep('contacts', 'confirm', user as never), /checked automatically/);
  await chooseSetupStep('brand', 'skip', user as never);
  const skipped = await setupState(user as never, 'http://localhost');
  const brand = skipped.steps.find(step => step.key === 'brand')!;
  assert.ok(brand.status === 'skipped' || brand.status === 'done');
  await chooseSetupStep('brand', 'resume', user as never);
  const resumed = await setupState(user as never, 'http://localhost');
  assert.notEqual(resumed.steps.find(step => step.key === 'brand')!.status, 'skipped');
  assert.equal(resumed.complete, false);
});
