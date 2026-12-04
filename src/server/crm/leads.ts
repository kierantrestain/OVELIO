// CRM › Leads (OVELIO 3.0, workstream B): qualification state for contacts being worked as leads. The person stays the
// directory contact (Mautic), the owner stays in record_owners and the lifecycle stage stays on the contact; this
// module adds status (new / working / qualified / disqualified), source, next action and the deal a lead became.
// Converting is idempotent: an existing conversion or open deal for the contact is linked instead of a second deal.
import { z } from 'zod';
import type { User } from '@/contracts';
import type { Lead, LeadConversion, LeadPage, LeadScoreFactor, LeadStatus } from '@/contracts/crm';
import { leadStatuses } from '@/contracts/crm';
import type { PlatformEvent } from '@/contracts/platform';
import { AppError } from '../config';
import { db } from '../db';
import type { Sql } from '../db';
import { getContacts } from '../directory';
import { audit, emitEvent } from '../events';
import { json, readBody } from '../http';
import { createDeal } from '../records';
import { route } from '../routes/shared';
import type { Entry } from '../routes/shared';
import { engineContactsById } from './engine';
import { assignOwner } from './people';
import { loadDeal, uuid } from './shared';

type LeadRow = {
  contact_id: string; status: LeadStatus; source: string; source_detail: string; utm: Record<string, string>; next_action: string;
  next_action_at: Date | null; disqualify_reason: string; converted_deal_id: string | null; deal_name: string | null;
  owner_id: string | null; owner_name: string | null; last_activity_at: Date | null; created_at: Date; updated_at: Date;
};

const leadSelect = `SELECT l.contact_id, l.status, l.source, l.source_detail, l.utm, l.next_action, l.next_action_at, l.disqualify_reason,
  l.converted_deal_id, d.name AS deal_name, o.owner_id, u.name AS owner_name, l.created_at, l.updated_at,
  (SELECT max(a.occurred_at) FROM activities a WHERE a.contact_id = l.contact_id AND a.mailbox_id IS NULL) AS last_activity_at
  FROM lead_qualifications l
  LEFT JOIN record_owners o ON o.object = 'contact' AND o.record_id = l.contact_id
  LEFT JOIN users u ON u.id = o.owner_id
  LEFT JOIN deals d ON d.id = l.converted_deal_id`;

const sourceLabels: Record<string, string> = {
  form: 'Form', import: 'Import', manual: 'Added by hand', chat: 'Live chat', booking: 'Booking',
};
export const leadSourceLabel = (source: string) => sourceLabels[source] ?? (source ? source[0].toUpperCase() + source.slice(1) : 'Unknown');

/** Engagement events that count towards the score factors shown next to a lead. */
const factorTypes: Record<string, [string, string]> = {
  'form.submitted': ['form submission', 'form submissions'],
  'email.clicked': ['email click', 'email clicks'],
  'email.replied': ['email reply', 'email replies'],
  'page.viewed': ['page view', 'page views'],
  'appointment.booked': ['meeting booked', 'meetings booked'],
  'chat.started': ['chat', 'chats'],
};

async function scoreFactors(contactIds: number[]): Promise<Map<number, LeadScoreFactor[]>> {
  const result = new Map<number, LeadScoreFactor[]>();
  if (!contactIds.length) return result;
  const rows = await db.query<{ contact_id: string; type: string; count: string }>(
    `SELECT contact_id, type, count(*) AS count FROM events
     WHERE contact_id = ANY($1::bigint[]) AND type = ANY($2::text[]) AND occurred_at > now() - interval '30 days'
     GROUP BY contact_id, type ORDER BY count DESC`, [contactIds, Object.keys(factorTypes)]);
  for (const row of rows.rows) {
    const count = Number(row.count);
    const [one, many] = factorTypes[row.type];
    const list = result.get(Number(row.contact_id)) ?? [];
    list.push({ label: `${count} ${count === 1 ? one : many}`, count });
    result.set(Number(row.contact_id), list);
  }
  return result;
}

const iso = (value: Date | null) => value ? new Date(value).toISOString() : null;

