// /api/console/journeys/campaigns endpoints: the campaign hub (lane 4), its lifecycle (JRN-30..32), ledger (JRN-33),
// calendar (JRN-34) and kits (JRN-35).
import { z } from 'zod';
import { campaignActions, campaignAssetTypes, campaignStatuses } from '@/contracts/journeys';
import type { CampaignAction } from '@/contracts/journeys';
import { AppError } from '../config';
import { listEvents } from '../events';
import { json } from '../http';
import { route } from '../routes/shared';
import type { Entry } from '../routes/shared';
import { applyStarterKit, kitPlan, listStarterKits } from '../templates/kits';
import { addLedgerEntry, campaignCalendar, campaignLedger, createFromKit, deleteKit, deleteLedgerEntry, ledgerCsv, listKits, saveKit } from './campaign-ops';
import {
  addTrackedLink, campaignPerformance, createCampaign, deleteCampaign, getCampaign, linkAsset, listCampaigns, scheduleAsset, transitionCampaign, unlinkAsset,
  updateCampaign,
} from './campaigns';

const uuid = '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})';
const pattern = (path: string) => new RegExp('^journeys/' + path.replaceAll(':id', uuid) + '$');
const parse = async <T extends z.ZodType>(request: Request, schema: T): Promise<z.infer<T>> => schema.parse(await request.json().catch(() => ({})));

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a YYYY-MM-DD date.');
const isoDate = dateOnly.nullable().optional().or(z.literal(''));
const currency = z.string().trim().regex(/^[A-Za-z]{3}$/, 'Use a three-letter currency code.');
const utmPart = z.string().trim().max(80).regex(/^[A-Za-z0-9._ -]*$/, 'Use letters, digits, dots, hyphens and underscores in UTM values.');
const campaignInput = z.object({
  name: z.string().trim().min(1, 'Name the campaign.').max(120),
  objective: z.string().trim().max(120).optional(),
  description: z.string().trim().max(2000).optional(),
  ownerId: z.uuid().nullable().optional(),
  startsOn: isoDate,
  endsOn: isoDate,
  budget: z.number().min(0, 'Enter a budget of zero or more.').max(1e12).nullable().optional(),
  currency: currency.optional(),
  utmCampaign: z.string().trim().max(80).regex(/^$|^[a-z0-9][a-z0-9_-]{0,79}$/, 'Use lowercase letters, digits, hyphens and underscores, starting with a letter or digit.').optional(),
  utmSource: utmPart.optional(),
  utmMedium: utmPart.optional(),
  channels: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
});
const actionInput = z.object({
  note: z.string().trim().max(1000).optional(),
  comment: z.string().trim().max(1000).optional(),
  launchAt: z.iso.datetime({ offset: true }).optional(),
});
const ledgerInput = z.object({
  kind: z.enum(['budget', 'expense']),
  date: dateOnly,
  category: z.string().trim().min(1, 'Choose a category.').max(60),
  amount: z.number().positive('Enter an amount above zero.').max(1e12),
  currency: currency.optional(),
  note: z.string().trim().max(500).optional(),
});

