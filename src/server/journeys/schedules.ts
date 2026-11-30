// Scheduled enrolment (JRN-19): a 'schedule' trigger enrols contacts with a tag and/or lifecycle stage every day or
// week at a local time. Each run is a platform job keyed by flow, trigger and local run time, and is recorded in
// journey_schedule_runs, so a run happens once however often its job fires. Publishing, rolling back or resuming a
// workflow queues the next run; a paused, archived or republished workflow's stale job does nothing.
import type { FlowTrigger, ScheduleRun, ScheduleStatus } from '@/contracts/journeys';
import { describeSchedule, nextScheduledRun, zonedTime } from '@/contracts/journeys';
import { db } from '../db';
import type { Sql } from '../db';
import { listAllContacts } from '../directory';
import { schedulePlatformJob } from '../platform/jobs';
import type { FlowRow } from './engine';
import { enrol, loadVersion } from './engine';

export const SCHEDULE_JOB = 'journeys.schedule';
/** Most contacts one scheduled run reads from the directory. */
export const SCHEDULE_AUDIENCE_LIMIT = 5000;

type RunData = { flowId: string; triggerId: string; runKey: string; version: number };

async function queue(flowId: string, version: number, trigger: FlowTrigger, after: Date, client: Sql = db) {
  const next = nextScheduledRun(trigger.filters ?? {}, after);
  if (!next) return null;
  await schedulePlatformJob(SCHEDULE_JOB, `${flowId}:${trigger.id}:${next.key}`, { flowId, triggerId: trigger.id, runKey: next.key, version } satisfies RunData, { runAt: next.at, client });
  return next;
}

/** Queues the next run of every schedule trigger on the workflow's live version. */
export async function syncSchedules(flowId: string, client: Sql = db) {
  const flow = (await client.query<FlowRow>('SELECT * FROM journey_flows WHERE id = $1', [flowId])).rows[0];
  if (!flow || flow.status !== 'published' || !flow.published_version) return 0;
  const version = await loadVersion(flow.id, flow.published_version, client);
  let queued = 0;
  for (const trigger of version?.triggers ?? []) {
    if (trigger.type === 'schedule' && await queue(flow.id, flow.published_version, trigger, new Date(), client)) queued += 1;
  }
  return queued;
}

/** The 'journeys.schedule' job: enrols the matching contacts once for this run key, then queues the next run. */
export async function runSchedule(data: RunData) {
  const flow = (await db.query<FlowRow>('SELECT * FROM journey_flows WHERE id = $1', [data.flowId])).rows[0];
  if (!flow || flow.status !== 'published' || flow.published_version !== data.version) return;
  const version = await loadVersion(flow.id, data.version);
  const trigger = version?.triggers.find(item => item.id === data.triggerId && item.type === 'schedule');
  if (!trigger) return;
  const f = trigger.filters ?? {};
  const [day, time] = data.runKey.split('T');
  const slot = zonedTime(day, time, f.timezone || 'UTC');
  await db.query(
    `INSERT INTO journey_schedule_runs (flow_id, trigger_id, run_key, version) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
    [flow.id, trigger.id, data.runKey, data.version]);
  const run = (await db.query<{ finished_at: Date | null }>(
    'SELECT finished_at FROM journey_schedule_runs WHERE flow_id = $1 AND trigger_id = $2 AND run_key = $3', [flow.id, trigger.id, data.runKey])).rows[0];
  if (!run?.finished_at) {
    const tag = f.audienceTag?.trim().toLowerCase();
    const stage = f.audienceStage?.trim().toLowerCase();
    const directory = await listAllContacts(SCHEDULE_AUDIENCE_LIMIT);
    const audience = directory.filter(contact => (!tag || contact.tags.some(item => item.toLowerCase() === tag))
      && (!stage || (contact.stageName ?? '').toLowerCase() === stage));
    let enrolled = 0;
    const reasons = new Map<string, number>();
    for (const contact of audience) {
      // Keyed per run and contact: a run interrupted part-way resumes without enrolling anyone twice.
      const result = await enrol({ flowId: flow.id, contactId: contact.id, triggerType: 'schedule', entryKey: `schedule:${flow.id}:${trigger.id}:${data.runKey}:${contact.id}` });
      if (result.id) enrolled += 1;
      else reasons.set(result.reason ?? 'Not enrolled.', (reasons.get(result.reason ?? 'Not enrolled.') ?? 0) + 1);
    }
    const skipped = audience.length - enrolled;
    const note = [
      ...[...reasons].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([reason, count]) => `${count} not enrolled: ${reason}`),
      directory.length >= SCHEDULE_AUDIENCE_LIMIT ? `Only the first ${SCHEDULE_AUDIENCE_LIMIT} contacts in the directory were checked.` : '',
    ].filter(Boolean).join(' ');
    await db.query(
      `UPDATE journey_schedule_runs SET finished_at = now(), matched = $4, enrolled = $5, skipped = $6, note = $7 WHERE flow_id = $1 AND trigger_id = $2 AND run_key = $3`,
      [flow.id, trigger.id, data.runKey, audience.length, enrolled, skipped, note.slice(0, 1000)]);
  }
  await queue(flow.id, data.version, trigger, new Date(Math.max(Date.now(), slot.getTime())));
}

/** Next and last run of each schedule trigger, for the workflow page. */
export async function scheduleStatus(flow: Pick<FlowRow, 'id' | 'status' | 'published_version'>, triggers: FlowTrigger[]): Promise<ScheduleStatus[]> {
  const schedules = triggers.filter(trigger => trigger.type === 'schedule');
  if (!schedules.length) return [];
  const runs = await db.query<{ trigger_id: string; run_key: string; started_at: Date; finished_at: Date | null; matched: number; enrolled: number; skipped: number; note: string }>(
    `SELECT DISTINCT ON (trigger_id) * FROM journey_schedule_runs WHERE flow_id = $1 ORDER BY trigger_id, started_at DESC`, [flow.id]);
  return schedules.map(trigger => {
    const last = runs.rows.find(row => row.trigger_id === trigger.id);
    const lastRun: ScheduleRun | null = last ? {
      runKey: last.run_key, startedAt: new Date(last.started_at).toISOString(), finishedAt: last.finished_at ? new Date(last.finished_at).toISOString() : null,
      matched: last.matched, enrolled: last.enrolled, skipped: last.skipped, note: last.note,
    } : null;
    const next = flow.status === 'published' ? nextScheduledRun(trigger.filters ?? {}, new Date()) : null;
    return { triggerId: trigger.id, description: describeSchedule(trigger.filters ?? {}), nextRunAt: next ? next.at.toISOString() : null, lastRun };
  });
}
