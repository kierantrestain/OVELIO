// OVELIO 3.0 starter campaign kits (workstream E): the plan a kit makes and the drafts it creates. Applying a kit makes
// a draft campaign (with its UTM slug), a thank-you page, a draft form that records consent and tags the contact, the
// landing page bound to that form, email designs, an unpublished workflow that connects them and a tracked link.
// Every piece goes through its own lane's create function, so validation, audit and consent handling are unchanged.
// A failure removes everything this attempt created; a retry with the same idempotency key returns the first result.
import type { User } from '@/contracts';
import type { FlowEdge, FlowGraph, FlowNode, FlowTrigger } from '@/contracts/journeys';
import { nodeSpec } from '@/contracts/journeys';
import { findTemplate } from '@/templates/email';
import { findStarterKit, kitTypes, starterKits } from '@/templates/kits';
import type { StarterKit } from '@/templates/kits';
import { AppError } from '../config';
import { db } from '../db';
import { audit } from '../events';
import { addTrackedLink, createCampaign, deleteCampaign } from '../journeys/campaigns';
import { createFlow, deleteFlow } from '../journeys/flows';
import { publicOrigin } from '../sites/data';
import { createForm, deleteForm } from '../sites/forms';
import { createPage, deletePage, getPage } from '../sites/pages';
import { catalogTemplate } from '../sites/templates';
import { applyBrand, getBrand } from '../studio/brand';
import { createDesign } from '../studio/designs';

export type KitStepType = 'campaign' | 'thank_you' | 'form' | 'page' | 'design' | 'flow' | 'link';
/** `defaultName` is what the draft is called unless renamed; `{campaign}` stands for the campaign name. */
export type KitPlanStep = { step: string; type: KitStepType; label: string; detail: string; defaultName: string; template?: string; optional: boolean };
export type StarterKitSummary = Pick<StarterKit, 'key' | 'name' | 'type' | 'industry' | 'description' | 'objective' | 'channels'> & { typeLabel: string; steps: number };
export type KitPlan = { kit: StarterKitSummary; campaignName: string; steps: KitPlanStep[] };
export type KitApplyInput = { campaignName: string; idempotencyKey: string; startsOn?: string | null; names?: Record<string, string>; skip?: string[] };
export type KitCreated = { step: string; type: KitStepType; id: string; label: string; href: string };
export type KitApplyResult = { runId: string; kitKey: string; campaignId: string; created: KitCreated[]; replayed: boolean };
/** Test seam: fail after the named step, to prove a partial attempt is rolled back. */
export type KitApplyOptions = { failAfter?: string };

const typeLabels = new Map<string, string>(kitTypes.map(item => [item.key, item.label]));

export function kitSummary(kit: StarterKit): StarterKitSummary {
  return {
    key: kit.key, name: kit.name, type: kit.type, industry: kit.industry, description: kit.description, objective: kit.objective, channels: kit.channels,
    typeLabel: typeLabels.get(kit.type) ?? kit.type, steps: planSteps(kit).length,
  };
}

export function listStarterKits(): StarterKitSummary[] {
  return starterKits.map(kitSummary);
}

function requireKit(key: string): StarterKit {
  const kit = findStarterKit(key);
  if (!kit) throw new AppError(404, 'That campaign kit was not found.');
  return kit;
}

