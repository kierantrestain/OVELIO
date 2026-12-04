// OVELIO 3.0 evidence capture (F-01). Signs in to a running developer preview, visits every navigation route at
// desktop (1440×900), tablet (768×1024) and mobile (390×844), saves a screenshot per route and viewport, and records
// every visible interactive control (role, accessible name, disabled state, target) into a JSON inventory.
//
//   OVELIO_DEV_PREVIEW=true npx next start -p 3206 &
//   node --import tsx scripts/capture-ui.ts --out docs/release/evidence/ovelio-3/before [--base http://localhost:3206]
//
// The inventory lists what is on screen; it does not claim a control works. Status is assigned in the tracker from
// named tests and manual checks.
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { workspaces } from '../src/components/nav';

const args = new Map<string, string>();
for (let index = 2; index < process.argv.length; index += 2) args.set(process.argv[index].replace(/^--/, ''), process.argv[index + 1]);
const base = args.get('base') ?? 'http://localhost:3206';
const out = args.get('out') ?? 'docs/release/evidence/ovelio-3/capture';
const only = args.get('viewports')?.split(',');
const screenshots = args.get('screenshots') !== 'false';

const viewports = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'mobile', width: 390, height: 844 },
].filter(item => !only || only.includes(item.name));

const extra = (args.get('routes') ?? '').split(',').filter(Boolean);
const routes = [...new Set([...workspaces.flatMap(space => [space.href, ...space.items.map(item => item.href)]), ...extra])];

type Control = { role: string; name: string; disabled: boolean; href?: string; tag: string };

async function main() {
  const browser = await chromium.launch(existsSync('/opt/pw-browsers/chromium') ? { executablePath: '/opt/pw-browsers/chromium' } : {});
  const inventory: { route: string; viewport: string; title: string; status: number; errors: string[]; overflow: boolean; controls: Control[] }[] = [];
  for (const viewport of viewports) {
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, reducedMotion: 'reduce', colorScheme: 'light' });
    const login = await context.request.post(base + '/api/auth/dev-login', { headers: { origin: new URL(base).origin } });
    if (!login.ok()) throw new Error(`Preview sign-in failed: HTTP ${login.status()}`);
    const page = await context.newPage();
    for (const route of routes) {
      const errors: string[] = [];
      const onError = (error: Error) => errors.push('pageerror: ' + error.message);
      const onConsole = (message: { type(): string; text(): string }) => { if (message.type() === 'error') errors.push('console: ' + message.text().slice(0, 200)); };
      page.on('pageerror', onError);
      page.on('console', onConsole);
      const response = await page.goto(base + route).catch(() => null);
      await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => undefined);
      await page.locator('[aria-busy="true"]').first().waitFor({ state: 'hidden', timeout: 6000 }).catch(() => undefined);
      const title = (await page.locator('h1').first().textContent({ timeout: 2000 }).catch(() => '')) ?? '';
      const controls = await page.evaluate(() => {
        const selector = 'a[href], button, input, select, textarea, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="switch"], [role="checkbox"], [role="radio"], [role="combobox"], [tabindex="0"]';
        const seen = new Set<Element>();
        const found: { role: string; name: string; disabled: boolean; href?: string; tag: string }[] = [];
        for (const element of document.querySelectorAll<HTMLElement>(selector)) {
          if (seen.has(element)) continue;
          seen.add(element);
          const rect = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          if (!rect.width || !rect.height || style.visibility === 'hidden' || style.display === 'none') continue;
          const labelledBy = element.getAttribute('aria-labelledby');
          const name = (element.getAttribute('aria-label')
            || (labelledBy ? labelledBy.split(' ').map(id => document.getElementById(id)?.textContent ?? '').join(' ') : '')
            || (element instanceof HTMLInputElement && element.labels?.[0]?.textContent)
            || element.getAttribute('title')
            || element.textContent
            || (element as HTMLInputElement).placeholder
            || '').replace(/\s+/g, ' ').trim().slice(0, 80);
          const role = element.getAttribute('role') || (element.tagName === 'A' ? 'link' : element.tagName === 'BUTTON' ? 'button' : element.tagName === 'INPUT' ? `input:${(element as HTMLInputElement).type}` : element.tagName.toLowerCase());
          found.push({
            role, name, tag: element.tagName.toLowerCase(),
            disabled: element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true',
            href: element instanceof HTMLAnchorElement ? element.getAttribute('href') ?? undefined : undefined,
          });
        }
        return found;
      });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      inventory.push({ route, viewport: viewport.name, title: title.trim(), status: response?.status() ?? 0, errors, overflow, controls });
      if (screenshots) {
        const file = path.join(out, 'screens', viewport.name, (route.replace(/^\//, '').replace(/\//g, '__') || 'root') + '.png');
        await mkdir(path.dirname(file), { recursive: true });
        await page.screenshot({ path: file, fullPage: false });
      }
      page.off('pageerror', onError);
      page.off('console', onConsole);
      process.stdout.write(`${viewport.name} ${route} ${response?.status() ?? 'ERR'} controls=${controls.length}${errors.length ? ' errors=' + errors.length : ''}${overflow ? ' OVERFLOW' : ''}\n`);
    }
    await context.close();
  }
  await browser.close();
  await mkdir(out, { recursive: true });
  await writeFile(path.join(out, 'controls.json'), JSON.stringify(inventory, null, 1));
}

void main().catch(error => { console.error(error); process.exit(1); });
