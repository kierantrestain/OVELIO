// Marketing campaign hub (lane 4): campaigns on the shared marketing_campaigns/campaign_assets tables (migration 008,
// extended by 041, 046 and 047), their assets and tracked links, the review and launch lifecycle (JRN-30..32), and
// measured performance from events, deals, messages and the expenditure ledger.
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { User } from '@/contracts';
import type {
  CampaignAction, CampaignActionInput, CampaignAsset, CampaignAssetType, CampaignDetail, CampaignInput, CampaignPerformance, CampaignReview,
  CampaignStatus, MarketingCampaign,
} from '@/contracts/journeys';
import { approvalLockedStatuses, buildTrackedUrl, campaignStatusLabels, campaignTransitions, canTransition, slugify } from '@/contracts/journeys';
import { AppError } from '../config';
import { db, transaction } from '../db';
import type { Sql } from '../db';
import { audit, emitEvent } from '../events';
import { cancelPlatformJob, schedulePlatformJob } from '../platform/jobs';

export const CAMPAIGN_LAUNCH_JOB = 'journeys.campaign_launch';

type Actor = Pick<User, 'id' | 'role'>;

type CampaignRow = {
  id: string; name: string; objective: string; description: string; status: CampaignStatus | 'planned'; owner_id: string | null; owner_name: string | null;
  starts_on: string | null; ends_on: string | null; budget: string | null; currency: string; utm_campaign: string; utm_source: string;
  utm_medium: string; launched_at: Date | null; asset_count: string; created_at: Date; updated_at: Date; launch_at: Date | null;
  status_reason: string; approved_at: Date | null; approved_by_name: string | null; channels: string[] | null;
};

const select = `SELECT c.*, u.name AS owner_name, au.name AS approved_by_name, (SELECT count(*) FROM campaign_assets a WHERE a.campaign_id = c.id) AS asset_count
  FROM marketing_campaigns c LEFT JOIN users u ON u.id = c.owner_id LEFT JOIN users au ON au.id = c.approved_by`;

const iso = (value: Date | null) => value ? new Date(value).toISOString() : null;
/** Rows written before the lifecycle existed say 'planned'; they are drafts. */
const statusOf = (row: Pick<CampaignRow, 'status'>): CampaignStatus => row.status === 'planned' ? 'draft' : row.status;

function toCampaign(row: CampaignRow): MarketingCampaign {
  return {
    id: row.id, name: row.name, objective: row.objective, description: row.description, status: statusOf(row), ownerId: row.owner_id,
    ownerName: row.owner_name, startsOn: row.starts_on, endsOn: row.ends_on, budget: row.budget == null ? null : Number(row.budget),
    currency: row.currency, utmCampaign: row.utm_campaign, utmSource: row.utm_source, utmMedium: row.utm_medium,
    launchedAt: iso(row.launched_at), assetCount: Number(row.asset_count),
    createdAt: new Date(row.created_at).toISOString(), updatedAt: new Date(row.updated_at).toISOString(),
    launchAt: iso(row.launch_at), statusReason: row.status_reason ?? '', approvedAt: iso(row.approved_at), approvedByName: row.approved_by_name ?? null,
    channels: row.channels ?? [],
  };
}

export async function listCampaigns(filter: { status?: string; q?: string; from?: string; to?: string } = {}): Promise<MarketingCampaign[]> {
  const where: string[] = [];
  const values: unknown[] = [];
  if (filter.status) { values.push(filter.status === 'draft' ? ['draft', 'planned'] : [filter.status]); where.push(`c.status = ANY($${values.length}::text[])`); }
  else where.push(`c.status <> 'archived'`);
  if (filter.q?.trim()) { values.push(`%${filter.q.trim().toLowerCase()}%`); where.push(`(lower(c.name) LIKE $${values.length} OR c.utm_campaign LIKE $${values.length})`); }
  if (filter.to) { values.push(filter.to); where.push(`(c.starts_on IS NULL OR c.starts_on <= $${values.length}::date)`); }
  if (filter.from) { values.push(filter.from); where.push(`(c.ends_on IS NULL OR c.ends_on >= $${values.length}::date)`); }
  const result = await db.query<CampaignRow>(`${select} WHERE ${where.join(' AND ')} ORDER BY coalesce(c.starts_on, c.created_at::date) DESC, c.name LIMIT 500`, values);
  return result.rows.map(toCampaign);
}

