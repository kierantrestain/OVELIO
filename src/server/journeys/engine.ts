// OVELIO's native flow engine (lane 4, docs/rebuild/TRACKER.md D6). Platform events enrol contacts in published
// flows; every step runs as a platform job ('journeys.step'), writes the step log, and schedules the next step.
// Nothing is simulated: each action runs against the directory, records, mailer or a real HTTP endpoint, or is
// logged as skipped/failed with the reason.

import { createHash, createHmac, randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import type { DirectoryContact, PlatformEvent } from '@/contracts/platform';
import type {
  AutomationSettings, ConditionGroup, ConditionOperator, DryRunResult, DryRunStep, FlowGraph, FlowHandle, FlowNode, FlowTrigger,
  FlowTriggerType, QuotaAction, ReentryRule, StepStatus, TriggerFilters,
} from '@/contracts/journeys';
import {
  clampPercent, conditionChecks, contactFieldChoices, defaultAutomationSettings, describeNode, describeTrigger, flowTriggerTypes,
  isConditionGroup, maxConditionDepth, nodeSpec, operatorLabels, tagsOf, triggerSpec, waitEventSpec, waitMilliseconds,
} from '@/contracts/journeys';
import { renderMergeTags } from '@/contracts/merge-tags';
import { AppError } from '../config';
import { db, transaction } from '../db';
import type { Sql } from '../db';
import { adjustPoints, canEmail, getContact, tagContact } from '../directory';
import { audit, emitEvent, eventColumns, listEvents, toEvent } from '../events';
import { sendSms, sendWhatsApp } from '../channels/messaging';
import { sendDesign } from '../mailer';
import { cancelPlatformJob, schedulePlatformJob } from '../platform/jobs';
import { createDeal, createTask, moveDeal } from '../records';

export const STEP_JOB = 'journeys.step';
/** Resumes an event wait on its timeout path (JRN-15). */
export const WAIT_TIMEOUT_JOB = 'journeys.wait_timeout';
/** Attempts per step before the enrolment is marked failed. The job queue backs off between attempts. */
export const MAX_ATTEMPTS = 3;
/** Safety stop for flows that loop through a wait. */
const MAX_STEPS = 500;
/** Sub-workflows may nest this deep (JRN-18). */
export const MAX_SUBFLOW_DEPTH = 3;
/** Marks an enrolment the per-flow daily limit turned away, so it does not count as "already went through". */
const QUOTA_SKIPPED = 'Skipped: the daily limit';

export class StepError extends Error {
  constructor(message: string, readonly retry: boolean) {
    super(message);
    this.name = 'StepError';
  }
}

export type FlowRow = {
  id: string; name: string; description: string; status: 'draft' | 'published' | 'paused' | 'archived'; triggers: FlowTrigger[];
  reentry: ReentryRule; graph: FlowGraph; campaign_id: string | null; published_version: number | null; owner_id: string | null;
  template_key: string | null; created_by: string | null; created_at: Date; updated_at: Date; published_at: Date | null;
  paused_at: Date | null; archived_at: Date | null; daily_enrolment_cap: number | null; cap_action: QuotaAction;
};

export type EnrolmentRow = {
  id: string; flow_id: string; version: number; contact_id: string | null; status: 'active' | 'waiting' | 'completed' | 'failed' | 'exited';
  current_node: string | null; step_seq: number; trigger_type: string; trigger_event_id: string | null; deal_id: string | null;
  entry_key: string; held_at: Date | null; next_run_at: Date | null; error: string; enrolled_by: string | null; enrolled_at: Date;
  updated_at: Date; finished_at: Date | null; parent_enrolment_id: string | null; depth: number; quota_day: string | null;
};

type VersionRow = { graph: FlowGraph; triggers: FlowTrigger[]; reentry: ReentryRule };

export function nextOf(graph: FlowGraph, nodeId: string, handle: FlowHandle = 'next'): string | null {
  return graph.edges.find(edge => edge.source === nodeId && edge.sourceHandle === handle)?.target ?? null;
}

export async function loadVersion(flowId: string, version: number, client: Sql = db): Promise<VersionRow | null> {
  const result = await client.query<VersionRow>('SELECT graph, triggers, reentry FROM journey_flow_versions WHERE flow_id = $1 AND version = $2', [flowId, version]);
  return result.rows[0] ?? null;
}

async function loadEvent(id: string | null): Promise<PlatformEvent | null> {
  if (!id) return null;
  const result = await db.query(`SELECT ${eventColumns} FROM events WHERE id = $1`, [id]);
  return result.rows[0] ? toEvent(result.rows[0] as Parameters<typeof toEvent>[0]) : null;
}

function mergeValues(contact: DirectoryContact | null): Record<string, string> {
  return {
    'contact.first_name': contact?.firstName ?? '',
    'contact.last_name': contact?.lastName ?? '',
    'contact.full_name': contact ? contact.name : 'the contact',
    'contact.email': contact?.email ?? '',
    'contact.company': contact?.company ?? '',
    'contact.position': contact?.position ?? '',
    'contact.phone': contact?.phone ?? '',
  };
}

const render = (template: unknown, contact: DirectoryContact | null) => renderMergeTags(String(template ?? ''), mergeValues(contact), { html: false }).trim();

/* ── Enrolment ─────────────────────────────────────────────────────────────────────────────────────────── */

export type EnrolInput = {
  flowId: string;
  contactId: number | null;
  triggerType: string;
  event?: PlatformEvent | null;
  actorId?: string | null;
  matchedVersion?: number;
  /** Idempotency for enrolments without an event: a schedule run or a parent workflow step. */
  entryKey?: string;
  parentEnrolmentId?: string | null;
  depth?: number;
};

const entryLabels: Record<string, string> = { manual: 'Enrolled manually', run_flow: 'Started by another workflow', schedule: 'Scheduled run' };
const utcDay = (date = new Date()) => date.toISOString().slice(0, 10);

/**
 * Applies the flow's daily enrolment limit (JRN-20) inside the enrolment transaction (the flow row is locked).
 * Returns the UTC day the enrolment counts against, or null when the limit turns it away.
 */
async function quotaDay(client: Sql, flow: FlowRow): Promise<string | null> {
  const today = utcDay();
  if (!flow.daily_enrolment_cap) return today;
  const counts = await client.query<{ day: string; n: string }>(
    `SELECT quota_day::text AS day, count(*) AS n FROM journey_enrolments WHERE flow_id = $1 AND quota_day >= $2::date GROUP BY quota_day`, [flow.id, today]);
  const used = new Map(counts.rows.map(row => [row.day, Number(row.n)]));
  if ((used.get(today) ?? 0) < flow.daily_enrolment_cap) return today;
  if (flow.cap_action === 'skip') return null;
  for (let offset = 1; offset <= 366; offset += 1) {
    const day = utcDay(new Date(Date.now() + offset * 86_400_000));
    if ((used.get(day) ?? 0) < flow.daily_enrolment_cap) return day;
  }
  return null;
}

/** Enrols one contact (or a contactless trigger) in a published flow. Never enrols twice for the same event or, for once-only flows, at all. */
export async function enrol(input: EnrolInput): Promise<{ id: string | null; reason?: string }> {
  const flow = (await db.query<FlowRow>('SELECT * FROM journey_flows WHERE id = $1', [input.flowId])).rows[0];
  if (!flow) throw new AppError(404, 'That workflow was not found.');
  if (flow.status !== 'published' || !flow.published_version) {
    return { id: null, reason: flow.status === 'paused' ? 'The workflow is paused.' : 'Publish the workflow before enrolling contacts.' };
  }
  const version = await loadVersion(flow.id, flow.published_version);
  if (!version) throw new AppError(409, 'The published version of this workflow is missing.');
  const event = input.event ?? null;
  if (event && input.matchedVersion !== flow.published_version && !await matchingTrigger(version.triggers, event)) {
    return { id: null, reason: 'The event no longer matches the active version.' };
  }
  const contactId = input.contactId && input.contactId > 0 ? input.contactId : null;
  if (contactId && !(await getContact(contactId))) return { id: null, reason: 'That contact was not found.' };
  if (contactId) {
    const last = (await db.query<{ status: string }>(
      `SELECT status FROM journey_enrolments WHERE flow_id = $1 AND contact_id = $2 AND NOT (status = 'exited' AND quota_day IS NULL AND error LIKE $3)
       ORDER BY enrolled_at DESC LIMIT 1`, [flow.id, contactId, QUOTA_SKIPPED + '%'],
    )).rows[0];
    if (last && version.reentry === 'once') return { id: null, reason: 'Already went through this workflow (it runs once per contact).' };
    if (last && (last.status === 'active' || last.status === 'waiting')) return { id: null, reason: 'Already in this workflow.' };
  }
  const eventKey = event ? `event:${flow.id}:${event.id}:${contactId ?? 0}` : null;
  const entryKey = version.reentry === 'once' && contactId
    ? `once:${flow.id}:${contactId}`
    : eventKey ?? input.entryKey ?? `manual:${flow.id}:${contactId ?? 0}:${randomUUID()}`;
  const start = version.graph.nodes.find(node => node.type === 'start');
  const first = start ? nextOf(version.graph, start.id) : null;
  const trigger = entryLabels[input.triggerType] ?? `Trigger: ${triggerSpec(input.triggerType as FlowTrigger['type']).label}`;

  return transaction(async client => {
    const locked = (await client.query<FlowRow>('SELECT * FROM journey_flows WHERE id = $1 FOR UPDATE', [flow.id])).rows[0] ?? flow;
    const day = await quotaDay(client, locked);
    const base = { contactId, entityType: 'flow', entityId: flow.id, campaignId: flow.campaign_id, source: `flow:${flow.id}`, actorId: input.actorId ?? null };
    if (!day) {
      // Turned away by the daily limit: kept as an exited enrolment with the reason, so it shows in the run history.
      const reason = `${QUOTA_SKIPPED} of ${locked.daily_enrolment_cap} enrolment${locked.daily_enrolment_cap === 1 ? '' : 's'} was reached.`;
      const skipped = await client.query<{ id: string }>(
        `INSERT INTO journey_enrolments (flow_id, version, contact_id, status, current_node, step_seq, trigger_type, trigger_event_id, deal_id,
           entry_key, enrolled_by, error, finished_at, parent_enrolment_id, depth)
         VALUES ($1, $2, $3, 'exited', $4, 0, $5, $6, $7, $8, $9, $10, now(), $11, $12) ON CONFLICT DO NOTHING RETURNING id`,
        [flow.id, flow.published_version, contactId, start?.id ?? 'start', input.triggerType, event?.id ?? null, event?.dealId ?? null,
          eventKey ?? input.entryKey ?? `quota:${flow.id}:${contactId ?? 0}:${randomUUID()}`, input.actorId ?? null, reason,
          input.parentEnrolmentId ?? null, input.depth ?? 0],
      );
      if (skipped.rows[0]) {
        await client.query(
          `INSERT INTO journey_step_logs (enrolment_id, seq, node_id, node_type, action, status, detail) VALUES ($1, 0, $2, 'start', 'Not enrolled', 'skipped', $3)`,
          [skipped.rows[0].id, start?.id ?? 'start', `${trigger} · ${reason}`],
        );
      }
      return { id: null, reason };
    }
    const deferred = day !== utcDay();
    const runAt = deferred ? new Date(day + 'T00:00:00Z') : new Date();
    const status = !first ? 'completed' : deferred ? 'waiting' : 'active';
    const inserted = await client.query<EnrolmentRow>(
      `INSERT INTO journey_enrolments (flow_id, version, contact_id, status, current_node, step_seq, trigger_type, trigger_event_id,
         deal_id, entry_key, enrolled_by, next_run_at, finished_at, parent_enrolment_id, depth, quota_day)
       VALUES ($1, $2, $3, $4, $5, 1, $6, $7, $8, $9, $10, CASE WHEN $4 <> 'completed' THEN $11::timestamptz END,
         CASE WHEN $4 = 'completed' THEN now() END, $12, $13, $14::date)
       ON CONFLICT DO NOTHING RETURNING *`,
      [flow.id, flow.published_version, contactId, status, first, input.triggerType, event?.id ?? null,
        event?.dealId ?? null, entryKey, input.actorId ?? null, runAt.toISOString(), input.parentEnrolmentId ?? null, input.depth ?? 0, day],
    );
    const row = inserted.rows[0];
    if (!row) return { id: null, reason: 'Already enrolled from this event.' };
    await client.query(
      `INSERT INTO journey_step_logs (enrolment_id, seq, node_id, node_type, action, status, detail) VALUES ($1, 0, $2, 'start', 'Enrolled', 'ok', $3)`,
      [row.id, start?.id ?? 'start', `${trigger} · version ${flow.published_version}${deferred
        ? ` · the daily limit of ${locked.daily_enrolment_cap} enrolments was reached, so the first step runs on ${day}` : ''}`],
    );
    await emitEvent({ ...base, type: 'flow.enrolled', properties: { enrolmentId: row.id, flowName: flow.name, version: row.version, trigger: input.triggerType }, idempotencyKey: `flow.enrolled:${row.id}` }, client);
    if (first) await schedulePlatformJob(STEP_JOB, `${row.id}:1`, { enrolmentId: row.id, seq: 1 }, { client, runAt });
    else await emitEvent({ ...base, type: 'flow.completed', properties: { enrolmentId: row.id, flowName: flow.name, outcome: 'completed' }, idempotencyKey: `flow.completed:${row.id}` }, client);
    return { id: row.id };
  });
}

/* ── Trigger matching ──────────────────────────────────────────────────────────────────────────────────── */

async function triggerMatches(trigger: FlowTrigger, event: PlatformEvent): Promise<boolean> {
  const f = trigger.filters ?? {};
  const props = event.properties ?? {};
  switch (trigger.type) {
    case 'form.submitted': return !f.formId || event.entityId === f.formId;
    case 'page.converted': case 'page.viewed': return !f.pageId || event.entityId === f.pageId;
    case 'deal.created': return !f.pipelineId || props.pipelineId === f.pipelineId;
    case 'deal.stage_changed': return (!f.pipelineId || props.pipelineId === f.pipelineId) && (!f.stageId || props.toStageId === f.stageId);
    case 'deal.won': case 'deal.lost': {
      if (!f.pipelineId) return true;
      if (!event.dealId) return false;
      const deal = await db.query<{ pipeline_id: string }>('SELECT pipeline_id FROM deals WHERE id = $1', [event.dealId]);
      return deal.rows[0]?.pipeline_id === f.pipelineId;
    }
    case 'contact.tagged': {
      const tags = Array.isArray(props.tags) ? props.tags.map(String) : typeof props.tag === 'string' ? [props.tag] : [];
      return Boolean(f.tag) && tags.some(tag => tag.toLowerCase() === f.tag!.trim().toLowerCase());
    }
    case 'campaign.launched': return !f.campaignId || event.campaignId === f.campaignId;
    case 'webhook.received': return !f.hookId || event.entityId === f.hookId;
    default: return true;
  }
}

async function matchingTrigger(triggers: FlowTrigger[], event: PlatformEvent) {
  for (const trigger of triggers) {
    if (trigger.type === event.type && await triggerMatches(trigger, event)) return trigger;
  }
}

/** Whether an event satisfies an event wait or goal (JRN-15, JRN-16): the trigger filters plus link and same-workflow checks. */
export async function eventMatches(eventType: unknown, filters: TriggerFilters | undefined, event: PlatformEvent, flowId: string): Promise<boolean> {
  if (event.type !== eventType) return false;
  const f = filters ?? {};
  if (event.type === 'email.clicked' && event.properties?.suspectedBot === true) return false;
  if (!await triggerMatches({ id: 'match', type: event.type as FlowTriggerType, filters: f }, event)) return false;
  if (f.urlContains?.trim() && !String(event.properties?.url ?? '').toLowerCase().includes(f.urlContains.trim().toLowerCase())) return false;
  if (f.sameFlow === 'yes' && event.source !== `flow:${flowId}`) return false;
  return true;
}

/**
 * True when the event came, directly or through other flows, from this flow's own actions. A flow never triggers
 * itself in a loop: its tag, deal and task events carry source 'flow:<id>', and the chain is followed up to six hops.
 */
async function causedByFlow(event: PlatformEvent, flowId: string): Promise<boolean> {
  let source = event.source;
  let at = event.occurredAt;
  for (let depth = 0; depth < 6 && source?.startsWith('flow:'); depth += 1) {
    const origin = source.slice(5);
    if (origin === flowId) return true;
    const parent = await db.query<{ source: string | null; occurred_at: Date | null }>(
      `SELECT ev.source, ev.occurred_at FROM journey_enrolments e LEFT JOIN events ev ON ev.id = e.trigger_event_id
       WHERE e.flow_id::text = $1 AND e.contact_id IS NOT DISTINCT FROM $2 AND e.enrolled_at <= $3::timestamptz
       ORDER BY e.enrolled_at DESC LIMIT 1`,
      [origin, event.contactId, at],
    );
    source = parent.rows[0]?.source ?? '';
    at = parent.rows[0]?.occurred_at ? new Date(parent.rows[0].occurred_at).toISOString() : at;
  }
  return false;
}

/** The lane's onPlatformEvent: moves contacts to goals, resumes event waits, then enrols the event's contact in every published flow whose triggers match. Idempotent. */
export async function handlePlatformEvent(event: PlatformEvent): Promise<void> {
  if (event.contactId) {
    await routeGoals(event);
    await routeWaits(event);
  }
  if (!(triggerSpecTypes as readonly string[]).includes(event.type)) return;
  const flows = await db.query<{ id: string; version: number; triggers: FlowTrigger[] }>(
    `SELECT f.id, v.version, v.triggers FROM journey_flows f
     JOIN journey_flow_versions v ON v.flow_id = f.id AND v.version = f.published_version
     WHERE f.status = 'published' AND v.triggers @> $1::jsonb`,
    [JSON.stringify([{ type: event.type }])],
  );
  for (const flow of flows.rows) {
    if (event.source === `flow:${flow.id}`) continue;
    const matched = await matchingTrigger(flow.triggers, event);
    if (!matched) continue;
    const contactless = triggerSpec(matched.type).contactless;
    if (!contactless && !event.contactId) continue;
    if (await causedByFlow(event, flow.id)) continue;
    await enrol({ flowId: flow.id, contactId: contactless ? null : event.contactId, triggerType: event.type, event, matchedVersion: flow.version });
  }
}

// Every event type a flow can start on (src/contracts/journeys.ts), so a new trigger needs no second list here.
const triggerSpecTypes = flowTriggerTypes;

/* ── Conditions ────────────────────────────────────────────────────────────────────────────────────────── */

type ConditionContext = { contact: DirectoryContact | null; event: PlatformEvent | null; dealId: string | null };

function compareText(actual: string, operator: ConditionOperator, expected: string) {
  const a = actual.trim().toLowerCase();
  const b = expected.trim().toLowerCase();
  switch (operator) {
    case 'equals': return a === b;
    case 'not_equals': return a !== b;
    case 'contains': return a.includes(b);
    case 'not_contains': return !a.includes(b);
    case 'is_empty': return !a;
    case 'is_not_empty': return Boolean(a);
    default: return false;
  }
}

function compareNumber(actual: number, operator: ConditionOperator, expected: number) {
  switch (operator) {
    case 'gte': return actual >= expected;
    case 'gt': return actual > expected;
    case 'lte': return actual <= expected;
    case 'lt': return actual < expected;
    case 'equals': return actual === expected;
    default: return false;
  }
}

/** Evaluates a condition node: one rule, or a nested AND/OR group (JRN-17). Reads only, so the dry run uses it too. */
export async function evaluateCondition(config: Record<string, unknown>, ctx: ConditionContext): Promise<{ yes: boolean; detail: string }> {
  return isConditionGroup(config.group) ? evaluateGroup(config.group, ctx, 1) : evaluateRule(config, ctx);
}

async function evaluateGroup(group: ConditionGroup, ctx: ConditionContext, depth: number): Promise<{ yes: boolean; detail: string }> {
  const any = group.match === 'any';
  const results: { yes: boolean; detail: string }[] = [];
  for (const item of group.rules) {
    const result = isConditionGroup(item)
      ? depth >= maxConditionDepth ? { yes: false, detail: 'No: groups are nested too deeply.' } : await evaluateGroup(item, ctx, depth + 1)
      : await evaluateRule(item as Record<string, unknown>, ctx);
    results.push(result);
    if (any ? result.yes : !result.yes) break;
  }
  const yes = any ? results.some(result => result.yes) : results.every(result => result.yes);
  const reasons = results.map(result => result.detail.replace(/^(Yes|No): /, '')).join('; ');
  return { yes, detail: `${yes ? 'Yes' : 'No'}: ${any ? 'any' : 'all'} of ${group.rules.length} (${reasons})` };
}

async function evaluateRule(config: Record<string, unknown>, ctx: ConditionContext): Promise<{ yes: boolean; detail: string }> {
  const check = String(config.check ?? '');
  const operator = String(config.operator ?? '') as ConditionOperator;
  const value = String(config.value ?? '');
  const op = operatorLabels[operator] ?? operator;
  const { contact } = ctx;
  const needsContact = ['field', 'tag', 'score', 'consent', 'open_deal'].includes(check);
  if (needsContact && !contact) return { yes: false, detail: 'No: this enrolment has no contact.' };
  const answer = (yes: boolean, why: string) => ({ yes, detail: `${yes ? 'Yes' : 'No'}: ${why}` });
  switch (check) {
    case 'tag': {
      const has = contact!.tags.some(tag => tag.toLowerCase() === value.trim().toLowerCase());
      return answer(operator === 'not_has' ? !has : has, `${has ? 'has' : 'does not have'} tag “${value}”.`);
    }
    case 'field': {
      const field = String(config.field ?? '') as keyof DirectoryContact;
      const label = contactFieldChoices.find(item => item.value === field)?.label ?? field;
      const actual = String(contact![field] ?? '');
      return answer(compareText(actual, operator, value), `${label} is “${actual || 'empty'}”.`);
    }
    case 'score': return answer(compareNumber(contact!.points, operator, Number(value)), `lead score is ${contact!.points} (${op} ${value}).`);
    case 'consent': {
      const permission = await canEmail(contact!.email);
      return answer(operator === 'no' ? !permission.allowed : permission.allowed, permission.allowed ? 'email consent is recorded.' : permission.reason ?? 'cannot be emailed.');
    }
    case 'open_deal': {
      const open = await db.query<{ n: string }>(`SELECT count(*) AS n FROM deals WHERE contact_id = $1 AND status = 'open' AND archived_at IS NULL`, [contact!.id]);
      const count = Number(open.rows[0]?.n ?? 0);
      return answer(operator === 'no' ? count === 0 : count > 0, count ? `${count} open deal${count === 1 ? '' : 's'}.` : 'no open deals.');
    }
    case 'deal_value': {
      const row = ctx.dealId
        ? (await db.query<{ amount: string; name: string }>('SELECT amount, name FROM deals WHERE id = $1', [ctx.dealId])).rows[0]
        : contact
          ? (await db.query<{ amount: string; name: string }>(`SELECT amount, name FROM deals WHERE contact_id = $1 AND archived_at IS NULL ORDER BY (status = 'open') DESC, amount DESC LIMIT 1`, [contact.id])).rows[0]
          : undefined;
      if (!row) return answer(false, 'no deal to compare.');
      return answer(compareNumber(Number(row.amount), operator, Number(value)), `“${row.name}” is worth ${Number(row.amount)} (${op} ${value}).`);
    }
    case 'form_field': {
      const field = String(config.field ?? '');
      const fields = (ctx.event?.properties?.fields ?? {}) as Record<string, unknown>;
      if (!ctx.event || ctx.event.type !== 'form.submitted') return answer(compareText('', operator, value), 'the flow did not start from a form submission.');
      const raw = fields[field] ?? Object.entries(fields).find(([key]) => key.toLowerCase() === field.toLowerCase())?.[1];
      const actual = Array.isArray(raw) ? raw.join(', ') : String(raw ?? '');
      return answer(compareText(actual, operator, value), `answer “${field}” is “${actual || 'empty'}”.`);
    }
  }
  return answer(false, `unknown check “${check}”.`);
}

function splitPath(enrolmentId: string, node: FlowNode): 'a' | 'b' {
  const bucket = createHash('sha256').update(`${enrolmentId}:${node.id}`).digest().readUInt16BE(0) % 100;
  return bucket < clampPercent(node.config.percentA) ? 'a' : 'b';
}

/* ── Actions ───────────────────────────────────────────────────────────────────────────────────────────── */

type Outcome = {
  status: StepStatus; detail: string; handle?: FlowHandle; delayUntil?: Date; end?: 'exited';
  /** Run this same step again at `delayUntil` (a quota hold). */
  repeat?: boolean;
  /** Park on an event wait until a matching event or the timeout (JRN-15). */
  park?: { eventType: string; filters: TriggerFilters; expiresAt: Date };
};

const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const utcLabel = (at: Date) => at.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC';

/* ── Automation limits (JRN-21) ─────────────────────────────────────────────────────────────────────── */

export async function automationSettings(client: Sql = db): Promise<AutomationSettings> {
  const row = (await client.query<{ value: Partial<AutomationSettings> }>(`SELECT value FROM settings WHERE key = 'journeys'`)).rows[0];
  return { ...defaultAutomationSettings, ...row?.value };
}

export async function saveAutomationSettings(input: AutomationSettings, actorId: string | null) {
  await db.query(`INSERT INTO settings (key, value) VALUES ('journeys', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [JSON.stringify(input)]);
  await audit(actorId, 'update', 'settings', 'journeys', `Workflow email limit: ${input.maxFlowEmailsPerContactPerDay ?? 'none'} (${input.emailCapAction})`);
  return automationSettings();
}

/** Holds or skips a workflow email when the contact already had the day's allowance from workflows. Never drops it silently. */
async function emailQuota(ctx: StepContext): Promise<Outcome | null> {
  const limits = await automationSettings();
  const cap = limits.maxFlowEmailsPerContactPerDay;
  if (!cap || !ctx.contact) return null;
  const midnight = new Date(utcDay() + 'T00:00:00Z');
  const sent = Number((await db.query<{ n: string }>(
    `SELECT count(*) AS n FROM messages WHERE contact_id = $1 AND category = 'marketing' AND source LIKE 'flow:%' AND status = 'sent'
       AND created_at >= $2::timestamptz AND idempotency_key IS DISTINCT FROM $3`,
    [ctx.contact.id, midnight.toISOString(), `flow:${ctx.enrolment.id}:${ctx.seq}`])).rows[0]?.n ?? 0);
  if (sent < cap) return null;
  const used = `${sent} workflow email${sent === 1 ? '' : 's'} today (limit ${cap} per contact per day)`;
  if (limits.emailCapAction === 'skip') return { status: 'skipped', detail: `Skipped: the contact has already had ${used}.` };
  const retryAt = new Date(midnight.getTime() + 86_400_000);
  return { status: 'waiting', detail: `Held: the contact has already had ${used}. Tries again ${utcLabel(retryAt)}.`, delayUntil: retryAt, repeat: true };
}

type StepContext = { flow: FlowRow; enrolment: EnrolmentRow; contact: DirectoryContact | null; event: PlatformEvent | null; seq: number };

async function ownerFor(ctx: StepContext): Promise<string | null> {
  if (ctx.enrolment.deal_id) {
    const deal = await db.query<{ owner_id: string | null }>('SELECT owner_id FROM deals WHERE id = $1', [ctx.enrolment.deal_id]);
    if (deal.rows[0]?.owner_id) return deal.rows[0].owner_id;
  }
  if (ctx.contact) {
    const owner = await db.query<{ owner_id: string }>(`SELECT owner_id FROM record_owners WHERE object = 'contact' AND record_id = $1`, [ctx.contact.id]);
    if (owner.rows[0]) return owner.rows[0].owner_id;
  }
  return ctx.flow.owner_id ?? ctx.flow.created_by ?? null;
}

function isPrivateAddress(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower.includes(':')) {
    if (lower.startsWith('::ffff:')) return isPrivateAddress(lower.slice(7));
    return lower === '::1' || lower === '::' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80');
  }
  const [a, b] = lower.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

/** Webhooks may not reach the private network (engines, database) unless the operator allows it. */
async function assertPublicTarget(url: URL) {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new StepError('Only http and https webhooks are allowed.', false);
  if (process.env.OVELIO_WEBHOOK_ALLOW_PRIVATE === 'true') return;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  let addresses: string[];
  try {
    addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map(item => item.address);
  } catch {
    throw new StepError(`Could not resolve ${host}.`, true);
  }
  if (!addresses.length || addresses.some(isPrivateAddress)) throw new StepError('Webhooks cannot be sent to private or internal network addresses.', false);
}

/** Signs `timestamp.body` with HMAC-SHA256; receivers recompute it with the shared secret. */
export function webhookSignature(secret: string, timestamp: string, body: string) {
  return 'sha256=' + createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

async function sendWebhook(node: FlowNode, ctx: StepContext): Promise<Outcome> {
  let url: URL;
  try { url = new URL(String(node.config.url ?? '')); } catch { throw new StepError('The webhook URL is not valid.', false); }
  await assertPublicTarget(url);
  const secret = String(node.config.secret ?? '');
  if (secret.length < 16) throw new StepError('The webhook has no signing secret.', false);
  const body = JSON.stringify({
    type: 'flow.webhook',
    flow: { id: ctx.flow.id, name: ctx.flow.name },
    enrolmentId: ctx.enrolment.id,
    step: node.id,
    contact: ctx.contact && {
      id: ctx.contact.id, email: ctx.contact.email, firstName: ctx.contact.firstName, lastName: ctx.contact.lastName,
      company: ctx.contact.company, tags: ctx.contact.tags, points: ctx.contact.points,
    },
    trigger: ctx.event && { id: ctx.event.id, type: ctx.event.type, entityType: ctx.event.entityType, entityId: ctx.event.entityId, dealId: ctx.event.dealId, properties: ctx.event.properties },
    sentAt: new Date().toISOString(),
  });
  const timestamp = String(Math.floor(Date.now() / 1000));
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
      headers: {
        'content-type': 'application/json',
        'user-agent': 'OVELIO-Workflows/1.0',
        'x-ovelio-timestamp': timestamp,
        'x-ovelio-signature': webhookSignature(secret, timestamp, body),
        'x-ovelio-delivery': `${ctx.enrolment.id}:${ctx.seq}`,
      },
    });
  } catch (error) {
    const name = (error as Error).name;
    throw new StepError(name === 'TimeoutError' || name === 'AbortError' ? `${url.host} did not answer within 10 seconds.` : `Could not reach ${url.host}: ${(error as Error).message}`, true);
  }
  if (!response.ok) {
    throw new StepError(`${url.host} answered HTTP ${response.status}.`, response.status >= 500 || response.status === 408 || response.status === 429);
  }
  return { status: 'ok', detail: `Delivered to ${url.host} (HTTP ${response.status}).` };
}

async function execute(node: FlowNode, ctx: StepContext): Promise<Outcome> {
  const c = node.config ?? {};
  const { contact, flow, enrolment } = ctx;
  const source = `flow:${flow.id}`;
  if (nodeSpec(node.type).needsContact && !contact) return { status: 'skipped', detail: 'Skipped: this enrolment has no contact.' };
  switch (node.type) {
    case 'start': return { status: 'ok', detail: 'Started.' };
    case 'wait': {
      const until = c.mode === 'until' ? new Date(String(c.until ?? '')) : new Date(Date.now() + waitMilliseconds(c));
      if (Number.isNaN(until.getTime())) throw new StepError('The wait has no valid date.', false);
      const label = until.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
      if (until.getTime() <= Date.now()) return { status: 'ok', detail: `No wait: ${label} UTC has already passed.` };
      return { status: 'waiting', detail: `${describeNode(node)}${c.mode === 'until' ? '' : `, until ${label} UTC`}.`, delayUntil: until };
    }
    case 'condition': {
      const result = await evaluateCondition(c, { contact, event: ctx.event, dealId: enrolment.deal_id });
      return { status: 'ok', detail: result.detail, handle: result.yes ? 'yes' : 'no' };
    }
    case 'split': {
      const path = splitPath(enrolment.id, node);
      return { status: 'ok', detail: `Path ${path.toUpperCase()} (${describeNode(node)}).`, handle: path };
    }
    case 'send_email': {
      const held = await emailQuota(ctx);
      if (held) return held;
      let result;
      try {
        result = await sendDesign(String(c.designId), {
          to: contact!.email, category: 'marketing', source, contactId: contact!.id, campaignId: flow.campaign_id,
          idempotencyKey: `flow:${enrolment.id}:${ctx.seq}`,
        });
      } catch (error) {
        if (error instanceof AppError && error.status < 500) throw new StepError(error.message, false);
        throw error;
      }
      const name = String(c.designName || 'the email');
      if (result.status === 'sent') return { status: 'ok', detail: `Sent “${name}” to ${contact!.email}.` };
      if (result.status === 'failed') throw new StepError(result.reason, false);
      return { status: 'skipped', detail: `${result.status === 'blocked' ? 'Blocked' : 'Not sent'}: ${result.reason.replace(/^Not (sent|delivered): /, '')}` };
    }
    case 'send_sms': case 'send_whatsapp': {
      // Channel consent and the provider connection are checked inside sendSms / sendWhatsApp, just before the provider call.
      const common = { contactId: contact!.id, source, idempotencyKey: `flow:${enrolment.id}:${ctx.seq}` };
      let result;
      try {
        result = node.type === 'send_sms'
          ? await sendSms({ ...common, body: String(c.body ?? '') })
          : await sendWhatsApp({ ...common, body: String(c.body ?? ''),
            template: String(c.templateName ?? '').trim() ? { name: String(c.templateName).trim(), language: String(c.language || 'en') } : undefined });
      } catch (error) {
        if (error instanceof AppError && error.status < 500) throw new StepError(error.message, false);
        throw error;
      }
      const channel = node.type === 'send_sms' ? 'Text' : 'WhatsApp message';
      if (result.status === 'sent') return { status: 'ok', detail: `${channel} sent${result.duplicate ? ' (already sent earlier)' : ''}.` };
      if (result.status === 'failed') throw new StepError(result.reason, false);
      return { status: 'skipped', detail: `${result.status === 'blocked' ? 'Blocked' : 'Not sent'}: ${result.reason}` };
    }
    case 'add_tag': case 'remove_tag': {
      const tags = tagsOf(c.tags);
      const before = new Set(contact!.tags.map(tag => tag.toLowerCase()));
      if (node.type === 'add_tag') {
        const added = tags.filter(tag => !before.has(tag.toLowerCase()));
        await tagContact(contact!.id, tags);
        if (added.length) {
          await emitEvent({
            type: 'contact.tagged', contactId: contact!.id, campaignId: flow.campaign_id, source, entityType: 'flow', entityId: flow.id,
            properties: { tags: added, flowName: flow.name }, idempotencyKey: `contact.tagged:${enrolment.id}:${ctx.seq}`,
          });
        }
        return { status: 'ok', detail: added.length ? `Added ${added.join(', ')}.` : `Already tagged ${tags.join(', ')}.` };
      }
      await tagContact(contact!.id, [], tags);
      return { status: 'ok', detail: `Removed ${tags.join(', ')}.` };
    }
    case 'adjust_score': {
      const delta = Math.trunc(Number(c.delta) || 0);
      const updated = await adjustPoints(contact!.id, delta);
      return { status: 'ok', detail: `${delta > 0 ? '+' : ''}${delta} points: score is now ${updated.points}.` };
    }
    case 'create_deal': {
      const key = `${enrolment.id}:${ctx.seq}`;
      const existing = await db.query<{ id: string; name: string }>(`SELECT id, name FROM deals WHERE custom->>'flowStep' = $1`, [key]);
      if (existing.rows[0]) return { status: 'ok', detail: `Deal “${existing.rows[0].name}” already created.` };
      const amount = Number(c.amount);
      const deal = await createDeal({
        name: render(c.name, contact) || `Deal from ${flow.name}`, amount: Number.isFinite(amount) && amount > 0 ? amount : 0,
        pipelineId: c.pipelineId ? String(c.pipelineId) : undefined, stageId: c.stageId ? String(c.stageId) : undefined,
        ownerId: c.ownerId ? String(c.ownerId) : await ownerFor(ctx), contactId: contact?.id ?? null, campaignId: flow.campaign_id,
        source, custom: { flowStep: key, flowId: flow.id },
      });
      return { status: 'ok', detail: `Created deal “${deal.name}”.` };
    }
    case 'move_deal': {
      if (!enrolment.deal_id) return { status: 'skipped', detail: 'Skipped: this enrolment did not start from a deal.' };
      const deal = await moveDeal(enrolment.deal_id, { stageId: String(c.stageId), source });
      return { status: 'ok', detail: `Moved “${deal.name}” to ${String(c.stageName || 'the chosen stage')}.` };
    }
    case 'create_task': case 'notify_owner': {
      const assignee = node.type === 'create_task'
        ? (c.assignee === 'owner' || !c.assignee ? await ownerFor(ctx) : String(c.assignee))
        : (c.userId ? String(c.userId) : await ownerFor(ctx));
      const days = Number(c.dueInDays);
      const task = await createTask({
        title: render(node.type === 'create_task' ? c.title : c.message, contact) || flow.name,
        notes: node.type === 'create_task' ? render(c.notes, contact) : `From the workflow “${flow.name}”.`,
        type: node.type === 'create_task' ? (String(c.type || 'follow_up') as 'follow_up') : 'todo',
        priority: (['low', 'normal', 'high'].includes(String(c.priority)) ? c.priority : 'normal') as 'normal',
        dueAt: node.type === 'create_task' && Number.isFinite(days) && days > 0 ? new Date(Date.now() + days * 86_400_000) : node.type === 'notify_owner' ? new Date() : null,
        assigneeId: assignee, contactId: contact?.id ?? null, dealId: enrolment.deal_id, source,
      });
      const who = assignee ? (await db.query<{ name: string }>('SELECT name FROM users WHERE id = $1', [assignee])).rows[0]?.name : null;
      return { status: 'ok', detail: `${node.type === 'notify_owner' ? 'Notified' : 'Task'} “${task.title}”${who ? ` for ${who}` : ' (unassigned: no owner found)'}.` };
    }
    case 'webhook': return sendWebhook(node, ctx);
    case 'exit': return { status: 'ok', detail: 'Left the workflow.', end: 'exited' };
    case 'wait_for_event': {
      const spec = waitEventSpec(c.eventType);
      const ms = waitMilliseconds(c);
      if (!spec || !(ms > 0)) throw new StepError('Choose the event to wait for and a timeout.', false);
      const expiresAt = new Date(Date.now() + ms);
      return { status: 'waiting', detail: `${describeNode(node)}. Times out ${utcLabel(expiresAt)}.`, park: { eventType: spec.type, filters: record(c.filters), expiresAt } };
    }
    case 'run_flow': return runSubFlow(node, ctx);
    case 'goal': return reachGoal(node, ctx);
  }
}

/* ── Sub-workflows (JRN-18) ─────────────────────────────────────────────────────────────────────────── */

async function runSubFlow(node: FlowNode, ctx: StepContext): Promise<Outcome> {
  const targetId = String(node.config.flowId ?? '');
  const name = String(node.config.flowName || 'the workflow');
  if (!/^[0-9a-f-]{36}$/.test(targetId)) throw new StepError('Choose the workflow to start.', false);
  if (targetId === ctx.flow.id) throw new StepError('A workflow cannot start itself.', false);
  if (ctx.enrolment.depth + 1 > MAX_SUBFLOW_DEPTH) throw new StepError(`Stopped: workflows can start other workflows at most ${MAX_SUBFLOW_DEPTH} levels deep.`, false);
  const chain = await db.query<{ flow_id: string }>(
    `WITH RECURSIVE chain AS (
       SELECT id, flow_id, parent_enrolment_id, 0 AS n FROM journey_enrolments WHERE id = $1
       UNION ALL SELECT e.id, e.flow_id, e.parent_enrolment_id, c.n + 1 FROM journey_enrolments e JOIN chain c ON e.id = c.parent_enrolment_id WHERE c.n < 10
     ) SELECT flow_id FROM chain`, [ctx.enrolment.id]);
  if (chain.rows.some(row => row.flow_id === targetId)) {
    return { status: 'skipped', detail: `Skipped: “${name}” is already running this contact through this chain of workflows, so starting it again would loop.` };
  }
  const entryKey = `subflow:${targetId}:${ctx.enrolment.id}:${ctx.seq}`;
  const existing = (await db.query<{ id: string }>('SELECT id FROM journey_enrolments WHERE entry_key = $1', [entryKey])).rows[0];
  if (existing) return { status: 'ok', detail: `Started “${name}”.` };
  let result: { id: string | null; reason?: string };
  try {
    result = await enrol({ flowId: targetId, contactId: ctx.contact!.id, triggerType: 'run_flow', parentEnrolmentId: ctx.enrolment.id, depth: ctx.enrolment.depth + 1, entryKey });
  } catch (error) {
    if (error instanceof AppError && error.status < 500) throw new StepError(`Could not start “${name}”: ${error.message}`, false);
    throw error;
  }
  return result.id ? { status: 'ok', detail: `Started “${name}”.` } : { status: 'skipped', detail: `Not started in “${name}”: ${result.reason ?? 'not enrolled.'}` };
}

/* ── Goals (JRN-16) ─────────────────────────────────────────────────────────────────────────────────── */

async function recordConversion(client: Sql, flow: FlowRow, enrolment: EnrolmentRow, goal: FlowNode, how: 'jump' | 'in_sequence', eventId: string | null) {
  const inserted = await client.query(
    `INSERT INTO journey_goal_conversions (flow_id, enrolment_id, version, goal_node, contact_id, event_id, how) VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (enrolment_id, goal_node) DO NOTHING RETURNING id`,
    [flow.id, enrolment.id, enrolment.version, goal.id, enrolment.contact_id, eventId, how]);
  if (!inserted.rows[0]) return false;
  await emitEvent({
    type: 'flow.goal_reached', contactId: enrolment.contact_id ? Number(enrolment.contact_id) : null, entityType: 'flow', entityId: flow.id,
    campaignId: flow.campaign_id, source: `flow:${flow.id}`,
    properties: { enrolmentId: enrolment.id, flowName: flow.name, goalId: goal.id, goal: String(goal.config.name ?? ''), how },
    idempotencyKey: `flow.goal_reached:${enrolment.id}:${goal.id}`,
  }, client);
  return true;
}

/** Whether the goal is met now: a matching event since the contact entered, or the goal's condition. */
async function goalMet(goal: FlowNode, ctx: { flow: FlowRow; enrolment: EnrolmentRow; contact: DirectoryContact | null; event: PlatformEvent | null }) {
  const c = goal.config ?? {};
  if (c.kind === 'condition') {
    const result = await evaluateCondition(record(c.condition), { contact: ctx.contact, event: ctx.event, dealId: ctx.enrolment.deal_id });
    return { met: result.yes, detail: result.detail, eventId: null };
  }
  const spec = waitEventSpec(c.eventType);
  if (!spec || !ctx.contact) return { met: false, detail: 'No matching event.', eventId: null };
  const events = await listEvents({ contactId: ctx.contact.id, types: [spec.type as PlatformEvent['type']], since: new Date(ctx.enrolment.enrolled_at), limit: 50 });
  for (const event of events) {
    if (await eventMatches(spec.type, record(c.filters) as TriggerFilters, event, ctx.flow.id)) return { met: true, detail: `${spec.label} on ${utcLabel(new Date(event.occurredAt))}`, eventId: event.id };
  }
  return { met: false, detail: `the contact has not done this yet (${spec.label.toLowerCase()})`, eventId: null };
}

async function reachGoal(goal: FlowNode, ctx: StepContext): Promise<Outcome> {
  const name = String(goal.config.name || 'Goal');
  const earlier = await db.query('SELECT 1 FROM journey_goal_conversions WHERE enrolment_id = $1 AND goal_node = $2', [ctx.enrolment.id, goal.id]);
  if (earlier.rows[0]) return { status: 'ok', detail: `Goal “${name}” met: conversion recorded.` };
  const result = await goalMet(goal, ctx);
  if (result.met) {
    await transaction(client => recordConversion(client, ctx.flow, ctx.enrolment, goal, 'in_sequence', result.eventId));
    return { status: 'ok', detail: `Goal “${name}” met (${result.detail.replace(/^Yes: /, '')}): conversion recorded.` };
  }
  if (goal.config.notMet === 'exit') return { status: 'ok', detail: `Goal “${name}” not met: left the workflow.`, end: 'exited' };
  return { status: 'ok', detail: `Reached “${name}” without meeting it (${result.detail.replace(/^No: /, '')}): continuing without a conversion.` };
}

/** Steps reachable from a node, so a contact already past a goal is not sent back to it. */
function downstreamOf(graph: FlowGraph, from: string) {
  const seen = new Set<string>([from]);
  const queue = [from];
  while (queue.length) {
    const id = queue.shift()!;
    for (const edge of graph.edges) if (edge.source === id && !seen.has(edge.target)) { seen.add(edge.target); queue.push(edge.target); }
  }
  return seen;
}

/** Moves an active or waiting enrolment to a goal it has met, skipping the steps in between, and records the conversion once. */
async function jumpToGoal(enrolmentId: string, goalId: string, why: string, eventId: string | null) {
  await transaction(async client => {
    const enrolment = (await client.query<EnrolmentRow>('SELECT * FROM journey_enrolments WHERE id = $1 FOR UPDATE', [enrolmentId])).rows[0];
    if (!enrolment || (enrolment.status !== 'active' && enrolment.status !== 'waiting')) return;
    const flow = (await client.query<FlowRow>('SELECT * FROM journey_flows WHERE id = $1', [enrolment.flow_id])).rows[0];
    const version = flow ? await loadVersion(flow.id, enrolment.version, client) : null;
    const goal = version?.graph.nodes.find(node => node.id === goalId && node.type === 'goal');
    if (!flow || !version || !goal || !enrolment.current_node) return;
    if (enrolment.current_node === goal.id || downstreamOf(version.graph, goal.id).has(enrolment.current_node)) return;
    if (!await recordConversion(client, flow, enrolment, goal, 'jump', eventId)) return;
    const current = version.graph.nodes.find(node => node.id === enrolment.current_node);
    await client.query('DELETE FROM journey_event_waits WHERE enrolment_id = $1', [enrolment.id]);
    await client.query(`UPDATE journey_step_logs SET status = 'ok' WHERE enrolment_id = $1 AND status = 'waiting'`, [enrolment.id]);
    if (current) {
      await writeLog(client, enrolment.id, enrolment.step_seq, current, 'skipped',
        `Goal “${String(goal.config.name || 'Goal')}” met (${why}): skipped the remaining steps.`, 1);
    }
    await advance(client, enrolment, enrolment.step_seq, goal.id);
  });
}

/** Event router, goals: enrolments whose published version has an event goal this event meets. */
async function routeGoals(event: PlatformEvent) {
  const rows = await db.query<{ id: string; flow_id: string; graph: FlowGraph; enrolled_at: Date }>(
    `SELECT e.id, e.flow_id, v.graph, e.enrolled_at FROM journey_enrolments e
     JOIN journey_flow_versions v ON v.flow_id = e.flow_id AND v.version = e.version
     WHERE e.contact_id = $1 AND e.status IN ('active', 'waiting') AND e.enrolled_at <= $2::timestamptz
       AND v.graph -> 'nodes' @> $3::jsonb`,
    [event.contactId, event.occurredAt, JSON.stringify([{ type: 'goal', config: { eventType: event.type } }])],
  );
  for (const row of rows.rows) {
    for (const goal of row.graph.nodes) {
      if (goal.type !== 'goal' || goal.config.kind === 'condition') continue;
      if (!await eventMatches(goal.config.eventType, record(goal.config.filters) as TriggerFilters, event, row.flow_id)) continue;
      await jumpToGoal(row.id, goal.id, `${waitEventSpec(event.type)?.label ?? event.type} on ${utcLabel(new Date(event.occurredAt))}`, event.id);
      break;
    }
  }
}

/* ── Event waits (JRN-15) ───────────────────────────────────────────────────────────────────────────── */

/** Event router, waits: resumes each waiting enrolment of this contact on the matched path. */
async function routeWaits(event: PlatformEvent) {
  const waits = await db.query<{ enrolment_id: string; seq: number; filters: TriggerFilters; flow_id: string }>(
    `SELECT w.enrolment_id, w.seq, w.filters, e.flow_id FROM journey_event_waits w JOIN journey_enrolments e ON e.id = w.enrolment_id
     WHERE w.contact_id = $1 AND w.event_type = $2 AND w.since <= $3::timestamptz AND w.expires_at > $3::timestamptz AND e.status = 'waiting'`,
    [event.contactId, event.type, event.occurredAt],
  );
  for (const wait of waits.rows) {
    if (!await eventMatches(event.type, wait.filters, event, wait.flow_id)) continue;
    await resumeWait(wait.enrolment_id, wait.seq, 'matched', event);
  }
}

/**
 * Resumes a parked event wait on its matched or timeout path. Deleting the wait row is the claim: whichever of the
 * event and the timeout gets it first wins, and the other finds nothing to do.
 */
export async function resumeWait(enrolmentId: string, seq: number, handle: 'matched' | 'timeout', event?: PlatformEvent | null) {
  await transaction(async client => {
    const claimed = (await client.query<{ node_id: string }>('DELETE FROM journey_event_waits WHERE enrolment_id = $1 AND seq = $2 RETURNING node_id', [enrolmentId, seq])).rows[0];
    if (!claimed) return;
    const enrolment = (await client.query<EnrolmentRow>('SELECT * FROM journey_enrolments WHERE id = $1 FOR UPDATE', [enrolmentId])).rows[0];
    if (!enrolment || enrolment.step_seq !== seq || enrolment.status !== 'waiting') return;
    const flow = (await client.query<FlowRow>('SELECT * FROM journey_flows WHERE id = $1', [enrolment.flow_id])).rows[0];
    const version = flow ? await loadVersion(flow.id, enrolment.version, client) : null;
    const node = version?.graph.nodes.find(item => item.id === claimed.node_id);
    if (!flow || !version || !node) return;
    const spec = waitEventSpec(node.config.eventType);
    const detail = handle === 'matched'
      ? `Happened: ${spec?.label.toLowerCase() ?? event?.type} on ${utcLabel(new Date(event?.occurredAt ?? Date.now()))}. Took the Happened path.`
      : `Timed out: no “${spec?.label.toLowerCase() ?? 'matching event'}” before the wait ended. Took the Timed out path.`;
    await client.query(`UPDATE journey_step_logs SET status = 'ok' WHERE enrolment_id = $1 AND status = 'waiting'`, [enrolment.id]);
    await writeLog(client, enrolment.id, seq, node, 'ok', detail, 1);
    await cancelPlatformJob(WAIT_TIMEOUT_JOB, `${enrolment.id}:${seq}`, client);
    const next = nextOf(version.graph, node.id, handle);
    if (!next) return finish(client, flow, enrolment, 'completed');
    await advance(client, enrolment, seq, next);
  });
}

/** The 'journeys.wait_timeout' job. */
export async function runWaitTimeout(data: { enrolmentId: string; seq: number }) {
  await resumeWait(data.enrolmentId, data.seq, 'timeout');
}

function retryable(error: unknown) {
  if (error instanceof StepError) return error.retry;
  if (error instanceof AppError) return error.status >= 500;
  return true;
}

function errorText(error: unknown) {
  const text = error instanceof Error ? error.message : String(error);
  return text.slice(0, 500) || 'The step failed.';
}

async function writeLog(client: Sql, enrolmentId: string, seq: number, node: FlowNode, status: StepStatus, detail: string, attempt: number) {
  await client.query(
    `INSERT INTO journey_step_logs (enrolment_id, seq, node_id, node_type, action, status, detail, attempt) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [enrolmentId, seq, node.id, node.type, nodeSpec(node.type).label + (node.type === 'start' ? '' : `: ${describeNode(node)}`), status, detail.slice(0, 1000), attempt],
  );
}

/** Moves an enrolment to `target` as its next step, now or at `delayUntil`. */
async function advance(client: Sql, enrolment: EnrolmentRow, seq: number, target: string, delayUntil?: Date) {
  const runAt = delayUntil && delayUntil.getTime() > Date.now() ? delayUntil : new Date();
  const next = seq + 1;
  await client.query(
    `UPDATE journey_enrolments SET step_seq = $2, current_node = $3, status = $4, next_run_at = $5, held_at = NULL, error = '', updated_at = now() WHERE id = $1`,
    [enrolment.id, next, target, delayUntil ? 'waiting' : 'active', runAt.toISOString()],
  );
  await schedulePlatformJob(STEP_JOB, `${enrolment.id}:${next}`, { enrolmentId: enrolment.id, seq: next }, { runAt, client });
}

async function finish(client: Sql, flow: FlowRow, enrolment: EnrolmentRow, status: 'completed' | 'exited' | 'failed', error = '') {
  await client.query(
    `UPDATE journey_enrolments SET status = $2, error = $3, finished_at = now(), next_run_at = NULL, held_at = NULL, updated_at = now() WHERE id = $1`,
    [enrolment.id, status, error],
  );
  await client.query('DELETE FROM journey_event_waits WHERE enrolment_id = $1', [enrolment.id]);
  const base = {
    contactId: enrolment.contact_id ? Number(enrolment.contact_id) : null, entityType: 'flow', entityId: flow.id, campaignId: flow.campaign_id,
    source: `flow:${flow.id}`,
  };
  if (status === 'failed') {
    await emitEvent({ ...base, type: 'flow.failed', properties: { enrolmentId: enrolment.id, flowName: flow.name, error }, idempotencyKey: `flow.failed:${enrolment.id}:${enrolment.step_seq}` }, client);
  } else {
    await emitEvent({ ...base, type: 'flow.completed', properties: { enrolmentId: enrolment.id, flowName: flow.name, outcome: status }, idempotencyKey: `flow.completed:${enrolment.id}` }, client);
  }
}

/** The 'journeys.step' job: runs the enrolment's current step once, logs it, and schedules what follows. */
export async function runStep(data: { enrolmentId: string; seq: number }, context: { attempt: number }): Promise<void> {
  const enrolment = (await db.query<EnrolmentRow>('SELECT * FROM journey_enrolments WHERE id = $1', [data.enrolmentId])).rows[0];
  if (!enrolment || enrolment.step_seq !== data.seq || (enrolment.status !== 'active' && enrolment.status !== 'waiting')) return;
  const flow = (await db.query<FlowRow>('SELECT * FROM journey_flows WHERE id = $1', [enrolment.flow_id])).rows[0];
  if (!flow) return;
  if (flow.status === 'paused') {
    // Held: resuming the flow reschedules this step.
    await db.query('UPDATE journey_enrolments SET held_at = coalesce(held_at, now()), updated_at = now() WHERE id = $1', [enrolment.id]);
    return;
  }
  const version = await loadVersion(flow.id, enrolment.version);
  const node = version?.graph.nodes.find(item => item.id === enrolment.current_node);
  if (flow.status === 'archived' || !version || !node || data.seq > MAX_STEPS) {
    const reason = flow.status === 'archived' ? '' : !node ? `Step ${enrolment.current_node} is missing from version ${enrolment.version}.` : `Stopped after ${MAX_STEPS} steps.`;
    await transaction(client => finish(client, flow, enrolment, flow.status === 'archived' ? 'exited' : 'failed', reason));
    return;
  }
  await db.query(`UPDATE journey_step_logs SET status = 'ok' WHERE enrolment_id = $1 AND status = 'waiting'`, [enrolment.id]);
  const contact = enrolment.contact_id ? await getContact(Number(enrolment.contact_id)) : null;
  if (enrolment.contact_id && !contact) {
    await transaction(async client => {
      await writeLog(client, enrolment.id, data.seq, node, 'failed', 'The contact no longer exists.', context.attempt);
      await finish(client, flow, enrolment, 'failed', 'The contact no longer exists.');
    });
    return;
  }
  const event = await loadEvent(enrolment.trigger_event_id);
  const done = await db.query(`SELECT 1 FROM journey_step_logs WHERE enrolment_id = $1 AND seq = $2 AND status IN ('ok', 'skipped', 'waiting') LIMIT 1`, [enrolment.id, data.seq]);
  if (done.rows.length) return;

  // Condition goals are checked before each step: a contact who meets one skips ahead to it (JRN-16).
  if (node.type !== 'goal') {
    for (const goal of version.graph.nodes) {
      if (goal.type !== 'goal' || goal.config.kind !== 'condition' || downstreamOf(version.graph, goal.id).has(node.id)) continue;
      const result = await goalMet(goal, { flow, enrolment, contact, event });
      if (!result.met) continue;
      await jumpToGoal(enrolment.id, goal.id, result.detail.replace(/^Yes: /, ''), null);
      return;
    }
  }

  let outcome: Outcome;
  try {
    outcome = await execute(node, { flow, enrolment, contact, event, seq: data.seq });
  } catch (error) {
    const message = errorText(error);
    const retry = retryable(error) && context.attempt < MAX_ATTEMPTS;
    if (retry) {
      await writeLog(db, enrolment.id, data.seq, node, 'failed', `${message} Retrying (attempt ${context.attempt} of ${MAX_ATTEMPTS}).`, context.attempt);
      await db.query('UPDATE journey_enrolments SET error = $2, updated_at = now() WHERE id = $1', [enrolment.id, message]);
      throw error;
    }
    await transaction(async client => {
      await writeLog(client, enrolment.id, data.seq, node, 'failed', message, context.attempt);
      await finish(client, flow, enrolment, 'failed', message);
    });
    return;
  }

  await transaction(async client => {
    await writeLog(client, enrolment.id, data.seq, node, outcome.status, outcome.detail, context.attempt);
    if (outcome.end) return finish(client, flow, enrolment, outcome.end);
    if (outcome.park && enrolment.contact_id) {
      // Parked: the event router or the timeout job moves it on; the step job itself schedules nothing further.
      await client.query(
        `INSERT INTO journey_event_waits (enrolment_id, seq, node_id, contact_id, event_type, filters, expires_at) VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (enrolment_id) DO UPDATE SET seq = EXCLUDED.seq, node_id = EXCLUDED.node_id, event_type = EXCLUDED.event_type,
           filters = EXCLUDED.filters, since = now(), expires_at = EXCLUDED.expires_at`,
        [enrolment.id, data.seq, node.id, enrolment.contact_id, outcome.park.eventType, JSON.stringify(outcome.park.filters), outcome.park.expiresAt.toISOString()],
      );
      await client.query(`UPDATE journey_enrolments SET status = 'waiting', next_run_at = $2, held_at = NULL, error = '', updated_at = now() WHERE id = $1`,
        [enrolment.id, outcome.park.expiresAt.toISOString()]);
      await schedulePlatformJob(WAIT_TIMEOUT_JOB, `${enrolment.id}:${data.seq}`, { enrolmentId: enrolment.id, seq: data.seq }, { runAt: outcome.park.expiresAt, client });
      return;
    }
    const next = outcome.repeat ? node.id : nextOf(version.graph, node.id, outcome.handle ?? 'next');
    if (!next) return finish(client, flow, enrolment, 'completed');
    await advance(client, enrolment, data.seq, next, outcome.delayUntil);
  });
}

/** Retries a failed enrolment from the step that failed, on the version it entered. */
export async function retryEnrolment(id: string, actor: { id: string | null; name: string } = { id: null, name: 'the system' }) {
  await replayEnrolment(id, actor);
}

/**
 * Replays a failed enrolment from its failed step after a fix (JRN-22): on the version it entered, or on the live
 * version when that version still has the step. The replay is written to the step log and the audit log.
 */
export async function replayEnrolment(id: string, actor: { id: string | null; name: string }, options: { version?: 'original' | 'latest'; audited?: boolean } = {}) {
  await transaction(async client => {
    const enrolment = (await client.query<EnrolmentRow>('SELECT * FROM journey_enrolments WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!enrolment) throw new AppError(404, 'That enrolment was not found.');
    if (enrolment.status !== 'failed') throw new AppError(409, 'Only failed runs can be replayed.');
    const flow = (await client.query<FlowRow>('SELECT * FROM journey_flows WHERE id = $1', [enrolment.flow_id])).rows[0];
    if (!flow || flow.status === 'archived') throw new AppError(409, 'This workflow is archived. Restore it before replaying runs.');
    let version = enrolment.version;
    if (options.version === 'latest') {
      if (!flow.published_version) throw new AppError(409, 'This workflow has no live version.');
      const live = await loadVersion(flow.id, flow.published_version, client);
      if (!live?.graph.nodes.some(node => node.id === enrolment.current_node)) {
        throw new AppError(409, `The failed step is not in the live version ${flow.published_version}. Replay it on version ${enrolment.version} instead.`);
      }
      version = flow.published_version;
    }
    const graph = (await loadVersion(flow.id, version, client))?.graph;
    const node = graph?.nodes.find(item => item.id === enrolment.current_node);
    if (!node) throw new AppError(409, 'The failed step no longer exists in that version.');
    const seq = enrolment.step_seq + 1;
    const summary = `Replayed from “${nodeSpec(node.type).label}: ${describeNode(node)}” by ${actor.name}${version !== enrolment.version ? ` on version ${version} (entered on version ${enrolment.version})` : ` on version ${version}`}.`;
    await client.query(
      `UPDATE journey_enrolments SET status = 'active', version = $3, step_seq = $2, error = '', finished_at = NULL, next_run_at = now(), updated_at = now() WHERE id = $1`,
      [id, seq, version],
    );
    await client.query(
      `INSERT INTO journey_step_logs (enrolment_id, seq, node_id, node_type, action, status, detail) VALUES ($1, $2, $3, 'replay', 'Replay', 'ok', $4)`,
      [id, enrolment.step_seq, node.id, summary.slice(0, 1000)],
    );
    if (options.audited !== false) await audit(actor.id, 'replay', 'flow_enrolment', id, `${flow.name}: ${summary}`, client);
    await schedulePlatformJob(STEP_JOB, `${id}:${seq}`, { enrolmentId: id, seq }, { client });
  });
}

/** Replays every failed run of a workflow (JRN-23), up to 500 at a time. Each run is logged; one audit entry covers the batch. */
export async function replayFailed(flowId: string, actor: { id: string | null; name: string }, version: 'original' | 'latest' = 'original') {
  const flow = (await db.query<FlowRow>('SELECT * FROM journey_flows WHERE id = $1', [flowId])).rows[0];
  if (!flow) throw new AppError(404, 'That workflow was not found.');
  const failed = await db.query<{ id: string }>(`SELECT id FROM journey_enrolments WHERE flow_id = $1 AND status = 'failed' ORDER BY updated_at LIMIT 500`, [flowId]);
  const skipped: { id: string; reason: string }[] = [];
  let replayed = 0;
  for (const row of failed.rows) {
    try {
      await replayEnrolment(row.id, actor, { version, audited: false });
      replayed += 1;
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      skipped.push({ id: row.id, reason: error.message });
    }
  }
  await audit(actor.id, 'replay', 'flow', flowId, `${flow.name}: replayed ${replayed} failed run${replayed === 1 ? '' : 's'} on the ${version === 'latest' ? 'live' : 'original'} version${skipped.length ? `, ${skipped.length} could not be replayed` : ''}.`);
  return { replayed, skipped };
}

/** Removes a contact from a flow; any scheduled step is ignored when it fires. */
export async function exitEnrolment(id: string, actorName: string) {
  const enrolment = (await db.query<EnrolmentRow>('SELECT * FROM journey_enrolments WHERE id = $1', [id])).rows[0];
  if (!enrolment) throw new AppError(404, 'That enrolment was not found.');
  if (enrolment.status !== 'active' && enrolment.status !== 'waiting') throw new AppError(409, 'This enrolment has already finished.');
  await db.query(`UPDATE journey_enrolments SET status = 'exited', finished_at = now(), next_run_at = NULL, held_at = NULL, updated_at = now() WHERE id = $1`, [id]);
  await db.query('DELETE FROM journey_event_waits WHERE enrolment_id = $1', [id]);
  await db.query(
    `INSERT INTO journey_step_logs (enrolment_id, seq, node_id, node_type, action, status, detail) VALUES ($1, $2, $3, 'exit', 'Removed', 'ok', $4)`,
    [id, enrolment.step_seq, enrolment.current_node ?? 'start', `Removed from the workflow by ${actorName}.`],
  );
}

/** Reschedules steps that were held while the flow was paused. */
export async function resumeHeld(flowId: string) {
  const held = await db.query<{ id: string; step_seq: number }>(
    `UPDATE journey_enrolments SET held_at = NULL, next_run_at = now(), updated_at = now()
     WHERE flow_id = $1 AND held_at IS NOT NULL AND status IN ('active', 'waiting') RETURNING id, step_seq`, [flowId],
  );
  for (const row of held.rows) await schedulePlatformJob(STEP_JOB, `${row.id}:${row.step_seq}`, { enrolmentId: row.id, seq: row.step_seq });
  return held.rows.length;
}

/* ── Dry run ───────────────────────────────────────────────────────────────────────────────────────────── */

/** Walks the flow for one contact without side effects: conditions are evaluated, actions are only described. */
export async function dryRun(graph: FlowGraph, triggers: FlowTrigger[], contactId: number | null): Promise<DryRunResult> {
  const contact = contactId ? await getContact(contactId) : null;
  if (contactId && !contact) throw new AppError(404, 'That contact was not found.');
  const types = triggers.map(trigger => trigger.type).filter(type => type !== 'schedule') as PlatformEvent['type'][];
  const event = contact && types.length ? (await listEvents({ contactId: contact.id, types, limit: 1 }))[0] ?? null : null;
  const steps: DryRunStep[] = [];
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const start = graph.nodes.find(node => node.type === 'start');
  const visits = new Map<string, number>();
  let current = start ? nextOf(graph, start.id) : null;
  const push = (node: FlowNode, outcome: DryRunStep['outcome'], detail: string) => steps.push({ nodeId: node.id, nodeType: node.type, action: `${nodeSpec(node.type).label}: ${describeNode(node)}`, outcome, detail });
  while (current && steps.length < 60) {
    const node = nodes.get(current);
    if (!node) break;
    visits.set(node.id, (visits.get(node.id) ?? 0) + 1);
    if ((visits.get(node.id) ?? 0) > 1) {
      steps.push({ nodeId: node.id, nodeType: node.type, action: 'Loop', outcome: 'end', detail: `Loops back to “${nodeSpec(node.type).label}” after a wait; the test stops here.` });
      break;
    }
    let handle: FlowHandle = 'next';
    const c = node.config ?? {};
    if (nodeSpec(node.type).needsContact && !contact) push(node, 'would_skip', 'Would be skipped: no contact.');
    else switch (node.type) {
      case 'wait': push(node, 'would_wait', c.mode === 'until' ? `Would wait ${describeNode(node).toLowerCase()}.` : `Would ${describeNode(node).toLowerCase()}.`); break;
      case 'condition': {
        const result = await evaluateCondition(c, { contact, event, dealId: event?.dealId ?? null });
        handle = result.yes ? 'yes' : 'no';
        push(node, 'branch', result.detail);
        break;
      }
      case 'split': {
        const a = clampPercent(c.percentA);
        handle = a >= 50 ? 'a' : 'b';
        push(node, 'branch', `About ${a}% take path A and ${100 - a}% path B; this test follows ${handle.toUpperCase()}.`);
        break;
      }
      case 'send_email': {
        const design = (await db.query<{ name: string; subject: string; html: string }>(`SELECT name, subject, html FROM designs WHERE id::text = $1 AND kind = 'email'`, [String(c.designId ?? '')])).rows[0];
        if (!design) { push(node, 'would_skip', 'The email design was not found: this step would fail.'); break; }
        if (!design.html.trim()) { push(node, 'would_skip', `“${design.name}” has not been saved with content: this step would fail.`); break; }
        const permission = await canEmail(contact!.email);
        push(node, permission.allowed ? 'would_run' : 'would_skip', permission.allowed
          ? `Would send “${design.subject || design.name}” to ${contact!.email}.`
          : `Would not be sent: ${permission.reason ?? 'this address may not be emailed.'}`);
        break;
      }
      case 'send_sms': case 'send_whatsapp':
        push(node, 'would_run', `Would send ${node.type === 'send_sms' ? 'a text' : 'a WhatsApp message'} if the contact has a phone number, channel consent and the provider is connected; otherwise the step is skipped with the reason.`);
        break;
      case 'add_tag': {
        const tags = tagsOf(c.tags);
        const has = tags.filter(tag => contact!.tags.some(item => item.toLowerCase() === tag.toLowerCase()));
        push(node, 'would_run', `Would add ${tags.join(', ')}${has.length ? ` (already has ${has.join(', ')})` : ''}.`);
        break;
      }
      case 'remove_tag': push(node, 'would_run', `Would remove ${tagsOf(c.tags).join(', ')}.`); break;
      case 'adjust_score': push(node, 'would_run', `Would change the score from ${contact!.points} to ${contact!.points + Math.trunc(Number(c.delta) || 0)}.`); break;
      case 'create_deal': push(node, 'would_run', `Would create deal “${render(c.name, contact)}”.`); break;
      case 'move_deal': push(node, event?.dealId ? 'would_run' : 'would_skip', event?.dealId ? `Would move the triggering deal to ${String(c.stageName || 'the chosen stage')}.` : 'Would be skipped: no triggering deal.'); break;
      case 'create_task': push(node, 'would_run', `Would create task “${render(c.title, contact)}”.`); break;
      case 'notify_owner': push(node, 'would_run', `Would notify the owner: “${render(c.message, contact)}”.`); break;
      case 'webhook': push(node, 'would_run', `Would POST signed JSON to ${describeNode(node).replace(/^POST /, '')}.`); break;
      case 'wait_for_event':
        handle = 'timeout';
        push(node, 'would_wait', `Would wait: ${describeNode(node).toLowerCase()}. Contacts who do it take Happened; this test follows Timed out.`);
        break;
      case 'run_flow': push(node, c.flowId ? 'would_run' : 'would_skip', c.flowId ? `Would start “${String(c.flowName || 'the workflow')}” for this contact.` : 'No workflow chosen: this step would fail.'); break;
      case 'goal': {
        const result = await goalMet(node, { flow: { id: '' } as FlowRow, enrolment: { enrolled_at: new Date(0), deal_id: event?.dealId ?? null } as EnrolmentRow, contact, event });
        push(node, 'branch', result.met
          ? `Goal met now (${result.detail.replace(/^Yes: /, '')}): would record a conversion.`
          : `Not met yet: ${node.config.notMet === 'exit' ? 'would leave the workflow here' : 'would continue without a conversion'}. Contacts who meet it earlier skip straight here.`);
        if (!result.met && node.config.notMet === 'exit') { current = null; continue; }
        break;
      }
      case 'exit': push(node, 'end', 'Would leave the workflow here.'); current = null; continue;
      default: break;
    }
    current = nextOf(graph, node.id, handle);
    if (!current) steps.push({ nodeId: node.id, nodeType: node.type, action: 'Complete', outcome: 'end', detail: 'Would complete the workflow.' });
  }
  if (!start || !nextOf(graph, start.id)) steps.push({ nodeId: start?.id ?? 'start', nodeType: 'start', action: 'Complete', outcome: 'end', detail: 'No steps after the start yet.' });
  return {
    contact: contact ? { id: contact.id, name: contact.name, email: contact.email } : null,
    steps,
    note: `Test only: nothing was sent, tagged or created.${event ? ` Form answers and deal checks use the contact's latest “${describeTrigger({ id: 'x', type: event.type as FlowTrigger['type'], filters: {} })}” event.` : ''}`,
  };
}

export const conditionCheckLabels = Object.fromEntries(conditionChecks.map(check => [check.value, check.label]));
