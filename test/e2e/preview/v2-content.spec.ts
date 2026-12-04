import type { APIRequestContext, Page } from '@playwright/test';
import type { CampaignDetail, CampaignLedger } from '../../../src/contracts/journeys';
import type { PlatformEvent } from '../../../src/contracts/platform';
import { expect, horizontalOverflow, isPreviewRun, json, settle, test, unique } from './fixtures';

// V2 content and campaigns (Specialist B): the campaign operations journey (JRN-30..35) and the new email template
// categories (EML-30), driven through the browser. The console API only verifies what the screens claim.
// Creates records, so it belongs in the 'journeys' project.
test.skip(!isPreviewRun, 'Preview harness only: npm run build && npm run test:e2e:preview');

function api(request: APIRequestContext) {
  return { get: async <T>(path: string) => json<T>(await request.get('/api/console/' + path)) };
}

/** Opens an Astryx Selector by its label (a combobox, or a button when the selector has search) and picks an option. */
async function choose(page: Page, label: string, option: string | RegExp) {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  await page.getByRole('combobox', { name: label, exact: true }).or(page.getByRole('button', { name: new RegExp(`^${escaped} `) })).first().click();
  await page.getByRole('option', { name: option }).first().click();
}

const campaignId = (page: Page) => /\/marketing\/campaigns\/([0-9a-f-]{36})/.exec(page.url())![1];

test('JRN-30..35 a campaign goes through review, approval, spend, launch, kit and calendar in the browser', async ({ page, guard }) => {
  const a = api(page.request);
  const name = `V2 campaign ${unique()}`;

  // Create a draft.
  await page.goto('/marketing');
  await settle(page);
  await page.getByRole('button', { name: 'New campaign' }).click();
  await page.getByRole('textbox', { name: /^Campaign name/ }).fill(name);
  await page.getByRole('spinbutton', { name: /^Budget/ }).fill('1200');
  await page.getByRole('button', { name: 'Create campaign' }).click();
  await expect(page).toHaveURL(/\/marketing\/campaigns\/[0-9a-f-]{36}/, { timeout: 20_000 });
  const id = campaignId(page);
  await settle(page);
  await expect(page.getByText('Draft', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Launch now' })).toHaveCount(0);

  // JRN-31: request review with a note, then approve (an admin may approve their own request).
  await page.getByRole('button', { name: 'Request review' }).click();
  await page.getByRole('textbox', { name: /^Note/ }).fill('Budget and dates are ready');
  await page.getByRole('button', { name: 'Send for review' }).click();
  await expect(page.getByText('Waiting for review')).toBeVisible();
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(page.getByText(/^Approved by .+ on /)).toBeVisible();
  expect((await a.get<CampaignDetail>(`journeys/campaigns/${id}`)).status).toBe('approved');

  // JRN-33: record an expense and see spend against budget.
  await page.getByRole('spinbutton', { name: /^Amount/ }).fill('300');
  await page.getByRole('textbox', { name: /^Receipt note/ }).fill('Invoice V2-1');
  await page.getByRole('button', { name: 'Record expense' }).click();
  await expect(page.getByText(/Expense · Paid media · £300/)).toBeVisible();
  await expect.poll(async () => (await a.get<CampaignLedger>(`journeys/campaigns/${id}/ledger`)).summary.remaining).toBe(900);

  // JRN-30: launch now; campaign.launched is emitted once.
  await page.getByRole('button', { name: 'Launch now' }).click();
  await page.getByRole('button', { name: 'Launch campaign' }).click();
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  const timeline = await a.get<{ items: PlatformEvent[] }>(`journeys/campaigns/${id}/timeline`);
  expect(timeline.items.filter(event => event.type === 'campaign.launched').length).toBe(1);

  // JRN-35: save the campaign as a kit, then start a new draft from it.
  await page.getByRole('button', { name: 'More campaign actions' }).click();
  await page.getByRole('menuitem', { name: 'Save as kit' }).click();
  const kitName = `${name} kit`;
  await page.getByRole('button', { name: 'Save kit' }).click();
  await expect(page.getByText(`Saved “${kitName}”`)).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();

  await page.goto('/marketing');
  await settle(page);
  await page.getByRole('button', { name: 'New from kit' }).click();
  await choose(page, 'Kit', kitName);
  const copyName = `${name} copy`;
  await page.getByRole('textbox', { name: /^Campaign name/ }).fill(copyName);
  await page.getByRole('button', { name: 'Create campaign' }).click();
  await expect(page.getByText(`Created “${copyName}” as a draft`)).toBeVisible();
  await page.getByRole('button', { name: 'Open campaign' }).click();
  await expect(page).toHaveURL(/\/marketing\/campaigns\/[0-9a-f-]{36}/);
  await expect(page.getByRole('heading', { name: copyName })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Request review' })).toBeVisible();

  // JRN-34: the calendar shows the launch and clicks through to the campaign.
  await page.goto('/marketing');
  await settle(page);
  await page.getByRole('radio', { name: 'Calendar' }).click();
  const chip = page.getByRole('grid', { name: /Campaign calendar/ }).getByRole('link', { name: `Launched: ${name}` });
  await expect(chip).toBeVisible();
  await chip.click();
  await expect(page).toHaveURL(new RegExp(`/marketing/campaigns/${id}`));
  expect(guard.problems()).toEqual([]);
});

test('JRN-34 on a phone the campaign calendar is a list without horizontal scrolling', async ({ page, guard }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/marketing');
  await settle(page);
  await page.getByRole('radio', { name: 'Calendar' }).click();
  await expect(page.getByRole('grid', { name: /Campaign calendar/ })).toBeHidden();
  const list = page.locator('.ov-journeys-cal-list');
  await expect(list).toBeVisible();
  await expect(list.getByRole('link').or(list.getByText('Nothing planned this month')).first()).toBeVisible();
  expect(await horizontalOverflow(page)).toEqual([]);
  expect(guard.problems()).toEqual([]);
});

test('EML-30 the new e-commerce and sales email templates appear in the gallery with thumbnails', async ({ page, guard }) => {
  await page.goto('/marketing/templates');
  await settle(page);
  // 3.0 gallery (O3E): 313 templates are searched and filtered instead of browsed by category buttons.
  const search = page.getByRole('searchbox', { name: 'Search templates' });
  for (const title of ['Abandoned cart', 'Back in stock', 'Review request after purchase']) {
    await search.fill(title);
    await expect(page.locator('.ov-studio-card').filter({ hasText: title }).first()).toBeVisible();
  }
  await search.fill('Personal outreach');
  const outreach = page.locator('.ov-studio-card').filter({ hasText: 'Personal outreach (plain style)' }).first();
  await expect(outreach).toBeVisible();
  await expect(outreach.locator('iframe')).toBeAttached({ timeout: 20_000 });
  expect(guard.problems()).toEqual([]);
});