async function campaignRow(id: string, client: Sql = db): Promise<CampaignRow> {
  const result = await client.query<CampaignRow>(`${select} WHERE c.id = $1`, [id]);
  if (!result.rows[0]) throw new AppError(404, 'That campaign was not found.');
  return result.rows[0];
}

/**
 * Linked designs, page designs, forms and workflows edited after `since` (JRN-31). Publishing a page or receiving
 * submissions does not count: only the content a reviewer approved.
 */
async function changedAssets(campaignId: string, since: Date | null, client: Sql = db): Promise<string[]> {
  if (!since) return [];
  const rows = await client.query<{ asset_type: CampaignAssetType; label: string }>(
    `SELECT a.asset_type, a.label FROM campaign_assets a
       LEFT JOIN designs d ON a.asset_type = 'design' AND d.id::text = a.asset_id
       LEFT JOIN landing_pages p ON a.asset_type = 'page' AND p.id::text = a.asset_id
       LEFT JOIN designs pd ON pd.id = p.design_id
       LEFT JOIN forms f ON a.asset_type = 'form' AND f.id::text = a.asset_id
       LEFT JOIN journey_flows jf ON a.asset_type = 'flow' AND jf.id::text = a.asset_id
     WHERE a.campaign_id = $1 AND greatest(d.updated_at, pd.updated_at, f.updated_at, jf.updated_at) > $2
     ORDER BY a.asset_type, a.label`,
    [campaignId, since],
  );
  return rows.rows.map(row => row.label);
}

/** Linked designs, pages, forms and workflows that no longer exist. */
async function missingAssets(campaignId: string, client: Sql = db): Promise<string[]> {
  const rows = await client.query<{ label: string }>(
    `SELECT a.label FROM campaign_assets a
     WHERE a.campaign_id = $1 AND (
       (a.asset_type = 'design' AND NOT EXISTS (SELECT 1 FROM designs d WHERE d.id::text = a.asset_id AND d.status <> 'archived'))
       OR (a.asset_type = 'page' AND NOT EXISTS (SELECT 1 FROM landing_pages p WHERE p.id::text = a.asset_id AND p.status <> 'archived'))
       OR (a.asset_type = 'form' AND NOT EXISTS (SELECT 1 FROM forms f WHERE f.id::text = a.asset_id AND f.status <> 'archived'))
       OR (a.asset_type = 'flow' AND NOT EXISTS (SELECT 1 FROM journey_flows jf WHERE jf.id::text = a.asset_id AND jf.status <> 'archived')))
     ORDER BY a.label`,
    [campaignId],
  );
  return rows.rows.map(row => row.label);
}

export async function getCampaign(id: string): Promise<CampaignDetail> {
  const row = await campaignRow(id);
  const [assets, reviews, changed] = await Promise.all([
    db.query<{ asset_type: CampaignAssetType; asset_id: string; label: string; added_at: Date; meta: CampaignAsset['meta']; scheduled_at: Date | null }>(
      'SELECT asset_type, asset_id, label, added_at, meta, scheduled_at FROM campaign_assets WHERE campaign_id = $1 ORDER BY asset_type, added_at DESC', [id]),
    db.query<{ id: string; requested_by: string | null; requester: string | null; requested_at: Date; note: string; decision: CampaignReview['decision']; decider: string | null; decided_at: Date | null; comment: string }>(
      `SELECT r.*, ru.name AS requester, du.name AS decider FROM campaign_reviews r LEFT JOIN users ru ON ru.id = r.requested_by LEFT JOIN users du ON du.id = r.decided_by
       WHERE r.campaign_id = $1 ORDER BY r.requested_at DESC LIMIT 20`, [id]),
    ['approved', 'scheduled'].includes(statusOf(row)) ? changedAssets(id, row.approved_at) : Promise.resolve([]),
  ]);
  return {
    ...toCampaign(row),
    assets: assets.rows.map(asset => ({
      type: asset.asset_type, id: asset.asset_id, label: asset.label, addedAt: new Date(asset.added_at).toISOString(), meta: asset.meta ?? {}, scheduledAt: iso(asset.scheduled_at),
    })),
    reviews: reviews.rows.map(review => ({
      id: review.id, requestedBy: review.requested_by, requestedByName: review.requester, requestedAt: new Date(review.requested_at).toISOString(), note: review.note,
      decision: review.decision, decidedByName: review.decider, decidedAt: iso(review.decided_at), comment: review.comment,
    })),
    changedSinceApproval: changed,
  };
}