function planSteps(kit: StarterKit): KitPlanStep[] {
  const steps: KitPlanStep[] = [{ step: 'campaign', type: 'campaign', label: kit.name, detail: `Draft campaign: ${kit.objective.toLowerCase()}. Gets its own UTM slug.`, defaultName: '{campaign}', optional: false }];
  const page = kit.page ? catalogTemplate(kit.page) : null;
  if (kit.thankYou) steps.push({ step: 'thank-you', type: 'thank_you', label: 'Thank-you page', detail: 'Draft page people see after they submit the form.', defaultName: '{campaign}: thank you', template: kit.thankYou, optional: true });
  if (page?.hasForm) steps.push({ step: 'form', type: 'form', label: page.form?.name ?? 'Form', detail: `Draft form with ${page.form?.fields.length ?? 0} fields and a consent statement; tags each contact “${kit.tag}”.`, defaultName: '{campaign}: form', optional: false });
  if (page) steps.push({ step: 'page', type: 'page', label: page.name.replace(/ ·.*$/, ''), detail: 'Draft landing page. Fill its highlighted placeholders before publishing.', defaultName: '{campaign}', template: page.key, optional: false });
  kit.emails.forEach((email, index) => {
    const template = findTemplate(email.templateKey);
    steps.push({ step: `email-${index + 1}`, type: 'design', label: email.purpose, detail: `Email design from “${template?.name ?? email.templateKey}”${email.delayDays ? `, sent ${email.delayDays} day${email.delayDays === 1 ? '' : 's'} after the previous step` : ''}.`, defaultName: `{campaign}: ${email.purpose}`, template: email.templateKey, optional: true });
  });
  const trigger = kit.trigger.type === 'form.submitted' ? 'the form is submitted' : kit.trigger.type === 'appointment.booked' ? 'an appointment is booked' : `a contact is tagged “${kit.trigger.tag}”`;
  steps.push({ step: 'workflow', type: 'flow', label: 'Workflow', detail: `Unpublished workflow: when ${trigger}, tag the contact and send the emails${kit.followUpTask ? ', then create a follow-up task for the owner' : ''}. Consent and suppression are checked before each send.`, defaultName: '{campaign} workflow', optional: true });
  if (page) steps.push({ step: 'link', type: 'link', label: 'Tracked link', detail: 'Landing page address with the campaign’s UTM parameters.', defaultName: 'Landing page', optional: true });
  return steps;
}

export function kitPlan(key: string): KitPlan {
  const kit = requireKit(key);
  return { kit: kitSummary(kit), campaignName: kit.name, steps: planSteps(kit) };
}

const node = (id: string, type: FlowNode['type'], y: number, config: Record<string, unknown> = {}): FlowNode => ({ id, type, position: { x: 240, y }, config: { ...nodeSpec(type).defaults(), ...config } });

/** The kit's workflow: start → tag → (wait → send email)… → follow-up task. */
export function kitGraph(kit: StarterKit, designs: { id: string; name: string; delayDays: number }[]): FlowGraph {
  const nodes: FlowNode[] = [node('start', 'start', 0), node('tag', 'add_tag', 120, { tags: [kit.tag] })];
  designs.forEach((design, index) => {
    if (design.delayDays > 0) nodes.push(node(`wait-${index + 1}`, 'wait', 0, { mode: 'duration', amount: design.delayDays, unit: 'days' }));
    nodes.push(node(`email-${index + 1}`, 'send_email', 0, { designId: design.id, designName: design.name }));
  });
  if (kit.followUpTask) nodes.push(node('task', 'create_task', 0, { title: 'Follow up with {{contact.full_name}}', dueInDays: 1 }));
  nodes.forEach((item, index) => { item.position = { x: 240, y: index * 120 }; });
  const edges: FlowEdge[] = nodes.slice(1).map((item, index) => ({ id: `e-${index}`, source: nodes[index].id, target: item.id, sourceHandle: 'next' }));
  return { nodes, edges };
}

export function kitTriggers(kit: StarterKit, form?: { id: string; name: string }): FlowTrigger[] {
  if (kit.trigger.type === 'form.submitted') return form ? [{ id: 'trigger-1', type: 'form.submitted', filters: { formId: form.id, formName: form.name } }] : [];
  if (kit.trigger.type === 'contact.tagged') return [{ id: 'trigger-1', type: 'contact.tagged', filters: { tag: kit.trigger.tag } }];
  return [{ id: 'trigger-1', type: 'appointment.booked', filters: {} }];
}

type RunRow = { id: string; kit_key: string; status: 'running' | 'completed' | 'rolled_back'; result: KitApplyResult | Record<string, never> };