async function toLeads(rows: LeadRow[]): Promise<Lead[]> {
  const ids = rows.map(row => Number(row.contact_id));
  const [contacts, factors] = await Promise.all([getContacts(ids), scoreFactors(ids)]);
  const now = Date.now();
  return rows.map(row => {
    const id = Number(row.contact_id);
    const contact = contacts.get(id);
    return {
      contactId: id, name: contact?.name ?? `Contact ${id}`, email: contact?.email ?? '', company: contact?.company ?? '',
      ownerId: row.owner_id, ownerName: row.owner_name ?? '', status: row.status, source: row.source, sourceLabel: leadSourceLabel(row.source),
      sourceDetail: row.source_detail, utm: row.utm ?? {}, score: contact?.points ?? 0, scoreFactors: factors.get(id) ?? [],
      lifecycleStage: contact?.stageName ?? null, nextAction: row.next_action, nextActionAt: iso(row.next_action_at),
      nextActionOverdue: Boolean(row.next_action_at && new Date(row.next_action_at).getTime() < now && (row.status === 'new' || row.status === 'working')),
      disqualifyReason: row.disqualify_reason, dealId: row.converted_deal_id, dealName: row.deal_name ?? '',
      lastActivityAt: iso(row.last_activity_at), createdAt: iso(row.created_at) as string, updatedAt: iso(row.updated_at) as string,
    };
  });
}

/** Records a contact as a lead once. Later calls keep the first source. */
export async function ensureLead(input: { contactId: number; source: string; sourceDetail?: string; utm?: Record<string, unknown>; at?: string }, client: Sql = db) {
  const inserted = await client.query(
    `INSERT INTO lead_qualifications (contact_id, source, source_detail, utm, created_at, updated_at, status_changed_at)
     VALUES ($1, $2, $3, $4, coalesce($5::timestamptz, now()), coalesce($5::timestamptz, now()), coalesce($5::timestamptz, now()))
     ON CONFLICT (contact_id) DO NOTHING`,
    [input.contactId, input.source, (input.sourceDetail ?? '').slice(0, 200), JSON.stringify(input.utm ?? {}), input.at ?? null]);
  return (inserted.rowCount ?? 0) > 0;
}

/** Platform event hook: inbound form submissions, chats and bookings make a contact a lead. Idempotent. */
export async function captureLead(event: PlatformEvent) {
  if (!event.contactId) return;
  const source = event.type === 'form.submitted' ? 'form' : event.type === 'chat.started' ? 'chat' : event.type === 'appointment.booked' ? 'booking' : null;
  if (!source) return;
  const detail = String(event.properties?.formName ?? event.properties?.bookingTypeName ?? event.properties?.title ?? '');
  await ensureLead({ contactId: event.contactId, source, sourceDetail: detail, utm: event.utm as Record<string, unknown>, at: event.occurredAt });
}

/** Catches up form submissions recorded before this module saw them (sample data, restored backups). Idempotent. */
export async function syncFormLeads(client: Sql = db) {
  await client.query(
    `INSERT INTO lead_qualifications (contact_id, source, source_detail, utm, created_at, updated_at, status_changed_at)
     SELECT DISTINCT ON (e.contact_id) e.contact_id, 'form', coalesce(e.properties->>'formName', ''), e.utm, e.occurred_at, e.occurred_at, e.occurred_at
     FROM events e WHERE e.type = 'form.submitted' AND e.contact_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM lead_qualifications l WHERE l.contact_id = e.contact_id)
     ORDER BY e.contact_id, e.occurred_at ASC
     ON CONFLICT (contact_id) DO NOTHING`);
}

const SCAN_LIMIT = 500;

export type LeadFilters = { status?: LeadStatus | 'open'; ownerId?: string; source?: string; q?: string; overdue?: boolean };

export function readLeadFilters(query: URLSearchParams, user: Pick<User, 'id'>): LeadFilters {
  const owner = query.get('ownerId') || undefined;
  const status = query.get('status') || undefined;
  return {
    status: status ? z.enum([...leadStatuses, 'open']).parse(status) : undefined,
    ownerId: owner === 'me' ? user.id : owner === 'none' ? 'none' : owner ? uuid.parse(owner) : undefined,
    source: query.get('source')?.trim().slice(0, 40) || undefined,
    q: query.get('q')?.trim().slice(0, 200) || undefined,
    overdue: query.get('overdue') === 'true' || undefined,
  };
}

