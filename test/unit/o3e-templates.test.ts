// OVELIO 3.0 workstream E: the template library's validation suite. Every email, page and section that the gallery
// lists is checked here from its real render, so a regression in one generated template fails the build.
import assert from 'node:assert/strict';
import { test } from 'node:test';

process.env.OVELIO_DEV_PREVIEW = 'true';
delete process.env.DATABASE_URL;

const { allTemplates, catalogueEmails, emailTemplates, findTemplate, factoryIndustries, factoryUseCases } = await import('../../src/templates/email');
const { applyBrand, defaultBrand } = await import('../../src/server/studio/brand');
const { allPageTemplates, cataloguePages, pageSections, pageUseCases } = await import('../../src/templates/pages');
const { validatePageTemplate, catalogSummaries } = await import('../../src/server/sites/templates');
const { sanitizePageHtml } = await import('../../src/server/sites/sanitize');
const { signatureDistance, industryPacks } = await import('../../src/templates/industries');
const { unresolvedRequired } = await import('../../src/templates/placeholders');
const mjml = (await import('mjml')).default as unknown as (input: string, options: Record<string, unknown>) => Promise<{ html: string; errors: { message: string }[] }>;

const brand = await defaultBrand();

/** Text left once every placeholder element (and its contents) is removed. */
function withoutPlaceholders(markup: string): string {
  let out = markup;
  for (let pass = 0; pass < 4; pass++) {
    out = out.replace(/<(span|div|p|td|strong|a)\b[^>]*data-ov-placeholder="[^"]*"[^>]*>(?:(?!<\1\b)[\s\S])*?<\/\1>/g, '');
  }
  return out.replace(/<mj-[a-z-]+[^>]*class="[^"]*ov-ph-(?:required|optional)[^"]*"[^>]*>[\s\S]*?<\/mj-[a-z-]+>/g, '');
}
/** Visible text with tags and template tokens removed. */
const text = (markup: string) => markup.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<mj-style[\s\S]*?<\/mj-style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\{\{[^}]*\}\}|\[\[[^\]]*\]\]/g, ' ');
/** Claims a template must never state as fact: prices, percentages, ratings, large counts. */
const claim = /£\s?\d|\$\s?\d|€\s?\d|\b\d{1,3}(?:\.\d+)?\s?%|★|\b\d+(?:\.\d)?\s?\/\s?5\b|\b\d{1,3}(?:,\d{3})+\b/;

test('O3E-03 email library: unique keys, catalogue counts and metadata', () => {
  const keys = allTemplates.map(item => item.key);
  assert.equal(new Set(keys).size, keys.length, 'template keys repeat');
  assert.equal(emailTemplates.length, 33);
  assert.equal(catalogueEmails.length, 250);
  for (const item of allTemplates) assert.equal(findTemplate(item.key), item);
  const industries = new Set(industryPacks.map(pack => pack.key));
  assert.equal(industries.size, 10);
  for (const pack of industryPacks) assert.equal(catalogueEmails.filter(item => item.industry === pack.key).length, 25, pack.key);
  const useCases = new Set<string>(factoryUseCases.map(item => item.key));
  for (const item of allTemplates) {
    assert.ok(item.useCase && useCases.has(item.useCase), `${item.key} has an unknown use case ${item.useCase}`);
    assert.ok(item.layout, `${item.key} has no layout`);
    assert.ok(item.tags?.length, `${item.key} has no tags`);
    assert.ok(factoryIndustries.some(industry => industry.key === item.industry), `${item.key} has an unknown industry ${item.industry}`);
  }
});

test('O3E-04 email catalogue structures are distinct: unique signatures, bodies at least two blocks apart', () => {
  const signatures = catalogueEmails.map(item => item.signature.join('>'));
  assert.equal(new Set(signatures).size, catalogueEmails.length);
  const bodies = catalogueEmails.map(item => item.signature.slice(1, -1));
  let nearest = Infinity;
  for (let i = 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) nearest = Math.min(nearest, signatureDistance(bodies[i], bodies[j]));
  assert.ok(nearest >= 2, `two catalogue emails differ by only ${nearest} block`);
});

