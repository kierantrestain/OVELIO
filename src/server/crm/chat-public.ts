import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { chatConsentLabel } from '@/contracts/chat';
import type { ChatStatus, PublicChatConfig, PublicChatMessage, PublicChatState } from '@/contracts/chat';
import { rateLimit } from '../auth';
import { AppError } from '../config';
import { db, transaction } from '../db';
import { upsertContact } from '../directory';
import { emitEvent } from '../events';
import { json, readBody, respondError } from '../http';
import { notify } from '../platform/notifications';
import { clientIp, hashIp } from '../sites/public';
import { chatPlainText, chatSettings, chatText } from './chat';
import type { ChatSettingsRow } from './chat';

const tokenHeader = 'x-ovelio-chat-token';
const hashToken = (token: string) => createHash('sha256').update('chat:' + token).digest('hex');
const optionalEmail = z.preprocess(value => typeof value === 'string' && !value.trim() ? undefined : value, z.email().max(254).optional());
const honeypot = z.string().max(500).optional();
const startInput = z.object({
  message: chatText, clientId: z.uuid(), email: optionalEmail, consent: z.boolean().optional(), website: honeypot,
  name: z.string().max(240).transform(chatPlainText).pipe(z.string().max(120)).optional(),
  pageUrl: z.string().max(500).optional(),
});
const sendInput = z.object({ message: chatText, clientId: z.uuid(), email: optionalEmail, consent: z.boolean().optional(), website: honeypot });
const afterInput = z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).catch(0);

type Access = { settings: ChatSettingsRow; origin: string | null; pageOrigin: string };

function selfOrigin(request: Request) {
  const url = new URL(request.url);
  const proto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() || url.protocol.replace(':', '');
  return `${proto}://${request.headers.get('x-forwarded-host') || request.headers.get('host') || url.host}`;
}

/** Same-origin pages (OVELIO-hosted landing pages and domains) and the admin's allowed websites may use the widget. */
async function access(request: Request): Promise<Access> {
  const settings = await chatSettings();
  const origin = request.headers.get('origin');
  const self = selfOrigin(request);
  const allowed = !origin || origin === self || settings.allowed_origins.includes(origin);
  if (!settings.enabled) throw new AppError(404, 'Live chat is not available.');
  if (!allowed) throw new AppError(403, 'Live chat is not available on this website.');
  return { settings, origin, pageOrigin: origin ?? self };
}

function cors(request: Request, response: Response, settings?: ChatSettingsRow) {
  const origin = request.headers.get('origin');
  response.headers.set('vary', 'Origin');
  if (origin && settings && (origin === selfOrigin(request) || settings.allowed_origins.includes(origin))) {
    response.headers.set('access-control-allow-origin', origin);
    response.headers.set('access-control-allow-methods', 'GET, POST, OPTIONS');
    response.headers.set('access-control-allow-headers', `content-type, ${tokenHeader}`);
    response.headers.set('access-control-max-age', '600');
  }
  return response;
}

/** Wraps a public chat handler with the origin check, CORS headers and the standard error body. */
export async function publicChatRoute(request: Request, handler: (context: Access & { ipHash: string }) => Promise<Response>) {
  let settings: ChatSettingsRow | undefined;
  try {
    const context = await access(request);
    settings = context.settings;
    return cors(request, await handler({ ...context, ipHash: hashIp(clientIp(request)) }), settings);
  } catch (error) {
    settings ??= await chatSettings().catch(() => undefined);
    return cors(request, respondError('public-chat', error), settings);
  }
}

export async function publicChatPreflight(request: Request) {
  return cors(request, new Response(null, { status: 204 }), await chatSettings().catch(() => undefined));
}

