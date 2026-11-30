// CHN-10..17: Twilio SMS and WhatsApp Cloud API channels. Provider calls go to an injected fetch fixture; no live
// Twilio or Meta account is used, so request and webhook shapes follow the providers' published formats.
import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { after, beforeEach, test } from 'node:test';

process.env.OVELIO_DEV_PREVIEW = 'true';
delete process.env.DATABASE_URL;
process.env.APP_ORIGIN = 'https://crm.ovelio.test';
process.env.MAILBOX_ENCRYPTION_KEY = randomBytes(32).toString('base64');

const { db } = await import('../../src/server/db');
const providers = await import('../../src/server/channels/providers');
const messaging = await import('../../src/server/channels/messaging');
const webhooks = await import('../../src/server/channels/webhooks');
const { channelsModule, contactChannels } = await import('../../src/server/channels/module');
const { listEvents } = await import('../../src/server/events');
const { searchContacts } = await import('../../src/server/directory');

after(async () => { await db.close(); });

const ACCOUNT = 'AC' + 'a1'.repeat(16);
const TOKEN = 'twilio-auth-token-' + 'f'.repeat(14);
const SENDER = '+447700900001';
const PHONE_ID = '1098765432101';
const ACCESS = 'EAAG' + 'x'.repeat(40);
const APP_SECRET = 'meta-app-secret-' + '9'.repeat(16);
const VERIFY = 'verify-token-' + '7'.repeat(16);
const admin = '00000000-0000-4000-8000-000000000001';

type Call = { url: string; init: RequestInit };
let calls: Call[] = [];
let reply: (call: Call) => Response = () => Response.json({ sid: 'SM' + randomBytes(16).toString('hex'), status: 'queued' }, { status: 201 });
const fixture = (async (input: string | URL | Request, init?: RequestInit) => {
  const call = { url: String(input), init: init ?? {} };
  calls.push(call);
  return reply(call);
}) as typeof fetch;
beforeEach(() => { calls = []; reply = () => Response.json({ sid: 'SM' + randomBytes(16).toString('hex'), status: 'queued' }, { status: 201 }); });

const [claire] = await searchContacts('claire');
const claireId = claire.id;
const clairePhone = '+442079460101';

function twilioRequest(kind: 'inbound' | 'status', fields: Record<string, string>, options: { token?: string; tamper?: boolean } = {}) {
  const params = new URLSearchParams({ AccountSid: ACCOUNT, ...fields });
  const publicUrl = `https://crm.ovelio.test/api/public/channels/twilio/${kind}`;
  const signature = webhooks.twilioSignature(options.token ?? TOKEN, publicUrl, params);
  if (options.tamper) params.set('Body', 'changed in transit');
  // Behind Caddy the app sees its internal address; the signature covers the public URL.
  return new Request(`http://app:3000/api/public/channels/twilio/${kind}`, {
    method: 'POST', body: params.toString(),
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': signature },
  });
}

function metaRequest(payload: unknown, secret = APP_SECRET) {
  const raw = Buffer.from(JSON.stringify(payload));
  return new Request('http://app:3000/api/public/channels/whatsapp', {
    method: 'POST', body: raw, headers: { 'content-type': 'application/json', 'x-hub-signature-256': webhooks.metaSignature(secret, raw) },
  });
}

const metaPayload = (value: Record<string, unknown>, phoneNumberId = PHONE_ID) => ({
  object: 'whatsapp_business_account',
  entry: [{ id: '1234567890', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '447700900002', phone_number_id: phoneNumberId }, ...value } }] }],
});

const endpoint = (method: string, path: string) => {
  const entry = channelsModule.endpoints.find(item => item.method === method && item.path.test(path));
  assert.ok(entry, `${method} ${path} is registered`);
  return entry;
};

