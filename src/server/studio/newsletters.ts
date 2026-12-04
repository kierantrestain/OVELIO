// OVELIO 3.0 Newsletter Studio (workstream C): persistent newsletter drafts (migration 086).
//
// A draft holds every choice of the create flow so it can be left and resumed: design, campaign-specific subject,
// preview text, sender name and reply-to (never written back to the shared design), lists and schedule. Launch runs
// the review checks on the server, moves the draft to `launching` under a row lock (a second launch is refused, a
// retry with the same key returns the first result), snapshots the compiled HTML and subject, then creates or updates
// the newsletter in the engine (Listmonk; simulated by the developer preview) and starts or schedules it. Delivery
// itself still goes through the engine and the SMTP policy gateway, which re-check consent and suppression.
import type { Campaign, CampaignInput, Template } from '@/contracts';
import { renderMergeTags, unknownMergeTags } from '@/contracts/merge-tags';
import type {
  AudienceEstimate, NewsletterDraft, NewsletterDraftPatch, NewsletterLaunchResult, NewsletterReview, NewsletterStatus, NewsletterStep,
  RenderedPreview, ReviewCheck, TestSendResult,
} from '@/contracts/studio';
import { findTemplate } from '@/templates/email';
import { findPlaceholders } from '@/templates/placeholders';
import { AppError } from '../config';
import { db, transaction } from '../db';
import type { Sql } from '../db';
import { isDevPreviewMode } from '../dev-preview';
import { getContact } from '../directory';
import { audit } from '../events';
import { mergeValues, sendEmail } from '../mailer';
import { applyBrand, getBrand, workspaceProfile } from './brand';
import { compileMjml } from './compile';
import { resolveConditionalBlocks } from './conditions';
import { toListmonkHtml } from './convert';
import { createDesign, getDesign, linkDesign } from './designs';
import { studioMarker } from './sanitize';

type Row = {
  id: string; name: string; status: NewsletterStatus; step: NewsletterStep; design_id: string | null; design_name: string | null;
  subject: string; preheader: string; from_name: string; reply_to: string; list_ids: number[]; send_mode: 'schedule' | 'now';
  send_at: Date | null; timezone: string; engine_campaign_id: number | null; launch_key: string | null; approved_at: Date | null;
  approved_by_name: string | null; last_error: string; version: number; created_by_name: string | null; updated_by_name: string | null;
  created_at: Date; updated_at: Date; shared_with: number | string;
};

const select = `SELECT n.*, d.name AS design_name, a.name AS approved_by_name, c.name AS created_by_name, u.name AS updated_by_name,
  (SELECT count(*) FROM newsletter_drafts o WHERE o.design_id = n.design_id AND o.id <> n.id AND o.status IN ('draft', 'failed')) AS shared_with
  FROM newsletter_drafts n
  LEFT JOIN designs d ON d.id = n.design_id
  LEFT JOIN users a ON a.id = n.approved_by
  LEFT JOIN users c ON c.id = n.created_by
  LEFT JOIN users u ON u.id = n.updated_by`;

const iso = (value: Date | string | null) => value ? new Date(value).toISOString() : null;
const editable: NewsletterStatus[] = ['draft', 'failed'];

function toDraft(row: Row): NewsletterDraft {
  return {
    id: row.id, name: row.name, status: row.status, step: row.step, designId: row.design_id, designName: row.design_name,
    subject: row.subject, preheader: row.preheader, fromName: row.from_name, replyTo: row.reply_to, listIds: (row.list_ids ?? []).map(Number),
    sendMode: row.send_mode, sendAt: iso(row.send_at), timezone: row.timezone, engineCampaignId: row.engine_campaign_id,
    approvedAt: iso(row.approved_at), approvedBy: row.approved_by_name, lastError: row.last_error, version: Number(row.version),
    createdBy: row.created_by_name, updatedBy: row.updated_by_name, createdAt: iso(row.created_at)!, updatedAt: iso(row.updated_at)!,
    sharedWith: Number(row.shared_with ?? 0),
  };
}

async function row(id: string, client: Sql = db): Promise<Row> {
  const found = (await client.query<Row>(`${select} WHERE n.id = $1`, [id])).rows[0];
  if (!found) throw new AppError(404, 'That newsletter draft was not found.');
  return found;
}