export async function publicChatConfig(request: Request): Promise<Response> {
  const settings = await chatSettings();
  const origin = request.headers.get('origin');
  const allowed = !origin || origin === selfOrigin(request) || settings.allowed_origins.includes(origin);
  await rateLimit('chat:config:' + hashIp(clientIp(request)), 120, 60);
  const body: PublicChatConfig = settings.enabled && allowed ? {
    enabled: true, greeting: settings.greeting, offlineMessage: settings.offline_message, consentLabel: chatConsentLabel,
    online: Boolean(settings.agents_seen_at && Date.now() - settings.agents_seen_at.getTime() < 5 * 60_000),
  } : { enabled: false };
  return cors(request, json(body), settings);
}

type ConversationRow = { id: string; status: ChatStatus; contact_id: string | null; assignee_id: string | null; origin: string;
  page_url: string | null; visitor_name: string | null; awaiting_since: Date | null };

async function conversationFor(request: Request) {
  const token = request.headers.get(tokenHeader) ?? '';
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new AppError(404, 'This chat has ended. Start a new one.');
  const { rows: [row] } = await db.query<ConversationRow>('SELECT * FROM chat_conversations WHERE token_hash = $1', [hashToken(token)]);
  if (!row) throw new AppError(404, 'This chat has ended. Start a new one.');
  return row;
}

async function visitorState(conversation: Pick<ConversationRow, 'id' | 'status' | 'contact_id'>, after = 0): Promise<PublicChatState> {
  const { rows } = await db.query<{ id: string; author: 'visitor' | 'agent'; body: string; created_at: Date }>(
    `SELECT id::text, author, body, created_at FROM chat_messages WHERE conversation_id = $1 AND id > $2 ORDER BY id LIMIT 200`,
    [conversation.id, after]);
  return {
    status: conversation.status, emailSaved: Boolean(conversation.contact_id),
    messages: rows.map((row): PublicChatMessage => ({ id: row.id, author: row.author === 'agent' ? 'team' : 'visitor', body: row.body, createdAt: row.created_at.toISOString() })),
  };
}

/** Links the visitor's email to a contact once. Consent is recorded only when the box was ticked, with evidence. */
async function identify(conversation: ConversationRow, email: string, consent: boolean, name: string | null) {
  try {
    const page = conversation.page_url || conversation.origin;
    const { contact } = await upsertContact({
      email, firstName: name ?? undefined, source: 'Live chat',
      ...(consent ? { consent: 'opted_in' as const, evidence: `Live chat consent checkbox ("${chatConsentLabel}") on ${page} at ${new Date().toISOString()}` } : {}),
    });
    await transaction(async client => {
      const { rowCount } = await client.query(`UPDATE chat_conversations SET contact_id = $2, visitor_email = $3
        WHERE id = $1 AND contact_id IS NULL`, [conversation.id, contact.id, email.trim().toLowerCase()]);
      if (!rowCount) return;
      await emitEvent({ type: 'chat.started', contactId: contact.id, entityType: 'chat', entityId: conversation.id, source: 'live-chat',
        properties: { pageUrl: conversation.page_url, origin: conversation.origin }, idempotencyKey: `chat.started:${conversation.id}` }, client);
    });
    conversation.contact_id = String(contact.id);
    return true;
  } catch {
    // The chat continues without a contact. The visitor sees that the email was not saved.
    return false;
  }
}

async function received(conversation: ConversationRow, messageId: string, body: string) {
  if (!conversation.contact_id) return;
  await emitEvent({ type: 'chat.message_received', contactId: Number(conversation.contact_id), entityType: 'chat', entityId: conversation.id,
    source: 'live-chat', properties: { preview: body.slice(0, 200) }, idempotencyKey: `chat.message_received:${messageId}` });
}