test('CHN-10 provider settings are truthful when absent, store secrets sealed and never return them', async () => {
  providers.setChannelFetch(null);
  const before = await providers.providerStatus('twilio');
  assert.equal(before.connected, false);
  assert.match(before.blockers[0], /developer preview never contacts/);
  await assert.rejects(providers.saveProvider('twilio', { accountSid: ACCOUNT, sender: SENDER, authToken: TOKEN }, admin), /developer preview/);

  providers.setChannelFetch(fixture);
  await assert.rejects(providers.saveProvider('twilio', { accountSid: ACCOUNT, sender: SENDER }, admin), /auth token/);
  await assert.rejects(providers.saveProvider('twilio', { accountSid: 'AC123', sender: SENDER, authToken: TOKEN }, admin), /Account SID/);
  const saved = await providers.saveProvider('twilio', { accountSid: ACCOUNT, sender: SENDER, authToken: TOKEN }, admin);
  assert.equal(saved.connected, true);
  assert.deepEqual(saved.secretsSaved, ['authToken']);
  assert.deepEqual(saved.webhooks.map(item => item.url), [
    'https://crm.ovelio.test/api/public/channels/twilio/inbound', 'https://crm.ovelio.test/api/public/channels/twilio/status']);
  // A blank secret keeps the saved one.
  await providers.saveProvider('twilio', { accountSid: ACCOUNT, sender: SENDER, authToken: '' }, admin);
  assert.equal((await providers.twilioConfig())?.authToken, TOKEN);
  await providers.saveProvider('whatsapp', { phoneNumberId: PHONE_ID, accessToken: ACCESS, appSecret: APP_SECRET, verifyToken: VERIFY }, admin);

  const stored = (await db.query<{ secrets_enc: string; settings: unknown }>('SELECT secrets_enc, settings FROM channel_providers')).rows;
  const listed = JSON.stringify(await endpoint('GET', 'channels/settings').handler({} as never));
  for (const value of [TOKEN, ACCESS, APP_SECRET, VERIFY]) {
    assert.ok(!JSON.stringify(stored).includes(value), 'secrets are sealed at rest');
    assert.ok(!listed.includes(value), 'secrets are never returned');
  }
  assert.equal(endpoint('PATCH', 'channels/settings/twilio').role, 'admin');
  assert.equal(endpoint('DELETE', 'channels/settings/whatsapp').role, 'admin');
});

test('CHN-11 SMS needs channel consent with evidence, checked immediately before the provider call', async () => {
  const blocked = await messaging.sendSms({ contactId: claireId, body: 'Hi {{contact.first_name}}', source: 'test' });
  assert.equal(blocked.status, 'blocked');
  assert.match(blocked.reason, /no SMS consent is recorded for \+442079460101/);
  assert.equal(calls.length, 0, 'the provider is not called without consent');
  // Email consent (Claire is opted in to email) does not count for SMS.
  await assert.rejects(messaging.recordChannelConsent({ channel: 'sms', address: clairePhone, status: 'opted_in', evidence: '', source: 'test' }), /Record where/);
  await messaging.recordChannelConsent({ channel: 'sms', address: clairePhone, contactId: claireId, status: 'opted_in', evidence: 'Ticked SMS updates on the booking form', source: 'test' });

  const sent = await messaging.sendSms({ contactId: claireId, body: 'Hi {{contact.first_name}}, your demo is confirmed.', source: 'test', idempotencyKey: 'chn-11-a' });
  assert.equal(sent.status, 'sent', sent.reason);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `https://api.twilio.com/2010-04-01/Accounts/${ACCOUNT}/Messages.json`);
  assert.equal((calls[0].init.headers as Record<string, string>).authorization, 'Basic ' + Buffer.from(`${ACCOUNT}:${TOKEN}`).toString('base64'));
  const form = new URLSearchParams(String(calls[0].init.body));
  assert.deepEqual(Object.fromEntries(form), {
    To: clairePhone, Body: 'Hi Claire, your demo is confirmed.', From: SENDER, StatusCallback: 'https://crm.ovelio.test/api/public/channels/twilio/status',
  });
  const events = await listEvents({ contactId: claireId, types: ['sms.sent'] });
  assert.ok(events.some(event => event.entityId === sent.messageId), 'sms.sent is on the contact timeline');

  await messaging.recordChannelConsent({ channel: 'sms', address: clairePhone, contactId: claireId, status: 'opted_out', evidence: 'Asked us on a call to stop texts', source: 'test' });
  const after = await messaging.sendSms({ contactId: claireId, body: 'One more thing', source: 'test' });
  assert.equal(after.status, 'blocked');
  assert.match(after.reason, /opted out of SMS \(Asked us on a call to stop texts\)/);
  assert.equal(calls.length, 1);
  await messaging.recordChannelConsent({ channel: 'sms', address: clairePhone, contactId: claireId, status: 'opted_in', evidence: 'Re-subscribed on the website', source: 'test' });
});