export async function listLeads(filters: LeadFilters, options: { page?: number; limit?: number } = {}): Promise<LeadPage & { scanned?: boolean }> {
  await syncFormLeads();
  const values: unknown[] = [];
  const where: string[] = [];
  const add = (sql: string, value: unknown) => { values.push(value); where.push(sql.replaceAll('?', '$' + values.length)); };
  if (filters.ownerId === 'none') where.push('o.owner_id IS NULL');
  else if (filters.ownerId) add('o.owner_id = ?', filters.ownerId);
  if (filters.source) add('l.source = ?', filters.source);
  if (filters.overdue) where.push(`l.next_action_at < now() AND l.status IN ('new', 'working')`);
  const countWhere = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const counts = (await db.query<Record<string, string>>(
    `SELECT count(*) AS all, ${leadStatuses.map(status => `count(*) FILTER (WHERE l.status = '${status}') AS "${status}"`).join(', ')}
     FROM lead_qualifications l LEFT JOIN record_owners o ON o.object = 'contact' AND o.record_id = l.contact_id ${countWhere}`, values)).rows[0];
  if (filters.status === 'open') where.push(`l.status IN ('new', 'working')`);
  else if (filters.status) add('l.status = ?', filters.status);
  const clause = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const order = `ORDER BY l.status IN ('new', 'working') DESC, l.next_action_at ASC NULLS LAST, l.updated_at DESC, l.contact_id`;
  const page = Math.max(1, options.page ?? 1);
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
  const countsOut = Object.fromEntries(['all', ...leadStatuses].map(key => [key, Number(counts?.[key] ?? 0)])) as LeadPage['counts'];
  if (filters.q) {
    // Names live in the audience engine: scan up to SCAN_LIMIT matching rows and filter by name, email or company.
    const rows = (await db.query<LeadRow>(`${leadSelect} ${clause} ${order} LIMIT ${SCAN_LIMIT}`, values)).rows;
    const needle = filters.q.toLowerCase();
    const leads = (await toLeads(rows)).filter(lead => `${lead.name} ${lead.email} ${lead.company}`.toLowerCase().includes(needle));
    return { items: leads.slice((page - 1) * limit, page * limit), total: leads.length, counts: countsOut, scanned: rows.length >= SCAN_LIMIT };
  }
  const total = Number((await db.query<{ count: string }>(
    `SELECT count(*) FROM lead_qualifications l LEFT JOIN record_owners o ON o.object = 'contact' AND o.record_id = l.contact_id ${clause}`, values)).rows[0].count);
  const rows = (await db.query<LeadRow>(`${leadSelect} ${clause} ${order} LIMIT ${limit} OFFSET ${(page - 1) * limit}`, values)).rows;
  return { items: await toLeads(rows), total, counts: countsOut };
}

export async function loadLead(contactId: number): Promise<Lead> {
  const row = (await db.query<LeadRow>(`${leadSelect} WHERE l.contact_id = $1`, [contactId])).rows[0];
  if (!row) throw new AppError(404, 'That contact is not on the leads list.');
  return (await toLeads([row]))[0];
}

const dateTime = z.iso.datetime({ offset: true }).or(z.iso.datetime());

export const leadPatch = z.object({
  status: z.enum(leadStatuses).optional(),
  disqualifyReason: z.string().trim().max(300).optional(),
  nextAction: z.string().trim().max(300).optional(),
  nextActionAt: dateTime.nullable().optional(),
});

