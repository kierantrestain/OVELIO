// Signed provider webhooks (CHN-14..15). Twilio signs with X-Twilio-Signature: Base64 HMAC-SHA1, keyed with the auth
// token, over the full public URL followed by every POST parameter as name+value in name order. Meta signs with
// X-Hub-Signature-256: "sha256=" + hex HMAC-SHA256, keyed with the app secret, over the exact raw body. Both are compared
// in constant time before anything is parsed or stored. Unsigned or wrongly signed requests change nothing.
import { createHmac } from 'node:crypto';
import { AppError, secretsEqual } from '../config';
import { readBodyBytes } from '../http';
import { applyDeliveryStatus, receiveChannelMessage, recordChannelConsent, normalizePhone } from './messaging';
import { publicOrigin, twilioConfig, whatsappConfig } from './providers';

const MAX_BODY = 256 * 1024;

export function twilioSignature(authToken: string, url: string, params: URLSearchParams) {
  const pairs = [...params.entries()].sort(([a, x], [b, y]) => a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0);
  return createHmac('sha1', authToken).update(url + pairs.map(([key, value]) => key + value).join(''), 'utf8').digest('base64');
}

export function verifyTwilioSignature(authToken: string, url: string, params: URLSearchParams, supplied: string | null) {
  return Boolean(supplied) && secretsEqual(twilioSignature(authToken, url, params), supplied!.trim());
}

export function metaSignature(appSecret: string, raw: Buffer) {
  return 'sha256=' + createHmac('sha256', appSecret).update(raw).digest('hex');
}

export function verifyMetaSignature(appSecret: string, raw: Buffer, supplied: string | null) {
  return Boolean(supplied) && secretsEqual(metaSignature(appSecret, raw), supplied!.trim().toLowerCase());
}

/** The URL the provider called. Behind Caddy the app sees an internal address, so the public origin comes from APP_ORIGIN. */
function publicUrl(request: Request) {
  const url = new URL(request.url);
  const origin = publicOrigin();
  if (!origin) throw new AppError(503, 'APP_ORIGIN is not set, so provider signatures cannot be checked.');
  return origin + url.pathname + url.search;
}

const twiml = () => new Response('<?xml version="1.0" encoding="UTF-8"?><Response></Response>', {
  status: 200, headers: { 'content-type': 'text/xml; charset=utf-8', 'cache-control': 'no-store' },
});

/** Twilio "A message comes in" (kind inbound) and per-message status callbacks (kind status). */
export async function receiveTwilio(kind: 'inbound' | 'status', request: Request): Promise<Response> {
  const config = await twilioConfig();
  if (!config) throw new AppError(503, 'Twilio SMS is not connected.');
  const raw = (await readBodyBytes(request, MAX_BODY)).toString('utf8');
  const params = new URLSearchParams(raw);
  if (!verifyTwilioSignature(config.authToken, publicUrl(request), params, request.headers.get('x-twilio-signature'))) {
    throw new AppError(403, 'The Twilio signature does not match.');
  }
  if (params.get('AccountSid') !== config.accountSid) throw new AppError(403, 'This message belongs to another Twilio account.');
  const sid = (params.get('MessageSid') ?? params.get('SmsSid') ?? '').slice(0, 64);
  if (!/^[A-Z]{2}[0-9a-f]{32}$/i.test(sid)) throw new AppError(400, 'MessageSid is missing.');
  if (kind === 'inbound') {
    await receiveChannelMessage({ channel: 'sms', providerMessageId: sid, from: params.get('From') ?? '', body: params.get('Body') ?? '' });
    return twiml();
  }
  const status = params.get('MessageStatus') ?? params.get('SmsStatus') ?? '';
  const errorCode = params.get('ErrorCode');
  const applied = await applyDeliveryStatus({ channel: 'sms', providerMessageId: sid, status, error: errorCode ? `Twilio error ${errorCode}` : null });
  const to = normalizePhone(params.get('To'));
  if (applied && errorCode === '21610' && to) {
    await recordChannelConsent({ channel: 'sms', address: to, status: 'opted_out', source: 'sms:provider',
      evidence: `Twilio reported the number opted out (error 21610) for message ${sid} on ${new Date().toISOString()}` });
  }
  return new Response(null, { status: 204 });
}