test('CHN-12 sends return sent, blocked, failed or not_sent with the reason and an idempotency key never sends twice', async () => {
  const first = await messaging.sendSms({ to: clairePhone, body: 'Reminder', source: 'test', idempotencyKey: 'chn-12-once' });
  const again = await messaging.sendSms({ to: clairePhone, body: 'Reminder', source: 'test', idempotencyKey: 'chn-12-once' });
  assert.equal(first.status, 'sent');
  assert.deepEqual({ ...again, duplicate: false }, first);
  assert.equal(again.duplicate, true);
  assert.equal(calls.length, 1);

  reply = () => Response.json({ code: 21610, message: 'Attempt to send to unsubscribed recipient', status: 400 }, { status: 400 });
  const refused = await messaging.sendSms({ to: clairePhone, body: 'Offer', source: 'test' });
  assert.equal(refused.status, 'blocked');
  assert.match(refused.reason, /replied STOP/);
  assert.equal((await messaging.channelConsent('sms', clairePhone)).status, 'opted_out', 'the provider opt-out is recorded with evidence');
  await messaging.recordChannelConsent({ channel: 'sms', address: clairePhone, status: 'opted_in', evidence: 'Replied START (test)', source: 'test' });

  reply = () => Response.json({ code: 21211, message: "The 'To' number is not a valid phone number.", status: 400 }, { status: 400 });
  const failed = await messaging.sendSms({ to: clairePhone, body: 'Offer', source: 'test' });
  assert.deepEqual([failed.status, failed.reason], ['failed', "Twilio refused the message (21211): The 'To' number is not a valid phone number."]);

  reply = () => { throw new TypeError('fetch failed'); };
  const unreachable = await messaging.sendSms({ to: clairePhone, body: 'Offer', source: 'test' });
  assert.equal(unreachable.status, 'failed');
  assert.match(unreachable.reason, /could not be reached/);

  providers.setChannelFetch(null);
  try {
    const preview = await messaging.sendSms({ to: clairePhone, body: 'Offer', source: 'test' });
    assert.equal(preview.status, 'not_sent');
    assert.match(preview.reason, /developer preview never contacts SMS or WhatsApp providers/);
  } finally {
    providers.setChannelFetch(fixture);
  }
  const stored = (await db.query<{ status: string; status_reason: string }>(`SELECT status, status_reason FROM channel_messages WHERE id = $1`, [failed.messageId])).rows[0];
  assert.deepEqual(stored, { status: 'failed', status_reason: failed.reason });
  await assert.rejects(messaging.sendSms({ to: '020 7946 0101', body: 'x', source: 'test' }), /international format/);
  assert.equal(messaging.normalizePhone('+44 (0)20 7946-0101'), clairePhone);
  assert.equal(messaging.normalizePhone('0044 20 7946 0101'), clairePhone);
});

test('CHN-13 WhatsApp sends free-form only inside the 24-hour window and otherwise needs an approved template', async () => {
  const phone = '+447700900123';
  reply = () => Response.json({ messaging_product: 'whatsapp', contacts: [{ input: phone.slice(1), wa_id: phone.slice(1) }], messages: [{ id: 'wamid.' + calls.length + randomUUID() }] });
  await messaging.recordChannelConsent({ channel: 'whatsapp', address: phone, status: 'opted_in', evidence: 'Opted in to WhatsApp updates at checkout', source: 'test' });
  const closed = await messaging.sendWhatsApp({ to: phone, body: 'Free text', source: 'test' });
  assert.equal(closed.status, 'blocked');
  assert.match(closed.reason, /24-hour customer-service window is closed/);
  assert.equal(calls.length, 0);

  const template = await messaging.sendWhatsApp({ to: phone, template: { name: 'order_update', language: 'en_GB', parameters: ['A-1042'] }, source: 'test' });
  assert.equal(template.status, 'sent', template.reason);
  assert.equal(calls[0].url, `https://graph.facebook.com/v23.0/${PHONE_ID}/messages`);
  assert.equal((calls[0].init.headers as Record<string, string>).authorization, `Bearer ${ACCESS}`);
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), {
    messaging_product: 'whatsapp', recipient_type: 'individual', to: '447700900123', type: 'template',
    template: { name: 'order_update', language: { code: 'en_GB' }, components: [{ type: 'body', parameters: [{ type: 'text', text: 'A-1042' }] }] },
  });

  // The customer writes in, which opens the window for free-form replies.
  const inbound = await webhooks.receiveWhatsApp(metaRequest(metaPayload({
    contacts: [{ profile: { name: 'Robin Example' }, wa_id: '447700900123' }],
    messages: [{ from: '447700900123', id: 'wamid.inbound-1', timestamp: String(Math.floor(Date.now() / 1000) - 60), type: 'text', text: { body: 'Where is my order?' } }],
  })));
  assert.equal(inbound.status, 200);
  const windowEnds = await messaging.whatsappWindowEndsAt(phone);
  assert.ok(windowEnds && windowEnds.getTime() > Date.now() + 23 * 3_600_000);
  const open = await messaging.sendWhatsApp({ to: phone, body: 'It ships today.', source: 'test' });
  assert.equal(open.status, 'sent', open.reason);
  assert.deepEqual(JSON.parse(String(calls[1].init.body)).text, { preview_url: false, body: 'It ships today.' });

  reply = () => Response.json({ error: { message: 'Re-engagement message', code: 131047, error_data: { details: 'More than 24 hours have passed' } } }, { status: 400 });
  const late = await messaging.sendWhatsApp({ to: phone, body: 'Still there?', source: 'test' });
  assert.deepEqual([late.status, /window has closed/.test(late.reason)], ['blocked', true]);
});