async function uniqueSlug(base: string, exceptId?: string): Promise<string> {
  const root = slugify(base, 70) || 'campaign';
  const clean = /^[a-z0-9]/.test(root) ? root : `c-${root}`.slice(0, 70);
  for (let n = 1; n < 200; n += 1) {
    const candidate = n === 1 ? clean : `${clean}-${n}`;
    const taken = await db.query('SELECT 1 FROM marketing_campaigns WHERE utm_campaign = $1 AND id::text <> $2', [candidate, exceptId ?? '']);
    if (!taken.rows.length) return candidate;
  }
  return `${clean}-${randomUUID().slice(0, 6)}`;
}

function checkDates(startsOn?: string | null, endsOn?: string | null) {
  if (startsOn && endsOn && endsOn < startsOn) throw new AppError(400, 'The end date must be on or after the start date.');
}

const cleanChannels = (channels?: string[]) => [...new Set((channels ?? []).map(item => item.trim()).filter(Boolean))].slice(0, 12);

export async function createCampaign(input: CampaignInput, actorId: string | null): Promise<CampaignDetail> {
  checkDates(input.startsOn, input.endsOn);
  const slug = input.utmCampaign ? slugify(input.utmCampaign) : await uniqueSlug(input.name);
  if (input.utmCampaign) {
    const taken = await db.query('SELECT 1 FROM marketing_campaigns WHERE utm_campaign = $1', [slug]);
    if (taken.rows.length) throw new AppError(409, `Another campaign already uses the UTM slug “${slug}”.`);
  }
  const result = await db.query<{ id: string }>(
    `INSERT INTO marketing_campaigns (name, objective, description, owner_id, starts_on, ends_on, budget, currency, utm_campaign, utm_source, utm_medium, created_by, status, channels)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'draft', $13) RETURNING id`,
    [input.name.trim(), input.objective ?? '', input.description ?? '', input.ownerId ?? actorId, input.startsOn || null, input.endsOn || null,
      input.budget ?? null, (input.currency || 'GBP').toUpperCase(), slug, input.utmSource ?? '', input.utmMedium ?? '', actorId, cleanChannels(input.channels)],
  );
  await audit(actorId, 'create', 'campaign', result.rows[0].id, input.name);
  return getCampaign(result.rows[0].id);
}

export async function updateCampaign(id: string, input: Partial<CampaignInput>, actorId: string | null): Promise<CampaignDetail> {
  const current = await campaignRow(id);
  const next = {
    name: input.name?.trim() || current.name,
    objective: input.objective ?? current.objective,
    description: input.description ?? current.description,
    ownerId: input.ownerId === undefined ? current.owner_id : input.ownerId,
    startsOn: input.startsOn === undefined ? current.starts_on : input.startsOn || null,
    endsOn: input.endsOn === undefined ? current.ends_on : input.endsOn || null,
    budget: input.budget === undefined ? current.budget : input.budget,
    currency: (input.currency || current.currency).toUpperCase(),
    utmCampaign: input.utmCampaign ? slugify(input.utmCampaign) : current.utm_campaign,
    utmSource: input.utmSource ?? current.utm_source,
    utmMedium: input.utmMedium ?? current.utm_medium,
    channels: input.channels === undefined ? current.channels ?? [] : cleanChannels(input.channels),
  };
  checkDates(next.startsOn, next.endsOn);
  if (next.utmCampaign !== current.utm_campaign) {
    const taken = await db.query('SELECT 1 FROM marketing_campaigns WHERE utm_campaign = $1 AND id <> $2', [next.utmCampaign, id]);
    if (taken.rows.length) throw new AppError(409, `Another campaign already uses the UTM slug “${next.utmCampaign}”.`);
  }
  await db.query(
    `UPDATE marketing_campaigns SET name = $2, objective = $3, description = $4, owner_id = $5, starts_on = $6, ends_on = $7, budget = $8,
       currency = $9, utm_campaign = $10, utm_source = $11, utm_medium = $12, channels = $13, updated_at = now() WHERE id = $1`,
    [id, next.name, next.objective, next.description, next.ownerId, next.startsOn, next.endsOn, next.budget, next.currency, next.utmCampaign, next.utmSource, next.utmMedium, next.channels],
  );
  await audit(actorId, 'update', 'campaign', id, next.name);
  return getCampaign(id);
}

