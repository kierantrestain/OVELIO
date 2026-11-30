// Campaign operations (lane 4): the budget and expenditure ledger (JRN-33), the campaign calendar (JRN-34) and
// reusable campaign kits (JRN-35). A kit copies its email designs, pages, forms and workflows through their own
// lanes' duplicate functions, so a new campaign never edits the originals.
import type { User } from '@/contracts';
import type {
  CampaignAssetType, CampaignCalendar, CampaignCalendarItem, CampaignKit, CampaignKitAsset, CampaignLedger, CampaignStatus, KitCampaignResult,
  LedgerEntry, LedgerEntryInput, LedgerKind,
} from '@/contracts/journeys';
import { campaignAssetLabels } from '@/contracts/journeys';
import { AppError } from '../config';
import { csvResponse } from '../crm/shared';
import { db } from '../db';
import { audit } from '../events';
import { duplicateForm } from '../sites/forms';
import { duplicatePage } from '../sites/pages';
import { duplicateDesign } from '../studio/designs';
import { addTrackedLink, createCampaign, getCampaign } from './campaigns';
import { duplicateFlow } from './flows';

const day = (value: Date | string) => typeof value === 'string' ? value.slice(0, 10) : value.toISOString().slice(0, 10);
const money = (value: number) => Math.round(value * 100) / 100;

async function campaignBasics(id: string) {
  const row = (await db.query<{ id: string; name: string; currency: string; budget: string | null }>('SELECT id, name, currency, budget FROM marketing_campaigns WHERE id = $1', [id])).rows[0];
  if (!row) throw new AppError(404, 'That campaign was not found.');
  return row;
}

/* ── Ledger (JRN-33) ─────────────────────────────────────────────────────────────────────────────────────── */

type LedgerRow = { id: string; kind: LedgerKind; entry_date: Date | string; category: string; amount: string; currency: string; note: string; creator: string | null; created_at: Date };

async function ledgerRows(id: string) {
  return (await db.query<LedgerRow>(
    `SELECT l.*, u.name AS creator FROM campaign_ledger l LEFT JOIN users u ON u.id = l.created_by
     WHERE l.campaign_id = $1 ORDER BY l.kind, l.entry_date, l.created_at`, [id],
  )).rows;
}

const toEntry = (row: LedgerRow): LedgerEntry => ({
  id: row.id, kind: row.kind, date: day(row.entry_date instanceof Date ? row.entry_date : String(row.entry_date)), category: row.category,
  amount: Number(row.amount), currency: row.currency, note: row.note, createdByName: row.creator, createdAt: new Date(row.created_at).toISOString(),
});

export async function campaignLedger(id: string): Promise<CampaignLedger> {
  const campaign = await campaignBasics(id);
  const entries = (await ledgerRows(id)).map(toEntry);
  const local = entries.filter(entry => entry.currency === campaign.currency);
  const sum = (items: LedgerEntry[]) => money(items.reduce((total, entry) => total + entry.amount, 0));
  const planned = sum(local.filter(entry => entry.kind === 'budget'));
  const spent = sum(local.filter(entry => entry.kind === 'expense'));
  const budget = campaign.budget == null ? null : Number(campaign.budget);
  const other = new Map<string, number>();
  for (const entry of entries) if (entry.kind === 'expense' && entry.currency !== campaign.currency) other.set(entry.currency, money((other.get(entry.currency) ?? 0) + entry.amount));
  const categories = [...new Set(local.map(entry => entry.category))].sort();
  return {
    entries,
    summary: {
      currency: campaign.currency, budget, planned, spent, remaining: budget == null ? null : money(budget - spent),
      otherCurrencies: [...other].map(([currency, amount]) => ({ currency, amount })),
      byCategory: categories.map(category => ({
        category,
        planned: sum(local.filter(entry => entry.kind === 'budget' && entry.category === category)),
        spent: sum(local.filter(entry => entry.kind === 'expense' && entry.category === category)),
      })),
    },
  };
}