test('CHN-14 Twilio webhooks are verified, idempotent, match contacts by phone and honour STOP and START', async () => {
  const sid = 'SM' + 'b2'.repeat(16);
  await assert.rejects(webhooks.receiveTwilio('inbound', twilioRequest('inbound', { MessageSid: sid, From: clairePhone, To: SENDER, Body: 'Hello' }, { tamper: true })), /signature/);
  await assert.rejects(webhooks.receiveTwilio('inbound', twilioRequest('inbound', { MessageSid: sid, From: clairePhone, To: SENDER, Body: 'Hello' }, { token: 'wrong-token-value-123' })), /signature/);
  assert.equal((await db.query('SELECT 1 FROM channel_messages WHERE provider_message_id = $1', [sid])).rows.length, 0, 'nothing stored from a bad signature');

  for (let i = 0; i < 2; i++) {
    const response = await webhooks.receiveTwilio('inbound', twilioRequest('inbound', { MessageSid: sid, From: clairePhone, To: SENDER, Body: 'Can we move the demo?' }));
    assert.equal(response.status, 200);
    assert.match(await response.text(), /<Response><\/Response>/);
  }
  const rows = (await db.query<{ contact_id: string; body: string }>('SELECT contact_id, body FROM channel_messages WHERE provider_message_id = $1', [sid])).rows;
  assert.deepEqual(rows, [{ contact_id: String(claireId), body: 'Can we move the demo?' }], 'a redelivery is stored once, on the contact with that phone number');
  const received = (await listEvents({ contactId: claireId, types: ['sms.received'] })).filter(event => event.properties.preview === 'Can we move the demo?');
  assert.equal(received.length, 1);

  await webhooks.receiveTwilio('inbound', twilioRequest('inbound', { MessageSid: 'SM' + 'c3'.repeat(16), From: clairePhone, To: SENDER, Body: ' stop ' }));
  const stopped = await messaging.channelConsent('sms', clairePhone);
  assert.equal(stopped.status, 'opted_out');
  assert.match(stopped.evidence, /Replied "stop" by SMS from \+442079460101/);
  assert.equal((await messaging.sendSms({ contactId: claireId, body: 'Offer', source: 'test' })).status, 'blocked');
  await webhooks.receiveTwilio('inbound', twilioRequest('inbound', { MessageSid: 'SM' + 'd4'.repeat(16), From: clairePhone, To: SENDER, Body: 'START' }));
  assert.equal((await messaging.channelConsent('sms', clairePhone)).status, 'opted_in');

  // An unknown number becomes a contact that carries the phone number.
  await webhooks.receiveTwilio('inbound', twilioRequest('inbound', { MessageSid: 'SM' + 'e5'.repeat(16), From: '+447700900555', To: SENDER, Body: 'Hi, is this the studio?' }));
  const created = (await db.query<{ contact_id: string }>(`SELECT contact_id FROM channel_messages WHERE provider_message_id = $1`, ['SM' + 'e5'.repeat(16)])).rows[0];
  const unknown = await contactChannels(Number(created.contact_id));
  assert.equal(unknown.phone, '+447700900555');
  assert.equal(unknown.consent.sms.status, 'none', 'writing in is not consent to marketing texts');

  await assert.rejects(webhooks.receiveTwilio('inbound', (() => {
    const params = new URLSearchParams({ AccountSid: 'AC' + '0'.repeat(32), MessageSid: sid, From: clairePhone, Body: 'x' });
    return new Request('http://app:3000/api/public/channels/twilio/inbound', { method: 'POST', body: params.toString(),
      headers: { 'x-twilio-signature': webhooks.twilioSignature(TOKEN, 'https://crm.ovelio.test/api/public/channels/twilio/inbound', params) } });
  })()), /another Twilio account/);
});

