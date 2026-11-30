import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { CalendarConflictKind, CalendarProvider } from '@/contracts/calendar';
import { db, transaction } from '../db';
import type { Sql } from '../db';
import { notify } from '../platform/notifications';
import { timeZone } from './availability';
import { CalendarSyncStopped, calendarSyncRequest } from './connections';
import type { SyncTarget } from './connections';
import { calendarProvider, calendarProviderConfig, ProviderResponseError } from './providers';
import { jittered, resetCalendarSync, scheduleCalendarSync, syncEvery } from './sync-state';

const minute = 60_000;
const day = 24 * 60 * minute;
const maxPagesPerRun = 5;
const maxBackoff = 6 * 60 * minute;
const googleEvents = (ref: string) => `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(ref)}/events`;
const graph = 'https://graph.microsoft.com';
const graphDelta = '/v1.0/me/calendarView/delta';
// Mirrored copies use immutable IDs, so change tracking must request the same form to recognise them.
const graphPrefer = 'odata.maxpagesize=50, outlook.timezone="UTC", IdType="ImmutableId"';

type State = {
  checkpoint: string | null;
  page_token: string | null;
  window_start: Date;
  window_end: Date;
  failures: number;
};
type Change = { id: string; removed: boolean; startsAt: number; endsAt: number; transparent: boolean };
type Page = { changes: Change[]; next: string | null; checkpoint: string | null };

class InvalidContinuation extends Error {}

const googleTime = z.object({ dateTime: z.iso.datetime({ offset: true }).optional(), date: z.iso.date().optional() });
const googlePage = z.object({
  items: z.array(z.object({
    id: z.string().min(1).max(1024),
    status: z.string().optional(),
    start: googleTime.optional(),
    end: googleTime.optional(),
    transparency: z.string().optional(),
  })).max(2500).default([]),
  nextPageToken: z.string().min(1).max(8192).optional(),
  nextSyncToken: z.string().min(1).max(8192).optional(),
  timeZone: z.string().max(80).optional(),
});
const graphTime = z.object({ dateTime: z.iso.datetime({ local: true }), timeZone: z.literal('UTC') });
const graphPage = z.object({
  value: z.array(z.object({
    id: z.string().min(1).max(1024),
    '@removed': z.unknown().optional(),
    isCancelled: z.boolean().optional(),
    showAs: z.string().optional(),
    start: graphTime.optional(),
    end: graphTime.optional(),
  })).max(1000),
  '@odata.nextLink': z.string().optional(),
  '@odata.deltaLink': z.string().optional(),
});

/** Offset of a time zone from UTC at an instant, in milliseconds. */
function zoneOffset(at: number, zone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(at);
  const part = (type: string) => Number(parts.find(item => item.type === type)?.value);
  return Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second')) - at;
}

/** All-day events start at local midnight in the calendar's own time zone. */
function localMidnight(date: string, zone: string) {
  const [year, month, dayOfMonth] = date.split('-').map(Number);
  const wall = Date.UTC(year, month - 1, dayOfMonth);
  return wall - zoneOffset(wall - zoneOffset(wall, zone), zone);
}

function googleUrl(ref: string, state: State) {
  const url = new URL(googleEvents(ref));
  url.searchParams.set('singleEvents', 'true');
  url.searchParams.set('maxResults', '250');
  url.searchParams.set('fields', 'items(id,status,start,end,transparency),nextPageToken,nextSyncToken,timeZone');
  if (state.checkpoint) url.searchParams.set('syncToken', state.checkpoint);
  else {
    url.searchParams.set('timeMin', state.window_start.toISOString());
    url.searchParams.set('timeMax', state.window_end.toISOString());
  }
  if (state.page_token) url.searchParams.set('pageToken', state.page_token);
  return url;
}

/** Only follow HTTPS continuations for the authenticated user's default calendar view. */
function graphLink(link: string) {
  let url: URL;
  try { url = new URL(link); } catch { throw new InvalidContinuation(); }
  const hasToken = url.searchParams.has('$skiptoken') || url.searchParams.has('$deltatoken');
  if (link.length > 16_384 || url.origin !== graph || url.username || url.password || url.hash
    || url.pathname.toLowerCase() !== graphDelta.toLowerCase() || !hasToken) {
    throw new InvalidContinuation('Microsoft Graph returned an invalid calendar continuation.');
  }
  return url;
}

function graphUrl(state: State) {
  const link = state.page_token ?? state.checkpoint;
  if (link) return graphLink(link);
  const url = new URL(graphDelta, graph);
  url.searchParams.set('startDateTime', state.window_start.toISOString());
  url.searchParams.set('endDateTime', state.window_end.toISOString());
  return url;
}

