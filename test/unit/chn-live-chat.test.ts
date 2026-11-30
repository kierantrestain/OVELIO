import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import type { User } from '../../src/contracts';
import type { ChatDetail, ChatList, ChatSettings, PublicChatConfig, PublicChatState } from '../../src/contracts/chat';

process.env.OVELIO_DEV_PREVIEW = 'true';
process.env.OVELIO_EMBEDDED_DB = 'true';
process.env.APP_ORIGIN = 'http://localhost:3208';
delete process.env.DATABASE_URL;

const { db } = await import('../../src/server/db');
const { devPreviewContacts, devPreviewTeam } = await import('../../src/server/dev-preview');
const { crmModule } = await import('../../src/server/crm/module');
const { liveChatPageTag } = await import('../../src/server/crm/chat');
const { pollChat, publicChatConfig, publicChatPreflight, publicChatRoute, sendChat, startChat } = await import('../../src/server/crm/chat-public');
const { chatWidgetScript } = await import('../../src/server/crm/chat-widget');
const { flowTriggerSpecs } = await import('../../src/contracts/journeys');
const { platformEventTypes } = await import('../../src/contracts/platform');
const [admin, marketer, analyst] = devPreviewTeam();
after(() => db.close());

const site = 'https://www.example.test';
const settings: ChatSettings = {
  enabled: true, showOnPages: false, greeting: 'Hello from the fixture team.', offlineMessage: 'We reply by email.', allowedOrigins: [site],
};

async function consoleEndpoint<T>(user: User, method: string, path: string, body?: object, search = '') {
  const entry = crmModule.endpoints.find(item => item.method === method && item.path.test(path));
  assert.ok(entry, path);
  const request = new Request(`${process.env.APP_ORIGIN}/api/console/${path}${search}`, {
    method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
  });
  const result = await entry.handler({ request, user, params: entry.path.exec(path)!.slice(1), query: new URL(request.url).searchParams });
  return (result instanceof Response ? await result.json() : result) as T;
}

let ip = 0;
function visitor(path: string, init: { method?: string; body?: object; token?: string; origin?: string | null; address?: string } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-forwarded-for': init.address ?? `198.51.100.${++ip}` };
  if (init.origin !== null) headers.origin = init.origin ?? site;
  if (init.token) headers['x-ovelio-chat-token'] = init.token;
  return new Request(`${process.env.APP_ORIGIN}/api/public/chat${path}`, {
    method: init.method ?? 'GET', headers, body: init.body ? JSON.stringify(init.body) : undefined,
  });
}
const start = (body: object, options: Parameters<typeof visitor>[1] = {}) => {
  const request = visitor('', { ...options, method: 'POST', body });
  return publicChatRoute(request, context => startChat(request, context));
};
const send = (token: string, body: object, options: Parameters<typeof visitor>[1] = {}) => {
  const request = visitor('/messages', { ...options, method: 'POST', body, token });
  return publicChatRoute(request, context => sendChat(request, context));
};
const poll = (token: string, after = 0) => {
  const request = visitor(`/messages?after=${after}`, { token });
  return publicChatRoute(request, context => pollChat(request, context));
};

test('CHN-01 the widget is off until an admin enables it for allowed websites', async () => {
  assert.deepEqual(await (await publicChatConfig(visitor('/config'))).json(), { enabled: false });
  assert.equal((await start({ message: 'Hello', clientId: randomUUID() })).status, 404);
  const save = crmModule.endpoints.find(item => item.method === 'PATCH' && item.path.test('sales/chat-settings'));
  assert.equal(save?.role, 'admin');
  assert.equal(crmModule.endpoints.find(item => item.method === 'GET' && item.path.test('sales/chats'))?.role, 'marketer');
  await assert.rejects(consoleEndpoint(admin, 'PATCH', 'sales/chat-settings', { ...settings, allowedOrigins: ['https://www.example.test/path'] }), /origin/);
  const saved = await consoleEndpoint<ChatSettings>(admin, 'PATCH', 'sales/chat-settings', { ...settings, allowedOrigins: [site + '/', site] });
  assert.deepEqual(saved.allowedOrigins, [site]);

  const config = await publicChatConfig(visitor('/config'));
  assert.equal(config.headers.get('access-control-allow-origin'), site);
  const body = await config.json() as PublicChatConfig;
  assert.equal(body.enabled, true);
  assert.ok(body.enabled && !body.online && body.offlineMessage === 'We reply by email.', 'the widget is offline until a teammate opens chats');
  assert.deepEqual(await (await publicChatConfig(visitor('/config', { origin: 'https://other.example.test' }))).json(), { enabled: false });
  const blocked = await start({ message: 'Hello', clientId: randomUUID() }, { origin: 'https://other.example.test' });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.headers.get('access-control-allow-origin'), null);
  const preflight = await publicChatPreflight(visitor('', { method: 'OPTIONS' }));
  assert.match(preflight.headers.get('access-control-allow-headers') ?? '', /x-ovelio-chat-token/);

  const script = chatWidgetScript();
  assert.doesNotThrow(() => new Function(script));
  assert.ok(!script.includes('innerHTML'), 'visitor and team messages are inserted as text');
  assert.equal(await liveChatPageTag(), '');
  await consoleEndpoint(admin, 'PATCH', 'sales/chat-settings', { ...settings, showOnPages: true });
  assert.equal(await liveChatPageTag(), '<script src="/api/public/chat/widget.js" async></script>');
});

