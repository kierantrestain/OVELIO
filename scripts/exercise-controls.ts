// OVELIO 3.0 control exerciser (O3F-). On a running developer preview (sample data, nothing leaves the machine), opens
// every navigation route, then clicks each visible, enabled, non-destructive button-like control in turn on a fresh
// load and records what happened: a dialog/menu/drawer opened, the URL changed, a console API request was made, the
// DOM changed, or nothing at all ("inert"). Links are checked by fetching their targets. Page errors and console API
// 5xx responses after a click are recorded as failures.
//
// Destructive or outward-facing controls (delete, archive, send, launch, publish, sign out, disconnect …) are not
// clicked; they are listed as "skipped (destructive)" and covered by named unit and journey tests instead.
//
//   node --import tsx scripts/exercise-controls.ts --out docs/release/evidence/ovelio-3/after/exercise.json [--base http://localhost:3206]
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import type { Page } from 'playwright';
import { workspaces } from '../src/components/nav';

const args = new Map<string, string>();
for (let index = 2; index < process.argv.length; index += 2) args.set(process.argv[index].replace(/^--/, ''), process.argv[index + 1]);
const base = args.get('base') ?? 'http://localhost:3206';
const out = args.get('out') ?? 'docs/release/evidence/ovelio-3/exercise.json';
const only = args.get('routes')?.split(',');
const routes = only ?? [...new Set(workspaces.flatMap(space => space.items.map(item => item.href)))];
const destructive = /delete|remove|archive|discard|sign out|log out|disconnect|revoke|send( |$)|send now|launch|publish|unpublish|start sending|cancel campaign|refund|void|merge|reset|retry all|deactivate|disable/i;

type Outcome = 'dialog' | 'navigated' | 'request' | 'dom-change' | 'inert' | 'error' | 'skipped (destructive)' | 'not clickable';
type Result = { route: string; control: string; role: string; outcome: Outcome; detail?: string };

const selector = 'button:not([disabled]):not([aria-disabled="true"]), [role="button"]:not([aria-disabled="true"]), [role="tab"], [role="switch"], [role="checkbox"]:not(input), summary';

async function settle(page: Page) {
  await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => undefined);
  await page.locator('[aria-busy="true"]').first().waitFor({ state: 'hidden', timeout: 5000 }).catch(() => undefined);
}

async function controlsOn(page: Page) {
  return page.evaluate(sel => {
    const seen = new Map<string, number>();
    return [...document.querySelectorAll<HTMLElement>(sel)].flatMap(element => {
      const rect = element.getBoundingClientRect();
      if (!rect.width || !rect.height || getComputedStyle(element).visibility === 'hidden') return [];
      if (element.closest('header, nav, [role="navigation"], .ov-subnav')) return []; // shell chrome is exercised once, separately
      const name = (element.getAttribute('aria-label') || element.textContent || element.getAttribute('title') || '').replace(/\s+/g, ' ').trim().slice(0, 80);
      const role = element.getAttribute('role') || element.tagName.toLowerCase();
      const key = role + '|' + name;
      const index = seen.get(key) ?? 0;
      seen.set(key, index + 1);
      return index < 3 ? [{ name, role, index }] : []; // repeated row controls: the first three are representative
    });
  }, selector);
}

