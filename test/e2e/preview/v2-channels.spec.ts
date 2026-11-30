import type { Locator, Page } from '@playwright/test';
import type { ContactChannels, ProviderStatus } from '../../../src/contracts/channels';
import { evidence, expect, horizontalOverflow, isPreviewRun, json, test, unique } from './fixtures';

// V2 channels acceptance (CHN-10..17): SMS and WhatsApp in the developer preview, where no provider is ever contacted.
// The journey shows the truthful "not connected" state, records channel consent with evidence, and sends from the
// contact record with the refusal or not-sent reason shown, then finds the message in the inbox.
test.skip(!isPreviewRun, 'Preview harness only: npm run build && npm run test:e2e:preview');

/** Opens an Astryx Selector by its label inside a scope and picks an option. */
async function choose(page: Page, scope: Locator, label: string, option: string | RegExp) {
  await scope.getByRole('combobox', { name: label, exact: true }).or(scope.getByRole('button', { name: new RegExp(`^${label} `) })).first().click();
  await page.getByRole('option', typeof option === 'string' ? { name: option, exact: true } : { name: option }).first().click();
}

async function recordConsent(page: Page, consent: 'Opted in' | 'Opted out', evidenceText: string) {
  await page.getByRole('button', { name: 'Record channel consent' }).click();
  const dialog = page.getByRole('dialog', { name: 'Record channel consent' });
  await choose(page, dialog, 'Channel', 'SMS');
  await choose(page, dialog, 'Consent', consent);
  await dialog.getByLabel('Evidence').fill(evidenceText);
  await dialog.getByRole('button', { name: 'Record consent' }).click();
  await expect(dialog).toHaveCount(0);
}

test('CHN-10..17 an admin sees providers truthfully and a marketer texts a contact only with consent', async ({ page, guard }, testInfo) => {
  const id = unique();
  await page.goto('/settings/channels');
  await expect(page.getByRole('heading', { name: 'SMS & WhatsApp', level: 1 }).or(page.getByRole('heading', { name: 'SMS & WhatsApp' })).first()).toBeVisible();
  await expect(page.getByText('Not connected')).toHaveCount(2);
  await expect(page.getByText(/developer preview never contacts SMS or WhatsApp providers/).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save Twilio SMS' })).toBeDisabled();
  const settings = await json<{ providers: ProviderStatus[] }>(await page.request.get('/api/console/channels/settings'));
  expect(settings.providers.map(item => [item.provider, item.connected, item.secretsSaved])).toEqual([['twilio', false, []], ['whatsapp', false, []]]);
  expect(await horizontalOverflow(page)).toEqual([]);
  await evidence(page, testInfo, '/settings/channels');

  // Claire Bennett (preview contact 1) has a sample phone number in the UK drama range.
  await page.goto('/crm/contacts/1');
  const panel = page.locator('.ov-panel').filter({ has: page.getByRole('heading', { name: 'SMS & WhatsApp' }) });
  await expect(panel.getByText('+442079460101').first()).toBeVisible();
  await expect(panel.getByText('Twilio SMS not connected')).toBeVisible();

  await recordConsent(page, 'Opted out', `Asked us to stop texts on a call (${id})`);
  await expect(panel.getByText('Opted out').first()).toBeVisible();
  await panel.getByRole('button', { name: 'Send text' }).click();
  const send = page.getByRole('dialog', { name: 'Send a text message' });
  await send.getByLabel('Message').fill(`Hi {{contact.first_name}}, blocked check ${id}`);
  await send.getByRole('button', { name: 'Send SMS' }).click();
  await expect(send.getByRole('status').filter({ hasText: /\S/ })).toContainText('Blocked');
  await expect(send.getByRole('status').filter({ hasText: /\S/ })).toContainText('opted out of SMS');
  await send.getByRole('button', { name: 'Close' }).last().click();

  await recordConsent(page, 'Opted in', `Ticked SMS updates on the booking form (${id})`);
  await panel.getByRole('button', { name: 'Send text' }).click();
  await send.getByLabel('Message').fill(`Hi {{contact.first_name}}, preview check ${id}`);
  await send.getByRole('button', { name: 'Send SMS' }).click();
  await expect(send.getByRole('status').filter({ hasText: /\S/ })).toContainText('Not sent');
  await expect(send.getByRole('status').filter({ hasText: /\S/ })).toContainText('developer preview never contacts SMS or WhatsApp providers');

  // WhatsApp outside the 24-hour window needs an approved template, and says so before anything is sent.
  await choose(page, send, 'Channel', /^WhatsApp/);
  await expect(send.getByText('More than 24 hours since the customer last messaged')).toBeVisible();
  await send.getByRole('button', { name: 'Close' }).last().click();

  await expect(panel.getByText(`Hi Claire, preview check ${id}`)).toBeVisible();
  const view = await json<ContactChannels>(await page.request.get('/api/console/channels/contacts/1'));
  expect(view.consent.sms.status).toBe('opted_in');
  expect(view.messages.filter(item => item.body.endsWith(id)).map(item => item.status).sort()).toEqual(['blocked', 'not_sent']);
  await evidence(page, testInfo, '/crm/contacts/1-channels');

  // A phone loads the record at its own width (the Astryx shell chooses its mobile layout on load).
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(panel.getByText(`Hi Claire, preview check ${id}`)).toBeVisible();
  expect(await horizontalOverflow(page)).toEqual([]);

  await page.goto('/sales/inbox');
  await page.getByRole('radio', { name: 'Texts' }).or(page.getByRole('button', { name: 'Texts' })).first().click();
  await expect(page.getByText(`Hi Claire, preview check ${id}`)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open contact to reply' }).first()).toBeVisible();
  expect(await horizontalOverflow(page)).toEqual([]);
  await evidence(page, testInfo, '/sales/inbox-texts');
  await page.setViewportSize({ width: 1440, height: 900 });
  expect(guard.problems()).toEqual([]);
});