export function validTimezone(zone: string) {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

// ── Engine: Listmonk in production, the preview's simulated engine otherwise ────────────────────────────────────

const passthroughName = 'OVELIO studio · full design';

type Engine = {
  templateId(): Promise<number>;
  create(input: CampaignInput): Promise<Campaign>;
  update(id: number, input: CampaignInput): Promise<Campaign>;
  get(id: number): Promise<Campaign>;
  start(id: number): Promise<void>;
  schedule(id: number, sendAt: string): Promise<void>;
};

async function previewCall<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const { handleDevPreviewConsole } = await import('../dev-preview');
  const response = await handleDevPreviewConsole(new Request('http://preview.local/api/console/' + path, {
    method, headers: body === undefined ? undefined : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  }), path.split('/'));
  if (!response.ok) throw new AppError(response.status, 'The simulated newsletter engine refused the request.');
  return response.status === 204 ? undefined as T : await response.json() as T;
}

const previewEngine: Engine = {
  async templateId() {
    const templates = await previewCall<Template[]>('templates');
    const found = templates.find(item => item.name === passthroughName && item.type === 'campaign');
    return (found ?? await previewCall<Template>('templates', 'POST', { name: passthroughName, type: 'campaign', body: '{{ template "content" . }}' })).id;
  },
  create: input => previewCall<Campaign>('campaigns', 'POST', input),
  update: (id, input) => previewCall<Campaign>(`campaigns/${id}`, 'PATCH', input),
  get: id => previewCall<Campaign>(`campaigns/${id}`),
  async start(id) { await previewCall(`campaigns/${id}/start`, 'POST', {}); },
  async schedule(id, sendAt) { await previewCall(`campaigns/${id}/schedule`, 'POST', { sendAt }); },
};

const liveEngine: Engine = {
  async templateId() {
    const { listmonk } = await import('../listmonk');
    const { mailContent } = await import('../delivery');
    const templates = await listmonk.templates({ type: 'campaign' });
    const found = templates.find(item => item.name === passthroughName);
    return (found ?? await listmonk.createTemplate({ name: passthroughName, type: 'campaign', body: mailContent('{{ template "content" . }}', true, true) })).id;
  },
  async create(input) {
    const [{ listmonk }, { approvedCampaign }] = await Promise.all([import('../listmonk'), import('../delivery')]);
    return listmonk.createCampaign(approvedCampaign(input));
  },
  async update(id, input) {
    const [{ listmonk }, { approvedCampaign }] = await Promise.all([import('../listmonk'), import('../delivery')]);
    return listmonk.updateCampaign(id, approvedCampaign(input));
  },
  async get(id) {
    const { listmonk } = await import('../listmonk');
    return listmonk.campaign(id);
  },
  async start(id) {
    const { changeCampaign } = await import('../delivery');
    await changeCampaign(id, 'start');
  },
  async schedule(id, sendAt) {
    const { changeCampaign } = await import('../delivery');
    await changeCampaign(id, 'schedule', sendAt);
  },
};

let engineOverride: Engine | null = null;
/** Tests replace the engine to simulate failures. */
export function setNewsletterEngine(engine: Engine | null) { engineOverride = engine; }
const engine = () => engineOverride ?? (isDevPreviewMode() ? previewEngine : liveEngine);

const engineStatus: Partial<Record<Campaign['status'], NewsletterStatus>> = {
  scheduled: 'scheduled', running: 'sending', paused: 'sending', finished: 'sent', cancelled: 'cancelled',
};

// ── Drafts ──────────────────────────────────────────────────────────────────────────────────────────────────────

export async function listDrafts(filter: { status?: string; q?: string } = {}): Promise<NewsletterDraft[]> {
  const values: unknown[] = [];
  let where = "n.status <> 'archived'";
  if (filter.status === 'all') where = 'TRUE';
  else if (filter.status) {
    values.push(filter.status);
    where = `n.status = $${values.length}`;
  }
  if (filter.q?.trim()) {
    values.push('%' + filter.q.trim().toLowerCase().replace(/[%_\\]/g, '\\$&') + '%');
    where += ` AND (lower(n.name) LIKE $${values.length} OR lower(n.subject) LIKE $${values.length})`;
  }
  return (await db.query<Row>(`${select} WHERE ${where} ORDER BY n.updated_at DESC LIMIT 200`, values)).rows.map(toDraft);
}

