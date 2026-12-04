// O3D: Landing Page Studio 2.0 publishing checks, safe delete, rollback, tracking choice, hidden sections and saved
// sections, on the embedded database.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';

process.env.OVELIO_DEV_PREVIEW = 'true';
delete process.env.DATABASE_URL;

const { db } = await import('../../src/server/db');
const pages = await import('../../src/server/sites/pages');
const forms = await import('../../src/server/sites/forms');
const pub = await import('../../src/server/sites/public');
const { publishChecks, linkIssues, imageIssues } = await import('../../src/server/sites/checks');
const { addDomain } = await import('../../src/server/sites/domains');
const { sitesModule, saveSection, savedSections } = await import('../../src/server/sites/module');
const { catalogSummaries } = await import('../../src/server/sites/templates');

const user = { id: '00000000-0000-4000-8000-000000000001', email: 'dev@ovelio.test', name: 'Developer Test', role: 'admin' as const, disabled: false };

after(async () => { await db.close(); });

let counter = 0;
/** A blank page whose design is replaced with `html`. */
async function pageWith(html: string, extra: { slug?: string } = {}) {
  counter += 1;
  const slug = extra.slug ?? `o3d-check-${counter}`;
  const { id } = await pages.createPage({ name: `O3D check ${counter}`, templateKey: 'blank', slug }, user);
  const { designId } = await pages.getPage(id);
  const design = await pages.loadDesign(designId);
  await pages.saveDesign(designId, { version: design.version, document: {}, css: design.css, html }, user);
  return id;
}

const good = '<section id="top"><h1>Spring open day</h1><p>Join us on site.</p><a class="ovp-btn" href="https://example.test/visit">Plan a visit</a></section>';
const failing = async (id: string) => (await publishChecks(id)).checks.filter(check => check.status === 'fail').map(check => check.id);

test('O3D-01 a clean page passes every blocking check and publishes', async () => {
  const id = await pageWith(good);
  const report = await publishChecks(id);
  assert.equal(report.ready, true, JSON.stringify(report.checks.filter(check => check.status === 'fail')));
  assert.equal(report.liveUrl, null);
  const published = await pages.publishPage(id, user);
  assert.equal(published.status, 'published');
  assert.equal((await publishChecks(id)).liveUrl, published.url);
});

test('O3D-02 each content problem blocks publishing on the server with its own message', async () => {
  const cases: [string, string, RegExp][] = [
    ['<div></div>', 'content', /Add some content/],
    [`${good}<p data-ov-placeholder="required" data-ov-hint="Add a real customer quote">“Quote”</p>`, 'placeholders', /Add a real customer quote/],
    [`${good}<a class="ovp-btn" href="#">Buy now</a>`, 'links-buttons', /Buy now/],
    [`${good}<a class="ovp-btn" href="javascript:alert(1)">Click</a>`, 'links-buttons', /Click/],
    [`${good}<img src="https://example.test/a.png">`, 'images-alt', /alt text/],
    [`${good}<img src="https://example.test/a.png" alt="Describe this image for screen readers">`, 'images-alt', /alt text/],
    [`${good}<div class="ovp-form-slot" data-ovelio-form=""></div>`, 'forms-bound', /not linked to a form/],
  ];
  for (const [html, checkId, pattern] of cases) {
    const id = await pageWith(html);
    assert.ok((await failing(id)).includes(checkId), `${checkId} fails for ${html.slice(-60)}`);
    await assert.rejects(pages.publishPage(id, user), (error: Error) => /Publishing is blocked/.test(error.message) && pattern.test(error.message), checkId);
    assert.equal((await pages.getPage(id)).status, 'draft', `${checkId}: nothing went live`);
  }
});

