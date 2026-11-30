import type { Enrolment, FlowDetail } from '../../../src/contracts/journeys';
import type { Invoice } from '../../../src/contracts/revenue';
import { expect, horizontalOverflow, isPreviewRun, json, test, unique } from './fixtures';

// Wave two, Specialist C (automation and commercial operations): advanced workflow steps, replay of failed runs,
// aged receivables and bank reconciliation, driven through the browser. Creates records, so it belongs with the
// 'journeys' project.
test.skip(!isPreviewRun, 'Preview harness only: npm run build && npm run test:e2e:preview');

test('JRN-24 a recipe opens with event waits, a goal and nested conditions, and its goal reports in Results', async ({ page, guard }) => {
  await page.goto('/automations/templates');
  const card = page.locator('.ov-journeys-card').filter({ has: page.getByRole('heading', { name: 'Lead nurturing', exact: true }) });
  await card.getByRole('button', { name: 'Use template' }).click();
  await page.waitForURL(/\/automations\/flows\/[0-9a-f-]{36}$/);
  await expect(page.getByText('Until the contact clicks a link in an email (from this workflow), up to 3 days')).toBeVisible();
  // The recipe is wider than the canvas at the legible minimum zoom; zoom out as a user would to reach the goal.
  for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'zoom out' }).click();
  await page.getByText('Meeting booked: books a meeting').click();
  await expect(page.getByLabel('Goal name')).toHaveValue('Meeting booked');
  await page.getByText(/^Any of: Lead score is at least 40/).click();
  await expect(page.getByRole('group', { name: 'Condition rules' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Workflow view' }).getByRole('button', { name: 'Results' }).click();
  await expect(page.getByRole('row').filter({ hasText: 'Meeting booked' })).toContainText('0');
  expect(guard.problems()).toEqual([]);
});

test('JRN-22 JRN-23 a failed run is replayed from the Enrolments tab and the replay shows in its run log', async ({ page, baseURL, guard }) => {
  const origin = new URL(baseURL!).origin;
  const api = page.request;
  const flow = await json<FlowDetail>(await api.post('/api/console/journeys/flows', { headers: { origin }, data: {
    name: `Replay browser ${unique()}`, reentry: 'every_time',
    graph: { nodes: [
      { id: 'start', type: 'start', position: { x: 0, y: 0 }, config: {} },
      { id: 'hook', type: 'webhook', position: { x: 0, y: 150 }, config: { url: 'http://127.0.0.1:9/hook', secret: 'browser-replay-secret-01' } },
    ], edges: [{ id: 'e1', source: 'start', target: 'hook', sourceHandle: 'next' }] },
  } }));
  await json(await api.post(`/api/console/journeys/flows/${flow.id}/publish`, { headers: { origin } }));
  await json(await api.post(`/api/console/journeys/flows/${flow.id}/enrol`, { headers: { origin }, data: { contactIds: [2] } }));
  await expect.poll(async () => (await json<{ items: Enrolment[] }>(await api.get(`/api/console/journeys/enrolments?flowId=${flow.id}`))).items[0]?.status).toBe('failed');

  await page.goto(`/automations/flows/${flow.id}`);
  await page.getByRole('navigation', { name: 'Workflow view' }).getByRole('button', { name: /^Enrolments/ }).click();
  await page.getByRole('button', { name: 'Replay 1 failed run' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Replay failed runs' }).click();
  await expect(page.getByText('1 run replayed from the failed step')).toBeVisible();
  await page.getByRole('button', { name: 'Daniel Patel' }).click();
  await expect(page.getByText(/Replayed from “Send webhook: POST 127\.0\.0\.1:9” by/)).toBeVisible();
  expect(guard.problems()).toEqual([]);
  await json(await api.post(`/api/console/journeys/flows/${flow.id}/archive`, { headers: { origin } }));
});

test('REV-13 REV-11 REV-12 aged receivables drill down, and a bank line is matched by hand to the invoice it pays', async ({ page, baseURL, guard }) => {
  const origin = new URL(baseURL!).origin;
  const api = page.request;
  const due = new Date(Date.now() - 20 * 86_400_000).toISOString().slice(0, 10);
  const amount = 1000 + Math.floor(Math.random() * 900);
  const invoice = await json<Invoice>(await api.post('/api/console/revenue/invoices', { headers: { origin }, data: {
    description: `Browser receivable ${unique()}`, currency: 'GBP', dueDate: due, lines: [{ name: 'Sample retainer', quantity: 1, unitPrice: amount }],
  } }));

  await page.goto('/sales/revenue?view=receivables');
  await expect(page.getByRole('heading', { name: 'Aged receivables' })).toBeVisible();
  await page.getByRole('group', { name: 'GBP balances by age' }).getByRole('button', { name: /1–30 days/ }).click();
  await expect(page.getByRole('row').filter({ hasText: invoice.number })).toContainText('20 days');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  expect((await download).suggestedFilename()).toMatch(/^ovelio-aged-receivables-.*-1_30\.csv$/);

  await page.getByRole('navigation', { name: 'Revenue view' }).getByRole('button', { name: 'Reconciliation' }).click();
  const day = new Date().toISOString().slice(0, 10).split('-').reverse().join('/');
  await page.getByLabel('Bank statement CSV file').setInputFiles({
    name: 'statement-sample.csv', mimeType: 'text/csv',
    buffer: Buffer.from(`Date,Description,Reference,Amount\n${day},Sample client payment,${invoice.number},${amount}.00\n`),
  });
  await page.getByRole('button', { name: 'Import CSV' }).click();
  await expect(page.getByText(/1 new line/)).toBeVisible();
  const row = page.getByRole('row').filter({ hasText: invoice.number });
  await row.getByRole('button', { name: 'Match' }).click();
  await expect(page.getByText(`Suggested: ${invoice.number}`)).toBeVisible();
  await page.getByRole('listitem').filter({ hasText: invoice.number }).getByRole('button', { name: 'Record payment' }).click();
  await page.getByRole('navigation', { name: 'Statement line status' }).getByRole('button', { name: 'Matched', exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: invoice.number })).toContainText('By hand');
  const paid = await json<Invoice>(await api.get(`/api/console/revenue/invoices/${invoice.id}`));
  expect(paid.status).toBe('paid');

  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => horizontalOverflow(page)).toEqual([]);
  expect(guard.problems()).toEqual([]);
});