/** The draft, with its status refreshed from the newsletter engine once it has been launched. */
export async function getDraft(id: string): Promise<NewsletterDraft> {
  const found = await row(id);
  if (found.engine_campaign_id && ['scheduled', 'sending'].includes(found.status)) {
    try {
      const campaign = await engine().get(found.engine_campaign_id);
      const next = engineStatus[campaign.status];
      if (next && next !== found.status) {
        await db.query('UPDATE newsletter_drafts SET status = $2, version = version + 1, updated_at = now() WHERE id = $1', [id, next]);
        return toDraft(await row(id));
      }
    } catch {
      // The engine is unreachable: show the last known status.
    }
  }
  return toDraft(found);
}

export async function createDraft(input: { name?: string; templateKey?: string; designId?: string; brandId?: string }, userId: string): Promise<NewsletterDraft> {
  let designId: string | null = null;
  let subject = '';
  let preheader = '';
  let name = input.name?.trim() ?? '';
  if (input.templateKey) {
    const template = findTemplate(input.templateKey);
    if (!template) throw new AppError(404, 'That template was not found.');
    const brand = await getBrand(db, input.brandId);
    const design = await createDesign({
      kind: 'email', name: name || template.name, subject: applyBrand(template.subject, brand), preheader: applyBrand(template.preheader, brand),
      source: applyBrand(template.mjml, brand), templateKey: template.key, category: template.category, userId, brandId: input.brandId ?? null,
    });
    designId = design.id;
    subject = design.subject;
    preheader = design.preheader;
    name ||= template.name;
  } else if (input.designId) {
    const design = await getDesign(input.designId);
    if (design.kind !== 'email') throw new AppError(400, 'Choose a whole email design, not a saved block.');
    designId = design.id;
    subject = design.subject;
    preheader = design.preheader;
    name ||= design.name;
  }
  const created = (await db.query<{ id: string }>(
    `INSERT INTO newsletter_drafts (name, step, design_id, subject, preheader, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING id`,
    [name || 'Untitled newsletter', designId ? 'audience' : 'design', designId, subject, preheader, userId])).rows[0];
  await audit(userId, 'create', 'newsletter_draft', created.id, name || 'Untitled newsletter');
  return toDraft(await row(created.id));
}

const conflict = () => new AppError(409, 'This newsletter was changed in another tab or by a teammate. Reload to see the latest version before saving again.');