async function fetchPage(target: SyncTarget, ref: string, state: State): Promise<Page> {
  if (target.provider === 'google') {
    const response = await calendarSyncRequest(target, googleUrl(ref, state).toString());
    const data = googlePage.parse(await response.json());
    const zone = data.timeZone && timeZone.safeParse(data.timeZone).success ? data.timeZone : 'UTC';
    const at = (value: z.infer<typeof googleTime> | undefined) =>
      value?.dateTime ? Date.parse(value.dateTime) : value?.date ? localMidnight(value.date, zone) : Number.NaN;
    return {
      changes: data.items.map(item => ({
        id: item.id, removed: item.status === 'cancelled', startsAt: at(item.start), endsAt: at(item.end), transparent: item.transparency === 'transparent',
      })),
      next: data.nextPageToken ?? null,
      checkpoint: data.nextSyncToken ?? null,
    };
  }
  const response = await calendarSyncRequest(target, graphUrl(state).toString(), { headers: { Prefer: graphPrefer } });
  const data = graphPage.parse(await response.json());
  const next = data['@odata.nextLink'] ?? null;
  const checkpoint = data['@odata.deltaLink'] ?? null;
  for (const link of [next, checkpoint]) if (link) graphLink(link);
  const at = (value: z.infer<typeof graphTime> | undefined) => value ? Date.parse(value.dateTime.endsWith('Z') ? value.dateTime : value.dateTime + 'Z') : Number.NaN;
  return {
    changes: data.value.map(item => ({
      id: item.id, removed: item['@removed'] !== undefined || item.isCancelled === true,
      startsAt: at(item.start), endsAt: at(item.end), transparent: item.showAs === 'free',
    })),
    next,
    checkpoint,
  };
}

const eventKey = (provider: CalendarProvider, id: string) => createHash('sha256').update(provider + ':' + id).digest('hex').slice(0, 40);
const googleMirrorId = (id: string) => /^ov([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})$/.exec(id)?.slice(1).join('-');

type MirrorMatch = {
  mirror_id: string; remote_id: string | null; applied_revision: number | null;
  appointment_id: string; title: string; starts_at: Date; ends_at: Date; status: string; revision: number;
};
type Flag = { appointmentId: string; title: string; kind: CalendarConflictKind; eventId: string };

function conflictBody(kind: CalendarConflictKind, label: string) {
  if (kind === 'copy_removed') return `The busy copy in ${label} was deleted. The appointment is still booked in OVELIO. Review it with the guest.`;
  if (kind === 'copy_moved') return `The busy copy in ${label} was moved. OVELIO kept the booked time. Review it with the guest.`;
  return `A new busy event in ${label} overlaps this appointment. Review it with the guest.`;
}

async function flag(client: Sql, target: SyncTarget, item: Flag) {
  const { rows: [created] } = await client.query<{ id: string }>(
    `INSERT INTO calendar_conflicts (appointment_id, host_id, provider, kind, event_key) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (appointment_id, provider, kind, event_key) DO NOTHING RETURNING id`,
    [item.appointmentId, target.userId, target.provider, item.kind, eventKey(target.provider, item.eventId)]);
  if (!created) return;
  await notify({
    userIds: [target.userId], kind: 'calendar.conflict', title: `Calendar conflict: ${item.title}`,
    body: conflictBody(item.kind, calendarProviderConfig(target.provider).label),
    href: `/sales/calendar#meeting-${item.appointmentId}`, dedupeKey: `calendar.conflict:${created.id}`,
  }, client);
}

/**
 * Applies one page of provider changes. OVELIO copies are compared with their appointments and never cached.
 * Differences are flagged for the host; OVELIO does not cancel, move or recreate anything here.
 */
