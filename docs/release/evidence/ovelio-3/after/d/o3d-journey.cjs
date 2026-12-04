// O3D preview journey: template -> edit -> run checks -> publish, screenshots at 1440/768/390.
const { chromium } = require('playwright');
const path = require('node:path');
const base = 'http://localhost:3213';
const out = process.argv[2];
const log = (...a) => console.log('[o3d]', ...a);

async function signIn(context) {
  const r = await context.request.post(`${base}/api/auth/dev-login`, { headers: { origin: base } });
  if (!r.ok()) throw new Error(`dev-login ${r.status()}`);
}
async function shot(page, name) { await page.waitForTimeout(600); await page.screenshot({ path: path.join(out, name), fullPage: false }); log('shot', name); }
async function checks(page, id) {
  const r = await page.request.get(`${base}/api/console/sites/pages/${id}/checks`);
  return r.json();
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  for (const [width, height] of [[1440, 900], [768, 1024], [390, 844]]) {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2 });
    await signIn(context);
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(`${width}: ${e.message}`));
    await page.goto(`${base}/sites?create=page`);
    await page.getByRole('button', { name: 'Use template' }).first().waitFor({ timeout: 30000 });
    await shot(page, `${width}-01-template-gallery.png`);

    // Device preview modal
    await page.getByRole('button', { name: 'Preview' }).nth(1).click();
    await page.getByRole('radio', { name: 'Mobile' }).or(page.getByRole('button', { name: 'Mobile' })).first().click().catch(() => {});
    await shot(page, `${width}-02-template-preview.png`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);

    // One-click use
    await page.getByRole('button', { name: 'Use template' }).nth(1).click();
    await page.waitForURL(/\/studio\/page\//, { timeout: 30000 });
    const pageId = page.url().split('/studio/page/')[1].split(/[/?#]/)[0];
    log(width, 'page', pageId);
    await page.locator('.gjs-frame').waitFor({ timeout: 30000 });
    await page.waitForTimeout(1500);
    await shot(page, `${width}-03-builder.png`);

    // Insert a testimonials block (needs real content) after the selected section
    const insertTab = page.getByRole('tab', { name: 'Insert' });
    if (await insertTab.count()) await insertTab.click().catch(() => {});
    const find = page.getByLabel('Find a section');
    if (await find.isVisible().catch(() => false)) {
      await find.fill('testimon');
      await page.locator('.ov-sites-insert-item, [data-block]').first().click().catch(e => log('insert click', e.message));
      await page.waitForTimeout(800);
      await shot(page, `${width}-04-inserted-section.png`);
    } else log(width, 'insert panel not visible at this width');

    // Run checks through the publish drawer
    await page.getByRole('button', { name: /^(Publish|Update)$/ }).click();
    await page.getByText(/blocking check|All checks passed|ready to publish/i).first().waitFor({ timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(1500);
    await shot(page, `${width}-05-publish-checks.png`);
    let report = await checks(page, pageId);
    log(width, 'ready', report.ready, 'fails', report.checks.filter(c => c.status === 'fail').map(c => `${c.id}: ${c.label}`));

    // Clear placeholder notices the way a marketer would after replacing content: mark as "my content" in the editor.
    if (!report.ready) {
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Close' }).click().catch(() => {});
      for (let i = 0; i < 20; i += 1) {
        const next = page.getByRole('button', { name: /placeholders? to replace/ });
        if (!(await next.count())) break;
        await next.first().click();
        const done = page.getByRole('button', { name: 'Done, it’s my content' });
        if (!(await done.count())) break;
        await done.first().click();
        await page.waitForTimeout(250);
      }
      await page.getByRole('button', { name: /^(Publish|Update)$/ }).click();
      await page.waitForTimeout(2500);
      report = await checks(page, pageId);
      log(width, 'after fixes ready', report.ready, 'fails', report.checks.filter(c => c.status === 'fail').map(c => `${c.id}: ${c.label}`));
    }
    await shot(page, `${width}-06-checks-after-fixes.png`);
    const publish = page.getByRole('button', { name: /Publish now|Publish changes/ });
    if (report.ready && await publish.isEnabled()) {
      await publish.click();
      await page.getByText(/Published/).first().waitFor({ timeout: 30000 });
      await page.waitForTimeout(1000);
      await shot(page, `${width}-07-published.png`);
      const detail = await (await page.request.get(`${base}/api/console/sites/pages/${pageId}`)).json();
      const live = await page.request.get(`${base}/s/${detail.slug}`);
      log(width, 'published status', detail.status, 'live', `/s/${detail.slug}`, live.status());
      const visitor = await context.newPage();
      await visitor.goto(`${base}/s/${detail.slug}`);
      await shot(visitor, `${width}-08-live-page.png`);
    } else log(width, 'publish button disabled — still blocked');
    await context.close();
  }
  log('page errors', errors);
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