test('CHN-02 visitors chat with a token, consent needs the ticked box, and timeline events follow the contact', async () => {
  const honeypot = await start({ message: 'Buy now', clientId: randomUUID(), website: 'https://spam.example.test' });
  assert.equal(honeypot.status, 201);
  assert.equal((await db.query('SELECT 1 FROM chat_conversations')).rowCount, 0, 'the honeypot stores nothing');
  assert.equal((await start({ message: 'x'.repeat(2001), clientId: randomUUID() })).status, 400);
  assert.equal((await start({ message: ' \u0000‮ ', clientId: randomUUID() })).status, 400);

  const anonymous = await start({ message: 'Just‮ browsing\u0007', clientId: randomUUID(), pageUrl: site + '/pricing' });
  assert.equal(anonymous.status, 201);
  const opened = await anonymous.json() as PublicChatState & { token: string };
  assert.match(opened.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(opened.emailSaved, false);
  assert.deepEqual(opened.messages.map(item => [item.author, item.body]), [['visitor', 'Just browsing']]);
  const stored = (await db.query<{ token_hash: string }>('SELECT token_hash FROM chat_conversations')).rows[0];
  assert.equal(stored.token_hash, createHash('sha256').update('chat:' + opened.token).digest('hex'), 'only the token hash is stored');
  assert.equal((await poll('A'.repeat(43))).status, 404);
  assert.equal((await db.query("SELECT 1 FROM events WHERE type LIKE 'chat.%'")).rowCount, 0, 'anonymous chats stay off contact timelines');

  const withoutConsent = await send(opened.token, { message: 'My email is below', clientId: randomUUID(), email: 'chat-visitor@example.test', consent: false });
  assert.equal(((await withoutConsent.json()) as PublicChatState).emailSaved, true);
  const person = devPreviewContacts().find(item => item.email === 'chat-visitor@example.test');
  assert.ok(person);
  assert.equal(person.consent, 'unknown', 'an email alone records no consent');

  const consenting = await start({ message: 'Tell me about plans', clientId: randomUUID(), email: 'chat-optin@example.test', consent: true, name: 'Fixture Visitor', pageUrl: site + '/plans' });
  const second = await consenting.json() as PublicChatState & { token: string };
  assert.equal(second.emailSaved, true);
  const optedIn = devPreviewContacts().find(item => item.email === 'chat-optin@example.test');
  assert.equal(optedIn?.consent, 'opted_in');
  assert.match(optedIn?.consentHistory?.[0]?.evidence ?? '', /Live chat consent checkbox .* on https:\/\/www\.example\.test\/plans at /);
  const events = (await db.query<{ type: string; contact_id: string; entity_type: string }>(
    "SELECT type, contact_id, entity_type FROM events WHERE type LIKE 'chat.%' ORDER BY occurred_at, type")).rows;
  assert.deepEqual(events.map(row => row.type).sort(), ['chat.message_received', 'chat.message_received', 'chat.started', 'chat.started']);
  assert.ok(events.every(row => row.entity_type === 'chat' && row.contact_id));

  const repeated = randomUUID();
  await send(second.token, { message: 'Same message', clientId: repeated });
  await send(second.token, { message: 'Same message', clientId: repeated });
  const polled = await (await poll(second.token, Number(second.messages[0].id))).json() as PublicChatState;
  assert.deepEqual(polled.messages.map(item => item.body), ['Same message'], 'a retried send is stored once');
  let limited = 0;
  for (let index = 0; index < 16; index += 1) {
    if ((await send(second.token, { message: `Burst ${index}`, clientId: randomUUID() })).status === 429) limited += 1;
  }
  assert.ok(limited > 0, 'each conversation is rate limited');
  const address = '203.0.113.9';
  const starts = await Promise.all(Array.from({ length: 6 }, () => start({ message: 'Hi', clientId: randomUUID() }, { address })));
  assert.ok(starts.some(response => response.status === 429), 'starting chats is rate limited per address');
});

test('CHN-03 the team lists, assigns, answers and closes chats with response times', async () => {
  const started = await start({ message: 'Can someone help?', clientId: randomUUID(), name: 'Assignment Visitor' });
  const { token } = await started.json() as { token: string };
  const list = await consoleEndpoint<ChatList>(marketer, 'GET', 'sales/chats');
  assert.equal(list.enabled, true);
  const chat = list.items.find(item => item.visitorLabel === 'Assignment Visitor');
  assert.ok(chat?.awaitingSince, 'unanswered chats show how long the visitor has waited');
  assert.equal(chat.assignee, null);
  const online = await (await publicChatConfig(visitor('/config'))).json() as PublicChatConfig;
  assert.ok(online.enabled && online.online, 'opening the chat inbox shows the team as online');

  await assert.rejects(consoleEndpoint(marketer, 'PATCH', `sales/chats/${chat.id}`, { assigneeId: analyst.id }), /active teammate/);
  const assigned = await consoleEndpoint<ChatDetail>(marketer, 'PATCH', `sales/chats/${chat.id}`, { assigneeId: admin.id });
  assert.equal(assigned.assignee?.id, admin.id);
  const notice = (await db.query<{ href: string }>("SELECT href FROM notifications WHERE user_id = $1 AND kind = 'chat.assigned'", [admin.id])).rows;
  assert.deepEqual(notice.map(row => row.href), [`/sales/inbox?chat=${chat.id}`]);
  const mine = await consoleEndpoint<ChatList>(admin, 'GET', 'sales/chats', undefined, '?assignment=mine');
  assert.deepEqual(mine.items.map(item => item.id), [chat.id]);

  const replied = await consoleEndpoint<ChatDetail>(marketer, 'POST', `sales/chats/${chat.id}/messages`, { body: 'Happy to help.' });
  assert.equal(replied.awaitingSince, null);
  assert.ok(replied.firstResponseSeconds !== null && replied.firstResponseSeconds >= 0);
  assert.equal(replied.messages.at(-1)?.authorName, marketer.name);
  const seen = await (await poll(token)).json() as PublicChatState;
  assert.deepEqual(seen.messages.map(item => [item.author, item.body]), [['visitor', 'Can someone help?'], ['team', 'Happy to help.']]);
  assert.ok(!JSON.stringify(seen).includes(marketer.name), 'visitors do not see teammate names');

  await send(token, { message: 'One more question', clientId: randomUUID() });
  const waiting = (await db.query("SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'chat.waiting'", [admin.id])).rowCount;
  assert.equal(waiting, 1, 'the assignee hears about new visitor messages');
  const closed = await consoleEndpoint<ChatDetail>(admin, 'PATCH', `sales/chats/${chat.id}`, { status: 'closed' });
  assert.equal(closed.status, 'closed');
  await assert.rejects(consoleEndpoint(admin, 'POST', `sales/chats/${chat.id}/messages`, { body: 'Late reply' }), /Reopen/);
  assert.ok(!(await consoleEndpoint<ChatList>(admin, 'GET', 'sales/chats')).items.some(item => item.id === chat.id));
  assert.ok((await consoleEndpoint<ChatList>(admin, 'GET', 'sales/chats', undefined, '?status=closed')).items.some(item => item.id === chat.id));
  const reopened = await (await send(token, { message: 'Actually, one more thing', clientId: randomUUID() })).json() as PublicChatState;
  assert.equal(reopened.status, 'open', 'a visitor message reopens a closed chat');
  const summary = await consoleEndpoint<ChatList>(admin, 'GET', 'sales/chats');
  assert.ok(summary.medianFirstResponseSeconds !== null);
});

test('CHN-04 chat.started is a workflow trigger and both chat events are platform events', () => {
  assert.ok(platformEventTypes.includes('chat.started') && platformEventTypes.includes('chat.message_received'));
  assert.equal(flowTriggerSpecs.find(spec => spec.type === 'chat.started')?.label, 'Live chat started');
});