/** Meta's subscription handshake: echo hub.challenge only when hub.verify_token matches the saved verify token. */
export async function verifyWhatsAppSubscription(request: Request): Promise<Response> {
  const config = await whatsappConfig();
  if (!config) throw new AppError(503, 'WhatsApp Business is not connected.');
  const query = new URL(request.url).searchParams;
  const challenge = query.get('hub.challenge') ?? '';
  if (query.get('hub.mode') !== 'subscribe' || !secretsEqual(config.verifyToken, query.get('hub.verify_token') ?? '') || !/^[\w-]{1,128}$/.test(challenge)) {
    throw new AppError(403, 'The verify token does not match.');
  }
  return new Response(challenge, { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
}

type MetaMessage = {
  id?: string; from?: string; timestamp?: string; type?: string; text?: { body?: string }; button?: { text?: string };
  interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } };
};
type MetaStatus = { id?: string; status?: string; timestamp?: string; errors?: { code?: number; title?: string }[] };
type MetaChange = { field?: string; value?: {
  metadata?: { phone_number_id?: string }; contacts?: { wa_id?: string; profile?: { name?: string } }[];
  messages?: MetaMessage[]; statuses?: MetaStatus[];
} };

function messageText(message: MetaMessage) {
  switch (message.type) {
    case 'text': return message.text?.body ?? '';
    case 'button': return message.button?.text ?? '';
    case 'interactive': return message.interactive?.button_reply?.title ?? message.interactive?.list_reply?.title ?? '';
    default: return `[${String(message.type ?? 'unsupported').slice(0, 20)} message: open WhatsApp to view it]`;
  }
}

const fromSeconds = (value?: string) => /^\d{9,11}$/.test(value ?? '') ? new Date(Number(value) * 1000) : undefined;

/** WhatsApp Cloud API webhook for the messages field: inbound messages and delivery statuses for the saved number only. */
export async function receiveWhatsApp(request: Request): Promise<Response> {
  const config = await whatsappConfig();
  if (!config) throw new AppError(503, 'WhatsApp Business is not connected.');
  const raw = await readBodyBytes(request, MAX_BODY);
  if (!verifyMetaSignature(config.appSecret, raw, request.headers.get('x-hub-signature-256'))) {
    throw new AppError(403, 'The WhatsApp signature does not match.');
  }
  let payload: { object?: string; entry?: { changes?: MetaChange[] }[] };
  try { payload = JSON.parse(raw.toString('utf8')); } catch { throw new AppError(400, 'Send valid JSON.'); }
  if (payload.object !== 'whatsapp_business_account') return new Response(null, { status: 204 });
  for (const change of (payload.entry ?? []).flatMap(entry => entry.changes ?? [])) {
    const value = change.value;
    if (change.field !== 'messages' || value?.metadata?.phone_number_id !== config.phoneNumberId) continue;
    for (const message of value.messages ?? []) {
      if (!message.id || !message.from) continue;
      const profile = value.contacts?.find(contact => contact.wa_id === message.from)?.profile?.name;
      await receiveChannelMessage({ channel: 'whatsapp', providerMessageId: message.id.slice(0, 200), from: '+' + message.from,
        body: messageText(message), at: fromSeconds(message.timestamp), profileName: profile });
    }
    for (const status of value.statuses ?? []) {
      if (!status.id || !status.status) continue;
      const error = status.errors?.[0];
      await applyDeliveryStatus({ channel: 'whatsapp', providerMessageId: status.id.slice(0, 200), status: status.status,
        error: error ? `WhatsApp error ${error.code ?? ''}: ${error.title ?? ''}`.trim() : null, at: fromSeconds(status.timestamp) });
    }
  }
  return new Response(null, { status: 200 });
}