async function applyChanges(client: Sql, target: SyncTarget, state: State, page: Change[]) {
  const changes = [...new Map(page.map(change => [change.id, change])).values()];
  if (!changes.length) return;
  const ids = changes.map(change => change.id);
  const mirrorIds = target.provider === 'google' ? ids.map(googleMirrorId).filter((id): id is string => Boolean(id)) : [];
  const { rows: mirrors } = await client.query<MirrorMatch>(
    `SELECT m.id AS mirror_id, m.remote_id, m.applied_revision, a.id AS appointment_id, a.title, a.starts_at, a.ends_at, a.status, a.revision
     FROM calendar_event_mirrors m JOIN calendar_appointments a ON a.id = m.appointment_id AND a.host_id = m.host_id
     WHERE m.host_id = $1 AND m.provider = $2 AND (m.remote_id = ANY($3::text[]) OR m.id = ANY($4::uuid[]))`,
    [target.userId, target.provider, ids, mirrorIds]);
  const copyOf = (id: string) => mirrors.find(row => row.remote_id === id || row.mirror_id === googleMirrorId(id));
  const flags: Flag[] = [];
  const removed: string[] = [];
  const busy: Change[] = [];
  for (const change of changes) {
    const copy = copyOf(change.id);
    if (copy) {
      const current = copy.status === 'booked' && copy.ends_at.getTime() > Date.now() && copy.applied_revision === copy.revision;
      const moved = !change.removed && (change.startsAt !== copy.starts_at.getTime() || change.endsAt !== copy.ends_at.getTime());
      if (current && (change.removed || moved)) {
        flags.push({ appointmentId: copy.appointment_id, title: copy.title, kind: change.removed ? 'copy_removed' : 'copy_moved', eventId: change.id });
      }
      continue;
    }
    const valid = Number.isFinite(change.startsAt) && Number.isFinite(change.endsAt) && change.endsAt > change.startsAt;
    if (change.removed || !valid || change.endsAt <= state.window_start.getTime() || change.startsAt >= state.window_end.getTime()) {
      removed.push(eventKey(target.provider, change.id));
    } else busy.push(change);
  }
  if (removed.length) {
    await client.query('DELETE FROM calendar_busy_cache WHERE user_id = $1 AND provider = $2 AND event_key = ANY($3::text[])',
      [target.userId, target.provider, removed]);
  }
  if (busy.length) {
    await client.query(
      `INSERT INTO calendar_busy_cache (user_id, provider, event_key, starts_at, ends_at, transparent)
       SELECT $1, $2, e.key, e.starts_at, e.ends_at, e.transparent
       FROM unnest($3::text[], $4::timestamptz[], $5::timestamptz[], $6::boolean[]) AS e(key, starts_at, ends_at, transparent)
       ON CONFLICT (user_id, provider, event_key) DO UPDATE SET starts_at = EXCLUDED.starts_at, ends_at = EXCLUDED.ends_at,
         transparent = EXCLUDED.transparent`,
      [target.userId, target.provider, busy.map(change => eventKey(target.provider, change.id)),
        busy.map(change => new Date(change.startsAt)), busy.map(change => new Date(change.endsAt)), busy.map(change => change.transparent)]);
    const blocking = busy.filter(change => !change.transparent);
    const { rows: overlaps } = await client.query<{ id: string; title: string; starts_at: Date; ends_at: Date; mirrored: boolean; event_id: string; event_start: Date; event_end: Date }>(
      `SELECT a.id, a.title, a.starts_at, a.ends_at, e.id AS event_id, e.starts_at AS event_start, e.ends_at AS event_end,
         EXISTS (SELECT 1 FROM calendar_event_mirrors m WHERE m.appointment_id = a.id AND m.host_id = a.host_id AND m.provider = $2) AS mirrored
       FROM unnest($3::text[], $4::timestamptz[], $5::timestamptz[]) AS e(id, starts_at, ends_at)
       JOIN calendar_appointments a ON a.host_id = $1 AND a.status = 'booked' AND a.ends_at > now()
         AND a.starts_at < e.ends_at AND a.ends_at > e.starts_at`,
      [target.userId, target.provider, blocking.map(change => change.id),
        blocking.map(change => new Date(change.startsAt)), blocking.map(change => new Date(change.endsAt))]);
    for (const row of overlaps) {
      // A copy whose create response was lost has no stored ID yet. It matches its appointment exactly.
      const unrecordedCopy = row.mirrored && row.event_start.getTime() === row.starts_at.getTime() && row.event_end.getTime() === row.ends_at.getTime();
      if (!unrecordedCopy) flags.push({ appointmentId: row.id, title: row.title, kind: 'overlap', eventId: row.event_id });
    }
  }
  for (const item of flags) await flag(client, target, item);
}

/** Applies a page under the checkpoint row lock, so a reconnect or revoke cannot interleave with stale changes. */
async function applyPage(target: SyncTarget, state: State, page: Page): Promise<State> {
  const done = !page.next;
  if (done && !page.checkpoint) throw new Error('The calendar provider returned an incomplete change page.');
  return transaction(async client => {
    const { rowCount } = await client.query(`SELECT 1 FROM calendar_sync_state
      WHERE user_id = $1 AND provider = $2 AND connection_revision = $3 FOR UPDATE`, [target.userId, target.provider, target.revision]);
    if (!rowCount) throw new CalendarSyncStopped();
    await applyChanges(client, target, state, page.changes);
    const checkpoint = done ? page.checkpoint : state.checkpoint;
    await client.query(
      `UPDATE calendar_sync_state SET page_token = $4, checkpoint = $5,
         status = CASE WHEN $6 THEN 'synced' ELSE status END, error = CASE WHEN $6 THEN NULL ELSE error END,
         failures = CASE WHEN $6 THEN 0 ELSE failures END, last_synced_at = CASE WHEN $6 THEN now() ELSE last_synced_at END
       WHERE user_id = $1 AND provider = $2 AND connection_revision = $3`,
      [target.userId, target.provider, target.revision, page.next, checkpoint, done]);
    return { ...state, page_token: page.next, checkpoint, failures: done ? 0 : state.failures };
  });
}

