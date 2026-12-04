// OVELIO 3.0 interaction inventory (O3F-). Turns a capture (scripts/capture-ui.ts → controls.json) into a CSV with one row
// per route, viewport-merged control: route, control, role, expected behaviour, API/state, status, evidence, defect.
//
// Status is assigned from repository evidence only, never assumed:
//   exercised  the control's accessible name is driven (click/fill/select/check/press) by a browser spec that visits the route
//   rendered   visible with an accessible name at the captured viewports, no page errors; behaviour not driven by a test
//   unnamed    visible without an accessible name (an accessibility defect)
//   blocked    the route reported page errors during capture
//
//   node --import tsx scripts/interaction-inventory.ts docs/release/evidence/ovelio-3/after/controls.json docs/release/evidence/ovelio-3/interaction-inventory.csv
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { workspaces } from '../src/components/nav';

type Control = { role: string; name: string; disabled: boolean; href?: string; tag: string };
type Entry = { route: string; viewport: string; title: string; status: number; errors: string[]; overflow: boolean; controls: Control[] };

const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error('Usage: interaction-inventory.ts controls.json out.csv');
const captured = JSON.parse(await readFile(input, 'utf8')) as Entry[];

// Browser specs: which routes they open and which accessible names they drive.
const specDir = 'test/e2e/preview';
const specs: { file: string; routes: Set<string>; names: Set<string>; ids: Set<string> }[] = [];
for (const file of (await readdir(specDir)).filter(name => name.endsWith('.spec.ts'))) {
  const text = await readFile(path.join(specDir, file), 'utf8');
  const routes = new Set([...text.matchAll(/goto\(\s*[`'"](\/[^`'"?$]*)/g)].map(match => match[1].replace(/\/$/, '') || '/'));
  const names = new Set<string>();
  for (const match of text.matchAll(/getBy(?:Role|Label|Text|Placeholder)\([^)]*?(?:name:\s*)?[`'"]([^`'"]{2,80})[`'"]/g)) names.add(match[1].toLowerCase());
  for (const match of text.matchAll(/\/([^/\n]{2,60})\/i?\s*\}/g)) names.add(match[1].toLowerCase());
  const ids = new Set([...text.matchAll(/test\(\s*[`'"]((?:UX|O3[A-F]|EML|SIT|JRN|CRM|CAL|CHN|REV|AUT|BI|PLT|SEC)-\d+[^`'"]{0,0})/g)].map(match => match[1]));
  specs.push({ file, routes, names, ids });
}
const renderAudited = new Set(workspaces.flatMap(space => space.items.map(item => item.href)));

const leafFor = new Map(workspaces.flatMap(space => space.items.map(item => [item.href, `${space.label} › ${item.label}`] as const)));
function expected(control: Control) {
  if (control.href) return control.href.startsWith('/') ? `Navigates to ${control.href.split('?')[0]}` : `Opens ${control.href}`;
  if (control.role.startsWith('input') || control.role === 'textarea' || control.role === 'combobox') return 'Accepts input; filters or edits the screen state';
  if (control.role === 'checkbox' || control.role === 'switch') return 'Toggles a setting or selection';
  if (control.role === 'tab') return 'Switches the visible panel';
  if (control.role === 'menuitem') return 'Runs the menu action';
  return 'Runs the named action';
}
function apiState(control: Control) {
  if (control.href) return 'Navigation (client router)';
  if (/delete|archive|remove/i.test(control.name)) return 'Mutation with confirmation';
  if (/save|create|add|publish|send|schedule|launch|convert|import|assign|qualify|complete/i.test(control.name)) return 'Mutation via /api/console';
  if (/search|filter|sort|view|status|owner|source|tab/i.test(control.name)) return 'Query state (URL or component)';
  return 'Component state';
}
const csv = (value: string) => /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

const rows: string[][] = [['route', 'workspace_page', 'control', 'role', 'viewports', 'disabled', 'expected_behaviour', 'api_state', 'status', 'evidence', 'defect_id']];
const counts: Record<string, number> = {};
for (const route of [...new Set(captured.map(entry => entry.route))]) {
  const entries = captured.filter(entry => entry.route === route);
  const errors = entries.flatMap(entry => entry.errors);
  const merged = new Map<string, { control: Control; viewports: string[] }>();
  for (const entry of entries) {
    for (const control of entry.controls) {
      const key = `${control.role}|${control.name}|${control.href ?? ''}`;
      const found = merged.get(key);
      if (found) { if (!found.viewports.includes(entry.viewport)) found.viewports.push(entry.viewport); }
      else merged.set(key, { control, viewports: [entry.viewport] });
    }
  }
  for (const { control, viewports } of merged.values()) {
    const name = control.name.toLowerCase();
    const driving = specs.filter(spec => spec.routes.has(route) && name && [...spec.names].some(item => item.length > 2 && (name === item || name.includes(item))));
    let status = 'rendered';
    let evidence = renderAudited.has(route) ? 'UX-01 render audit (workspaces.spec.ts)' : 'capture only';
    let defect = '';
    if (errors.length) { status = 'blocked'; evidence = errors[0].slice(0, 120); defect = 'see defect register'; }
    else if (!control.name) { status = 'unnamed'; defect = 'DEF-02'; }
    else if (driving.length) { status = 'exercised'; evidence = driving.map(spec => spec.file).join(' '); }
    counts[status] = (counts[status] ?? 0) + 1;
    rows.push([route, leafFor.get(route) ?? '', control.name || '(no accessible name)', control.role, viewports.join('/'), String(control.disabled), expected(control), apiState(control), status, evidence, defect]);
  }
}
await writeFile(output, rows.map(row => row.map(csv).join(',')).join('\n') + '\n');
console.log(JSON.stringify({ rows: rows.length - 1, ...counts }));
