import type { CalendarProvider } from '@/contracts/calendar';
import { db } from '../db';
import type { Sql } from '../db';
import { cancelPlatformJob, schedulePlatformJob } from '../platform/jobs';
import type { BusyInterval } from './providers';

export const CALENDAR_SYNC = 'calendar.inbound_sync';
const minute = 60_000;
const day = 24 * 60 * minute;
export const syncEvery = 5 * minute;
/** Availability falls back to an on-demand provider check once the cache is older than this. */
const freshFor = '15 minutes';

export const syncWindow = (now = Date.now()) => ({ start: new Date(now - day), end: new Date(now + 60 * day) });
const syncKey = (userId: string, provider: CalendarProvider) => `${userId}:${provider}`;

/** Spreads runs so connections do not poll providers in lockstep. */
export const jittered = (ms: number) => Math.round(ms * (0.8 + Math.random() * 0.4));

export async function scheduleCalendarSync(client: Sql, userId: string, provider: CalendarProvider, delayMs = 0) {
  await schedulePlatformJob(CALENDAR_SYNC, syncKey(userId, provider), { userId, provider },
    { client, runAt: new Date(Date.now() + delayMs) });
}

export async function stopCalendarSync(client: Sql, userId: string, provider: CalendarProvider) {
  await cancelPlatformJob(CALENDAR_SYNC, syncKey(userId, provider), client);
}

/** Starts a bounded full resync for this connection revision. Returns false when the connection changed or was removed. */
export async function resetCalendarSync(client: Sql, userId: string, provider: CalendarProvider, revision: string) {
  const window = syncWindow();
  await client.query('DELETE FROM calendar_busy_cache WHERE user_id = $1 AND provider = $2', [userId, provider]);
  const { rowCount } = await client.query(
    `INSERT INTO calendar_sync_state (user_id, provider, connection_revision, window_start, window_end)
     SELECT user_id, provider, revision, $4, $5 FROM calendar_connections WHERE user_id = $1 AND provider = $2 AND revision = $3
     ON CONFLICT (user_id, provider) DO UPDATE SET connection_revision = EXCLUDED.connection_revision, checkpoint = NULL,
       page_token = NULL, window_start = EXCLUDED.window_start, window_end = EXCLUDED.window_end, status = 'pending',
       error = NULL, failures = 0, last_synced_at = NULL`,
    [userId, provider, revision, window.start, window.end]);
  return Boolean(rowCount);
}

/** Starts change tracking for connections stored before it existed. Safe to call repeatedly. */
export async function ensureCalendarSync(rows: { user_id: string; provider: CalendarProvider; revision: string }[]) {
  for (const row of rows) {
    const window = syncWindow();
    const { rowCount } = await db.query(
      `INSERT INTO calendar_sync_state (user_id, provider, connection_revision, window_start, window_end)
       SELECT user_id, provider, revision, $4, $5 FROM calendar_connections WHERE user_id = $1 AND provider = $2 AND revision = $3
       ON CONFLICT (user_id, provider) DO NOTHING`, [row.user_id, row.provider, row.revision, window.start, window.end]);
    if (rowCount) await scheduleCalendarSync(db, row.user_id, row.provider);
  }
}

/** Busy intervals from fresh caches, keyed by connection revision. Missing revisions need an on-demand check. */
export async function cachedBusy(revisions: string[], from: number, until: number) {
  const busy = new Map<string, BusyInterval[]>();
  if (!revisions.length) return busy;
  const { rows } = await db.query<{ revision: string; starts_at: Date | null; ends_at: Date | null }>(
    `SELECT c.revision, b.starts_at, b.ends_at FROM calendar_connections c
     JOIN calendar_sync_state s ON s.user_id = c.user_id AND s.provider = c.provider AND s.connection_revision = c.revision
     LEFT JOIN calendar_busy_cache b ON b.user_id = s.user_id AND b.provider = s.provider AND NOT b.transparent
       AND b.starts_at < $3 AND b.ends_at > $2
     WHERE c.revision = ANY($1::uuid[]) AND s.last_synced_at > now() - interval '${freshFor}'
       AND s.window_start <= $2 AND s.window_end >= $3`,
    [revisions, new Date(from), new Date(until)]);
  for (const row of rows) {
    const intervals = busy.get(row.revision) ?? [];
    if (row.starts_at && row.ends_at) intervals.push({ startsAt: row.starts_at.getTime(), blockedUntil: row.ends_at.getTime() });
    busy.set(row.revision, intervals);
  }
  return busy;
}
