// Provider connections and the two official HTTP APIs, called with fetch (no SDKs):
// Twilio Programmable Messaging REST (POST /2010-04-01/Accounts/{AccountSid}/Messages.json, HTTP Basic auth) and
// Meta WhatsApp Cloud API (POST graph.facebook.com/{version}/{phone-number-id}/messages, Bearer token).
// Secrets are sealed with the mailbox token key (src/server/crm/mailboxes.ts) and never logged or returned.
import { z } from 'zod';
import type { MessagingChannel, MessagingProvider, ProviderStatus } from '@/contracts/channels';
import { AppError } from '../config';
import { db } from '../db';
import { isDevPreviewMode } from '../dev-preview';
import { decryptToken, encryptionKey, encryptToken } from '../crm/mailboxes';
import { audit } from '../events';

export const providerFor: Record<MessagingChannel, MessagingProvider> = { sms: 'twilio', whatsapp: 'whatsapp' };
const labels: Record<MessagingProvider, string> = { twilio: 'Twilio SMS', whatsapp: 'WhatsApp Business' };
const requiredSecrets: Record<MessagingProvider, string[]> = { twilio: ['authToken'], whatsapp: ['accessToken', 'appSecret', 'verifyToken'] };
/** The Graph API version OVELIO calls. Meta supports each version for about two years; override with WHATSAPP_GRAPH_VERSION. */
const graphVersion = () => /^v\d{2}\.\d$/.test(process.env.WHATSAPP_GRAPH_VERSION ?? '') ? process.env.WHATSAPP_GRAPH_VERSION! : 'v23.0';

export type TwilioConfig = { accountSid: string; sender: string; authToken: string };
export type WhatsAppConfig = { phoneNumberId: string; businessAccountId: string; accessToken: string; appSecret: string; verifyToken: string };

const secret = (min: number) => z.string().trim().min(min, 'Enter the full value.').max(1024).regex(/^\S+$/, 'Remove spaces from the value.');
const optionalSecret = (min: number) => z.union([z.literal(''), secret(min)]).optional();
export const twilioInput = z.object({
  accountSid: z.string().trim().regex(/^AC[0-9a-f]{32}$/i, 'Enter the Account SID from the Twilio console (AC followed by 32 characters).'),
  sender: z.string().trim().regex(/^(\+[1-9]\d{6,14}|MG[0-9a-f]{32})$/i, 'Enter the sending number in international format (+…) or a Messaging Service SID (MG…).'),
  authToken: optionalSecret(16),
});
export const whatsappInput = z.object({
  phoneNumberId: z.string().trim().regex(/^\d{5,30}$/, 'Enter the phone number ID from WhatsApp Manager (digits only).'),
  businessAccountId: z.union([z.literal(''), z.string().trim().regex(/^\d{5,30}$/, 'Enter the WhatsApp Business Account ID (digits only).')]).default(''),
  accessToken: optionalSecret(20),
  appSecret: optionalSecret(16),
  verifyToken: optionalSecret(16),
});

/**
 * Tests install a fixture in place of the network. The developer preview only ever calls providers through such a
 * fixture, so it never contacts Twilio or Meta.
 */
let fixture: typeof fetch | null = null;
export function setChannelFetch(next: typeof fetch | null) {
  fixture = next;
}
const providerFetch: typeof fetch = (...args) => (fixture ?? fetch)(...args);

export function publicOrigin() {
  const raw = process.env.APP_ORIGIN?.trim();
  if (!raw) return null;
  try { return new URL(raw).origin; } catch { return null; }
}

export function webhookUrl(path: 'twilio/inbound' | 'twilio/status' | 'whatsapp') {
  const origin = publicOrigin();
  return origin ? `${origin}/api/public/channels/${path}` : null;
}

/** What stops this deployment from using a provider at all, in the words shown to the admin. */
export function providerBlockers(): string[] {
  if (isDevPreviewMode() && !fixture) return ['The developer preview never contacts SMS or WhatsApp providers. Connect them on a Docker Compose install.'];
  const found: string[] = [];
  if (!encryptionKey()) found.push('Set MAILBOX_ENCRYPTION_KEY (32 random bytes) so provider credentials can be stored encrypted.');
  if (!publicOrigin()) found.push('Set APP_ORIGIN to the public HTTPS address so providers can reach the webhooks and signatures can be checked.');
  return found;
}

type Row = { provider: MessagingProvider; settings: Record<string, string>; secrets_enc: string; updated_at: Date };