test('O3D-03 form checks: unpublished form, form without email and empty consent statement block; missing consent warns', async () => {
  const emailField = { key: 'email', label: 'Email', type: 'email' as const, required: true, mapsTo: 'email' as const };
  const withForm = async (input: Parameters<typeof forms.createForm>[0]) => {
    const form = await forms.createForm(input, user);
    return { formId: form.id, pageId: await pageWith(`${good}<div class="ovp-form-slot" data-ovelio-form="${form.id}"></div>`) };
  };
  const draft = await withForm({ name: 'O3D draft form', fields: [emailField], status: 'draft' });
  assert.ok((await failing(draft.pageId)).some(item => item.startsWith('form-live')));
  const noEmail = await withForm({ name: 'O3D no email', fields: [emailField], status: 'published' });
  // Forms created through the API always map an email; a form edited before that rule existed may not.
  await db.query(`UPDATE forms SET fields = '[{"key":"name","label":"Name","type":"text","required":true,"mapsTo":"firstName"}]' WHERE id = $1`, [noEmail.formId]);
  assert.ok((await failing(noEmail.pageId)).some(item => item.startsWith('form-email')));
  const blankConsent = await withForm({ name: 'O3D blank consent', fields: [emailField], status: 'published', settings: { consent: { enabled: true, text: ' ', required: false } } });
  assert.ok((await failing(blankConsent.pageId)).some(item => item.startsWith('form-consent')));
  const noConsent = await withForm({ name: 'O3D no consent', fields: [emailField], status: 'published', settings: { consent: { enabled: false, text: '', required: false } } });
  const report = await publishChecks(noConsent.pageId);
  assert.equal(report.ready, true);
  assert.equal(report.checks.find(item => item.id.startsWith('form-consent'))?.status, 'warn');
});

test('O3D-04 address, search and social checks: taken slug and missing title block; unverified domain and noindex warn', async () => {
  const first = await pageWith(good, { slug: 'o3d-shared' });
  await assert.rejects(pages.createPage({ name: 'O3D clash', templateKey: 'blank', slug: 'o3d-shared' }, user), /already uses the address/);
  assert.equal((await publishChecks(first)).checks.find(item => item.id === 'slug')?.status, 'pass');

  await db.query(`UPDATE landing_pages SET seo_title = '' WHERE id = $1`, [first]);
  assert.ok((await failing(first)).includes('seo-title'));
  await assert.rejects(pages.publishPage(first, user), /Page title missing/);
  await pages.updatePageSettings(first, { seoTitle: 'Open day', ogImageUrl: '', noindex: true }, user);
  await db.query(`UPDATE landing_pages SET og_image_url = 'http://insecure.example.test/a.png' WHERE id = $1`, [first]);
  assert.ok((await failing(first)).includes('og-image'));
  await db.query(`UPDATE landing_pages SET og_image_url = '' WHERE id = $1`, [first]);

  const domain = await addDomain({ hostname: 'o3d-pending.example.test' }, user);
  await pages.updatePageSettings(first, { domainId: domain.id }, user);
  const report = await publishChecks(first);
  assert.equal(report.ready, true);
  assert.equal(report.checks.find(item => item.id === 'domain')?.status, 'warn');
  assert.match(report.checks.find(item => item.id === 'domain')?.label ?? '', /not verified/);
  assert.equal(report.checks.find(item => item.id === 'robots')?.status, 'warn');
  assert.equal(report.url, 'https://o3d-pending.example.test/o3d-shared');
});

test('O3D-05 link and image helpers tell buttons from quiet links and decorative images from undescribed ones', () => {
  const links = linkIssues('<section id="a"><a class="ovp-btn" href="#">Go</a><a href="#">Footer</a><a href="#a">Up</a><a href="#missing">Lost</a><a href="#ovelio-next-step">Next</a></section>');
  assert.deepEqual(links.broken, ['Go']);
  assert.deepEqual(links.quiet, ['Footer']);
  assert.deepEqual(links.anchors, ['Lost → #missing']);
  const images = imageIssues('<img src="a.png" alt=""><img src="b.png"><img src="c.png" alt="Team at work"><img alt="x">');
  assert.deepEqual(images.decorative, ['a.png']);
  assert.deepEqual(images.missing, ['b.png']);
  assert.equal(images.emptySources, 1);
});