async function alertTeam(conversation: ConversationRow, isNew: boolean) {
  const label = conversation.visitor_name || 'A website visitor';
  if (conversation.assignee_id) {
    await notify({ userIds: [conversation.assignee_id], kind: 'chat.waiting', title: `${label} is waiting for a reply`,
      body: 'A visitor sent a new live chat message.', href: `/sales/inbox?chat=${conversation.id}`,
      dedupeKey: `chat.waiting:${conversation.id}:${conversation.awaiting_since?.toISOString() ?? 'now'}` });
  } else if (isNew) {
    const { rows } = await db.query<{ id: string }>("SELECT id FROM users WHERE disabled_at IS NULL AND role IN ('marketer', 'admin')");
    await notify({ userIds: rows.map(row => row.id), kind: 'chat.new', title: `New live chat from ${label}`,
      body: 'Open the inbox to assign and reply.', href: `/sales/inbox?chat=${conversation.id}`, dedupeKey: `chat.new:${conversation.id}` });
  }
}

export async function startChat(request: Request, context: Access & { ipHash: string }) {
  await rateLimit('chat:start:' + context.ipHash, 5, 600);
  const input = await readBody(request, startInput, 8192);
  const token = randomBytes(32).toString('base64url');
  if (input.website?.trim()) {
    // Honeypot: answer like a success so automated senders learn nothing, and store nothing.
    return json({ token, status: 'open', emailSaved: false, messages: [] } satisfies PublicChatState & { token: string }, 201);
  }
  const pageUrl = input.pageUrl && /^https?:\/\//i.test(input.pageUrl) ? input.pageUrl.slice(0, 500) : null;
  const { conversation, messageId } = await transaction(async client => {
    const { rows: [conversation] } = await client.query<ConversationRow>(
      `INSERT INTO chat_conversations (token_hash, origin, page_url, ip_hash, visitor_name, awaiting_since)
       VALUES ($1, $2, $3, $4, $5, now()) RETURNING *`, [hashToken(token), context.pageOrigin, pageUrl, context.ipHash, input.name || null]);
    const { rows: [message] } = await client.query<{ id: string }>(
      "INSERT INTO chat_messages (conversation_id, author, body, client_id) VALUES ($1, 'visitor', $2, $3) RETURNING id::text",
      [conversation.id, input.message, input.clientId]);
    return { conversation, messageId: message.id };
  });
  if (input.email) await identify(conversation, input.email, input.consent === true, input.name || null);
  await received(conversation, messageId, input.message);
  await alertTeam(conversation, true);
  return json({ token, ...await visitorState(conversation) }, 201);
}

export async function pollChat(request: Request, context: Access & { ipHash: string }) {
  await rateLimit('chat:poll:' + context.ipHash, 120, 60);
  const conversation = await conversationFor(request);
  return json(await visitorState(conversation, afterInput.parse(new URL(request.url).searchParams.get('after') ?? 0)));
}

export async function sendChat(request: Request, context: Access & { ipHash: string }) {
  await rateLimit('chat:send:' + context.ipHash, 30, 60);
  const conversation = await conversationFor(request);
  await rateLimit('chat:conversation:' + conversation.id, 15, 60);
  const input = await readBody(request, sendInput, 8192);
  if (input.website?.trim()) return json(await visitorState(conversation), 201);
  const messageId = await transaction(async client => {
    const { rows: [message] } = await client.query<{ id: string }>(
      `INSERT INTO chat_messages (conversation_id, author, body, client_id) VALUES ($1, 'visitor', $2, $3)
       ON CONFLICT (conversation_id, client_id) DO NOTHING RETURNING id::text`, [conversation.id, input.message, input.clientId]);
    if (!message) return null;
    // A visitor writing again reopens a closed chat.
    const { rows: [updated] } = await client.query<ConversationRow>(`UPDATE chat_conversations SET status = 'open', closed_at = NULL,
      last_message_at = now(), awaiting_since = coalesce(awaiting_since, now()) WHERE id = $1 RETURNING *`, [conversation.id]);
    Object.assign(conversation, updated);
    return message.id;
  });
  if (messageId) {
    if (input.email && !conversation.contact_id) await identify(conversation, input.email, input.consent === true, conversation.visitor_name);
    await received(conversation, messageId, input.message);
    await alertTeam(conversation, false);
  }
  return json(await visitorState(conversation), 201);
}