async function reset(target: SyncTarget): Promise<State> {
  const ok = await transaction(client => resetCalendarSync(client, target.userId, target.provider, target.revision));
  if (!ok) throw new CalendarSyncStopped();
  const { rows: [state] } = await db.query<State>(
    'SELECT checkpoint, page_token, window_start, window_end, failures FROM calendar_sync_state WHERE user_id = $1 AND provider = $2',
    [target.userId, target.provider]);
  return state;
}

/** An expired checkpoint (HTTP 410) or a stored continuation the provider no longer accepts requires a full resync. */
function needsFullResync(error: unknown, state: State, provider: CalendarProvider) {
  if (error instanceof InvalidContinuation) return true;
  if (!(error instanceof ProviderResponseError)) return false;
  if (error.status === 410) return true;
  return provider === 'microsoft' && Boolean(state.checkpoint || state.page_token) && [400, 404].includes(error.status);
}

function failureMessage(error: unknown) {
  if (error instanceof ProviderResponseError) {
    if (error.status === 401 || error.status === 403) return 'Reconnect this calendar to allow change tracking.';
    if (error.status === 429) return 'The provider limited requests. OVELIO will retry automatically.';
    if (error.status >= 500) return 'The provider was unavailable. OVELIO will retry automatically.';
  } else if (error instanceof TypeError || (error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name))) {
    return 'The provider could not be reached. OVELIO will retry automatically.';
  }
  return 'Calendar changes could not be read. OVELIO will retry automatically.';
}

async function recordFailure(target: SyncTarget, state: State, error: unknown) {
  const failures = state.failures + 1;
  let delay = Math.min(syncEvery * 2 ** Math.min(failures, 7), maxBackoff);
  if (error instanceof ProviderResponseError && error.retryAfterSeconds) delay = Math.max(delay, error.retryAfterSeconds * 1000);
  const { rowCount } = await db.query(
    `UPDATE calendar_sync_state SET status = 'error', error = $4, failures = $5
     WHERE user_id = $1 AND provider = $2 AND connection_revision = $3`,
    [target.userId, target.provider, target.revision, failureMessage(error), failures]);
  console.error(JSON.stringify({ level: 'warn', scope: 'calendar-sync', provider: target.provider,
    status: error instanceof ProviderResponseError ? error.status : undefined, error: (error as Error).message }));
  if (rowCount) await scheduleCalendarSync(db, target.userId, target.provider, jittered(delay));
}

const jobInput = z.object({ userId: z.uuid(), provider: calendarProvider });

/**
 * One run per connection: a Google sync token or a Microsoft Graph delta link, a bounded number of pages per run,
 * a jittered interval between runs and exponential backoff after provider errors.
 */
export async function runCalendarSync(data: unknown) {
  const { userId, provider } = jobInput.parse(data);
  const { rows: [row] } = await db.query<{ revision: string; calendar_ref: string; connection_revision: string | null } & State>(
    `SELECT c.revision, c.calendar_ref, s.connection_revision, s.checkpoint, s.page_token, s.window_start, s.window_end, s.failures
     FROM calendar_connections c JOIN users u ON u.id = c.user_id
     LEFT JOIN calendar_sync_state s ON s.user_id = c.user_id AND s.provider = c.provider
     WHERE c.user_id = $1 AND c.provider = $2 AND u.disabled_at IS NULL AND u.role IN ('marketer', 'admin')`, [userId, provider]);
  if (!row) return;
  const target: SyncTarget = { userId, provider, revision: row.revision };
  let state: State = row;
  try {
    const rebase = !row.page_token && row.window_end && row.window_end.getTime() - Date.now() < 30 * day;
    if (row.connection_revision !== row.revision || rebase) state = await reset(target);
    let resynced = false;
    for (let pages = 0; pages < maxPagesPerRun;) {
      let page: Page;
      try {
        page = await fetchPage(target, row.calendar_ref, state);
      } catch (error) {
        if (resynced || !needsFullResync(error, state, provider)) throw error;
        resynced = true;
        state = await reset(target);
        continue;
      }
      pages += 1;
      state = await applyPage(target, state, page);
      if (!state.page_token) {
        await scheduleCalendarSync(db, userId, provider, jittered(syncEvery));
        return;
      }
    }
    await scheduleCalendarSync(db, userId, provider, 15_000);
  } catch (error) {
    if (error instanceof CalendarSyncStopped) return;
    await recordFailure(target, state, error);
  }
}