/** Changes status, reason or next action. Disqualifying needs a reason; any other status clears it. */
export async function updateLead(contactId: number, patch: z.infer<typeof leadPatch>, actorId: string | null): Promise<Lead> {
  const before = (await db.query<{ status: LeadStatus; disqualify_reason: string }>(
    'SELECT status, disqualify_reason FROM lead_qualifications WHERE contact_id = $1', [contactId])).rows[0];
  if (!before) throw new AppError(404, 'That contact is not on the leads list.');
  const status = patch.status ?? before.status;
  const reason = status === 'disqualified' ? (patch.disqualifyReason ?? before.disqualify_reason).trim() : '';
  if (status === 'disqualified' && !reason) throw new AppError(400, 'Give a reason for disqualifying this lead.');
  await db.query(
    `UPDATE lead_qualifications SET status = $2, disqualify_reason = $3,
       next_action = coalesce($4, next_action), next_action_at = CASE WHEN $5 THEN $6::timestamptz ELSE next_action_at END,
       status_changed_at = CASE WHEN status <> $2 THEN now() ELSE status_changed_at END, updated_at = now(), updated_by = $7
     WHERE contact_id = $1`,
    [contactId, status, reason, patch.nextAction ?? null, patch.nextActionAt !== undefined, patch.nextActionAt ?? null, actorId]);
  if (status !== before.status) {
    await emitEvent({
      type: 'lead.status_changed', contactId, actorId, entityType: 'contact', entityId: String(contactId),
      properties: { from: before.status, to: status, reason },
    });
    await audit(actorId, 'lead_status', 'contact', String(contactId), `${before.status} → ${status}${reason ? ` (${reason})` : ''}`);
  } else if (patch.nextAction !== undefined || patch.nextActionAt !== undefined) {
    await audit(actorId, 'lead_next_action', 'contact', String(contactId), patch.nextAction ?? '');
  }
  return loadLead(contactId);
}

export const convertInput = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  amount: z.number().min(0).max(1e12).optional(),
  pipelineId: uuid.optional(),
  stageId: uuid.optional(),
});

/**
 * Turns a lead into a deal. The conversion is claimed with `converting_at` first, so a double click, a retry or a second
 * user cannot create two deals; a previous conversion or an open deal already linked to the contact is reused.
 */
export async function convertLead(contactId: number, input: z.infer<typeof convertInput>, actor: { id: string }): Promise<LeadConversion> {
  const existing = (await db.query<{ converted_deal_id: string | null }>(
    'SELECT converted_deal_id FROM lead_qualifications WHERE contact_id = $1', [contactId])).rows[0];
  if (!existing) throw new AppError(404, 'That contact is not on the leads list.');
  const reuse = async (dealId: string): Promise<LeadConversion> => {
    await db.query(
      `UPDATE lead_qualifications SET converted_deal_id = $2, converting_at = NULL, status = 'qualified', disqualify_reason = '',
         status_changed_at = CASE WHEN status <> 'qualified' THEN now() ELSE status_changed_at END, updated_at = now(), updated_by = $3
       WHERE contact_id = $1`, [contactId, dealId, actor.id]);
    return { deal: await loadDeal(dealId), created: false };
  };
  if (existing.converted_deal_id) {
    const live = await db.query('SELECT 1 FROM deals WHERE id = $1 AND archived_at IS NULL', [existing.converted_deal_id]);
    if (live.rows[0]) return { deal: await loadDeal(existing.converted_deal_id), created: false };
  }
  const open = (await db.query<{ id: string }>(
    `SELECT d.id FROM deals d WHERE d.status = 'open' AND d.archived_at IS NULL
       AND (d.contact_id = $1 OR EXISTS (SELECT 1 FROM deal_contacts dc WHERE dc.deal_id = d.id AND dc.contact_id = $1))
     ORDER BY d.created_at DESC LIMIT 1`, [contactId])).rows[0];
  if (open) return reuse(open.id);

  const claimed = await db.query(
    `UPDATE lead_qualifications SET converting_at = now() WHERE contact_id = $1
       AND (converting_at IS NULL OR converting_at < now() - interval '2 minutes') RETURNING contact_id`, [contactId]);
  if (!claimed.rows[0]) {
    const done = (await db.query<{ converted_deal_id: string | null }>(
      'SELECT converted_deal_id FROM lead_qualifications WHERE contact_id = $1', [contactId])).rows[0];
    if (done?.converted_deal_id) return { deal: await loadDeal(done.converted_deal_id), created: false };
    throw new AppError(409, 'This lead is already being converted. Refresh in a moment to see the deal.');
  }
  try {
    const [contact] = await engineContactsById([contactId]);
    if (!contact) throw new AppError(404, 'That contact was not found.');
    const owner = (await db.query<{ owner_id: string }>(
      `SELECT owner_id FROM record_owners WHERE object = 'contact' AND record_id = $1`, [contactId])).rows[0]?.owner_id;
    const deal = await createDeal({
      name: input.name?.trim() || `${contact.company || contact.name} — new opportunity`, amount: input.amount ?? 0,
      pipelineId: input.pipelineId, stageId: input.stageId, contactId, companyId: contact.linkedCompanyIds[0] ?? null,
      ownerId: owner ?? actor.id, actorId: actor.id, source: 'lead',
    });
    await db.query(
      `UPDATE lead_qualifications SET converted_deal_id = $2, converting_at = NULL, status = 'qualified', disqualify_reason = '',
         status_changed_at = CASE WHEN status <> 'qualified' THEN now() ELSE status_changed_at END, updated_at = now(), updated_by = $3
       WHERE contact_id = $1`, [contactId, deal.id, actor.id]);
    await emitEvent({
      type: 'lead.converted', contactId, dealId: deal.id, actorId: actor.id, entityType: 'contact', entityId: String(contactId),
      properties: { dealName: deal.name }, idempotencyKey: `lead.converted:${contactId}:${deal.id}`,
    });
    await audit(actor.id, 'lead_convert', 'contact', String(contactId), `Deal ${deal.name}`);
    return { deal: await loadDeal(deal.id), created: true };
  } catch (error) {
    await db.query('UPDATE lead_qualifications SET converting_at = NULL WHERE contact_id = $1', [contactId]);
    throw error;
  }
}