test('CHN-14 Twilio signature covers the public URL and the parameters sorted by name', () => {
  const params = new URLSearchParams({ To: '+447700900001', Body: 'Hi', From: '+447700900123' });
  const expected = createHmac('sha1', 'secret').update('https://crm.ovelio.test/hook?x=1BodyHiFrom+447700900123To+447700900001').digest('base64');
  assert.equal(webhooks.twilioSignature('secret', 'https://crm.ovelio.test/hook?x=1', params), expected);
  assert.equal(webhooks.verifyTwilioSignature('secret', 'https://crm.ovelio.test/hook?x=1', params, expected), true);
  assert.equal(webhooks.verifyTwilioSignature('secret', 'https://crm.ovelio.test/hook?x=2', params, expected), false);
  assert.equal(webhooks.verifyTwilioSignature('secret', 'https://crm.ovelio.test/hook?x=1', params, null), false);
});

test('CHN-15 delivery status callbacks update state only from signed provider data and never move backwards', async () => {
  let sid = '';
  reply = () => { sid = 'SM' + randomBytes(16).toString('hex'); return Response.json({ sid, status: 'queued' }, { status: 201 }); };
  const sent = await messaging.sendSms({ to: clairePhone, body: 'Status test', source: 'test' });
  const status = async () => (await db.query<{ delivery_status: string; delivery_error: string | null }>(
    'SELECT delivery_status, delivery_error FROM channel_messages WHERE id = $1', [sent.messageId])).rows[0];
  assert.equal((await status()).delivery_status, 'queued');
  await assert.rejects(webhooks.receiveTwilio('status', twilioRequest('status', { MessageSid: sid, MessageStatus: 'delivered' }, { token: 'not-the-token-123456' })), /signature/);
  assert.equal((await status()).delivery_status, 'queued');
  assert.equal((await webhooks.receiveTwilio('status', twilioRequest('status', { MessageSid: sid, MessageStatus: 'delivered' }))).status, 204);
  await webhooks.receiveTwilio('status', twilioRequest('status', { MessageSid: sid, MessageStatus: 'sent' }));
  assert.deepEqual(await status(), { delivery_status: 'delivered', delivery_error: null }, 'a late "sent" does not undo "delivered"');
  await webhooks.receiveTwilio('status', twilioRequest('status', { MessageSid: 'SM' + '0'.repeat(32), MessageStatus: 'failed' }));

  // WhatsApp statuses for the saved number only.
  const phone = '+447700900123';
  let wamid = '';
  reply = () => { wamid = 'wamid.' + randomUUID(); return Response.json({ messages: [{ id: wamid }] }); };
  const wa = await messaging.sendWhatsApp({ to: phone, template: { name: 'order_update', language: 'en' }, source: 'test' });
  await webhooks.receiveWhatsApp(metaRequest(metaPayload({ statuses: [{ id: wamid, status: 'read', timestamp: String(Math.floor(Date.now() / 1000)) }] }, '999999999')));
  await webhooks.receiveWhatsApp(metaRequest(metaPayload({ statuses: [{ id: wamid, status: 'failed', errors: [{ code: 131026, title: 'Message undeliverable' }] }] })));
  const row = (await db.query<{ delivery_status: string; delivery_error: string }>('SELECT delivery_status, delivery_error FROM channel_messages WHERE id = $1', [wa.messageId])).rows[0];
  assert.deepEqual(row, { delivery_status: 'failed', delivery_error: 'WhatsApp error 131026: Message undeliverable' });
});

