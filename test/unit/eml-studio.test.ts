import assert from 'node:assert/strict';
import { after, test } from 'node:test';

process.env.OVELIO_DEV_PREVIEW = 'true';
delete process.env.DATABASE_URL;

const { db } = await import('../../src/server/db');
const { compileMjml, htmlToMjml } = await import('../../src/server/studio/compile');
const { sanitizeEmailHtml, studioNewsletterBody } = await import('../../src/server/studio/sanitize');
const { toListmonkHtml, toMauticHtml, fromListmonkHtml } = await import('../../src/server/studio/convert');
const { applyBrand, defaultBrand } = await import('../../src/server/studio/brand');
const { emailTemplates } = await import('../../src/templates/email');
const { unknownMergeTags } = await import('../../src/contracts/merge-tags');
const { templateCategories } = await import('../../src/contracts/studio');
const { studioModule } = await import('../../src/server/studio/module');
const { upsertContact } = await import('../../src/server/directory');
const { setMailTransport } = await import('../../src/server/mailer');

after(async () => { await db.close(); });

const user = { id: '00000000-0000-4000-8000-000000000001', email: 'dev@ovelio.test', name: 'Dev', role: 'admin' as const };

async function call<T>(method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
  const [pathname, search = ''] = path.split('?');
  for (const entry of studioModule.endpoints) {
    if (entry.method !== method) continue;
    const match = entry.path.exec(pathname);
    if (!match) continue;
    const request = new Request('http://localhost/api/console/' + path, {
      method, headers: body === undefined ? undefined : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    try {
      const result = await entry.handler({ request, user, params: match.slice(1), query: new URLSearchParams(search) });
      if (result instanceof Response) return { status: result.status, data: await result.json() as T };
      return { status: 200, data: result as T };
    } catch (error) {
      return { status: (error as { status?: number }).status ?? 500, data: { error: (error as Error).message } as T };
    }
  }
  throw new Error('No endpoint for ' + method + ' ' + path);
}

const sample = `<mjml><mj-body><mj-section><mj-column><mj-text>Hi {{contact.first_name | there}}</mj-text><mj-button href="{{unsubscribe_url}}">Bye</mj-button><mj-raw><p onclick="steal()">x</p><script>alert(1)</script><a href="javascript:alert(1)">bad</a></mj-raw></mj-column></mj-section></mj-body></mjml>`;

test('EML-01 MJML compiles deterministically, keeps merge tags and strips scripts and handlers', async () => {
  const first = await compileMjml(sample, { preheader: 'Preview {{contact.first_name}}', title: 'Subject' });
  const second = await compileMjml(sample, { preheader: 'Preview {{contact.first_name}}', title: 'Subject' });
  assert.equal(first.html, second.html, 'identical input gives identical output');
  assert.deepEqual(first.errors, []);
  assert.match(first.html, /Hi \{\{contact\.first_name \| there\}\}/);
  assert.match(first.html, /href="\{\{unsubscribe_url\}\}"/);
  assert.match(first.html, /Preview \{\{contact\.first_name\}\}/);
  assert.doesNotMatch(first.html, /<script|onclick|javascript:/i);
  assert.match(first.html, /<!--\[if mso \| IE\]>/, 'Outlook conditional comments survive');
  assert.match(first.html, /@media only screen/, 'responsive styles survive');
  const broken = await compileMjml('<mjml><mj-body><mj-section><mj-column><mj-nope></mj-nope></mj-column></mj-section></mj-body></mjml>');
  assert.equal(broken.errors.length, 1);
  assert.match(broken.errors[0].message, /mj-nope/);
  assert.equal((await compileMjml('<p>not mjml</p>')).html, '');
});

test('EML-02 the sanitiser drops comments that could close early and unsafe styles', () => {
  const html = sanitizeEmailHtml('<!doctype html><html><body><!--[if mso]>--><script>x()</script><!--<![endif]--><div style="background:url(javascript:x)">a</div><img src="data:text/html,x" alt="y"><!--[if mso]><table><tr><td><![endif]--></body></html>');
  assert.doesNotMatch(html, /script|javascript|data:text/);
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /<!--\[if mso\]><table><tr><td><!\[endif\]-->/);
});

test('EML-03 merge tags convert to Listmonk and Mautic syntax with fallbacks; unknown tags are reported', () => {
  const workspace = { name: 'Acme & Co', address: '1 Example St', website: 'https://acme.example', year: '2026' };
  const html = '<p>Hi {{contact.first_name | there}} {{contact.full_name}} {{contact.company}} © {{current_year}} {{workspace.name}}</p><a href="{{unsubscribe_url}}">u</a> {{contact.nope}}';
  const listmonk = toListmonkHtml(html, workspace);
  assert.equal(listmonk.html, '<p>Hi {{ .Subscriber.FirstName | default "there" }} {{ .Subscriber.Name }} {{ .Subscriber.Attribs.company }} © 2026 Acme &amp; Co</p><a href="{{ UnsubscribeURL }}">u</a> {{contact.nope}}');
  assert.deepEqual(listmonk.unknownTags, ['contact.nope']);
  assert.equal(listmonk.notes.length, 1);
  const mautic = toMauticHtml(html, workspace);
  assert.equal(mautic.html, '<p>Hi {contactfield=firstname|there} {contactfield=firstname} {contactfield=lastname} {contactfield=company} © 2026 Acme &amp; Co</p><a href="{unsubscribe_url}">u</a> {{contact.nope}}');
  assert.equal(fromListmonkHtml('<a href="https://x.example@TrackLink">{{ .Subscriber.FirstName }}</a> {{ UnsubscribeURL }}'), '<a href="https://x.example">{{contact.first_name}}</a> {{unsubscribe_url}}');
});

test('EML-04 newsletter bodies keep allow-listed Listmonk tags and escape every other template action', () => {
  const body = studioNewsletterBody('<html><body><p>{{ .Subscriber.FirstName | default "there" }} {{ template "x" }} {{ UnsubscribeURL }}</p><script>x</script></body></html>');
  assert.match(body, /\{\{ \.Subscriber\.FirstName \| default "there" \}\}/);
  assert.match(body, /&#123;&#123; template/);
  assert.match(body, /\{\{ UnsubscribeURL \}\}/);
  assert.doesNotMatch(body, /<script/);
  assert.match(body, /ovelio-studio/);
});

test('EML-05 every gallery template compiles with zero MJML errors, three per category', async () => {
  assert.ok(emailTemplates.length >= 33);
  for (const category of templateCategories) assert.equal(emailTemplates.filter(item => item.category === category).length, 3, category);
  assert.equal(new Set(emailTemplates.map(item => item.key)).size, emailTemplates.length, 'keys are unique');
  const brand = await defaultBrand();
  brand.social = [{ network: 'linkedin', url: 'https://linkedin.example/acme' }];
  for (const template of emailTemplates) {
    const source = applyBrand(template.mjml, brand);
    assert.doesNotMatch(source, /\[\[brand\./, `${template.key} has no unfilled brand placeholders`);
    assert.doesNotMatch(source, /src="https?:/, `${template.key} hotlinks no images`);
    const compiled = await compileMjml(source);
    assert.deepEqual(compiled.errors, [], template.key);
    assert.ok(compiled.html.length > 2000, template.key);
    if (template.marketing) {
      assert.match(source, /\{\{unsubscribe_url\}\}/, `${template.key} has an unsubscribe link`);
      assert.match(source, /\{\{workspace\.address\}\}/, `${template.key} shows the postal address`);
    }
    for (const match of source.matchAll(/<mj-image[^>]*>/g)) assert.match(match[0], /alt="[^"]+"/, `${template.key} images have alt text`);
  }
});

test('EML-30 e-commerce, retention and sales templates are distinct, use known merge tags and reach the gallery with thumbnails', async () => {
  const added = emailTemplates.filter(item => ['E-commerce', 'Customer retention', 'Sales'].includes(item.category));
  assert.deepEqual(added.map(item => item.key).sort(), [
    'ecom-abandoned-cart', 'ecom-back-in-stock', 'ecom-review-request', 'retention-nps', 'retention-renewal', 'retention-winback',
    'sales-meeting-recap', 'sales-personal-outreach', 'sales-proposal-followup',
  ]);
  // Structure, not colour: the sequence of MJML elements differs for every hand-built template.
  const skeleton = (mjml: string) => [...mjml.matchAll(/<(mj-[a-z]+)/g)].map(match => match[1]).join(' ');
  assert.equal(new Set(emailTemplates.map(item => skeleton(item.mjml))).size, emailTemplates.length, 'no two hand-built templates share a layout');
  for (const template of added) {
    assert.deepEqual(unknownMergeTags(template.mjml + template.subject + template.preheader), [], `${template.key} uses only known merge tags`);
    assert.match(template.mjml, /\{\{contact\.first_name/, `${template.key} is personalised`);
  }
  assert.match(emailTemplates.find(item => item.key === 'ecom-abandoned-cart')!.mjml, /Product photo:/, 'cart lists products');
  assert.match(emailTemplates.find(item => item.key === 'retention-nps')!.mjml, /\?nps=10/, 'the scale links every score');
  assert.match(emailTemplates.find(item => item.key === 'ecom-review-request')!.mjml, /\[\[brand\.social\]\]/, 'review request carries the social block');
  assert.doesNotMatch(emailTemplates.find(item => item.key === 'sales-personal-outreach')!.mjml, /<mj-button|<mj-image/, 'plain outreach has no buttons or images');
  const gallery = await call<{ items: { key: string; category: string; source: string }[] }>('GET', 'studio/templates');
  for (const template of added) {
    const row = gallery.data.items.find(item => item.key === template.key);
    assert.equal(row?.source, 'curated', `${template.key} is listed as hand-built`);
    const thumbnail = await call<{ html: string }>('GET', `studio/templates/${template.key}/html`);
    assert.equal(thumbnail.status, 200);
    assert.match(thumbnail.data.html, /<html/i, `${template.key} renders a thumbnail`);
  }
  assert.ok(gallery.data.items.filter(item => item.source === 'curated').length >= 33);
});

test('EML-06 designs: create from template, autosave with version check, versions, restore, duplicate, archive', async () => {
  const created = await call<{ id: string; version: number; html: string; source: string }>('POST', 'studio/designs', { templateKey: 'announce-update', name: 'EML-06 update' });
  assert.equal(created.status, 201);
  assert.match(created.data.html, /We are growing/);
  const id = created.data.id;
  const listed = await call<{ items: { id: string; name: string; subject: string; kind: string; status: string; updatedAt: string }[] }>('GET', 'studio/designs?kind=email');
  const row = listed.data.items.find(item => item.id === id)!;
  assert.deepEqual(Object.keys(row).filter(key => ['id', 'name', 'subject', 'kind', 'status', 'updatedAt'].includes(key)).sort(), ['id', 'kind', 'name', 'status', 'subject', 'updatedAt']);

  const edited = created.data.source.replace('We are growing', 'We are expanding');
  const saved = await call<{ design: { version: number }; html: string }>('PATCH', `studio/designs/${id}`, { version: 1, source: edited, document: { pages: [1] } });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.design.version, 2);
  assert.match(saved.data.html, /We are expanding/);
  const stale = await call<{ error: string }>('PATCH', `studio/designs/${id}`, { version: 1, name: 'Other tab' });
  assert.equal(stale.status, 409);
  assert.match(stale.data.error, /changed somewhere else/);

  const version = await call<{ version: number }>('POST', `studio/designs/${id}/versions`, { label: 'Approved copy' });
  assert.equal(version.status, 201);
  await call('PATCH', `studio/designs/${id}`, { version: 2, source: edited.replace('We are expanding', 'Draft three') });
  const restored = await call<{ html: string; version: number; document: Record<string, unknown> }>('POST', `studio/designs/${id}/versions/1/restore`, { version: 3 });
  assert.match(restored.data.html, /We are growing/);
  assert.equal(restored.data.version, 4);
  const versions = await call<{ items: { label: string }[] }>('GET', `studio/designs/${id}/versions`);
  assert.ok(versions.data.items.some(item => item.label === 'Approved copy'));
  assert.ok(versions.data.items.some(item => item.label === 'Before restore'));

  const copy = await call<{ id: string; name: string }>('POST', `studio/designs/${id}/duplicate`);
  assert.equal(copy.data.name, 'EML-06 update (copy)');
  await call('POST', `studio/designs/${copy.data.id}/archive`);
  const active = await call<{ items: { id: string }[] }>('GET', 'studio/designs?kind=email');
  assert.ok(!active.data.items.some(item => item.id === copy.data.id), 'archived designs leave the default list');
});

test('EML-07 test sends go through the mailer: consented contacts get the stored rendered message, others are blocked', async () => {
  setMailTransport(undefined);
  await upsertContact({ email: 'eml07.reader@example.com', firstName: 'Grace', consent: 'opted_in', evidence: 'Unit test', source: 'test' });
  const design = await call<{ id: string }>('POST', 'studio/designs', { templateKey: 'welcome-hello' });
  const sent = await call<{ results: { to: string; status: string; reason: string; messageId: string }[] }>('POST', `studio/designs/${design.data.id}/test`, { to: ['eml07.reader@example.com', 'stranger@example.com'] });
  const [ok, blocked] = sent.data.results;
  assert.equal(ok.status, 'not_sent', 'the preview has no relay, so it never claims delivery');
  assert.match(ok.reason, /developer preview/);
  assert.equal(blocked.status, 'blocked');
  const messages = await call<{ items: { id: string; status: string }[] }>('GET', `studio/designs/${design.data.id}/messages`);
  assert.equal(messages.data.items.length, 2);
  const stored = await call<{ html: string; subject: string }>('GET', `studio/messages/${ok.messageId}`);
  assert.match(stored.data.html, /Welcome aboard, Grace!/);
  assert.match(stored.data.subject, /Grace/);
  const preview = await call<{ html: string }>('GET', `studio/designs/${design.data.id}/render`);
  assert.match(preview.data.html, /Welcome aboard, friend!/, 'fallbacks fill the preview without a sample contact');
});

test('EML-08 imported HTML keeps its body and styles, and exports convert tags for Listmonk', async () => {
  const mjml = htmlToMjml('<html><head><style>.x{color:red}</style></head><body><h1 class="x">Hello {{ .Subscriber.FirstName }}</h1></body></html>');
  assert.match(mjml, /<mj-style>\.x\{color:red\}<\/mj-style>/);
  assert.match(mjml, /<mj-raw><h1 class="x">Hello \{\{ \.Subscriber\.FirstName \}\}<\/h1><\/mj-raw>/);
  const imported = await call<{ id: string; html: string }>('POST', 'studio/designs', { importHtml: '<body><h1>Hello {{ .Subscriber.FirstName }}</h1><a href="{{ UnsubscribeURL }}">u</a></body>', name: 'Imported', link: { engine: 'listmonk_campaign', engineId: '99', label: 'Old newsletter' } });
  assert.match(imported.data.html, /Hello \{\{contact\.first_name\}\}/);
  const link = await call<{ designId: string }>('GET', 'studio/links?engine=listmonk_campaign&id=99');
  assert.equal(link.data.designId, imported.data.id);
  const exported = await call<{ html: string }>('GET', `studio/designs/${imported.data.id}/export?engine=listmonk`);
  assert.match(exported.data.html, /Hello \{\{ \.Subscriber\.FirstName \}\}/);
  assert.match(exported.data.html, /\{\{ UnsubscribeURL \}\}/);
});

test('EML-09 the template factory: every industry × use case compiles with zero errors, passes the sanitiser and is byte-identical across runs', async () => {
  const { factoryTemplates, generateTemplate, factoryIndustries, factoryUseCases } = await import('../../src/templates/email/factory');
  assert.equal(factoryTemplates.length, factoryIndustries.length * factoryUseCases.length);
  assert.ok(factoryIndustries.length >= 5);
  const brand = await defaultBrand();
  for (const template of factoryTemplates) {
    const again = generateTemplate(template.industry!, template.useCase!);
    assert.equal(again.mjml, template.mjml, `${template.key} MJML is deterministic`);
    const source = applyBrand(template.mjml, brand);
    assert.doesNotMatch(source, /\[\[brand\./, `${template.key} fills every brand token`);
    const first = await compileMjml(source, { preheader: template.preheader });
    const second = await compileMjml(source, { preheader: template.preheader });
    assert.deepEqual(first.errors, [], template.key);
    assert.equal(first.html, second.html, `${template.key} HTML is byte-identical`);
    assert.equal(sanitizeEmailHtml(first.html), first.html, `${template.key} passes the sanitiser unchanged`);
  }
  assert.throws(() => generateTemplate('saas', 'nope'), /No factory template/);
  const list = await call<{ items: { key: string; source: string; industry?: string }[]; industries: unknown[] }>('GET', 'studio/templates');
  assert.ok(list.data.items.some(item => item.source === 'factory' && item.industry === 'ecommerce'));
  assert.equal(list.data.items.filter(item => item.source === 'curated').length, emailTemplates.length);
});

test('EML-10 several brand kits, one default; switching a design re-themes colours, fonts and buttons', async () => {
  const created = await call<{ id: string; isDefault: boolean; kit: Record<string, unknown> }>('POST', 'studio/brands', { name: 'EML-10 brand' });
  assert.equal(created.status, 201);
  const kit = { ...created.data.kit, name: 'EML-10 brand', primary: '#aa1100', accent: '#00aa11', headingFont: "Georgia, 'Times New Roman', serif", buttonStyle: 'outline', buttonRadius: 20 };
  delete (kit as { updatedAt?: unknown }).updatedAt;
  assert.equal((await call('PUT', `studio/brands/${created.data.id}`, kit)).status, 200);
  const design = await call<{ id: string; version: number; source: string; brandId: string | null }>('POST', 'studio/designs', { templateKey: 'f-saas-launch' });
  const before = (await call<{ primary: string }>('GET', 'studio/brand')).data;
  assert.match(design.data.source, new RegExp(before.primary, 'i'));
  const themed = await call<{ source: string; brandId: string; html: string }>('POST', `studio/designs/${design.data.id}/brand`, { brandId: created.data.id, version: design.data.version });
  assert.equal(themed.status, 200);
  assert.equal(themed.data.brandId, created.data.id);
  assert.doesNotMatch(themed.data.source, new RegExp(before.primary, 'i'), 'old primary colour is gone');
  assert.match(themed.data.source, /#aa1100/);
  assert.match(themed.data.source, /%23aa1100/, 'illustrations re-coloured too');
  const buttons = [...themed.data.source.matchAll(/<mj-button[^>]*>/g)].map(match => match[0]);
  assert.ok(buttons.length > 0);
  assert.ok(buttons.every(tag => tag.includes('border-radius="20px"')), 'every button takes the new radius');
  assert.ok(buttons.some(tag => tag.includes('border="2px solid #aa1100"')), 'brand buttons become outline buttons');
  const versions = await call<{ items: { label: string }[] }>('GET', `studio/designs/${design.data.id}/versions`);
  assert.ok(versions.data.items.some(item => item.label === 'Before brand change'));
  const brands = await call<{ items: { id: string; isDefault: boolean }[] }>('GET', 'studio/brands');
  const original = brands.data.items.find(item => item.isDefault)!;
  assert.equal((await call('DELETE', `studio/brands/${original.id}`)).status, 409, 'the default kit cannot be deleted');
  await call('POST', `studio/brands/${created.data.id}/default`);
  assert.equal((await call<{ primary: string }>('GET', 'studio/brand')).data.primary, '#aa1100');
  await call('POST', `studio/brands/${original.id}/default`);
});

test('EML-11 conditional content resolves per contact in native sends and the preview, and converts to Listmonk conditionals', async () => {
  const { ruleToClass } = await import('../../src/contracts/studio');
  const { searchContacts } = await import('../../src/server/directory');
  const vip = ruleToClass({ kind: 'tag', negate: false, value: 'vip' });
  const notVip = ruleToClass({ kind: 'tag', negate: true, value: 'vip' });
  const retail = ruleToClass({ kind: 'field', negate: false, field: 'company', value: 'Harbourline Retail' });
  const section = (cls: string, label: string) => `<mj-section css-class="keep-me ${cls}"><mj-column><mj-text>${label}</mj-text></mj-column></mj-section>`;
  const source = `<mjml><mj-body>${section(vip, 'VIP-ONLY')}${section(notVip, 'EVERYONE-ELSE')}<mj-section><mj-column><mj-text css-class="${retail}">RETAIL-ONLY</mj-text><mj-text>SHARED</mj-text></mj-column></mj-section></mj-body></mjml>`;
  const design = await call<{ id: string; html: string }>('POST', 'studio/designs', { name: 'EML-11 conditional', subject: 'Conditional', source });
  assert.equal(design.status, 201);
  assert.match(design.data.html, /<!--ov-if:1:[A-Za-z0-9_-]+-->/, 'markers survive compile and the sanitiser');
  assert.match(design.data.html, /class="keep-me"/, 'other classes are kept');
  assert.doesNotMatch(design.data.html, /ov-if--/);

  const [claire] = await searchContacts('claire');
  const [daniel] = await searchContacts('daniel');
  assert.ok(claire.tags.includes('vip') && !daniel.tags.includes('vip'));
  await upsertContact({ email: daniel.email, consent: 'opted_in', evidence: 'Unit test', source: 'test' });
  setMailTransport(undefined);
  const sent = await call<{ results: { to: string; messageId: string; status: string }[] }>('POST', `studio/designs/${design.data.id}/test`, { to: [claire.email, daniel.email] });
  const stored = async (index: number) => (await call<{ html: string }>('GET', `studio/messages/${sent.data.results[index].messageId}`)).data.html;
  const forClaire = await stored(0);
  const forDaniel = await stored(1);
  assert.match(forClaire, /VIP-ONLY/);
  assert.doesNotMatch(forClaire, /EVERYONE-ELSE|RETAIL-ONLY/);
  assert.match(forDaniel, /EVERYONE-ELSE/);
  assert.match(forDaniel, /RETAIL-ONLY/, 'field rules compare case-insensitively');
  assert.doesNotMatch(forDaniel, /VIP-ONLY/);
  assert.ok(forClaire.includes('SHARED') && forDaniel.includes('SHARED'));
  assert.doesNotMatch(forClaire + forDaniel, /<!--\/?ov-if/, 'markers never reach the inbox');

  const preview = await call<{ html: string }>('GET', `studio/designs/${design.data.id}/render?contactId=${claire.id}`);
  assert.match(preview.data.html, /VIP-ONLY/);
  assert.doesNotMatch(preview.data.html, /EVERYONE-ELSE/);
  const anonymous = await call<{ html: string }>('GET', `studio/designs/${design.data.id}/render`);
  assert.match(anonymous.data.html, /EVERYONE-ELSE/);
  assert.doesNotMatch(anonymous.data.html, /VIP-ONLY/);

  const exported = await call<{ html: string; notes: string[] }>('GET', `studio/designs/${design.data.id}/export?engine=listmonk`);
  assert.match(exported.data.html, /\{\{ if and \.Subscriber\.Attribs\.tags \(has "vip" \.Subscriber\.Attribs\.tags\) \}\}/);
  assert.match(exported.data.html, /\{\{ if not \(and \.Subscriber\.Attribs\.tags \(has "vip" \.Subscriber\.Attribs\.tags\)\) \}\}/);
  assert.match(exported.data.html, /\{\{ if eq \(lower \(print \.Subscriber\.Attribs\.company\)\) "harbourline retail" \}\}/);
  assert.ok(exported.data.notes.length >= 1);
  const body = studioNewsletterBody(exported.data.html);
  assert.equal((body.match(/\{\{ end \}\}/g) ?? []).length, 3, 'conditionals survive the newsletter sanitiser');
  assert.doesNotMatch(body, /&#123;&#123; (if|end)/);
  const mautic = await call<{ html: string; notes: string[] }>('GET', `studio/designs/${design.data.id}/export?engine=mautic`);
  assert.doesNotMatch(mautic.data.html, /VIP-ONLY|EVERYONE-ELSE|RETAIL-ONLY/);
  assert.match(mautic.data.notes[0], /3 conditional blocks were left out/);
});

test('EML-12 deliverability: every check is measured or unavailable with a reason, and link checks never reach private addresses', async () => {
  const { isPublicAddress, checkLink, designLinks } = await import('../../src/server/studio/deliverability');
  for (const address of ['10.0.0.1', '127.0.0.1', '169.254.169.254', '192.168.1.10', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1']) {
    assert.equal(isPublicAddress(address), false, address);
  }
  for (const address of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) assert.equal(isPublicAddress(address), true, address);
  assert.equal((await checkLink('http://127.0.0.1/admin')).status, 'skipped');
  assert.equal((await checkLink('http://[::1]/')).status, 'skipped');
  assert.equal((await checkLink('http://example.com:8080/')).status, 'skipped');
  assert.equal((await checkLink('ftp://example.com/file')).status, 'skipped');
  const local = await checkLink('http://localhost/');
  assert.equal(local.status, 'unreachable');
  assert.match(local.detail, /private or reserved/, 'a name that resolves to a private address is refused at connect time');
  assert.deepEqual(designLinks('<a href="https://a.example/x?y=1&amp;z=2">a</a><a href="{{unsubscribe_url}}">u</a><img src="https://a.example/i.png"><a href="mailto:x@y.z">m</a>'),
    ['https://a.example/x?y=1&z=2', 'https://a.example/i.png']);

  const report = await call<{ checks: { id: string; group: string; status: string; value: string; detail: string }[] }>('GET', 'studio/deliverability');
  assert.equal(report.status, 200);
  const ids = report.data.checks.map(check => check.id);
  for (const id of ['spf', 'dkim', 'dmarc', 'bounce', 'complaint', 'suppressions', 'native', 'consent', 'unengaged']) assert.ok(ids.includes(id), id);
  for (const check of report.data.checks) {
    assert.ok(['pass', 'warn', 'fail', 'info', 'unavailable'].includes(check.status), check.id);
    assert.ok(check.detail.length > 10, `${check.id} explains itself`);
    if (check.status === 'unavailable') assert.equal(check.value, 'Unavailable');
  }
  const bounce = report.data.checks.find(check => check.id === 'bounce')!;
  assert.equal(bounce.value, '1%', 'sample data: 12 bounces from 1,240 sent');
  assert.equal(report.data.checks.find(check => check.id === 'unengaged')!.status, 'unavailable');
  assert.match(report.data.checks.find(check => check.id === 'native')!.detail, /does not show inbox placement/);
});
