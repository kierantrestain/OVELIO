import type { ChatList, ChatSettings } from '../../../src/contracts/chat';
import type { ContactProfile } from '../../../src/contracts/crm';
import { evidence, expect, horizontalOverflow, isPreviewRun, json, test, unique } from './fixtures';

// V2 CRM acceptance (calendar change tracking and website live chat), driven through the browser.
test.skip(!isPreviewRun, 'Preview harness only: npm run build && npm run test:e2e:preview');

test('CAL-13 the calendar shows conflicts and change tracking without inventing a connection', async ({ page, guard }, testInfo) => {
  await page.goto('/sales/calendar');
  await expect(page.getByRole('heading', { name: 'Calendar conflicts' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'No open conflicts' })).toBeVisible();
  await expect(page.getByText('Changes checked')).toHaveCount(0);
  expect(await horizontalOverflow(page)).toEqual([]);
  await evidence(page, testInfo, '/sales/calendar-conflicts');
  expect(guard.problems()).toEqual([]);
});

test('CHN-01..05 a phone visitor chats from a website and the team assigns, answers and closes it', async ({ page, browser, baseURL, guard }, testInfo) => {
  const origin = new URL(baseURL!).origin;
  const id = unique();
  const email = `chat.${id}@example.test`;
  const original = await json<ChatSettings>(await page.request.get('/api/console/sales/chat-settings'));
  await page.goto('/sales/inbox');
  await page.getByRole('radio', { name: 'Live chat' }).or(page.getByRole('button', { name: 'Live chat' })).first().click();
  await page.getByRole('button', { name: 'Chat settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Chat settings' });
  const enabled = dialog.getByRole('switch', { name: 'Turn on live chat' });
  if (!await enabled.isChecked()) await enabled.click();
  await dialog.getByLabel('Greeting').fill('Hi! The sample team replies here.');
  await dialog.getByRole('button', { name: 'Save chat settings' }).click();
  await expect(page.getByText('Chat settings saved.').first()).toBeVisible();
  await expect(page.getByText('Live chat on')).toBeVisible();

  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const visitor = await phone.newPage();
    // A same-origin host page stands in for a customer website that embeds the widget.
    await visitor.route(`${origin}/chat-host-fixture`, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="en"><head>'
      + '<meta name="viewport" content="width=device-width, initial-scale=1"><title>Sample website</title></head>'
      + '<body><main><h1>Sample website</h1></main><script src="/api/public/chat/widget.js" async></script></body></html>' }));
    await visitor.goto(`${origin}/chat-host-fixture`);
    await visitor.getByRole('button', { name: 'Chat with us' }).click();
    await expect(visitor.getByText('Hi! The sample team replies here.')).toBeVisible();
    await visitor.getByLabel('Message', { exact: true }).fill('Do you offer onboarding?');
    await visitor.getByLabel('Email (optional, so we can follow up)').fill(email);
    await visitor.getByRole('checkbox', { name: /Email me news and offers/ }).check();
    expect(await horizontalOverflow(visitor)).toEqual([]);
    await evidence(visitor, testInfo, '/chat-widget-mobile');
    await visitor.getByRole('button', { name: 'Send' }).click();
    await expect(visitor.getByRole('list', { name: 'Messages' }).getByText('Do you offer onboarding?')).toBeVisible();
    await expect(visitor.getByLabel('Email (optional, so we can follow up)')).toBeHidden();

    await page.reload();
    await page.getByRole('radio', { name: 'Live chat' }).or(page.getByRole('button', { name: 'Live chat' })).first().click();
    await page.getByRole('button', { name: `Open chat with ${email}` }).click();
    const drawer = page.getByRole('dialog', { name: `Chat with ${email}` });
    await expect(drawer.getByText('Do you offer onboarding?')).toBeVisible();
    await drawer.getByRole('button', { name: 'Assign to me' }).click();
    await expect(page.getByText('Chat assigned to you.').first()).toBeVisible();
    await drawer.getByLabel('Reply').fill('Yes, every plan includes onboarding.');
    await drawer.getByRole('button', { name: 'Send reply' }).click();
    await expect(page.getByText('Reply sent.').first()).toBeVisible();
    await expect(visitor.getByText('Yes, every plan includes onboarding.')).toBeVisible({ timeout: 15_000 });
    await evidence(page, testInfo, '/sales/inbox-live-chat');
    await drawer.getByRole('button', { name: 'Close chat' }).click();
    await expect(drawer.getByRole('button', { name: 'Reopen chat' })).toBeVisible();

    const closed = await json<ChatList>(await page.request.get('/api/console/sales/chats?status=closed'));
    const chat = closed.items.find(item => item.visitorLabel === email);
    expect(chat?.firstResponseSeconds).not.toBeNull();
    const profile = await json<ContactProfile>(await page.request.get(`/api/console/crm/contacts/${chat!.contactId}/profile`));
    expect(profile.events.some(event => event.type === 'chat.started' && event.entityId === chat?.id)).toBe(true);
  } finally {
    await phone.close();
    await page.request.patch('/api/console/sales/chat-settings', { headers: { origin }, data: original });
  }
  expect(guard.problems()).toEqual([]);
});