test('O3E-05 every email compiles with MJML and keeps alt text, safe links, no hotlinks and no stated claims', async () => {
  for (const template of allTemplates) {
    const source = applyBrand(template.mjml, brand);
    assert.doesNotMatch(source, /\[\[brand\./, `${template.key} leaves a brand token unfilled`);
    const result = await mjml(source, { validationLevel: 'soft', minify: false, keepComments: false, ignoreIncludes: true, fonts: {} });
    assert.deepEqual(result.errors.map(error => error.message), [], `${template.key} has MJML errors`);
    assert.doesNotMatch(template.mjml, /javascript:|\son[a-z]+\s*=/i, `${template.key} has script`);
    for (const tag of template.mjml.match(/<mj-image\b[^>]*>/g) ?? []) assert.match(tag, /\salt="/, `${template.key} has an image without alt text`);
    assert.doesNotMatch(template.mjml, /src="https?:\/\/(?!\{\{|\[\[)/, `${template.key} hotlinks an image`);
    const leftover = claim.exec(text(withoutPlaceholders(template.mjml)));
    assert.equal(leftover, null, `${template.key} states "${leftover?.[0]}" outside a placeholder`);
  }
});

test('O3E-06 marketing emails carry an unsubscribe link and the sender address; catalogue claims are placeholders', () => {
  for (const template of allTemplates.filter(item => item.marketing !== false)) {
    const source = applyBrand(template.mjml, brand);
    assert.match(source, /\{\{\s*unsubscribe_url\s*\}\}/, `${template.key} has no unsubscribe link`);
    assert.match(source, /\{\{\s*workspace\.address\s*\}\}/, `${template.key} has no postal address`);
  }
  const withPlaceholders = catalogueEmails.filter(item => unresolvedRequired(item.mjml).length > 0).length;
  assert.ok(withPlaceholders > 0);
});

test('O3E-07 page library: 200 catalogue pages, every page template passes the publishing checks', () => {
  const keys = allPageTemplates.map(item => item.key);
  assert.equal(new Set(keys).size, keys.length, 'page keys repeat');
  assert.equal(cataloguePages.length, 200);
  for (const pack of industryPacks) assert.equal(cataloguePages.filter(item => item.industry === pack.key).length, 20, pack.key);
  for (const useCase of pageUseCases) assert.equal(cataloguePages.filter(item => item.useCase === useCase.key).length, useCase.perIndustry * 10, useCase.key);
  for (const template of allPageTemplates) assert.deepEqual(validatePageTemplate(template), [], template.key);
  const summaries = catalogSummaries();
  assert.equal(summaries.length, allPageTemplates.length);
  assert.ok(summaries.filter(item => item.useCase && item.layout && item.tags?.length).length >= 200);
});

test('O3E-08 pages: one hero, unique anchors, consent on every email form, no stated claims, distinct structures', () => {
  for (const page of allPageTemplates) {
    if (page.hasForm) {
      assert.ok(page.form?.fields.some(field => field.type === 'email'), `${page.key} form has no email field`);
      assert.equal(page.form?.settings.consent?.enabled, true, `${page.key} form has no consent statement`);
      assert.ok((page.form?.settings.consent?.text ?? '').length > 20, `${page.key} consent text is empty`);
    }
    for (const tag of page.html.match(/<img\b[^>]*>/g) ?? []) assert.match(tag, /\salt="/, `${page.key} has an image without alt text`);
    const leftover = claim.exec(text(withoutPlaceholders(page.html)));
    assert.equal(leftover, null, `${page.key} states "${leftover?.[0]}" outside a placeholder`);
  }
  for (const page of cataloguePages) {
    const ids = [...page.html.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]);
    assert.equal(new Set(ids).size, ids.length, `${page.key} repeats an id`);
    if (page.signature.some(id => /^(testimonials|stats|logos|pricing)-/.test(id))) assert.ok(unresolvedRequired(page.html).length > 0, `${page.key} shows proof or prices without placeholders`);
  }
  const bodies = cataloguePages.map(item => item.signature.slice(0, -1));
  assert.equal(new Set(cataloguePages.map(item => item.signature.join('>'))).size, 200);
  for (let i = 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) {
    assert.ok(signatureDistance(bodies[i], bodies[j]) >= 2, `${cataloguePages[i].key} and ${cataloguePages[j].key} are near duplicates`);
  }
});

test('O3E-09 sections: 150+ unique, sanitiser-safe, labelled illustrations, h1 only in heroes', () => {
  assert.ok(pageSections.length >= 150, `only ${pageSections.length} sections`);
  assert.equal(new Set(pageSections.map(item => item.id)).size, pageSections.length);
  const tags = (html: string) => (html.match(/<[a-z][a-z0-9]*/gi) ?? []).length;
  for (const section of pageSections) {
    assert.ok(section.name && section.category && section.css.includes('ovelio-sections-3'), section.id);
    assert.equal((section.html.match(/<h1[\s>]/g) ?? []).length, section.hero ? 1 : 0, `${section.id} h1`);
    assert.ok(!(section.html.match(/<svg[^>]*>/g) ?? []).some(tag => !/aria-label|aria-hidden/.test(tag)), `${section.id} has an unlabelled svg`);
    assert.doesNotMatch(section.html, /undefined|\[object Object\]|NaN|javascript:/, section.id);
    const bound = section.html.replace(/data-ovelio-form=""/g, 'data-ovelio-form="00000000-0000-4000-8000-000000000000"');
    assert.equal(tags(sanitizePageHtml(bound)), tags(bound), `${section.id} loses elements when sanitised`);
    assert.equal(section.hasForm, /data-ovelio-form=""/.test(section.html), section.id);
  }
});

test('O3E-10 gallery filters combine industry, use case, layout, favourites and tag search', async () => {
  const { filterTemplates } = await import('../../src/components/studio/template-filters');
  const { templateSummary } = await import('../../src/templates/email');
  const items = allTemplates.map(templateSummary);
  const all = { industry: 'all', useCase: 'all', layout: 'all', query: '', favouritesOnly: false };
  assert.equal(filterTemplates(items, all).length, items.length);
  const retailEvents = filterTemplates(items, { ...all, industry: 'retail', useCase: 'event' });
  assert.equal(retailEvents.length, 3);
  assert.ok(retailEvents.every(item => item.industry === 'retail' && item.useCase === 'event'));
  const layout = catalogueEmails[0].layout!;
  assert.ok(filterTemplates(items, { ...all, layout }).every(item => item.layout === layout));
  const tagged = filterTemplates(items, { ...all, query: 'hospitality offer' });
  assert.ok(tagged.length > 0 && tagged.every(item => `${item.name} ${item.description} ${item.tags?.join(' ')}`.toLowerCase().includes('hospitality')));
  assert.deepEqual(filterTemplates(items, { ...all, favouritesOnly: true }, [items[5].key]).map(item => item.key), [items[5].key]);
  assert.equal(filterTemplates(items, { ...all, query: 'zz-no-such-template' }).length, 0);
  assert.ok(!('mjml' in items[0]) && !('signature' in items[300]), 'summaries leave the source out');
});
