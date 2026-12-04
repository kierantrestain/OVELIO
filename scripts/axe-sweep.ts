// OVELIO 3.0 accessibility sweep (O3F-). Runs axe-core (WCAG 2.0/2.1/2.2 A and AA rules) on every navigation route of a
// running developer preview and writes the violations to JSON. Automated checks find a subset of WCAG issues; manual
// keyboard and screen-reader review is still required and is recorded separately.
//   node --import tsx scripts/axe-sweep.ts --out docs/release/evidence/ovelio-3/after/axe.json [--base http://localhost:3206] [--viewport 1440x900]
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { AxeBuilder } from '@axe-core/playwright';
import { chromium } from 'playwright';
import { workspaces } from '../src/components/nav';

const args = new Map<string, string>();
for (let index = 2; index < process.argv.length; index += 2) args.set(process.argv[index].replace(/^--/, ''), process.argv[index + 1]);
const base = args.get('base') ?? 'http://localhost:3206';
const out = args.get('out') ?? 'docs/release/evidence/ovelio-3/axe.json';
const [width, height] = (args.get('viewport') ?? '1440x900').split('x').map(Number);
const routes = [...new Set([...workspaces.flatMap(space => space.items.map(item => item.href)), ...(args.get('routes') ?? '').split(',').filter(Boolean)])];

async function main() {
  const browser = await chromium.launch(existsSync('/opt/pw-browsers/chromium') ? { executablePath: '/opt/pw-browsers/chromium' } : {});
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
  await context.request.post(base + '/api/auth/dev-login', { headers: { origin: new URL(base).origin } });
  const page = await context.newPage();
  const results: { route: string; violations: { id: string; impact: string | null; help: string; nodes: number; targets: string[] }[] }[] = [];
  for (const route of routes) {
    await page.goto(base + route);
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => undefined);
    await page.locator('[aria-busy="true"]').first().waitFor({ state: 'hidden', timeout: 6000 }).catch(() => undefined);
    // Legacy mode runs axe in the page itself; the default mode opens a helper page per run, which hung on pages with
    // many sandboxed preview frames. Frame contents (template previews) are third-party-like sample markup, not console UI.
    const run = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).setLegacyMode(true).exclude('iframe').analyze();
    const report = await Promise.race([run, new Promise<null>(resolve => setTimeout(() => resolve(null), 90_000))]);
    if (!report) {
      results.push({ route, violations: [{ id: 'sweep-timeout', impact: null, help: 'axe did not finish within 90 s; not checked', nodes: 0, targets: [] }] });
      process.stdout.write(`${route} TIMEOUT (not checked)\n`);
      continue;
    }
    results.push({
      route,
      violations: report.violations.map(item => ({ id: item.id, impact: item.impact ?? null, help: item.help, nodes: item.nodes.length, targets: item.nodes.slice(0, 3).map(node => node.target.join(' ')) })),
    });
    await mkdir(path.dirname(out), { recursive: true });
    await writeFile(out, JSON.stringify({ base, viewport: `${width}x${height}`, at: new Date().toISOString(), partial: true, results }, null, 1));
    process.stdout.write(`${route} ${report.violations.map(item => `${item.id}(${item.impact}:${item.nodes.length})`).join(' ') || 'clean'}\n`);
  }
  await browser.close();
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, JSON.stringify({ base, viewport: `${width}x${height}`, at: new Date().toISOString(), results }, null, 1));
}
void main().catch(error => { console.error(error); process.exit(1); });