export async function deleteCampaign(id: string, actorId: string | null) {
  const current = await campaignRow(id);
  await transaction(async client => {
    await cancelPlatformJob(CAMPAIGN_LAUNCH_JOB, id, client);
    await client.query('DELETE FROM marketing_campaigns WHERE id = $1', [id]);
    await audit(actorId, 'delete', 'campaign', id, current.name, client);
  });
}

/* ── Lifecycle (JRN-30), approvals (JRN-31) and scheduled launch (JRN-32) ───────────────────────────────────── */

const verbs: Record<CampaignAction, string> = {
  submit: 'sent for review', approve: 'approved', reject: 'rejected', schedule: 'scheduled', unschedule: 'unscheduled', launch: 'launched',
  pause: 'paused', resume: 'resumed', complete: 'completed', reopen: 'moved back to draft', archive: 'archived', restore: 'restored',
};

/** Ends an open review without a decision and clears approval: the campaign is a draft again. */
async function returnToDraft(id: string, actorId: string | null, reason: string, client: Sql) {
  await client.query(
    `UPDATE marketing_campaigns SET status = 'draft', approved_at = NULL, approved_by = NULL, launch_at = NULL, status_reason = $2, updated_at = now() WHERE id = $1`,
    [id, reason],
  );
  await client.query(`UPDATE campaign_reviews SET decision = 'withdrawn', decided_by = $2, decided_at = now(), comment = $3 WHERE campaign_id = $1 AND decision IS NULL`, [id, actorId, reason]);
  await cancelPlatformJob(CAMPAIGN_LAUNCH_JOB, id, client);
}

/**
 * JRN-31: editing an asset of a campaign under review or approval sends it back to draft, so what launches is what
 * the reviewer approved. Returns true when it did.
 */
async function reopenIfLocked(id: string, actorId: string | null, what: string, client: Sql = db) {
  const row = await campaignRow(id, client);
  if (!approvalLockedStatuses.includes(statusOf(row))) return false;
  const reason = `Back to draft: ${what} after ${statusOf(row) === 'in_review' ? 'review was requested' : 'approval'}. Request review again.`;
  await returnToDraft(id, actorId, reason, client);
  await audit(actorId, 'returned_to_draft', 'campaign', id, `${campaignStatusLabels[statusOf(row)]} → Draft: ${what}`, client);
  return true;
}

/** Makes an approved or scheduled campaign active and emits campaign.launched. The conditional update runs it once. */
async function launch(id: string, actorId: string | null, client: Sql): Promise<boolean> {
  const updated = await client.query<{ utm_campaign: string; utm_source: string; utm_medium: string; name: string; objective: string }>(
    `UPDATE marketing_campaigns c SET status = 'active', launched_at = coalesce(c.launched_at, now()), launch_at = NULL, status_reason = '', updated_at = now()
     WHERE c.id = $1 AND c.status IN ('approved', 'scheduled') RETURNING c.utm_campaign, c.utm_source, c.utm_medium, c.name, c.objective`,
    [id],
  );
  const row = updated.rows[0];
  if (!row) return false;
  await cancelPlatformJob(CAMPAIGN_LAUNCH_JOB, id, client);
  await emitEvent({
    type: 'campaign.launched', campaignId: id, entityType: 'campaign', entityId: id, actorId,
    utm: { campaign: row.utm_campaign, source: row.utm_source || undefined, medium: row.utm_medium || undefined },
    properties: { name: row.name, objective: row.objective }, idempotencyKey: `campaign.launched:${id}`,
  }, client);
  return true;
}