const contactIds = z.array(z.number().int().positive()).min(1).max(500);

export const leadEndpoints: Entry[] = [
  route('GET', /^crm\/leads$/, async ({ query, user }) => {
    const page = z.coerce.number().int().min(1).max(10_000).parse(query.get('page') ?? 1);
    const limit = z.coerce.number().int().min(1).max(200).parse(query.get('limit') ?? 50);
    return listLeads(readLeadFilters(query, user), { page, limit });
  }, 'marketer'),
  route('POST', /^crm\/leads$/, async ({ request, user }) => {
    const input = await readBody(request, z.object({ contactIds }));
    const found = await getContacts(input.contactIds);
    let added = 0;
    for (const id of input.contactIds) {
      if (!found.has(id)) continue;
      if (await ensureLead({ contactId: id, source: 'manual' })) {
        added++;
        await audit(user.id, 'lead_add', 'contact', String(id));
      }
    }
    return json({ added, skipped: input.contactIds.length - added }, 201);
  }, 'marketer'),
  route('GET', /^crm\/leads\/(\d+)$/, async ({ params }) => loadLead(Number(params[0])), 'marketer'),
  route('PATCH', /^crm\/leads\/(\d+)$/, async ({ request, params, user }) => updateLead(Number(params[0]), await readBody(request, leadPatch), user.id), 'marketer'),
  route('POST', /^crm\/leads\/(\d+)\/convert$/, async ({ request, params, user }) => {
    const result = await convertLead(Number(params[0]), await readBody(request, convertInput), user);
    return json(result, result.created ? 201 : 200);
  }, 'marketer'),
  route('POST', /^crm\/leads\/bulk$/, async ({ request, user }) => {
    const input = await readBody(request, z.object({
      contactIds, ownerId: uuid.nullable().optional(), status: z.enum(leadStatuses).optional(), disqualifyReason: z.string().trim().max(300).optional(),
    }));
    if (input.status === 'disqualified' && !input.disqualifyReason?.trim()) throw new AppError(400, 'Give a reason for disqualifying these leads.');
    const known = (await db.query<{ contact_id: string }>(
      'SELECT contact_id FROM lead_qualifications WHERE contact_id = ANY($1::bigint[])', [input.contactIds])).rows.map(row => Number(row.contact_id));
    if (input.ownerId !== undefined) await assignOwner('contact', known, input.ownerId, user.id);
    if (input.status) for (const id of known) await updateLead(id, { status: input.status, disqualifyReason: input.disqualifyReason }, user.id);
    return { updated: known.length };
  }, 'marketer'),
];