async function row(provider: MessagingProvider): Promise<Row | null> {
  return (await db.query<Row>('SELECT provider, settings, secrets_enc, updated_at FROM channel_providers WHERE provider = $1', [provider])).rows[0] ?? null;
}

function openSecrets(sealed: string): Record<string, string> {
  try {
    return JSON.parse(decryptToken(sealed)) as Record<string, string>;
  } catch {
    // A rotated or missing key: the saved credentials cannot be used until they are entered again.
    return {};
  }
}

/** Status for Settings and the contact record. Never includes a secret. */
export async function providerStatus(provider: MessagingProvider): Promise<ProviderStatus> {
  const saved = await row(provider);
  const secrets = saved && encryptionKey() ? openSecrets(saved.secrets_enc) : {};
  const secretsSaved = Object.keys(secrets).filter(key => secrets[key]);
  const blocking = providerBlockers();
  const webhooks = provider === 'twilio'
    ? [{ label: 'A message comes in', url: webhookUrl('twilio/inbound') }, { label: 'Delivery status (sent with each message)', url: webhookUrl('twilio/status') }]
    : [{ label: 'Callback URL (messages field)', url: webhookUrl('whatsapp') }];
  return {
    provider, channel: provider === 'twilio' ? 'sms' : 'whatsapp', label: labels[provider],
    connected: Boolean(saved) && blocking.length === 0 && requiredSecrets[provider].every(key => secretsSaved.includes(key)),
    blockers: blocking,
    settings: saved?.settings ?? {},
    secretsSaved,
    webhooks: webhooks.filter((item): item is { label: string; url: string } => Boolean(item.url)),
    updatedAt: saved?.updated_at.toISOString() ?? null,
  };
}

export async function twilioConfig(): Promise<TwilioConfig | null> {
  if (providerBlockers().length) return null;
  const saved = await row('twilio');
  if (!saved) return null;
  const secrets = openSecrets(saved.secrets_enc);
  if (!secrets.authToken) return null;
  return { accountSid: saved.settings.accountSid, sender: saved.settings.sender, authToken: secrets.authToken };
}

export async function whatsappConfig(): Promise<WhatsAppConfig | null> {
  if (providerBlockers().length) return null;
  const saved = await row('whatsapp');
  if (!saved) return null;
  const secrets = openSecrets(saved.secrets_enc);
  if (!secrets.accessToken || !secrets.appSecret || !secrets.verifyToken) return null;
  return { phoneNumberId: saved.settings.phoneNumberId, businessAccountId: saved.settings.businessAccountId ?? '',
    accessToken: secrets.accessToken, appSecret: secrets.appSecret, verifyToken: secrets.verifyToken };
}