/** Checks that what launches is what was approved and still exists; otherwise reopens (edited) or refuses (missing). */
async function assertLaunchable(row: CampaignRow, actor: Actor | null) {
  const changed = await changedAssets(row.id, row.approved_at);
  if (changed.length) {
    const what = `${changed.join(', ')} changed`;
    await transaction(async client => {
      await returnToDraft(row.id, actor?.id ?? null, `Back to draft: ${what} after approval. Request review again.`, client);
      await audit(actor?.id ?? null, 'returned_to_draft', 'campaign', row.id, `${campaignStatusLabels[statusOf(row)]} → Draft: ${what}`, client);
    });
    throw new AppError(409, `${changed.join(', ')} changed after approval, so the campaign is back in draft. Request review again.`);
  }
  const missing = await missingAssets(row.id);
  if (missing.length) throw new AppError(409, `Cannot launch: ${missing.join(', ')} no longer exists or is archived. Unlink it or restore it first.`);
}

/** Moves a campaign through its lifecycle. Every move is validated here and recorded in the audit log. */
export async function transitionCampaign(id: string, action: CampaignAction, actor: Actor, input: CampaignActionInput = {}): Promise<CampaignDetail> {
  const current = await campaignRow(id);
  const status = statusOf(current);
  const target = campaignTransitions[action].to;
  if (!canTransition(status, action)) {
    throw new AppError(409, `A ${campaignStatusLabels[status].toLowerCase()} campaign cannot be ${verbs[action]}.`);
  }
  const note = (input.note ?? '').trim().slice(0, 1000);
  const comment = (input.comment ?? '').trim().slice(0, 1000);
  let launchAt: Date | null = null;
  if (action === 'schedule') {
    launchAt = input.launchAt ? new Date(input.launchAt) : null;
    if (!launchAt || Number.isNaN(launchAt.getTime())) throw new AppError(400, 'Choose the date and time to launch.');
    if (launchAt.getTime() <= Date.now() + 60_000) throw new AppError(400, 'Choose a launch time at least a minute from now, or launch now instead.');
  }
  if (action === 'schedule' || action === 'launch') await assertLaunchable(current, actor);

  await transaction(async client => {
    const locked = (await client.query<{ status: string }>('SELECT status FROM marketing_campaigns WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!locked || statusOf(locked as Pick<CampaignRow, 'status'>) !== status) throw new AppError(409, 'This campaign changed somewhere else. Reload and try again.');
    let summary = `${campaignStatusLabels[status]} → ${campaignStatusLabels[target]}`;
    switch (action) {
      case 'submit':
        await client.query(`UPDATE campaign_reviews SET decision = 'withdrawn', decided_at = now() WHERE campaign_id = $1 AND decision IS NULL`, [id]);
        await client.query('INSERT INTO campaign_reviews (campaign_id, requested_by, note) VALUES ($1, $2, $3)', [id, actor.id, note]);
        await client.query(`UPDATE marketing_campaigns SET status = 'in_review', status_reason = '', approved_at = NULL, approved_by = NULL, updated_at = now() WHERE id = $1`, [id]);
        if (note) summary += `: ${note}`;
        break;
      case 'approve': case 'reject': {
        const review = (await client.query<{ id: string; requested_by: string | null }>('SELECT id, requested_by FROM campaign_reviews WHERE campaign_id = $1 AND decision IS NULL', [id])).rows[0];
        if (!review) throw new AppError(409, 'There is no open review for this campaign. Request a review first.');
        if (actor.role !== 'admin' && review.requested_by === actor.id) {
          throw new AppError(403, 'You requested this review, so another marketer or an admin must decide on it.');
        }
        if (action === 'reject' && !comment) throw new AppError(400, 'Add a comment so the requester knows what to change.');
        await client.query(`UPDATE campaign_reviews SET decision = $2, decided_by = $3, decided_at = now(), comment = $4 WHERE id = $1`,
          [review.id, action === 'approve' ? 'approved' : 'rejected', actor.id, comment]);
        await client.query(
          action === 'approve'
            ? `UPDATE marketing_campaigns SET status = 'approved', approved_at = now(), approved_by = $2, status_reason = '', updated_at = now() WHERE id = $1`
            : `UPDATE marketing_campaigns SET status = 'draft', approved_at = NULL, approved_by = NULL, status_reason = $2, updated_at = now() WHERE id = $1`,
          action === 'approve' ? [id, actor.id] : [id, `Changes requested: ${comment}`],
        );
        if (comment) summary += `: ${comment}`;
        break;
      }
      case 'schedule':
        await client.query(`UPDATE marketing_campaigns SET status = 'scheduled', launch_at = $2, status_reason = '', updated_at = now() WHERE id = $1`, [id, launchAt]);
        await schedulePlatformJob(CAMPAIGN_LAUNCH_JOB, id, { campaignId: id }, { runAt: launchAt!, client });
        summary += ` at ${launchAt!.toISOString()}`;
        break;
      case 'unschedule':
        await client.query(`UPDATE marketing_campaigns SET status = 'approved', launch_at = NULL, updated_at = now() WHERE id = $1`, [id]);
        await cancelPlatformJob(CAMPAIGN_LAUNCH_JOB, id, client);
        break;
      case 'launch':
        if (!await launch(id, actor.id, client)) throw new AppError(409, 'This campaign has already launched.');
        break;
      case 'reopen':
        await returnToDraft(id, actor.id, note ? `Moved back to draft: ${note}` : '', client);
        if (note) summary += `: ${note}`;
        break;
      case 'archive':
        await cancelPlatformJob(CAMPAIGN_LAUNCH_JOB, id, client);
        await client.query(`UPDATE marketing_campaigns SET status = 'archived', launch_at = NULL, updated_at = now() WHERE id = $1`, [id]);
        break;
      default:
        await client.query('UPDATE marketing_campaigns SET status = $2, updated_at = now() WHERE id = $1', [id, target]);
    }
    await audit(actor.id, action, 'campaign', id, `${current.name}: ${summary}`, client);
  });
  return getCampaign(id);
}

/**
 * The journeys.campaign_launch job (JRN-32): launches a scheduled campaign at launch_at. Safe to run twice: a campaign
 * that is no longer scheduled, or was rescheduled later, is left alone, and launch() only moves a scheduled row once.
 */
export async function runScheduledLaunch(data: unknown) {
  const { campaignId } = z.object({ campaignId: z.uuid() }).parse(data);
  const row = (await db.query<CampaignRow>(`${select} WHERE c.id = $1`, [campaignId])).rows[0];
  if (!row || row.status !== 'scheduled' || !row.launch_at || new Date(row.launch_at).getTime() > Date.now() + 1000) return;
  try {
    await assertLaunchable(row, null);
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    // Edited assets already sent it back to draft; anything else means the scheduled launch could not run.
    const after = (await db.query<{ status: string }>('SELECT status FROM marketing_campaigns WHERE id = $1', [campaignId])).rows[0];
    if (after?.status === 'scheduled') {
      await db.query(`UPDATE marketing_campaigns SET status = 'failed', launch_at = NULL, status_reason = $2, updated_at = now() WHERE id = $1`, [campaignId, error.message]);
      await audit(null, 'launch_failed', 'campaign', campaignId, `${row.name}: Scheduled → Failed: ${error.message}`);
    }
    return;
  }
  await transaction(async client => {
    if (await launch(campaignId, null, client)) await audit(null, 'launch', 'campaign', campaignId, `${row.name}: Scheduled → Active (scheduled launch)`, client);
  });
}

/* ── Assets ──────────────────────────────────────────────────────────────────────────────────────────────── */

export async function linkAsset(id: string, input: { type: CampaignAssetType; id: string; label: string }, actorId: string | null): Promise<CampaignDetail> {
  await campaignRow(id);
  if (input.type === 'link') throw new AppError(400, 'Use the tracked link builder to add links.');
  await db.query(
    `INSERT INTO campaign_assets (campaign_id, asset_type, asset_id, label) VALUES ($1, $2, $3, $4)
     ON CONFLICT (campaign_id, asset_type, asset_id) DO UPDATE SET label = EXCLUDED.label`,
    [id, input.type, input.id, input.label],
  );
  if (input.type === 'flow') await db.query('UPDATE journey_flows SET campaign_id = $1, updated_at = now() WHERE id::text = $2 AND campaign_id IS NULL', [id, input.id]);
  await audit(actorId, 'link', 'campaign', id, `${input.type}: ${input.label}`);
  await reopenIfLocked(id, actorId, `${input.label} was linked`);
  return getCampaign(id);
}

export async function unlinkAsset(id: string, type: string, assetId: string, actorId: string | null): Promise<CampaignDetail> {
  const removed = await db.query<{ label: string }>('DELETE FROM campaign_assets WHERE campaign_id = $1 AND asset_type = $2 AND asset_id = $3 RETURNING label', [id, type, assetId]);
  if (type === 'flow') await db.query('UPDATE journey_flows SET campaign_id = NULL, updated_at = now() WHERE id::text = $2 AND campaign_id = $1', [id, assetId]);
  await audit(actorId, 'unlink', 'campaign', id, `${type}: ${assetId}`);
  if (removed.rows[0]) await reopenIfLocked(id, actorId, `${removed.rows[0].label} was unlinked`);
  return getCampaign(id);
}

/** Sets or clears an asset's planned date for the campaign calendar (JRN-34). */
export async function scheduleAsset(id: string, type: string, assetId: string, scheduledAt: string | null, actorId: string | null): Promise<CampaignDetail> {
  const updated = await db.query<{ label: string }>(
    'UPDATE campaign_assets SET scheduled_at = $4 WHERE campaign_id = $1 AND asset_type = $2 AND asset_id = $3 RETURNING label', [id, type, assetId, scheduledAt],
  );
  if (!updated.rows[0]) throw new AppError(404, 'That asset is not linked to this campaign.');
  await audit(actorId, 'schedule_asset', 'campaign', id, `${updated.rows[0].label}: ${scheduledAt ?? 'no date'}`);
  await reopenIfLocked(id, actorId, `the date of ${updated.rows[0].label} changed`);
  return getCampaign(id);
}

export async function addTrackedLink(id: string, input: { name: string; destination: string; source?: string; medium?: string; content?: string; term?: string }, actorId: string | null): Promise<CampaignDetail> {
  const campaign = await campaignRow(id);
  let url: string;
  try {
    url = buildTrackedUrl(input.destination, {
      campaign: campaign.utm_campaign, source: input.source || campaign.utm_source, medium: input.medium || campaign.utm_medium, content: input.content, term: input.term,
    });
  } catch {
    throw new AppError(400, 'Enter the full destination address, starting with https://.');
  }
  if (!/^https?:/.test(url)) throw new AppError(400, 'Links must start with http:// or https://.');
  const meta = {
    destination: input.destination, url, source: input.source || campaign.utm_source, medium: input.medium || campaign.utm_medium,
    content: input.content ?? '', term: input.term ?? '',
  };
  const label = input.name.trim() || new URL(input.destination).host;
  await db.query(`INSERT INTO campaign_assets (campaign_id, asset_type, asset_id, label, meta) VALUES ($1, 'link', $2, $3, $4)`, [id, randomUUID(), label, JSON.stringify(meta)]);
  await audit(actorId, 'link', 'campaign', id, `link: ${url}`);
  await reopenIfLocked(id, actorId, `tracked link ${label} was added`);
  return getCampaign(id);
}

/* ── Performance ─────────────────────────────────────────────────────────────────────────────────────────── */

export async function campaignPerformance(id: string): Promise<CampaignPerformance> {
  const campaign = toCampaign(await campaignRow(id));
  const [events, messages, deals, revenue, flows, spend] = await Promise.all([
    db.query<{ leads: string; submissions: string; conversions: string }>(
      `SELECT count(DISTINCT contact_id) FILTER (WHERE type = 'form.submitted') AS leads, count(*) FILTER (WHERE type = 'form.submitted') AS submissions,
         count(*) FILTER (WHERE type = 'page.converted') AS conversions FROM events WHERE campaign_id = $1`, [id]),
    db.query<{ status: string; n: string }>('SELECT status, count(*) AS n FROM messages WHERE campaign_id = $1 GROUP BY status', [id]),
    db.query<{ status: string; n: string }>('SELECT status, count(*) AS n FROM deals WHERE campaign_id = $1 AND archived_at IS NULL GROUP BY status', [id]),
    db.query<{ currency: string; amount: string }>(`SELECT currency, sum(amount) AS amount FROM deals WHERE campaign_id = $1 AND status = 'won' AND archived_at IS NULL GROUP BY currency`, [id]),
    db.query<{ enrolled: string; completed: string; failed: string }>(
      `SELECT count(*) AS enrolled, count(*) FILTER (WHERE e.status IN ('completed', 'exited')) AS completed, count(*) FILTER (WHERE e.status = 'failed') AS failed
       FROM journey_enrolments e JOIN journey_flows f ON f.id = e.flow_id WHERE f.campaign_id = $1`, [id]),
    db.query<{ amount: string | null; other: string }>(
      `SELECT sum(amount) FILTER (WHERE currency = $2) AS amount, count(*) FILTER (WHERE currency <> $2) AS other FROM campaign_ledger WHERE campaign_id = $1 AND kind = 'expense'`,
      [id, campaign.currency]),
  ]);
  const count = (rows: { status: string; n: string }[], status: string) => Number(rows.find(row => row.status === status)?.n ?? 0);
  const leads = Number(events.rows[0]?.leads ?? 0);
  const wonRevenue = revenue.rows.map(row => ({ currency: row.currency, amount: Number(row.amount) }));
  const inCurrency = wonRevenue.find(row => row.currency === campaign.currency)?.amount ?? 0;
  const spent = Number(spend.rows[0]?.amount ?? 0);
  const notes: CampaignPerformance['notes'] = {};
  let costPerLead: number | null = null;
  let roi: number | null = null;
  let actualRoi: number | null = null;
  let actualCostPerLead: number | null = null;
  if (campaign.budget == null || campaign.budget <= 0) notes.costPerLead = 'Add a budget to see cost per lead.';
  else if (!leads) notes.costPerLead = 'No leads are attributed to this campaign yet.';
  else costPerLead = Math.round((campaign.budget / leads) * 100) / 100;
  const currencyNote = !wonRevenue.length ? 'No won deals are attributed to this campaign yet.'
    : !inCurrency ? `Won revenue is in ${wonRevenue.map(row => row.currency).join(', ')} but the campaign is in ${campaign.currency}; ROI needs one currency.` : null;
  if (campaign.budget == null || campaign.budget <= 0) notes.roi = 'Add a budget to see return on investment.';
  else if (currencyNote) notes.roi = currencyNote;
  else roi = Math.round(((inCurrency - campaign.budget) / campaign.budget) * 1000) / 10;
  if (spent <= 0) notes.actualRoi = Number(spend.rows[0]?.other ?? 0) ? `Expenses are recorded in other currencies than ${campaign.currency}.` : 'Record expenses in the ledger to see ROI on actual spend.';
  else {
    if (currencyNote) notes.actualRoi = currencyNote;
    else actualRoi = Math.round(((inCurrency - spent) / spent) * 1000) / 10;
    if (leads) actualCostPerLead = Math.round((spent / leads) * 100) / 100;
  }
  return {
    leads,
    formSubmissions: Number(events.rows[0]?.submissions ?? 0),
    conversions: Number(events.rows[0]?.conversions ?? 0),
    emails: { sent: count(messages.rows, 'sent'), notSent: count(messages.rows, 'not_sent'), blocked: count(messages.rows, 'blocked'), failed: count(messages.rows, 'failed') },
    deals: {
      created: deals.rows.reduce((sum, row) => sum + Number(row.n), 0), open: count(deals.rows, 'open'), won: count(deals.rows, 'won'), lost: count(deals.rows, 'lost'), wonRevenue,
    },
    flows: { enrolled: Number(flows.rows[0]?.enrolled ?? 0), completed: Number(flows.rows[0]?.completed ?? 0), failed: Number(flows.rows[0]?.failed ?? 0) },
    costPerLead,
    roi,
    spent,
    actualRoi,
    actualCostPerLead,
    notes,
  };
}
