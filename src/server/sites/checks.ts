// O3D publishing checks (Landing Page Studio 2.0). Every publish runs these on the server; `fail` blocks publishing,
// `warn` is shown in the publish wizard but does not block. The same list is served to the wizard before publishing,
// so what the user sees is exactly what the server enforces.
import type { PublishCheck, PublishCheckResult } from '@/contracts/sites';
import { describePlaceholders, findPlaceholders } from '@/templates/placeholders';
import { db } from '../db';
import type { Sql } from '../db';
import type { DomainRow, FormRow, PageRow, VariantRow } from './data';
import { formSettings, pageUrl } from './data';
import { boundFormIds, sanitizePageHtml, unboundFormBlocks } from './sanitize';
import { assertBookingLinksLive } from './booking-links';

type DesignSource = { id: string; name: string; source: string; html: string };

const slugPattern = /^[a-z0-9]([a-z0-9-]{0,78}[a-z0-9])?$/;
const decode = (value: string) => value.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const textOf = (html: string) => decode(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
/** Alt text the block library ships with; publishing with it would describe nothing. */
const placeholderAlt = /^(describe this image( for screen readers)?|image|photo|picture|alt text)$/i;

function attr(tag: string, name: string): string | null {
  const match = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return match ? decode(match[2] ?? match[3] ?? '') : null;
}

/** Link problems in page HTML: buttons that go nowhere, unsafe schemes, and in-page anchors with no target. */
export function linkIssues(html: string) {
  const ids = new Set([...html.matchAll(/\sid\s*=\s*"([^"]+)"/g)].map(match => match[1]));
  const broken: string[] = [];
  const unsafe: string[] = [];
  const quiet: string[] = [];
  const anchors: string[] = [];
  for (const match of html.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)) {
    const tag = match[0].slice(0, match[0].indexOf('>') + 1);
    if (attr(tag, 'data-ovelio-booking') !== null) continue;
    const label = textOf(match[1]).slice(0, 40) || 'a link';
    const href = (attr(tag, 'href') ?? '').trim();
    const isButton = /\bovp-btn\b/.test(attr(tag, 'class') ?? '');
    if (/^\s*(javascript|data|vbscript):/i.test(href)) unsafe.push(label);
    else if (!href || href === '#') (isButton ? broken : quiet).push(label);
    else if (href.startsWith('#') && href !== '#ovelio-next-step' && !ids.has(href.slice(1))) anchors.push(`${label} → ${href}`);
  }
  return { broken, unsafe, quiet, anchors };
}

/** Images without a meaningful description. Decorative images may use alt="" and are reported as a warning. */
export function imageIssues(html: string) {
  const missing: string[] = [];
  const decorative: string[] = [];
  for (const match of html.matchAll(/<img\b[^>]*>/gi)) {
    const alt = attr(match[0], 'alt');
    const src = (attr(match[0], 'src') ?? '').slice(0, 60) || 'an image without a source';
    if (alt === null || placeholderAlt.test(alt.trim())) missing.push(src);
    else if (!alt.trim()) decorative.push(src);
  }
  const emptySources = [...html.matchAll(/<img\b[^>]*>/gi)].filter(match => !(attr(match[0], 'src') ?? '').trim()).length;
  return { missing, decorative, emptySources };
}

const list = (items: string[], max = 4) => items.slice(0, max).map(item => `“${item}”`).join(', ') + (items.length > max ? ` and ${items.length - max} more` : '');

/** Content checks for one design (the control or a variant). */
async function contentChecks(design: DesignSource, label: string, client: Sql): Promise<PublishCheck[]> {
  const raw = design.source || design.html;
  const html = sanitizePageHtml(raw);
  const checks: PublishCheck[] = [];
  const prefix = label ? `${label}: ` : '';
  const id = (key: string) => label ? `${key}:${label}` : key;

  const hasContent = Boolean(textOf(html)) || /<(img|svg|iframe)/i.test(html);
  checks.push(hasContent
    ? { id: id('content'), group: 'Content', status: 'pass', label: `${prefix}Page has content` }
    : { id: id('content'), group: 'Content', status: 'fail', label: `${prefix}Page is empty`, message: 'Add some content to the page before publishing it.' });

  const required = findPlaceholders(html).filter(hit => hit.kind === 'required');
  const optional = findPlaceholders(html).filter(hit => hit.kind === 'optional');
  if (required.length) checks.push({ id: id('placeholders'), group: 'Content', status: 'fail', label: `${prefix}Template placeholders need real content`, message: describePlaceholders(required) + ' Replace each with your own content or delete it.' });
  else checks.push({ id: id('placeholders'), group: 'Content', status: 'pass', label: `${prefix}No required placeholders left` });
  if (optional.length) checks.push({ id: id('placeholders-optional'), group: 'Content', status: 'warn', label: `${prefix}${optional.length} optional suggestion${optional.length === 1 ? '' : 's'} still in the page`, message: `Review ${list(optional.map(hit => hit.hint || hit.excerpt || 'suggestion'))} and keep, edit or delete ${optional.length === 1 ? 'it' : 'them'}.` });

  const links = linkIssues(html);
  if (links.unsafe.length) checks.push({ id: id('links-unsafe'), group: 'Links', status: 'fail', label: `${prefix}Unsafe link`, message: `${list(links.unsafe)} use a script or data address. Link to a web page, email address or phone number instead.` });
  if (links.broken.length) checks.push({ id: id('links-buttons'), group: 'Links', status: 'fail', label: `${prefix}Buttons that go nowhere`, message: `${list(links.broken)} ${links.broken.length === 1 ? 'has' : 'have'} no destination. Select ${links.broken.length === 1 ? 'it' : 'each one'} and set a link, or delete ${links.broken.length === 1 ? 'it' : 'them'}.` });
  else if (!links.unsafe.length) checks.push({ id: id('links-buttons'), group: 'Links', status: 'pass', label: `${prefix}Every button has a destination` });
  if (links.quiet.length) checks.push({ id: id('links-empty'), group: 'Links', status: 'warn', label: `${prefix}${links.quiet.length} link${links.quiet.length === 1 ? '' : 's'} without a destination`, message: `${list(links.quiet)} point${links.quiet.length === 1 ? 's' : ''} to “#”. Visitors who click ${links.quiet.length === 1 ? 'it' : 'them'} stay where they are.` });
  if (links.anchors.length) checks.push({ id: id('links-anchors'), group: 'Links', status: 'warn', label: `${prefix}Links to sections that are not on the page`, message: `${list(links.anchors)}. Give the target section that id, or change the link.` });

  const images = imageIssues(html);
  if (images.emptySources) checks.push({ id: id('images-src'), group: 'Accessibility', status: 'fail', label: `${prefix}Image without a picture`, message: `${images.emptySources} image block${images.emptySources === 1 ? ' has' : 's have'} no image chosen. Choose an image or delete the block.` });
  if (images.missing.length) checks.push({ id: id('images-alt'), group: 'Accessibility', status: 'fail', label: `${prefix}Images need a description`, message: `${images.missing.length} image${images.missing.length === 1 ? '' : 's'} ${images.missing.length === 1 ? 'has' : 'have'} no alt text. Select each image and describe it in Settings (leave it empty only for decorative images).` });
  else if (!images.emptySources) checks.push({ id: id('images-alt'), group: 'Accessibility', status: 'pass', label: `${prefix}Images are described` });
  if (images.decorative.length) checks.push({ id: id('images-decorative'), group: 'Accessibility', status: 'warn', label: `${prefix}${images.decorative.length} image${images.decorative.length === 1 ? ' is' : 's are'} marked decorative`, message: 'Screen readers skip images with empty alt text. Describe any image that carries meaning.' });

  const headings = (html.match(/<h1[\s>]/gi) ?? []).length;
  if (headings !== 1) checks.push({ id: id('h1'), group: 'Accessibility', status: 'warn', label: `${prefix}${headings ? `${headings} main headings` : 'No main heading'}`, message: 'Pages read best with exactly one main (H1) heading.' });

  // Forms: every block linked, every linked form live, consent wording present where email is collected.
  const unbound = unboundFormBlocks(raw);
  if (unbound) checks.push({ id: id('forms-bound'), group: 'Forms', status: 'fail', label: `${prefix}Form block not linked`, message: 'A form block is not linked to a form. Select it in the builder and choose a form in Settings.' });
  const formIds = boundFormIds(html);
  if (formIds.length) {
    const rows = (await client.query<FormRow>('SELECT * FROM forms WHERE id = ANY($1::uuid[])', [formIds])).rows;
    const missing = formIds.filter(formId => !rows.some(row => row.id === formId));
    if (missing.length) checks.push({ id: id('forms-exist'), group: 'Forms', status: 'fail', label: `${prefix}A form on this page was deleted`, message: 'Choose another form for the form block.' });
    for (const form of rows) {
      const settings = formSettings(form);
      const collectsEmail = form.fields.some(field => field.mapsTo === 'email');
      if (form.status !== 'published') checks.push({ id: id(`form-live:${form.id}`), group: 'Forms', status: 'fail', label: `${prefix}Form “${form.name}” is not published`, message: 'Publish it in Sites › Forms, or choose another form.' });
      else if (!collectsEmail) checks.push({ id: id(`form-email:${form.id}`), group: 'Forms', status: 'fail', label: `${prefix}Form “${form.name}” has no email field`, message: 'Submissions create CRM contacts by email. Add an email field mapped to Email.' });
      else if (settings.consent.enabled && !settings.consent.text.trim()) checks.push({ id: id(`form-consent:${form.id}`), group: 'Forms', status: 'fail', label: `${prefix}Form “${form.name}” has an empty consent statement`, message: 'Write the consent statement visitors agree to, or turn the consent checkbox off.' });
      else if (!settings.consent.enabled) checks.push({ id: id(`form-consent:${form.id}`), group: 'Forms', status: 'warn', label: `${prefix}Form “${form.name}” does not ask for marketing consent`, message: 'Contacts from this form are created without email consent, so newsletters skip them. Turn on the consent checkbox if you want to email them.' });
      else checks.push({ id: id(`form-ready:${form.id}`), group: 'Forms', status: 'pass', label: `${prefix}Form “${form.name}” is live with a consent statement` });
    }
  }

  // Booking buttons resolve to an active booking type (same rule the public renderer applies).
  if (/data-ovelio-booking=/.test(html)) {
    try {
      await assertBookingLinksLive(html, client);
      checks.push({ id: id('booking'), group: 'Forms', status: 'pass', label: `${prefix}Booking buttons are linked` });
    } catch (error) {
      checks.push({ id: id('booking'), group: 'Forms', status: 'fail', label: `${prefix}Booking button not ready`, message: (error as Error).message });
    }
  }
  return checks;
}

/** The full pre-publish report for a page: address, domain, search and social, tracking, then content per design. */
export async function publishChecks(pageId: string, client: Sql = db): Promise<PublishCheckResult> {
  const page = (await client.query<PageRow & { tracking: string }>('SELECT * FROM landing_pages WHERE id = $1', [pageId])).rows[0];
  if (!page) return { ready: false, checks: [{ id: 'page', group: 'Address', status: 'fail', label: 'Page not found' }], url: '', liveUrl: null };
  const checks: PublishCheck[] = [];

  checks.push(page.name.trim()
    ? { id: 'name', group: 'Address', status: 'pass', label: `Named “${page.name}”` }
    : { id: 'name', group: 'Address', status: 'fail', label: 'Page has no name', message: 'Name the page in Settings.' });
  if (!slugPattern.test(page.slug)) checks.push({ id: 'slug', group: 'Address', status: 'fail', label: 'Page address is not valid', message: 'Use lowercase letters, numbers and hyphens for the page address.' });
  else {
    const clash = (await client.query<{ name: string }>(
      `SELECT name FROM landing_pages WHERE slug = $1 AND coalesce(domain_id::text, '') = coalesce($2::text, '') AND id <> $3 LIMIT 1`, [page.slug, page.domain_id, page.id])).rows[0];
    checks.push(clash
      ? { id: 'slug', group: 'Address', status: 'fail', label: 'Page address is taken', message: `“${clash.name}” already uses /${page.slug} on this domain. Choose another address.` }
      : { id: 'slug', group: 'Address', status: 'pass', label: `Address /${page.slug} is free` });
  }

  let domain: DomainRow | null = null;
  if (page.domain_id) {
    domain = (await client.query<DomainRow>('SELECT * FROM site_domains WHERE id = $1', [page.domain_id])).rows[0] ?? null;
    if (!domain) checks.push({ id: 'domain', group: 'Domain', status: 'fail', label: 'Domain was removed', message: 'Choose another domain or the workspace address in Settings.' });
    else if (domain.status !== 'verified') checks.push({ id: 'domain', group: 'Domain', status: 'warn', label: `${domain.hostname} is not verified`, message: `${domain.status_detail || 'Its DNS records have not been confirmed yet.'} The page will be reachable once the domain verifies in Sites › Domains; HTTPS is issued automatically after that.` });
    else checks.push({ id: 'domain', group: 'Domain', status: 'pass', label: `${domain.hostname} is verified`, message: 'HTTPS is issued automatically by the web server for verified domains on first visit.' });
  } else {
    checks.push({ id: 'domain', group: 'Domain', status: 'pass', label: 'Publishes on the workspace address', message: 'Served over the same HTTPS address as OVELIO.' });
  }

  checks.push(page.seo_title.trim()
    ? { id: 'seo-title', group: 'Search & social', status: page.seo_title.length > 70 ? 'warn' : 'pass', label: 'Page title set', message: page.seo_title.length > 70 ? `The title is ${page.seo_title.length} characters; search results usually show about 60.` : undefined }
    : { id: 'seo-title', group: 'Search & social', status: 'fail', label: 'Page title missing', message: 'Add a title in Settings › Search and social. Browsers, search results and shared links show it.' });
  checks.push(page.seo_description.trim()
    ? { id: 'seo-description', group: 'Search & social', status: 'pass', label: 'Description set' }
    : { id: 'seo-description', group: 'Search & social', status: 'warn', label: 'Description missing', message: 'Search results and shared links show a description. Add one in Settings.' });
  if (page.og_image_url && !/^https:\/\//.test(page.og_image_url)) checks.push({ id: 'og-image', group: 'Search & social', status: 'fail', label: 'Social image must use HTTPS', message: 'Use an https:// image address for the social preview.' });
  else checks.push(page.og_image_url
    ? { id: 'og-image', group: 'Search & social', status: 'pass', label: 'Social preview image set' }
    : { id: 'og-image', group: 'Search & social', status: 'warn', label: 'No social preview image', message: 'Links shared on social networks show a plain card without one.' });
  checks.push(page.noindex
    ? { id: 'robots', group: 'Search & social', status: 'warn', label: 'Hidden from search engines', message: 'noindex is on, so search engines will not list this page. Turn it off in Settings if you want it found.' }
    : { id: 'robots', group: 'Search & social', status: 'pass', label: 'Search engines may list this page' });

  checks.push(page.tracking === 'none'
    ? { id: 'tracking', group: 'Tracking', status: 'pass', label: 'Visit tracking off', message: 'Page views are not recorded. Form submissions are still saved and attributed.' }
    : { id: 'tracking', group: 'Tracking', status: 'pass', label: 'First-party visit tracking on', message: 'Page views, sources and conversions are recorded without third-party cookies.' });

  const designs = (await client.query<DesignSource>('SELECT id, name, source, html FROM designs WHERE id = $1', [page.design_id])).rows;
  if (!designs[0]) checks.push({ id: 'design', group: 'Content', status: 'fail', label: 'The page design is missing' });
  else checks.push(...await contentChecks(designs[0], '', client));
  const variants = (await client.query<VariantRow>('SELECT * FROM page_variants WHERE page_id = $1 ORDER BY key', [page.id])).rows;
  for (const variant of variants) {
    const design = (await client.query<DesignSource>('SELECT id, name, source, html FROM designs WHERE id = $1', [variant.design_id])).rows[0];
    if (design) checks.push(...await contentChecks(design, variant.name, client));
  }

  return {
    ready: !checks.some(check => check.status === 'fail'),
    checks,
    url: pageUrl(page, domain),
    liveUrl: page.status === 'published' ? pageUrl(page, domain) : null,
  };
}

/** One message naming every failing check, for the 409 a blocked publish returns. */
export function blockingMessage(result: PublishCheckResult) {
  const failing = result.checks.filter(check => check.status === 'fail');
  if (!failing.length) return '';
  return `Publishing is blocked by ${failing.length} check${failing.length === 1 ? '' : 's'}: ${failing.map(check => check.message ? `${check.label}. ${check.message}` : `${check.label}.`).join(' ')}`;
}