test('CHN-15 Meta webhooks check X-Hub-Signature-256 over the raw body and answer the verify-token handshake', async () => {
  const challenge = (token: string) => new Request(`http://app:3000/api/public/channels/whatsapp?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(token)}&hub.challenge=1158201444`);
  const ok = await webhooks.verifyWhatsAppSubscription(challenge(VERIFY));
  assert.deepEqual([ok.status, await ok.text()], [200, '1158201444']);
  await assert.rejects(webhooks.verifyWhatsAppSubscription(challenge('guess-' + VERIFY)), /verify token/);

  const payload = metaPayload({ messages: [{ from: '447700900321', id: 'wamid.sig-test', type: 'text', text: { body: 'Hello' } }] });
  await assert.rejects(webhooks.receiveWhatsApp(metaRequest(payload, 'not-the-app-secret')), /signature/);
  const raw = Buffer.from(JSON.stringify(payload));
  const reordered = new Request('http://app:3000/api/public/channels/whatsapp', { method: 'POST', body: JSON.stringify(payload, null, 2),
    headers: { 'x-hub-signature-256': webhooks.metaSignature(APP_SECRET, raw) } });
  await assert.rejects(webhooks.receiveWhatsApp(reordered), /signature/, 'the signature covers the exact bytes');
  assert.equal((await db.query(`SELECT 1 FROM channel_messages WHERE provider_message_id = 'wamid.sig-test'`)).rows.length, 0);
  await webhooks.receiveWhatsApp(metaRequest(payload));
  await webhooks.receiveWhatsApp(metaRequest(payload));
  const stored = await db.query(`SELECT 1 FROM channel_messages WHERE provider_message_id = 'wamid.sig-test'`);
  assert.equal(stored.rows.length, 1);
  const events = (await listEvents({ types: ['whatsapp.received'] })).filter(event => event.properties.preview === 'Hello');
  assert.equal(events.length, 1);
});