async function main() {
  const browser = await chromium.launch(existsSync('/opt/pw-browsers/chromium') ? { executablePath: '/opt/pw-browsers/chromium' } : {});
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await context.request.post(base + '/api/auth/dev-login', { headers: { origin: new URL(base).origin } });
  const page = await context.newPage();
  const results: Result[] = [];
  const links = new Map<string, number>();

  for (const route of routes) {
    await page.goto(base + route);
    await settle(page);
    const hrefs = await page.$$eval('a[href^="/"]', anchors => [...new Set(anchors.map(anchor => anchor.getAttribute('href')!.split('#')[0]))]);
    for (const href of hrefs) {
      if (links.has(href) || href.startsWith('/api/')) continue;
      const response = await context.request.get(base + href, { maxRedirects: 3 }).catch(() => null);
      links.set(href, response?.status() ?? 0);
    }
    const controls = await controlsOn(page);
    for (const control of controls) {
      if (destructive.test(control.name)) { results.push({ route, control: control.name, role: control.role, outcome: 'skipped (destructive)' }); continue; }
      await page.goto(base + route);
      await settle(page);
      const errors: string[] = [];
      let requests = 0;
      const onError = (error: Error) => errors.push(error.message);
      const onResponse = (response: { url(): string; status(): number; request(): { method(): string } }) => {
        const url = new URL(response.url());
        if (url.pathname.startsWith('/api/console')) { requests += 1; if (response.status() >= 500) errors.push(`HTTP ${response.status()} ${response.request().method()} ${url.pathname}`); }
      };
      page.on('pageerror', onError);
      page.on('response', onResponse);
      const target = page.locator(selector).filter({ hasText: control.name || undefined }).nth(control.index);
      await page.keyboard.press('Escape').catch(() => undefined);
      const fallback = control.name ? page.getByRole(control.role === 'button' || control.role === 'summary' ? 'button' : control.role as never, { name: control.name, exact: true }).nth(control.index) : target;
      const locator = (await fallback.count().catch(() => 0)) ? fallback : target;
      const before = await page.evaluate(() => ({ url: location.href, html: document.querySelector('main')?.innerHTML.length ?? 0, dialogs: document.querySelectorAll('[role="dialog"], [role="menu"], [role="listbox"], [role="tooltip"], dialog[open], [popover]:popover-open').length }));
      const expandedBefore = await locator.getAttribute('aria-expanded').catch(() => null);
      let outcome: Outcome = 'inert';
      let detail: string | undefined;
      try {
        await locator.click({ timeout: 3000 });
        await page.waitForTimeout(500);
        await settle(page);
        const after = await page.evaluate(() => ({ url: location.href, html: document.querySelector('main')?.innerHTML.length ?? 0, dialogs: document.querySelectorAll('[role="dialog"], [role="menu"], [role="listbox"], [role="tooltip"], dialog[open], [popover]:popover-open').length }));
        const expandedAfter = await locator.getAttribute('aria-expanded').catch(() => null);
        if (errors.length) { outcome = 'error'; detail = errors.join(' | ').slice(0, 300); }
        else if (after.dialogs > before.dialogs || (expandedAfter !== expandedBefore && expandedAfter === 'true')) outcome = 'dialog';
        else if (after.url !== before.url) { outcome = 'navigated'; detail = new URL(after.url).pathname; }
        else if (requests) outcome = 'request';
        else if (after.html !== before.html) outcome = 'dom-change';
      } catch (error) {
        outcome = 'not clickable';
        detail = error instanceof Error ? error.message.split('\n')[0].slice(0, 160) : String(error);
      }
      page.off('pageerror', onError);
      page.off('response', onResponse);
      results.push({ route, control: control.name, role: control.role, outcome, detail });
    }
    const summary = results.filter(item => item.route === route).reduce<Record<string, number>>((all, item) => ({ ...all, [item.outcome]: (all[item.outcome] ?? 0) + 1 }), {});
    process.stdout.write(`${route} ${JSON.stringify(summary)}\n`);
  }
  await browser.close();
  const brokenLinks = [...links].filter(([, status]) => status >= 400 || status === 0).map(([href, status]) => ({ href, status }));
  const totals = results.reduce<Record<string, number>>((all, item) => ({ ...all, [item.outcome]: (all[item.outcome] ?? 0) + 1 }), {});
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, JSON.stringify({ base, at: new Date().toISOString(), totals, linksChecked: links.size, brokenLinks, results }, null, 1));
  console.log(JSON.stringify({ totals, linksChecked: links.size, brokenLinks: brokenLinks.length }));
}
void main().catch(error => { console.error(error); process.exit(1); });