export async function patchDraft(id: string, patch: NewsletterDraftPatch, userId: string): Promise<NewsletterDraft> {
  return transaction(async client => {
    const current = (await client.query<Row>('SELECT * FROM newsletter_drafts WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!current) throw new AppError(404, 'That newsletter draft was not found.');
    if (!editable.includes(current.status)) throw new AppError(409, `This newsletter is ${current.status}, so it can no longer be edited. Duplicate it to make changes.`);
    if (Number(current.version) !== patch.version) throw conflict();
    if (patch.designId) {
      const design = (await client.query<{ kind: string }>('SELECT kind FROM designs WHERE id = $1', [patch.designId])).rows[0];
      if (design?.kind !== 'email') throw new AppError(400, 'Choose a whole email design.');
    }
    if (patch.timezone !== undefined && !validTimezone(patch.timezone)) throw new AppError(400, 'Choose a valid time zone.');
    const columns: [string, unknown][] = [];
    const set = (column: string, value: unknown) => { if (value !== undefined) columns.push([column, value]); };
    set('name', patch.name?.trim() || (patch.name !== undefined ? 'Untitled newsletter' : undefined));
    set('step', patch.step);
    set('design_id', patch.designId);
    set('subject', patch.subject);
    set('preheader', patch.preheader);
    set('from_name', patch.fromName?.replace(/[<>"\r\n]/g, '').trim());
    set('reply_to', patch.replyTo?.trim().toLowerCase());
    set('list_ids', patch.listIds ? [...new Set(patch.listIds)] : undefined);
    set('send_mode', patch.sendMode);
    set('send_at', patch.sendAt);
    set('timezone', patch.timezone);
    // A failed launch returns to draft as soon as anything is changed.
    const assignments = columns.map(([column], index) => `${column} = $${index + 3}`);
    await client.query(
      `UPDATE newsletter_drafts SET ${[...assignments, "status = 'draft'", 'version = version + 1', 'updated_by = $2', 'updated_at = now()'].join(', ')} WHERE id = $1`,
      [id, userId, ...columns.map(([, value]) => value)]);
    return toDraft(await row(id, client));
  });
}

export async function duplicateDraft(id: string, userId: string): Promise<NewsletterDraft> {
  const source = await row(id);
  const created = (await db.query<{ id: string }>(
    `INSERT INTO newsletter_drafts (name, step, design_id, subject, preheader, from_name, reply_to, list_ids, timezone, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10) RETURNING id`,
    [`${source.name} (copy)`.slice(0, 120), source.design_id ? 'audience' : 'design', source.design_id, source.subject, source.preheader,
      source.from_name, source.reply_to, source.list_ids, source.timezone, userId])).rows[0];
  await audit(userId, 'duplicate', 'newsletter_draft', created.id, `${source.name} → copy`);
  return toDraft(await row(created.id));
}

export async function setArchived(id: string, archived: boolean, userId: string): Promise<NewsletterDraft> {
  const current = await row(id);
  if (archived && ['launching', 'scheduled', 'sending'].includes(current.status)) {
    throw new AppError(409, `This newsletter is ${current.status}. Cancel it in the newsletter engine before archiving it.`);
  }
  const next: NewsletterStatus = archived ? 'archived'
    : current.approved_at ? (current.engine_campaign_id ? 'sent' : 'draft') : 'draft';
  await db.query('UPDATE newsletter_drafts SET status = $2, version = version + 1, updated_by = $3, updated_at = now() WHERE id = $1', [id, next, userId]);
  await audit(userId, archived ? 'archive' : 'unarchive', 'newsletter_draft', id, current.name);
  return toDraft(await row(id));
}

export async function deleteDraft(id: string, userId: string) {
  const current = await row(id);
  if (current.engine_campaign_id || current.approved_at) throw new AppError(409, 'This newsletter was launched, so it is kept for its history. Archive it instead.');
  await db.query('DELETE FROM newsletter_drafts WHERE id = $1', [id]);
  await audit(userId, 'delete', 'newsletter_draft', id, current.name);
}

// ── Rendering, review and test ─────────────────────────────────────────────────────────────────────────────────

/** Compiles the draft's design with the draft's own subject and preview text (the design's are left untouched). */
async function compiled(draft: NewsletterDraft) {
  if (!draft.designId) throw new AppError(409, 'Choose a design for this newsletter first.');
  const design = await getDesign(draft.designId);
  const result = await compileMjml(design.source, { preheader: draft.preheader, title: draft.subject });
  return { design, html: result.html, errors: result.errors };
}

export async function renderDraft(id: string, contactId: number | null): Promise<RenderedPreview> {
  const draft = await getDraft(id);
  const { html, design } = await compiled(draft);
  const contact = contactId ? await getContact(contactId) : null;
  const values = mergeValues(contact, contact?.email ?? 'sample@example.com', await workspaceProfile());
  return {
    subject: renderMergeTags(draft.subject, values, { html: false }),
    preheader: renderMergeTags(draft.preheader, values, { html: false }),
    html: renderMergeTags(resolveConditionalBlocks(html, contact), values),
    contact: contact ? { id: contact.id, name: contact.name, email: contact.email, consent: contact.consent, suppressed: contact.suppressed } : null,
    unknownTags: unknownMergeTags(design.source + draft.subject + draft.preheader),
  };
}

const placeholderHost = /^(?:https?:\/\/)?(?:[a-z0-9-]+\.)*(?:example\.(?:com|org|net)|[a-z0-9-]+\.example)(?:[/:?#]|$)/i;

/** Static link check: empty, "#", script and placeholder links fail; plain http warns. Reachability is a separate, explicit check. */
export function linkProblems(html: string) {
  const broken: string[] = [];
  const insecure: string[] = [];
  for (const match of html.matchAll(/<a\b[^>]*?\shref\s*=\s*"([^"]*)"/gi)) {
    const href = match[1].replace(/&amp;/g, '&').trim();
    if (href.includes('{{') || /^(mailto:|tel:)/i.test(href)) continue;
    if (!href || href === '#' || /^javascript:/i.test(href) || placeholderHost.test(href)) broken.push(href || '(empty)');
    else if (/^http:\/\//i.test(href)) insecure.push(href);
  }
  return { broken: [...new Set(broken)], insecure: [...new Set(insecure)] };
}

export function imagesWithoutAlt(html: string) {
  let count = 0;
  for (const match of html.matchAll(/<img\b[^>]*>/gi)) {
    const alt = /\salt\s*=\s*"([^"]*)"/i.exec(match[0])?.[1];
    const decorative = /\s(?:width|height)\s*=\s*"[0-4]"/i.test(match[0]);
    if (!decorative && (alt === undefined || !alt.trim() || /^describe this image$/i.test(alt.trim()))) count++;
  }
  return count;
}

const sampleCopy = /lorem ipsum|your headline here|write something your readers|describe this image|left column text|right column text|a short supporting line/i;
const bareTag = /\{\{\s*contact\.[a-z_]+\s*\}\}/i;

/** Who may receive a test: active members of this workspace. */
export async function authorisedTestAddresses(): Promise<string[]> {
  return (await db.query<{ email: string }>('SELECT email FROM users WHERE disabled_at IS NULL ORDER BY email')).rows.map(item => item.email.toLowerCase());
}

async function senderState() {
  const company = await workspaceProfile();
  if (isDevPreviewMode()) return { email: 'hello@ovelio.example', name: company.name || 'OVELIO', simulated: true, ready: true, detail: '' };
  const email = (process.env.SMTP_FROM_EMAIL ?? '').trim().toLowerCase();
  if (!email) return { email: '', name: company.name, simulated: false, ready: false, detail: 'No sender address is configured. Set SMTP_FROM_EMAIL and check Settings › Connections.' };
  const worker = await db.query("SELECT 1 FROM settings WHERE key = 'worker' AND (value->>'delivery')::boolean IS TRUE AND (value->>'at')::timestamptz > now() - interval '2 minutes'")
    .catch(() => ({ rows: [] as unknown[] }));
  return {
    email, name: company.name, simulated: false, ready: worker.rows.length > 0,
    detail: worker.rows.length ? '' : 'The delivery worker has not reported in the last two minutes. Check connection health in Settings › Connections.',
  };
}

export async function reviewDraft(draft: NewsletterDraft, estimate: (listIds: number[]) => Promise<AudienceEstimate>, now = Date.now()): Promise<NewsletterReview> {
  const checks: ReviewCheck[] = [];
  const add = (check: ReviewCheck) => checks.push(check);
  const company = await workspaceProfile();
  const sender = await senderState();

  // Content
  let html = '';
  if (!draft.designId) add({ id: 'design', group: 'Content', label: 'Design', status: 'fail', detail: 'Choose a design for this newsletter.', step: 'design' });
  else {
    try {
      const result = await compiled(draft);
      html = result.html;
      add(html.trim() && !result.errors.length
        ? { id: 'design', group: 'Content', label: 'Design', status: 'pass', detail: `“${result.design.name}” compiles without errors.`, step: 'design' }
        : { id: 'design', group: 'Content', label: 'Design', status: 'fail', detail: result.errors.length ? `${result.errors.length} MJML error(s): ${result.errors[0].message}` : 'The design is empty.', step: 'design' });
    } catch (error) {
      add({ id: 'design', group: 'Content', label: 'Design', status: 'fail', detail: (error as Error).message, step: 'design' });
    }
  }
  const unknown = unknownMergeTags(draft.subject + ' ' + draft.preheader + ' ' + html);
  if (!draft.subject.trim()) add({ id: 'subject', group: 'Content', label: 'Subject line', status: 'fail', detail: 'Add a subject line.', step: 'audience' });
  else if (unknown.length) add({ id: 'subject', group: 'Content', label: 'Merge tags', status: 'fail', detail: `Unknown merge tags: ${unknown.slice(0, 4).join(', ')}.`, step: 'audience' });
  else if (bareTag.test(draft.subject)) add({ id: 'subject', group: 'Content', label: 'Subject line', status: 'warn', detail: 'A merge tag in the subject has no fallback, e.g. {{contact.first_name | there}}; contacts without that field see a gap.', step: 'audience' });
  else add({ id: 'subject', group: 'Content', label: 'Subject line', status: 'pass', detail: `“${draft.subject}”`, step: 'audience' });
  add(draft.preheader.trim()
    ? { id: 'preheader', group: 'Content', label: 'Preview text', status: 'pass', detail: `“${draft.preheader}”`, step: 'audience' }
    : { id: 'preheader', group: 'Content', label: 'Preview text', status: 'warn', detail: 'No preview text: inboxes will show the first words of the email instead.', step: 'audience' });
  if (html) {
    const placeholders = findPlaceholders(html);
    const required = placeholders.filter(item => item.kind === 'required');
    const optional = placeholders.filter(item => item.kind === 'optional');
    add(required.length
      ? { id: 'placeholders', group: 'Content', label: 'Template placeholders', status: 'fail', detail: `${required.length} required placeholder(s) still need real content or removal: ${required.slice(0, 3).map(item => `“${item.hint || item.excerpt}”`).join(', ')}.`, step: 'design' }
      : optional.length
        ? { id: 'placeholders', group: 'Content', label: 'Template placeholders', status: 'warn', detail: `${optional.length} optional placeholder(s) remain. Keep them only if the content is true for your business.`, step: 'design' }
        : { id: 'placeholders', group: 'Content', label: 'Template placeholders', status: 'pass', detail: 'No template placeholders remain.', step: 'design' });
    const sample = sampleCopy.exec(html.replace(/<[^>]+>/g, ' '));
    add(sample
      ? { id: 'sample', group: 'Content', label: 'Sample content', status: 'fail', detail: `The email still contains starter text (“${sample[0]}”). Replace it before sending.`, step: 'design' }
      : { id: 'sample', group: 'Content', label: 'Sample content', status: 'pass', detail: 'No starter text found.', step: 'design' });
    const links = linkProblems(html);
    add(links.broken.length
      ? { id: 'links', group: 'Content', label: 'Links', status: 'fail', detail: `${links.broken.length} link(s) go nowhere or to a placeholder address: ${links.broken.slice(0, 3).join(', ')}.`, step: 'design' }
      : links.insecure.length
        ? { id: 'links', group: 'Content', label: 'Links', status: 'warn', detail: `${links.insecure.length} link(s) use http instead of https.`, step: 'design' }
        : { id: 'links', group: 'Content', label: 'Links', status: 'pass', detail: 'Every link has a real destination. Use “Check links” to test that they load.', step: 'design' });
    const missingAlt = imagesWithoutAlt(html);
    add(missingAlt
      ? { id: 'alt', group: 'Content', label: 'Image descriptions', status: 'warn', detail: `${missingAlt} image(s) have no alt text; people using screen readers or with images off will miss them.`, step: 'design' }
      : { id: 'alt', group: 'Content', label: 'Image descriptions', status: 'pass', detail: 'Every image has alt text.', step: 'design' });
    // Compliance
    const unsubscribe = /\{\{\s*unsubscribe_url\s*\}\}|\{\{\s*UnsubscribeURL\s*\}\}/.test(html);
    add(unsubscribe
      ? { id: 'unsubscribe', group: 'Compliance', label: 'Unsubscribe link', status: 'pass', detail: 'The email has an unsubscribe link.', step: 'design' }
      : { id: 'unsubscribe', group: 'Compliance', label: 'Unsubscribe link', status: 'fail', detail: 'Add an unsubscribe link (the brand footer block includes one).', step: 'design' });
    const address = (company.postalAddress ?? '').trim();
    const footer = /\{\{\s*workspace\.address\s*\}\}/.test(html) || (address && html.includes(address));
    add(!address
      ? { id: 'footer', group: 'Compliance', label: 'Postal address', status: 'fail', detail: 'Add your postal address in Settings › Company; marketing email must show it.', step: 'review' }
      : footer
        ? { id: 'footer', group: 'Compliance', label: 'Legal footer', status: 'pass', detail: 'The footer shows your postal address.', step: 'design' }
        : { id: 'footer', group: 'Compliance', label: 'Legal footer', status: 'fail', detail: 'Add a footer with your postal address ({{workspace.address}}); the brand footer block includes it.', step: 'design' });
  }

  // Sender
  add(sender.ready
    ? { id: 'sender', group: 'Sender', label: 'Sender', status: sender.simulated ? 'warn' : 'pass', detail: sender.simulated ? 'Developer preview: the newsletter engine is simulated and nothing is delivered.' : `Sends from ${draft.fromName || sender.name} <${sender.email}>.`, step: 'audience' }
    : { id: 'sender', group: 'Sender', label: 'Sender', status: 'fail', detail: sender.detail, step: 'audience' });
  if (draft.replyTo && !/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(draft.replyTo)) {
    add({ id: 'reply-to', group: 'Sender', label: 'Reply-to', status: 'fail', detail: `“${draft.replyTo}” is not a valid email address.`, step: 'audience' });
  }

  // Audience
  if (!draft.listIds.length) add({ id: 'audience', group: 'Audience', label: 'Recipients', status: 'fail', detail: 'Choose at least one mailing list or segment.', step: 'audience' });
  else {
    try {
      const result = await estimate(draft.listIds);
      const eligible = result.eligible ?? 0;
      add(eligible > 0
        ? { id: 'audience', group: 'Audience', label: 'Recipients', status: 'pass', detail: `${eligible.toLocaleString('en-GB')} eligible recipient(s); ${(result.excluded ?? 0).toLocaleString('en-GB')} left out for missing consent or suppression.${result.sampled ? ' ' + result.note : ''}`, step: 'audience' }
        : { id: 'audience', group: 'Audience', label: 'Recipients', status: 'fail', detail: 'Nobody on the chosen lists has recorded consent and is not suppressed.', step: 'audience' });
    } catch (error) {
      add({ id: 'audience', group: 'Audience', label: 'Recipients', status: 'fail', detail: `The recipients could not be counted: ${(error as Error).message.slice(0, 140)}`, step: 'audience' });
    }
  }

  // Schedule
  if (!validTimezone(draft.timezone)) add({ id: 'schedule', group: 'Schedule', label: 'Time zone', status: 'fail', detail: `“${draft.timezone}” is not a time zone.`, step: 'send' });
  else if (draft.sendMode === 'now') add({ id: 'schedule', group: 'Schedule', label: 'Schedule', status: 'pass', detail: 'Sends as soon as you launch it.', step: 'send' });
  else if (!draft.sendAt) add({ id: 'schedule', group: 'Schedule', label: 'Schedule', status: 'fail', detail: 'Choose a send date and time.', step: 'send' });
  else if (new Date(draft.sendAt).getTime() < now + 2 * 60_000) add({ id: 'schedule', group: 'Schedule', label: 'Schedule', status: 'fail', detail: 'The send time is in the past or less than two minutes away.', step: 'send' });
  else {
    const when = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: draft.timezone }).format(new Date(draft.sendAt));
    add({ id: 'schedule', group: 'Schedule', label: 'Schedule', status: 'pass', detail: `${when} (${draft.timezone}).`, step: 'send' });
  }

  return {
    checks, blocking: checks.filter(item => item.status === 'fail').length, warnings: checks.filter(item => item.status === 'warn').length,
    sender: { email: sender.email, name: draft.fromName || sender.name, simulated: sender.simulated },
  };
}

export async function testDraft(id: string, to: string[], userId: string): Promise<TestSendResult[]> {
  const draft = await getDraft(id);
  const { html } = await compiled(draft);
  if (!draft.subject.trim()) throw new AppError(400, 'Add a subject line before sending a test.');
  const allowed = new Set(await authorisedTestAddresses());
  const results: TestSendResult[] = [];
  for (const address of [...new Set(to.map(item => item.trim().toLowerCase()))]) {
    if (!allowed.has(address)) {
      results.push({ to: address, messageId: null, status: 'blocked', reason: 'Tests go only to members of this workspace. Add the person in Settings › Team first.' });
      continue;
    }
    try {
      const sent = await sendEmail({
        to: address, subject: `[Test] ${draft.subject}`, html, category: 'test', source: 'studio:newsletter-test', designId: draft.designId,
        fromName: draft.fromName || undefined, replyTo: draft.replyTo || undefined, createdBy: userId,
      });
      results.push({ to: address, messageId: sent.messageId, status: sent.status, reason: sent.reason });
    } catch (error) {
      results.push({ to: address, messageId: null, status: 'error', reason: error instanceof AppError ? error.message : 'The test could not be sent.' });
    }
  }
  return results;
}

// ── Launch ─────────────────────────────────────────────────────────────────────────────────────────────────────

export async function launchDraft(
  id: string, input: { version: number; idempotencyKey: string }, userId: string, estimate: (listIds: number[]) => Promise<AudienceEstimate>,
): Promise<NewsletterLaunchResult> {
  const before = await row(id);
  if (before.launch_key === input.idempotencyKey && before.status !== 'failed') return { draft: toDraft(before), campaignId: before.engine_campaign_id, duplicate: true };
  if (!editable.includes(before.status)) throw new AppError(409, `This newsletter is already ${before.status}. It cannot be launched twice; duplicate it to send again.`);
  if (Number(before.version) !== input.version) throw conflict();
  const draft = toDraft(before);
  const review = await reviewDraft(draft, estimate);
  if (review.blocking) {
    throw new AppError(422, `Fix ${review.blocking} check(s) before launching: ${review.checks.filter(item => item.status === 'fail').map(item => item.label).join(', ')}.`);
  }
  const { html } = await compiled(draft);

  // Claim the launch: only one request moves the draft out of draft/failed, and the content is frozen here.
  const claimed = await transaction(async client => {
    const current = (await client.query<Row>('SELECT * FROM newsletter_drafts WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!current) throw new AppError(404, 'That newsletter draft was not found.');
    if (current.launch_key === input.idempotencyKey && current.status !== 'failed') return null;
    if (!editable.includes(current.status)) throw new AppError(409, `This newsletter is already ${current.status}. It cannot be launched twice.`);
    if (Number(current.version) !== input.version) throw conflict();
    await client.query(
      `UPDATE newsletter_drafts SET status = 'launching', launch_key = $2, approved_subject = $3, approved_preheader = $4, approved_html = $5,
         approved_at = now(), approved_by = $6, last_error = '', version = version + 1, updated_by = $6, updated_at = now() WHERE id = $1`,
      [id, input.idempotencyKey, draft.subject, draft.preheader, html, userId]);
    await audit(userId, 'launch', 'newsletter_draft', id, `${draft.name}: ${draft.sendMode === 'now' ? 'send now' : `scheduled ${draft.sendAt}`}`, client);
    return current;
  });
  if (!claimed) {
    const current = await row(id);
    return { draft: toDraft(current), campaignId: current.engine_campaign_id, duplicate: true };
  }

  let campaignId = claimed.engine_campaign_id;
  try {
    const company = await workspaceProfile();
    const workspace = { name: company.name, address: company.postalAddress ?? '', website: company.website ?? '' };
    const body = toListmonkHtml(html, workspace).html.replace(/<body([^>]*)>/i, `<body$1>${studioMarker}`);
    const subject = toListmonkHtml(draft.subject, workspace).html;
    const sender = await senderState();
    const target = engine();
    const payload: CampaignInput = {
      name: draft.name, subject, body, listIds: draft.listIds, contentType: 'html', templateId: await target.templateId(), tags: ['studio', 'newsletter-draft'],
      ...(sender.email && !sender.simulated ? { fromEmail: draft.fromName ? `${draft.fromName} <${sender.email}>` : sender.email } : {}),
      ...(draft.replyTo ? { replyTo: draft.replyTo } : {}),
    };
    if (campaignId) await target.update(campaignId, payload);
    else {
      const created = await target.create(payload);
      campaignId = created.id;
      await db.query('UPDATE newsletter_drafts SET engine_campaign_id = $2 WHERE id = $1', [id, campaignId]);
      if (draft.designId) await linkDesign(draft.designId, { engine: 'listmonk_campaign', engineId: String(campaignId), label: draft.name }).catch(() => undefined);
    }
    if (draft.sendMode === 'now') await target.start(campaignId);
    else await target.schedule(campaignId, new Date(draft.sendAt!).toISOString());
    await db.query('UPDATE newsletter_drafts SET status = $2, version = version + 1, updated_at = now() WHERE id = $1', [id, draft.sendMode === 'now' ? 'sending' : 'scheduled']);
  } catch (error) {
    const reason = (error as Error).message.slice(0, 500) || 'The newsletter engine did not accept the newsletter.';
    await db.query(`UPDATE newsletter_drafts SET status = 'failed', last_error = $2, version = version + 1, updated_at = now() WHERE id = $1`, [id, reason]);
    await audit(userId, 'launch_failed', 'newsletter_draft', id, reason);
    throw new AppError(error instanceof AppError && error.status < 500 ? error.status : 502, `The newsletter was not launched: ${reason} Nothing was sent; fix the problem and launch again.`);
  }
  return { draft: toDraft(await row(id)), campaignId, duplicate: false };
}