test('O3D-06 safe delete refuses a live page; rollback republishes an earlier snapshot exactly', async () => {
  const id = await pageWith(good);
  await pages.publishPage(id, user);
  await assert.rejects(pages.deletePage(id, user), /is live\. Unpublish or archive it first/);
  const { designId } = await pages.getPage(id);
  const design = await pages.loadDesign(designId);
  await pages.saveDesign(designId, { version: design.version, document: {}, css: design.css, html: good.replace('Spring open day', 'Summer open day') }, user);
  const detail = await pages.getPage(id);
  assert.equal(detail.hasDraftChanges, true, 'list shows unpublished changes');
  await pages.publishPage(id, user);
  const history = await pages.listPublications(id);
  const first = history.find(item => !item.live);
  assert.ok(first);
  await pages.restorePublication(id, first.id, user);
  const live = await (await pub.servePage(new Request(`http://localhost/s/${detail.slug}`), detail.slug)).text();
  assert.match(live, /Spring open day/);
  assert.doesNotMatch(live, /Summer open day/);
  await pages.setPageStatus(id, 'archived', user);
  await pages.deletePage(id, user);
  await assert.rejects(pages.getPage(id), /not found/);
});

test('O3D-07 hidden sections never reach visitors; tracking off stops page views but keeps the page live', async () => {
  const id = await pageWith(`${good}<section data-ov-hidden="true"><h2>Secret early-bird offer</h2></section>`);
  await pages.updatePageSettings(id, { tracking: 'none' }, user);
  assert.equal((await pages.getPage(id)).tracking, 'none');
  await pages.publishPage(id, user);
  const { slug } = await pages.getPage(id);
  const live = await (await pub.servePage(new Request(`http://localhost/s/${slug}`), slug)).text();
  assert.doesNotMatch(live, /Secret early-bird offer/);
  assert.match(live, /"track":false/);
  assert.deepEqual(await pub.recordView({ pageId: id, visitorId: 'visitor-o3d-0001', variant: 'a', utm: {} }), { recorded: false });
});

test('O3D-08 saved sections are sanitised, listed with a category, deletable, and every write needs the marketer role', async () => {
  const { id } = await saveSection({ name: 'O3D hero', html: '<section onclick="steal()"><h2>Hero</h2><script>alert(1)</script><a href="javascript:x()">x</a></section>', css: 'a{color:red}</style><script>', category: 'Hero' }, user.id);
  const saved = (await savedSections()).find(item => item.id === id);
  assert.ok(saved);
  assert.equal(saved.category, 'Hero');
  assert.doesNotMatch(saved.html + saved.css, /onclick|<script|javascript:|<\/style/);
  await assert.rejects(saveSection({ name: 'Empty', html: '<script>alert(1)</script>', css: '' }, user.id), /empty after cleaning/);
  const roleOf = (method: string, source: string) => sitesModule.endpoints.find(item => item.method === method && item.path.source.includes(source))?.role;
  assert.equal(roleOf('POST', 'sections'), 'marketer');
  assert.equal(roleOf('DELETE', 'sections'), 'marketer');
  assert.equal(roleOf('GET', 'checks'), 'marketer');
  assert.equal(roleOf('PUT', 'favourites'), 'marketer');
  await db.query(`DELETE FROM designs WHERE id = $1`, [id]);
  assert.equal((await savedSections()).some(item => item.id === id), false);
});

test('O3D-09 template summaries carry catalogue metadata for the gallery filters', () => {
  const summaries = catalogSummaries();
  assert.ok(summaries.length > 0);
  for (const item of summaries) {
    assert.ok(item.key && item.name && item.category);
    assert.ok(!('html' in item), 'summaries stay light');
  }
});