export async function addLedgerEntry(id: string, input: LedgerEntryInput, actorId: string | null): Promise<CampaignLedger> {
  const campaign = await campaignBasics(id);
  const currency = (input.currency || campaign.currency).toUpperCase();
  await db.query(
    `INSERT INTO campaign_ledger (campaign_id, kind, entry_date, category, amount, currency, note, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [id, input.kind, input.date, input.category.trim(), money(input.amount), currency, (input.note ?? '').trim(), actorId],
  );
  await audit(actorId, input.kind === 'budget' ? 'budget_line' : 'expense', 'campaign', id, `${campaign.name}: ${input.category} ${currency} ${money(input.amount).toFixed(2)}`);
  return campaignLedger(id);
}

export async function deleteLedgerEntry(id: string, entryId: string, actorId: string | null): Promise<CampaignLedger> {
  const removed = await db.query<{ category: string; amount: string; currency: string }>('DELETE FROM campaign_ledger WHERE id = $1 AND campaign_id = $2 RETURNING category, amount, currency', [entryId, id]);
  if (!removed.rows[0]) throw new AppError(404, 'That ledger entry was not found.');
  await audit(actorId, 'ledger_delete', 'campaign', id, `${removed.rows[0].category} ${removed.rows[0].currency} ${removed.rows[0].amount}`);
  return campaignLedger(id);
}

export async function ledgerCsv(id: string) {
  const campaign = await campaignBasics(id);
  const rows = (await ledgerRows(id)).map(toEntry).map(entry => [
    entry.kind === 'budget' ? 'Budget line' : 'Expense', entry.date, entry.category, entry.amount.toFixed(2), entry.currency, entry.note, entry.createdByName ?? '',
  ]);
  const file = `campaign-ledger-${campaign.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'export'}.csv`;
  return csvResponse(rows, ['Type', 'Date', 'Category', 'Amount', 'Currency', 'Receipt note', 'Recorded by'], file);
}

/* ── Calendar (JRN-34) ───────────────────────────────────────────────────────────────────────────────────── */

export async function campaignCalendar(from: string, to: string): Promise<CampaignCalendar> {
  const [campaigns, assets, newsletters] = await Promise.all([
    db.query<{ id: string; name: string; status: CampaignStatus | 'planned'; launched_at: Date | null; launch_at: Date | null; ends_on: Date | string | null }>(
      `SELECT id, name, status, launched_at, launch_at, ends_on FROM marketing_campaigns
       WHERE status <> 'archived' AND (launched_at::date BETWEEN $1::date AND $2::date OR launch_at::date BETWEEN $1::date AND $2::date OR ends_on BETWEEN $1::date AND $2::date)`,
      [from, to]),
    db.query<{ campaign_id: string; name: string; status: CampaignStatus | 'planned'; asset_type: CampaignAssetType; asset_id: string; label: string; scheduled_at: Date }>(
      `SELECT a.campaign_id, c.name, c.status, a.asset_type, a.asset_id, a.label, a.scheduled_at FROM campaign_assets a JOIN marketing_campaigns c ON c.id = a.campaign_id
       WHERE c.status <> 'archived' AND a.scheduled_at::date BETWEEN $1::date AND $2::date`, [from, to]),
    db.query<{ asset_id: string; campaign_id: string; name: string }>(
      `SELECT a.asset_id, a.campaign_id, c.name FROM campaign_assets a JOIN marketing_campaigns c ON c.id = a.campaign_id WHERE a.asset_type = 'newsletter' AND c.status <> 'archived'`),
  ]);
  const items: CampaignCalendarItem[] = [];
  const status = (value: CampaignStatus | 'planned'): CampaignStatus => value === 'planned' ? 'draft' : value;
  const inRange = (value: string) => value >= from && value <= to;
  for (const row of campaigns.rows) {
    const base = { campaignId: row.id, campaignName: row.name, status: status(row.status) };
    if (row.launched_at && inRange(day(new Date(row.launched_at)))) items.push({ ...base, id: `launch:${row.id}`, kind: 'launch', at: new Date(row.launched_at).toISOString(), label: `Launched: ${row.name}` });
    if (row.launch_at && row.status === 'scheduled' && inRange(day(new Date(row.launch_at)))) items.push({ ...base, id: `scheduled:${row.id}`, kind: 'scheduled_launch', at: new Date(row.launch_at).toISOString(), label: `Launches: ${row.name}` });
    if (row.ends_on) {
      const end = row.ends_on instanceof Date ? day(row.ends_on) : String(row.ends_on).slice(0, 10);
      if (inRange(end)) items.push({ ...base, id: `end:${row.id}`, kind: 'end', at: end, label: `Ends: ${row.name}` });
    }
  }
  for (const row of assets.rows) {
    items.push({
      id: `asset:${row.campaign_id}:${row.asset_type}:${row.asset_id}`, kind: 'asset', at: new Date(row.scheduled_at).toISOString(), campaignId: row.campaign_id,
      campaignName: row.name, status: status(row.status), label: `${campaignAssetLabels[row.asset_type].replace(/s$/, '')}: ${row.label}`,
    });
  }
  items.sort((a, b) => a.at.localeCompare(b.at) || a.label.localeCompare(b.label));
  return { items, newsletterCampaigns: Object.fromEntries(newsletters.rows.map(row => [row.asset_id, { id: row.campaign_id, name: row.name }])) };
}

/* ── Kits (JRN-35) ───────────────────────────────────────────────────────────────────────────────────────── */

type KitRow = {
  id: string; name: string; description: string; objective: string; channels: string[]; utm_source: string; utm_medium: string; currency: string;
  budget: string | null; budget_lines: { category: string; amount: number }[]; assets: (CampaignKitAsset & { meta?: Record<string, unknown> })[];
  source_campaign_id: string | null; creator: string | null; created_at: Date;
};

const toKit = (row: KitRow): CampaignKit => ({
  id: row.id, name: row.name, description: row.description, objective: row.objective, channels: row.channels ?? [], utmSource: row.utm_source, utmMedium: row.utm_medium,
  currency: row.currency, budget: row.budget == null ? null : Number(row.budget), budgetLines: row.budget_lines ?? [],
  assets: (row.assets ?? []).map(({ type, id, label }) => ({ type, id, label })), sourceCampaignId: row.source_campaign_id, createdByName: row.creator,
  createdAt: new Date(row.created_at).toISOString(),
});

const kitSelect = 'SELECT k.*, u.name AS creator FROM campaign_kits k LEFT JOIN users u ON u.id = k.created_by';

export async function listKits(): Promise<CampaignKit[]> {
  return (await db.query<KitRow>(`${kitSelect} ORDER BY k.created_at DESC LIMIT 200`)).rows.map(toKit);
}

async function kitRow(id: string) {
  const row = (await db.query<KitRow>(`${kitSelect} WHERE k.id = $1`, [id])).rows[0];
  if (!row) throw new AppError(404, 'That campaign kit was not found.');
  return row;
}

/** Saves a campaign's structure: objective, channels, UTM defaults, budget and budget lines, and its assets. */
export async function saveKit(campaignId: string, input: { name: string; description?: string }, actorId: string | null): Promise<CampaignKit> {
  const campaign = await getCampaign(campaignId);
  const lines = (await db.query<{ category: string; amount: string }>(
    `SELECT category, sum(amount) AS amount FROM campaign_ledger WHERE campaign_id = $1 AND kind = 'budget' AND currency = $2 GROUP BY category ORDER BY category`,
    [campaignId, campaign.currency])).rows.map(row => ({ category: row.category, amount: Number(row.amount) }));
  const assets = campaign.assets.map(asset => ({ type: asset.type, id: asset.id, label: asset.label, ...(asset.type === 'link' ? { meta: asset.meta } : {}) }));
  const created = (await db.query<{ id: string }>(
    `INSERT INTO campaign_kits (name, description, objective, channels, utm_source, utm_medium, currency, budget, budget_lines, assets, source_campaign_id, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
    [input.name.trim(), (input.description ?? campaign.description).trim().slice(0, 2000), campaign.objective, campaign.channels, campaign.utmSource, campaign.utmMedium,
      campaign.currency, campaign.budget, JSON.stringify(lines), JSON.stringify(assets), campaignId, actorId],
  )).rows[0];
  await audit(actorId, 'save_kit', 'campaign', campaignId, `${campaign.name} → kit “${input.name.trim()}”`);
  return toKit(await kitRow(created.id));
}