/** Saves a provider connection. Blank secrets keep the saved ones; a first connection needs all of them. */
export async function saveProvider(provider: MessagingProvider, raw: unknown, userId: string): Promise<ProviderStatus> {
  const blocking = providerBlockers();
  if (blocking.length) throw new AppError(409, blocking[0]);
  const input = provider === 'twilio' ? twilioInput.parse(raw) : whatsappInput.parse(raw);
  const { settings, secrets } = provider === 'twilio'
    ? (({ authToken, ...rest }) => ({ settings: rest, secrets: { authToken } }))(input as z.infer<typeof twilioInput>)
    : (({ accessToken, appSecret, verifyToken, ...rest }) => ({ settings: rest, secrets: { accessToken, appSecret, verifyToken } }))(input as z.infer<typeof whatsappInput>);
  const saved = await row(provider);
  const merged: Record<string, string> = saved ? openSecrets(saved.secrets_enc) : {};
  for (const [key, value] of Object.entries(secrets)) if (value) merged[key] = value;
  const missing = requiredSecrets[provider].filter(key => !merged[key]);
  if (missing.length) throw new AppError(400, `Enter the ${missing.map(key => secretLabels[key]).join(', ')} to connect ${labels[provider]}.`);
  await db.query(
    `INSERT INTO channel_providers (provider, settings, secrets_enc, updated_by, updated_at) VALUES ($1, $2, $3, $4, now())
     ON CONFLICT (provider) DO UPDATE SET settings = EXCLUDED.settings, secrets_enc = EXCLUDED.secrets_enc,
       updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [provider, JSON.stringify(settings), encryptToken(JSON.stringify(merged)), userId],
  );
  await audit(userId, 'channel.provider_saved', 'channel_provider', provider, `${labels[provider]} credentials saved`);
  return providerStatus(provider);
}

export async function disconnectProvider(provider: MessagingProvider, userId: string) {
  await db.query('DELETE FROM channel_providers WHERE provider = $1', [provider]);
  await audit(userId, 'channel.provider_removed', 'channel_provider', provider, `${labels[provider]} disconnected`);
  return providerStatus(provider);
}

const secretLabels: Record<string, string> = { authToken: 'auth token', accessToken: 'access token', appSecret: 'app secret', verifyToken: 'verify token' };

/* ── Provider calls ─────────────────────────────────────────────────────────────────────────────────────── */

/** A provider's answer, reduced to what OVELIO stores. `refusal` marks errors that mean "may not message this person". */
export type ProviderReply =
  | { ok: true; providerMessageId: string; providerStatus: string }
  | { ok: false; reason: string; code: string | null; refusal: 'opted_out' | 'window' | null };

async function readJson(response: Response): Promise<Record<string, unknown>> {
  try { return await response.json() as Record<string, unknown>; } catch { return {}; }
}

const short = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').slice(0, 200);

export async function twilioSend(config: TwilioConfig, to: string, body: string): Promise<ProviderReply> {
  const form = new URLSearchParams({ To: to, Body: body });
  if (config.sender.startsWith('MG')) form.set('MessagingServiceSid', config.sender);
  else form.set('From', config.sender);
  const callback = webhookUrl('twilio/status');
  if (callback) form.set('StatusCallback', callback);
  const response = await providerFetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(config.accountSid)}/Messages.json`, {
    method: 'POST',
    headers: {
      authorization: 'Basic ' + Buffer.from(`${config.accountSid}:${config.authToken}`).toString('base64'),
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
    signal: AbortSignal.timeout(15_000),
  });
  const data = await readJson(response);
  if (response.ok && typeof data.sid === 'string') return { ok: true, providerMessageId: data.sid, providerStatus: short(data.status) || 'queued' };
  const code = data.code == null ? null : String(data.code);
  // 21610: the recipient replied STOP to this sender, so Twilio refuses until they reply START.
  if (code === '21610') return { ok: false, code, refusal: 'opted_out', reason: 'Twilio refused: this number replied STOP to your sender. It can message START to opt back in.' };
  if (code === '20003') return { ok: false, code, refusal: null, reason: 'Twilio rejected the account SID or auth token (20003). Check them in Settings › SMS & WhatsApp.' };
  return { ok: false, code, refusal: null, reason: `Twilio refused the message${code ? ` (${code})` : ''}: ${short(data.message) || `HTTP ${response.status}`}` };
}

export type WhatsAppPayload = { kind: 'text'; body: string } | { kind: 'template'; name: string; language: string; parameters: string[] };

export async function whatsappSend(config: WhatsAppConfig, to: string, payload: WhatsAppPayload): Promise<ProviderReply> {
  const message = payload.kind === 'text'
    ? { type: 'text', text: { preview_url: false, body: payload.body } }
    : { type: 'template', template: { name: payload.name, language: { code: payload.language },
      ...(payload.parameters.length ? { components: [{ type: 'body', parameters: payload.parameters.map(text => ({ type: 'text', text })) }] } : {}) } };
  const response = await providerFetch(`https://graph.facebook.com/${graphVersion()}/${encodeURIComponent(config.phoneNumberId)}/messages`, {
    method: 'POST',
    headers: { authorization: `Bearer ${config.accessToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: to.slice(1), ...message }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = await readJson(response);
  const id = Array.isArray(data.messages) ? (data.messages[0] as { id?: unknown } | undefined)?.id : undefined;
  if (response.ok && typeof id === 'string') return { ok: true, providerMessageId: id, providerStatus: 'accepted' };
  const error = (data.error ?? {}) as { code?: unknown; message?: unknown; error_data?: { details?: unknown } };
  const code = error.code == null ? null : String(error.code);
  // 131047: more than 24 hours since the customer's last message, so only a template may be sent.
  if (code === '131047') return { ok: false, code, refusal: 'window', reason: 'WhatsApp refused: the 24-hour customer-service window has closed. Send an approved template instead.' };
  if (code === '190') return { ok: false, code, refusal: null, reason: 'Meta rejected the access token (190). Replace it in Settings › SMS & WhatsApp.' };
  const detail = short(error.error_data?.details) || short(error.message) || `HTTP ${response.status}`;
  return { ok: false, code, refusal: null, reason: `WhatsApp refused the message${code ? ` (${code})` : ''}: ${detail}` };
}