/** Claims the idempotency key: a new run, a finished one to replay, or a rolled-back one to try again. */
async function claimRun(key: string, kitKey: string, userId: string): Promise<{ id: string; replay?: KitApplyResult }> {
  const inserted = await db.query<{ id: string }>(
    `INSERT INTO starter_kit_runs (idempotency_key, kit_key, created_by) VALUES ($1, $2, $3) ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`, [key, kitKey, userId]);
  if (inserted.rows[0]) return { id: inserted.rows[0].id };
  const existing = (await db.query<RunRow>('SELECT id, kit_key, status, result FROM starter_kit_runs WHERE idempotency_key = $1', [key])).rows[0];
  if (!existing || existing.kit_key !== kitKey) throw new AppError(409, 'That request key was used for a different kit. Reload and try again.');
  if (existing.status === 'completed') return { id: existing.id, replay: { ...(existing.result as KitApplyResult), replayed: true } };
  const reclaimed = await db.query(`UPDATE starter_kit_runs SET status = 'running', error = '', updated_at = now() WHERE id = $1 AND status = 'rolled_back' RETURNING id`, [existing.id]);
  if (!reclaimed.rows.length) throw new AppError(409, 'This kit is already being created. Wait a moment, then reload.');
  return { id: existing.id };
}

/** Creates the kit's drafts. Marketers and admins only; nothing is published or sent. */
export async function applyStarterKit(key: string, input: KitApplyInput, user: User, options: KitApplyOptions = {}): Promise<KitApplyResult> {
  if (user.role === 'analyst') throw new AppError(403, 'Analysts can view kits but not create campaigns from them.');
  const kit = requireKit(key);
  const campaignName = input.campaignName.trim();
  if (!campaignName) throw new AppError(400, 'Name the campaign.');
  const skip = new Set(input.skip ?? []);
  const steps = planSteps(kit);
  for (const step of skip) {
    const planned = steps.find(item => item.step === step);
    if (planned && !planned.optional) throw new AppError(400, `“${planned.label}” is needed by the rest of the kit and cannot be skipped.`);
  }
  const want = (step: string) => steps.some(item => item.step === step) && !skip.has(step);
  const name = (step: string) => (input.names?.[step]?.trim() || (steps.find(item => item.step === step)?.defaultName ?? step).replace('{campaign}', campaignName)).slice(0, 120);

  const run = await claimRun(input.idempotencyKey, kit.key, user.id);
  if (run.replay) return run.replay;

  const created: KitCreated[] = [];
  const checkpoint = (step: string) => { if (options.failAfter === step) throw new Error(`Injected failure after ${step}.`); };
  try {
    const campaign = await createCampaign({
      name: campaignName, objective: kit.objective, description: kit.description, channels: kit.channels, utmSource: 'ovelio', utmMedium: 'email', startsOn: input.startsOn ?? null,
    }, user.id);
    created.push({ step: 'campaign', type: 'campaign', id: campaign.id, label: campaign.name, href: `/marketing/campaigns/${campaign.id}` });
    checkpoint('campaign');
    const linkAsset = (type: string, id: string, label: string) =>
      db.query(`INSERT INTO campaign_assets (campaign_id, asset_type, asset_id, label) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`, [campaign.id, type, id, label]);

    let thankYouId: string | null = null;
    if (kit.thankYou && want('thank-you')) {
      const label = name('thank-you');
      const page = await createPage({ name: label, templateKey: kit.thankYou }, user);
      thankYouId = page.id;
      created.push({ step: 'thank-you', type: 'thank_you', id: page.id, label, href: `/studio/page/${page.id}` });
      await linkAsset('page', page.id, label);
      checkpoint('thank-you');
    }

    const pageTemplate = kit.page ? catalogTemplate(kit.page) : null;
    if (kit.page && !pageTemplate) throw new AppError(500, `The kit’s page template ${kit.page} is missing.`);
    let form: { id: string; name: string } | undefined;
    if (pageTemplate?.hasForm && pageTemplate.form) {
      const label = name('form');
      const settings = pageTemplate.form.settings;
      const made = await createForm({
        name: label, status: 'draft', fields: pageTemplate.form.fields,
        settings: { ...settings, tags: [...new Set([...(settings.tags ?? []), kit.tag])], ...(thankYouId ? { afterSubmit: 'page' as const, thankYouPageId: thankYouId } : {}) },
      }, user);
      form = { id: made.id, name: label };
      created.push({ step: 'form', type: 'form', id: made.id, label, href: `/sites/forms/${made.id}` });
      await linkAsset('form', made.id, label);
      checkpoint('form');
    }

    let pageId: string | null = null;
    if (pageTemplate) {
      const label = name('page');
      const page = await createPage({ name: label, templateKey: pageTemplate.key, formId: form?.id ?? null, createForm: false }, user);
      pageId = page.id;
      created.push({ step: 'page', type: 'page', id: page.id, label, href: `/studio/page/${page.id}` });
      await linkAsset('page', page.id, label);
      checkpoint('page');
    }

    const brand = await getBrand(db);
    const designs: { id: string; name: string; delayDays: number }[] = [];
    let carriedDelay = 0;
    for (const [index, email] of kit.emails.entries()) {
      const step = `email-${index + 1}`;
      if (!want(step)) { carriedDelay += email.delayDays; continue; }
      const template = findTemplate(email.templateKey);
      if (!template) throw new AppError(500, `The kit’s email template ${email.templateKey} is missing.`);
      const label = name(step);
      const design = await createDesign({
        kind: 'email', name: label, subject: applyBrand(template.subject, brand), preheader: applyBrand(template.preheader, brand),
        source: applyBrand(template.mjml, brand), templateKey: template.key, category: template.category, userId: user.id,
      });
      designs.push({ id: design.id, name: label, delayDays: email.delayDays + carriedDelay });
      carriedDelay = 0;
      created.push({ step, type: 'design', id: design.id, label, href: `/studio/email/${design.id}` });
      await linkAsset('design', design.id, label);
      checkpoint(step);
    }

    if (want('workflow')) {
      const label = name('workflow');
      const flow = await createFlow({
        name: label, description: `From the “${kit.name}” starter kit.`, campaignId: campaign.id, triggers: kitTriggers(kit, form), reentry: 'once', graph: kitGraph(kit, designs),
      }, user.id);
      created.push({ step: 'workflow', type: 'flow', id: flow.id, label, href: `/automations/flows/${flow.id}` });
      checkpoint('workflow');
    }

    if (pageId && want('link')) {
      const url = (await getPage(pageId)).url;
      const destination = /^https?:/.test(url) ? url : `${publicOrigin()}${url}`;
      await addTrackedLink(campaign.id, { name: name('link'), destination, source: 'ovelio', medium: 'email' }, user.id);
      created.push({ step: 'link', type: 'link', id: pageId, label: name('link'), href: `/marketing/campaigns/${campaign.id}` });
      checkpoint('link');
    }

    const result: KitApplyResult = { runId: run.id, kitKey: kit.key, campaignId: campaign.id, created, replayed: false };
    await db.query(`UPDATE starter_kit_runs SET status = 'completed', campaign_id = $2, result = $3, updated_at = now() WHERE id = $1`, [run.id, campaign.id, JSON.stringify(result)]);
    await audit(user.id, 'create_from_starter_kit', 'campaign', campaign.id, `${campaignName} from starter kit “${kit.name}”: ${created.length} drafts`);
    return result;
  } catch (error) {
    const leftovers = await rollback(created, user);
    const message = error instanceof Error ? error.message : String(error);
    await db.query(`UPDATE starter_kit_runs SET status = 'rolled_back', error = $2, updated_at = now() WHERE id = $1`, [run.id, `${message}${leftovers.length ? ` (not removed: ${leftovers.join(', ')})` : ''}`.slice(0, 2000)]);
    await audit(user.id, 'rollback', 'starter_kit_run', run.id, `${kit.name}: ${created.length} drafts removed after “${message}”`);
    const note = leftovers.length ? ` Some drafts could not be removed: ${leftovers.join(', ')}.` : ' Nothing was kept.';
    if (error instanceof AppError) throw new AppError(error.status, `${error.message}${note}`);
    throw new AppError(500, `The kit could not be created.${note} Try again.`);
  }
}

/** Removes what an attempt created, newest first. Returns labels it could not remove. */
async function rollback(created: KitCreated[], user: User): Promise<string[]> {
  const left: string[] = [];
  for (const item of [...created].reverse()) {
    try {
      if (item.type === 'flow') await deleteFlow(item.id, user.id);
      else if (item.type === 'design') await db.query('DELETE FROM designs WHERE id = $1', [item.id]);
      else if (item.type === 'page' || item.type === 'thank_you') await deletePage(item.id, user);
      else if (item.type === 'form') await deleteForm(item.id, user);
      else if (item.type === 'campaign') await deleteCampaign(item.id, user.id);
    } catch {
      left.push(item.label);
    }
  }
  return left;
}