export async function deleteKit(id: string, actorId: string | null) {
  const row = await kitRow(id);
  await db.query('DELETE FROM campaign_kits WHERE id = $1', [id]);
  await audit(actorId, 'delete', 'campaign_kit', id, row.name);
}

const notCopied: Partial<Record<CampaignAssetType, string>> = {
  newsletter: 'Newsletters live in Listmonk and are not copied; create one for this campaign.',
  journey_email: 'Journey emails live in Mautic and are not copied; create one for this campaign.',
  journey: 'Mautic journeys are not copied; create one for this campaign.',
  funnel: 'Funnels are not copied; create one and link it to this campaign.',
};

/**
 * Creates a draft campaign from a kit. Email designs, pages, forms and workflows are duplicated as new drafts and
 * the copies are linked; copied workflows send the copied designs and copied pages show the copied forms. Segments
 * and mailing lists are audiences, so they are linked as they are; tracked links are rebuilt with the new UTM slug.
 */
export async function createFromKit(kitId: string, input: { name: string; startsOn?: string | null; endsOn?: string | null }, user: User): Promise<KitCampaignResult> {
  const kit = await kitRow(kitId);
  const campaign = await createCampaign({
    name: input.name, objective: kit.objective, description: kit.description, channels: kit.channels, utmSource: kit.utm_source, utmMedium: kit.utm_medium,
    currency: kit.currency, budget: kit.budget == null ? null : Number(kit.budget), startsOn: input.startsOn ?? null, endsOn: input.endsOn ?? null,
  }, user.id);
  const result: KitCampaignResult = { campaign, copied: [], skipped: [] };
  const lineDate = input.startsOn || day(new Date());
  for (const line of kit.budget_lines ?? []) {
    await db.query(`INSERT INTO campaign_ledger (campaign_id, kind, entry_date, category, amount, currency, note, created_by) VALUES ($1, 'budget', $2, $3, $4, $5, $6, $7)`,
      [campaign.id, lineDate, line.category, line.amount, kit.currency, `From kit “${kit.name}”`, user.id]);
  }
  const remap = new Map<string, string>();
  const link = async (type: CampaignAssetType, id: string, label: string) => {
    await db.query(`INSERT INTO campaign_assets (campaign_id, asset_type, asset_id, label) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`, [campaign.id, type, id, label]);
  };
  // Content the others refer to (designs, forms) is copied first, so pages and workflows can point at the copies.
  const order: CampaignAssetType[] = ['design', 'form', 'page', 'flow'];
  const assets = [...(kit.assets ?? [])].sort((a, b) => (order.indexOf(a.type) + 1 || 9) - (order.indexOf(b.type) + 1 || 9));
  for (const asset of assets) {
    try {
      let copy: { id: string; label: string } | null = null;
      if (asset.type === 'design') {
        const design = await duplicateDesign(asset.id, user.id);
        copy = { id: design.id, label: `${asset.label} (${input.name})` };
        await db.query('UPDATE designs SET name = $2 WHERE id = $1', [design.id, copy.label.slice(0, 120)]);
      } else if (asset.type === 'form') {
        const form = await duplicateForm(asset.id, user);
        copy = { id: form.id, label: `${asset.label} (${input.name})` };
        await db.query('UPDATE forms SET name = $2 WHERE id = $1', [form.id, copy.label.slice(0, 120)]);
      } else if (asset.type === 'page') {
        const page = await duplicatePage(asset.id, user);
        copy = { id: page.id, label: `${asset.label} (${input.name})` };
        await db.query('UPDATE landing_pages SET name = $2 WHERE id = $1', [page.id, copy.label.slice(0, 120)]);
        for (const [from, to] of remap) {
          await db.query(`UPDATE designs SET source = replace(source, $2, $3), html = replace(html, $2, $3) WHERE id = (SELECT design_id FROM landing_pages WHERE id = $1)`, [page.id, from, to]);
        }
      } else if (asset.type === 'flow') {
        const flow = await duplicateFlow(asset.id, user.id);
        copy = { id: flow.id, label: `${asset.label} (${input.name})` };
        let graph = JSON.stringify(flow.graph);
        for (const [from, to] of remap) graph = graph.split(from).join(to);
        await db.query('UPDATE journey_flows SET name = $2, graph = $3, campaign_id = $4, updated_at = now() WHERE id = $1', [flow.id, copy.label.slice(0, 120), graph, campaign.id]);
      } else if (asset.type === 'segment' || asset.type === 'list') {
        await link(asset.type, asset.id, asset.label);
        result.copied.push({ type: asset.type, from: asset.id, id: asset.id, label: `${asset.label} (audience, linked)` });
        continue;
      } else if (asset.type === 'link') {
        const meta = ((asset as { meta?: Record<string, string> }).meta ?? {});
        if (!meta.destination) throw new AppError(400, 'The link has no destination.');
        await addTrackedLink(campaign.id, { name: asset.label, destination: meta.destination, source: meta.source, medium: meta.medium, content: meta.content, term: meta.term }, user.id);
        result.copied.push({ type: 'link', from: asset.id, id: asset.id, label: `${asset.label} (rebuilt with the new UTM slug)` });
        continue;
      } else {
        result.skipped.push({ type: asset.type, label: asset.label, reason: notCopied[asset.type] ?? 'This kind of asset is not copied.' });
        continue;
      }
      remap.set(asset.id, copy.id);
      await link(asset.type, copy.id, copy.label);
      result.copied.push({ type: asset.type, from: asset.id, id: copy.id, label: copy.label });
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      result.skipped.push({ type: asset.type, label: asset.label, reason: error.status === 404 ? 'The original no longer exists.' : error.message });
    }
  }
  await audit(user.id, 'create_from_kit', 'campaign', campaign.id, `${input.name} from kit “${kit.name}”: ${result.copied.length} copied, ${result.skipped.length} skipped`);
  result.campaign = await getCampaign(campaign.id);
  return result;
}