export const campaignEndpoints: Entry[] = [
  route('GET', pattern('campaigns'), async ({ query }) => ({
    items: await listCampaigns({
      status: z.enum(campaignStatuses).optional().parse(query.get('status') || undefined),
      q: query.get('q') ?? undefined,
      from: dateOnly.optional().parse(query.get('from') || undefined),
      to: dateOnly.optional().parse(query.get('to') || undefined),
    }),
  })),
  route('POST', pattern('campaigns'), async ({ request, user }) => {
    const input = await parse(request, campaignInput);
    return json(await createCampaign({ ...input, startsOn: input.startsOn || null, endsOn: input.endsOn || null }, user.id), 201);
  }, 'marketer'),
  route('GET', pattern('campaigns/calendar'), async ({ query }) => {
    const from = dateOnly.parse(query.get('from'));
    const to = dateOnly.parse(query.get('to'));
    if (to < from || Date.parse(to) - Date.parse(from) > 100 * 86_400_000) throw new AppError(400, 'Choose a range of up to 100 days.');
    return campaignCalendar(from, to);
  }),
  route('GET', pattern('campaign-kits'), async () => ({ items: await listKits() })),
  // O3E starter kits: the built-in catalogue, a kit's plan and creating its drafts (marketers and admins).
  route('GET', pattern('campaign-kits/starter'), async () => ({ items: listStarterKits() })),
  route('GET', pattern('campaign-kits/starter/([a-z0-9-]{1,80})'), async ({ params }) => kitPlan(params[0])),
  route('POST', pattern('campaign-kits/starter/([a-z0-9-]{1,80})/apply'), async ({ request, params, user }) => {
    const input = await parse(request, z.object({
      campaignName: z.string().trim().min(1, 'Name the campaign.').max(120),
      idempotencyKey: z.string().trim().min(8).max(100).regex(/^[A-Za-z0-9_-]+$/),
      startsOn: isoDate,
      names: z.record(z.string().regex(/^[a-z0-9-]{1,40}$/), z.string().trim().max(120)).optional(),
      skip: z.array(z.string().regex(/^[a-z0-9-]{1,40}$/)).max(20).optional(),
    }));
    return json(await applyStarterKit(params[0], { ...input, startsOn: input.startsOn || null }, user), 201);
  }, 'marketer'),
  route('DELETE', pattern('campaign-kits/:id'), async ({ params, user }) => {
    await deleteKit(params[0], user.id);
    return new Response(null, { status: 204 });
  }, 'marketer'),
  route('POST', pattern('campaign-kits/:id/campaigns'), async ({ request, params, user }) => {
    const input = await parse(request, z.object({ name: z.string().trim().min(1, 'Name the campaign.').max(120), startsOn: isoDate, endsOn: isoDate }));
    return json(await createFromKit(params[0], { name: input.name, startsOn: input.startsOn || null, endsOn: input.endsOn || null }, user), 201);
  }, 'marketer'),
  route('GET', pattern('campaigns/:id'), async ({ params }) => getCampaign(params[0])),
  route('PATCH', pattern('campaigns/:id'), async ({ request, params, user }) => updateCampaign(params[0], await parse(request, campaignInput.partial()), user.id), 'marketer'),
  route('DELETE', pattern('campaigns/:id'), async ({ params, user }) => {
    await deleteCampaign(params[0], user.id);
    return new Response(null, { status: 204 });
  }, 'marketer'),
  route('POST', pattern(`campaigns/:id/(${campaignActions.join('|')})`), async ({ request, params, user }) =>
    transitionCampaign(params[0], params[1] as CampaignAction, user, await parse(request, actionInput)), 'marketer'),
  route('POST', pattern('campaigns/:id/assets'), async ({ request, params, user }) => linkAsset(params[0], await parse(request, z.object({
    type: z.enum(campaignAssetTypes), id: z.string().trim().min(1).max(200), label: z.string().trim().min(1).max(200),
  })), user.id), 'marketer'),
  route('PATCH', pattern('campaigns/:id/assets/([a-z_]+)/([^/]{1,200})'), async ({ request, params, user }) => {
    const { scheduledAt } = await parse(request, z.object({ scheduledAt: z.iso.datetime({ offset: true }).nullable() }));
    return scheduleAsset(params[0], params[1], decodeURIComponent(params[2]), scheduledAt, user.id);
  }, 'marketer'),
  route('DELETE', pattern('campaigns/:id/assets/([a-z_]+)/([^/]{1,200})'), async ({ params, user }) =>
    unlinkAsset(params[0], params[1], decodeURIComponent(params[2]), user.id), 'marketer'),
  route('POST', pattern('campaigns/:id/links'), async ({ request, params, user }) => addTrackedLink(params[0], await parse(request, z.object({
    name: z.string().trim().max(120).default(''),
    destination: z.url({ protocol: /^https?$/ }).max(1000),
    source: utmPart.optional(), medium: utmPart.optional(), content: utmPart.optional(), term: utmPart.optional(),
  })), user.id), 'marketer'),
  route('GET', pattern('campaigns/:id/performance'), async ({ params }) => campaignPerformance(params[0])),
  route('GET', pattern('campaigns/:id/timeline'), async ({ params }) => ({ items: await listEvents({ campaignId: params[0], limit: 60 }) })),
  route('GET', pattern('campaigns/:id/ledger'), async ({ params }) => campaignLedger(params[0])),
  route('GET', pattern('campaigns/:id/ledger/export'), async ({ params }) => ledgerCsv(params[0])),
  route('POST', pattern('campaigns/:id/ledger'), async ({ request, params, user }) => json(await addLedgerEntry(params[0], await parse(request, ledgerInput), user.id), 201), 'marketer'),
  route('DELETE', pattern(`campaigns/:id/ledger/${uuid}`), async ({ params, user }) => deleteLedgerEntry(params[0], params[1], user.id), 'marketer'),
  route('POST', pattern('campaigns/:id/kit'), async ({ request, params, user }) => json(await saveKit(params[0], await parse(request, z.object({
    name: z.string().trim().min(1, 'Name the kit.').max(120), description: z.string().trim().max(2000).optional(),
  })), user.id), 201), 'marketer'),
];
