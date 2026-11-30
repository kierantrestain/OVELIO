import { z } from 'zod';
import { chatStatuses } from '@/contracts/chat';
import type { ChatDetail, ChatList, ChatMessage, ChatSettings, ChatStatus, ChatSummary } from '@/contracts/chat';
import type { User } from '@/contracts';
import { AppError } from '../config';
import { db, transaction } from '../db';
import type { Sql } from '../db';
import { json, readBody } from '../http';
import { notify } from '../platform/notifications';
import { route } from '../routes/shared';

/** Strips control and bidirectional-override characters and normalises line breaks. Messages stay plain text. */
export function chatPlainText(value: string) {
  return value.normalize('NFC')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩﻿]/g, '')
    .replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
export const chatText = z.string().max(4000).transform(chatPlainText)
  .pipe(z.string().min(1, 'Type a message.').max(2000, 'Keep messages under 2,000 characters.'));
const settingText = (max: number) => z.string().max(max * 2).transform(chatPlainText).pipe(z.string().min(1).max(max));
const uuid = z.uuid();
const activeTeam = "u.disabled_at IS NULL AND u.role IN ('marketer', 'admin')";

/** Accepts a website origin such as https://www.example.com and nothing more specific. */
export function chatOrigin(value: string) {
  try {
    const url = new URL(value.trim());
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}

const settingsInput = z.object({
  enabled: z.boolean(),
  showOnPages: z.boolean(),
  greeting: settingText(300),
  offlineMessage: settingText(300),
  allowedOrigins: z.array(z.string().max(200)).max(20).transform((values, context) => {
    const origins = values.map(value => value.trim()).filter(Boolean).map(chatOrigin);
    if (origins.some(origin => !origin)) {
      context.addIssue({ code: 'custom', message: 'Enter each website as an origin, such as https://www.example.com.' });
      return z.NEVER;
    }
    return [...new Set(origins as string[])];
  }),
});

export type ChatSettingsRow = {
  enabled: boolean; show_on_pages: boolean; greeting: string; offline_message: string; allowed_origins: string[]; agents_seen_at: Date | null;
};

export async function chatSettings(): Promise<ChatSettingsRow> {
  const { rows: [row] } = await db.query<ChatSettingsRow>('SELECT * FROM chat_settings WHERE id');
  return row ?? { enabled: false, show_on_pages: false, greeting: '', offline_message: '', allowed_origins: [], agents_seen_at: null };
}

/** The script tag published landing pages include when an admin shows live chat on pages. */
export async function liveChatPageTag() {
  const settings = await chatSettings().catch(() => null);
  return settings?.enabled && settings.show_on_pages ? '<script src="/api/public/chat/widget.js" async></script>' : '';
}

const toSettings = (row: ChatSettingsRow): ChatSettings => ({
  enabled: row.enabled, showOnPages: row.show_on_pages, greeting: row.greeting, offlineMessage: row.offline_message, allowedOrigins: row.allowed_origins,
});

type ConversationRow = {
  id: string; status: ChatStatus; contact_id: string | null; visitor_name: string | null; visitor_email: string | null;
  assignee_id: string | null; assignee_name: string | null; origin: string; page_url: string | null; created_at: Date;
  last_message_at: Date; awaiting_since: Date | null; first_response_at: Date | null; last_body: string | null;
};

const summarySelect = `SELECT c.*, a.name AS assignee_name,
    (SELECT m.body FROM chat_messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_body
  FROM chat_conversations c LEFT JOIN users a ON a.id = c.assignee_id`;

function toSummary(row: ConversationRow): ChatSummary {
  return {
    id: row.id, status: row.status, contactId: row.contact_id ? Number(row.contact_id) : null,
    visitorLabel: row.visitor_name || row.visitor_email || 'Website visitor',
    assignee: row.assignee_id && row.assignee_name !== null ? { id: row.assignee_id, name: row.assignee_name } : null,
    lastMessage: (row.last_body ?? '').slice(0, 160), lastMessageAt: row.last_message_at.toISOString(),
    awaitingSince: row.status === 'open' && row.awaiting_since ? row.awaiting_since.toISOString() : null,
    firstResponseSeconds: row.first_response_at ? Math.round((row.first_response_at.getTime() - row.created_at.getTime()) / 1000) : null,
    createdAt: row.created_at.toISOString(), pageUrl: row.page_url,
  };
}

const listQuery = z.object({
  status: z.enum(chatStatuses).default('open'),
  assignment: z.enum(['any', 'mine', 'unassigned']).default('any'),
});

async function listChats(user: User, query: URLSearchParams): Promise<ChatList> {
  const filter = listQuery.parse({ status: query.get('status') ?? undefined, assignment: query.get('assignment') ?? undefined });
  // Opening the chat inbox marks the team as available, which the widget shows to visitors.
  await db.query(`UPDATE chat_settings SET agents_seen_at = now() WHERE id AND (agents_seen_at IS NULL OR agents_seen_at < now() - interval '1 minute')`);
  const [items, settings, median] = await Promise.all([
    db.query<ConversationRow>(`${summarySelect} WHERE c.status = $1
      AND ($2 = 'any' OR ($2 = 'mine' AND c.assignee_id = $3) OR ($2 = 'unassigned' AND c.assignee_id IS NULL))
      ORDER BY c.awaiting_since IS NULL, c.last_message_at DESC LIMIT 100`, [filter.status, filter.assignment, user.id]),
    chatSettings(),
    db.query<{ seconds: number | null }>(`SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM first_response_at - created_at))::float8 AS seconds
      FROM chat_conversations WHERE first_response_at IS NOT NULL AND created_at > now() - interval '30 days'`),
  ]);
  const seconds = median.rows[0]?.seconds;
  return { items: items.rows.map(toSummary), enabled: settings.enabled, medianFirstResponseSeconds: seconds == null ? null : Math.round(seconds) };
}

const missingChat = () => new AppError(404, 'That chat was not found.');

async function readChat(id: string, client: Sql = db): Promise<ChatDetail> {
  const { rows: [row] } = await client.query<ConversationRow>(`${summarySelect} WHERE c.id = $1`, [id]);
  if (!row) throw missingChat();
  const { rows } = await client.query<{ id: string; author: ChatMessage['author']; author_name: string | null; body: string; created_at: Date }>(
    `SELECT * FROM (SELECT m.id::text, m.author, u.name AS author_name, m.body, m.created_at FROM chat_messages m
       LEFT JOIN users u ON u.id = m.author_id WHERE m.conversation_id = $1 ORDER BY m.id DESC LIMIT 200) recent ORDER BY id::bigint`, [id]);
  return {
    ...toSummary(row), origin: row.origin,
    messages: rows.map(message => ({ id: message.id, author: message.author, authorName: message.author === 'agent' ? message.author_name ?? 'Former teammate' : null,
      body: message.body, createdAt: message.created_at.toISOString() })),
  };
}

const replyInput = z.object({ body: chatText });
const patchInput = z.object({ status: z.enum(chatStatuses).optional(), assigneeId: uuid.nullable().optional() })
  .refine(input => input.status !== undefined || input.assigneeId !== undefined, 'Choose a status or assignee.');

async function reply(user: User, id: string, body: string) {
  return transaction(async client => {
    const { rows: [current] } = await client.query<{ status: ChatStatus }>('SELECT status FROM chat_conversations WHERE id = $1 FOR UPDATE', [id]);
    if (!current) throw missingChat();
    if (current.status === 'closed') throw new AppError(409, 'Reopen this chat before replying.');
    await client.query("INSERT INTO chat_messages (conversation_id, author, author_id, body) VALUES ($1, 'agent', $2, $3)", [id, user.id, body]);
    // The first person to reply takes an unassigned chat.
    await client.query(`UPDATE chat_conversations SET last_message_at = now(), awaiting_since = NULL,
      first_response_at = coalesce(first_response_at, now()), assignee_id = coalesce(assignee_id, $2) WHERE id = $1`, [id, user.id]);
    return readChat(id, client);
  });
}

async function updateChat(user: User, id: string, input: z.infer<typeof patchInput>) {
  return transaction(async client => {
    const { rows: [current] } = await client.query<{ assignee_id: string | null; visitor_name: string | null; visitor_email: string | null }>(
      'SELECT assignee_id, visitor_name, visitor_email FROM chat_conversations WHERE id = $1 FOR UPDATE', [id]);
    if (!current) throw missingChat();
    if (input.assigneeId) {
      const { rowCount } = await client.query(`SELECT 1 FROM users u WHERE u.id = $1 AND ${activeTeam} FOR SHARE`, [input.assigneeId]);
      if (!rowCount) throw new AppError(400, 'Choose an active teammate with marketing or admin access.');
    }
    if (input.status) {
      await client.query(`UPDATE chat_conversations SET status = $2, closed_at = CASE WHEN $2 = 'closed' THEN now() ELSE NULL END
        WHERE id = $1`, [id, input.status]);
    }
    if (input.assigneeId !== undefined) {
      await client.query('UPDATE chat_conversations SET assignee_id = $2 WHERE id = $1', [id, input.assigneeId]);
      if (input.assigneeId && input.assigneeId !== user.id && input.assigneeId !== current.assignee_id) {
        await notify({ userIds: [input.assigneeId], kind: 'chat.assigned', title: 'Live chat assigned to you',
          body: `${user.name} assigned you the chat with ${current.visitor_name || current.visitor_email || 'a website visitor'}.`,
          href: `/sales/inbox?chat=${id}`, dedupeKey: `chat.assigned:${id}:${input.assigneeId}:${Date.now()}` }, client);
      }
    }
    return readChat(id, client);
  });
}

async function saveSettings(input: z.infer<typeof settingsInput>) {
  const { rows: [row] } = await db.query<ChatSettingsRow>(
    `INSERT INTO chat_settings (id, enabled, show_on_pages, greeting, offline_message, allowed_origins, updated_at)
     VALUES (true, $1, $2, $3, $4, $5, now()) ON CONFLICT (id) DO UPDATE SET enabled = EXCLUDED.enabled,
       show_on_pages = EXCLUDED.show_on_pages, greeting = EXCLUDED.greeting, offline_message = EXCLUDED.offline_message,
       allowed_origins = EXCLUDED.allowed_origins, updated_at = now() RETURNING *`,
    [input.enabled, input.showOnPages, input.greeting, input.offlineMessage, input.allowedOrigins]);
  return toSettings(row);
}

/** Live chats are workspace-wide: everyone with marketing access can read and answer them; admins change the settings. */
export const chatEndpoints = [
  route('GET', /^sales\/chats$/, async ({ user, query }) => listChats(user, query), 'marketer'),
  route('GET', /^sales\/chats\/([0-9a-f-]{36})$/, async ({ params }) => readChat(uuid.parse(params[0])), 'marketer'),
  route('PATCH', /^sales\/chats\/([0-9a-f-]{36})$/, async ({ request, params, user }) =>
    updateChat(user, uuid.parse(params[0]), await readBody(request, patchInput, 4096)), 'marketer'),
  route('POST', /^sales\/chats\/([0-9a-f-]{36})\/messages$/, async ({ request, params, user }) =>
    json(await reply(user, uuid.parse(params[0]), (await readBody(request, replyInput, 16_384)).body), 201), 'marketer'),
  route('GET', /^sales\/chat-settings$/, async () => toSettings(await chatSettings()), 'marketer'),
  route('PATCH', /^sales\/chat-settings$/, async ({ request }) => saveSettings(await readBody(request, settingsInput, 16_384)), 'admin'),
];