test('CHN-16 the contact record shows channel consent, the window and messages, and sends manually through the console', async () => {
  const user = { id: '00000000-0000-4000-8000-000000000002', email: 'maya@ovelio.test', name: 'Maya Chen', role: 'marketer' as const };
  const consent = endpoint('POST', `channels/contacts/${claireId}/consent`);
  const send = endpoint('POST', `channels/contacts/${claireId}/send`);
  assert.equal(consent.role, 'marketer');
  assert.equal(send.role, 'marketer');
  assert.equal(endpoint('GET', `channels/contacts/${claireId}`).role, 'marketer');
  const call = async (entry: typeof send, body: unknown) => {
    const request = new Request('https://crm.ovelio.test/api/console/x', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
    const response = await entry.handler({ request, user, params: [String(claireId)], query: new URLSearchParams() }) as Response;
    return response.json();
  };
  const view = await call(consent, { channel: 'whatsapp', status: 'opted_in', evidence: 'Asked for WhatsApp updates in a call on 3 Nov' });
  assert.equal(view.phone, clairePhone);
  assert.equal(view.consent.whatsapp.status, 'opted_in');
  assert.equal(view.consent.sms.status, 'opted_in');
  assert.deepEqual(view.providers.sms, { connected: true, label: 'Twilio SMS' });
  const key = randomUUID();
  const first = await call(send, { channel: 'sms', body: 'Thanks for the call, {{contact.first_name}}!', idempotencyKey: key });
  const repeat = await call(send, { channel: 'sms', body: 'Thanks for the call, {{contact.first_name}}!', idempotencyKey: key });
  assert.equal(first.status, 'sent');
  assert.equal(repeat.duplicate, true);
  const closed = await call(send, { channel: 'whatsapp', body: 'Free text' });
  assert.equal(closed.status, 'blocked');
  const after = await contactChannels(claireId);
  assert.ok(after.messages.some(message => message.id === first.messageId && message.body === 'Thanks for the call, Claire!'));
  assert.ok(after.messages.some(message => message.direction === 'inbound' && message.body === 'Can we move the demo?'));
  const inbox = await endpoint('GET', 'channels/messages').handler({ query: new URLSearchParams('channel=sms'), user, params: [], request: new Request('https://crm.ovelio.test') }) as { items: { channel: string; contactName: string | null }[] };
  assert.ok(inbox.items.length > 0 && inbox.items.every(item => item.channel === 'sms'));
  assert.ok(inbox.items.some(item => item.contactName === 'Claire Bennett'));
});

test('CHN-18 a workflow Send SMS step sends once through the provider with consent and skips with the reason without it', async () => {
  const flows = await import('../../src/server/journeys/flows');
  const { drainPlatformJobs } = await import('../../src/server/platform/jobs');
  const contract = await import('../../src/contracts/journeys');
  const graph = {
    nodes: [
      { id: 'start', type: 'start' as const, position: { x: 0, y: 0 }, config: {} },
      { id: 'text', type: 'send_sms' as const, position: { x: 0, y: 0 }, config: { body: 'Hi {{contact.first_name}}, see you at 10.' } },
    ],
    edges: [{ id: 'start-text', source: 'start', target: 'text', sourceHandle: 'next' as const }],
  };
  assert.deepEqual(contract.nodeIssues({ ...graph.nodes[1], config: { body: '' } }), ['Write the text message.']);
  const flow = await flows.createFlow({ name: 'CHN-18 SMS reminder', graph, reentry: 'every_time', triggers: [] }, admin);
  await flows.publishFlow(flow.id, admin);
  const other = (await searchContacts('example')).find(contact => contact.id !== claireId && contact.phone !== clairePhone)!;
  assert.ok(other, 'a second preview contact exists');
  await flows.enrolContacts(flow.id, [claireId, other.id], admin);
  for (let i = 0; i < 10 && await drainPlatformJobs({ maxJobs: 50, budgetMs: 10_000 }); i += 1);
  const sms = calls.filter(call => call.url.endsWith('/Messages.json'));
  assert.equal(sms.length, 1, 'only the consenting contact is texted');
  assert.equal(new URLSearchParams(String(sms[0].init.body)).get('Body'), 'Hi Claire, see you at 10.');
  const logs = (await db.query<{ contact_id: string; status: string; detail: string }>(
    `SELECT e.contact_id::text, l.status, l.detail FROM journey_step_logs l JOIN journey_enrolments e ON e.id = l.enrolment_id
     WHERE e.flow_id = $1 AND l.node_id = 'text' ORDER BY e.contact_id`, [flow.id])).rows;
  const byContact = new Map(logs.map(row => [Number(row.contact_id), row]));
  assert.match(byContact.get(claireId)!.detail, /Text sent/);
  assert.equal(byContact.get(other.id)!.status, 'skipped');
  assert.match(byContact.get(other.id)!.detail, /^(Blocked|Not sent): /);
});

test('CHN-17 disconnecting a provider stops sends with a truthful reason and stops accepting its webhooks', async () => {
  await endpoint('DELETE', 'channels/settings/twilio').handler({ params: ['twilio'], user: { id: admin, email: 'dev@ovelio.test', name: 'Developer Test', role: 'admin' }, query: new URLSearchParams(), request: new Request('https://crm.ovelio.test') });
  const result = await messaging.sendSms({ to: clairePhone, body: 'After disconnect', source: 'test' });
  assert.deepEqual([result.status, /Twilio SMS is not connected/.test(result.reason)], ['not_sent', true]);
  await assert.rejects(webhooks.receiveTwilio('inbound', twilioRequest('inbound', { MessageSid: 'SM' + 'f6'.repeat(16), From: clairePhone, Body: 'Hi' })), /not connected/);
  const status = await providers.providerStatus('twilio');
  assert.deepEqual([status.connected, status.secretsSaved], [false, []]);
});

test('CHN-14 the Twilio signature matches the worked example in Twilio’s webhook security documentation', () => {
  const params = new URLSearchParams({ CallSid: 'CA1234567890ABCDE', Caller: '+12349013030', Digits: '1234', From: '+12349013030', To: '+18005551212' });
  const url = 'https://mycompany.com/myapp.php?foo=1&bar=2';
  assert.equal(webhooks.twilioSignature('12345', url, params), '0/KCTR6DLpKmkAf8muzZqo1nDgQ=');
  assert.equal(webhooks.verifyTwilioSignature('12345', url, params, '0/KCTR6DLpKmkAf8muzZqo1nDgQ='), true);
  assert.equal(webhooks.verifyTwilioSignature('12345', url + '&x=1', params, '0/KCTR6DLpKmkAf8muzZqo1nDgQ='), false);
});
