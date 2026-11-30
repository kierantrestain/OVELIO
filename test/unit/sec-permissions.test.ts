// SEC-01..SEC-04: the console permission matrix. Every endpoint registered with the console gateway is called through
// the real gateway (src/app/api/console/[...path]/route.ts) on the embedded database, in production mode (session
// cookies, APP_ORIGIN check) and in the developer preview (Auth0 preview cookies, request-origin check). Handlers never
// run here: every call must be refused before it reaches one. A new endpoint is covered automatically; a new write
// endpoint registered without a role (route() defaults to 'analyst') fails SEC-01 until it is given one.
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomBytes } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';

process.env.OVELIO_DEV_PREVIEW = 'true';
delete process.env.DATABASE_URL;
process.env.OVELIO_EMBEDDED_DB = 'true';
const ORIGIN = 'https://ovelio.test';
process.env.APP_ORIGIN = ORIGIN;

type Role = 'analyst' | 'marketer' | 'admin';
type Entry = { method: string; path: RegExp; role: Role };
type Dispatch = (request: Request, context: { params: Promise<{ path: string[] }> }) => Promise<Response>;

// Next's request scope (cookies(), after()) is an AsyncLocalStorage that its server runtime installs globally.
(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

const { workAsyncStorage } = await import('next/dist/server/app-render/work-async-storage.external.js');
const { workUnitAsyncStorage } = await import('next/dist/server/app-render/work-unit-async-storage.external.js');
const { createRequestStoreForAPI } = await import('next/dist/server/async-storage/request-store.js');
const { db } = await import('../../src/server/db');
const gateway = await import('../../src/app/api/console/[...path]/route') as unknown as Record<string, Dispatch | undefined>;
const { laneModules } = await import('../../src/server/platform/modules');
const { platformEndpoints } = await import('../../src/server/routes/platform');
const { overviewEndpoints } = await import('../../src/server/routes/overview');
const { audienceEndpoints } = await import('../../src/server/routes/audience');
const { campaignsEndpoints } = await import('../../src/server/routes/campaigns');
const { automationsEndpoints } = await import('../../src/server/routes/automations');
const { analyticsEndpoints } = await import('../../src/server/routes/analytics');
const { settingsEndpoints } = await import('../../src/server/routes/settings');
const { signAuth0PreviewUser } = await import('../../src/server/auth0');

after(async () => { await db.close(); });

// The same order the gateway matches in: native modules first, then the engine-backed console domains.
const native: Entry[] = [...platformEndpoints, ...laneModules.flatMap(lane => lane.endpoints)];
const engine: Entry[] = [...overviewEndpoints, ...audienceEndpoints, ...campaignsEndpoints, ...automationsEndpoints, ...analyticsEndpoints, ...settingsEndpoints];
const all = [...native, ...engine];
const rank: Record<Role, number> = { analyst: 1, marketer: 2, admin: 3 };
const label = (entry: Entry) => `${entry.method} ${entry.path.source}`;

/**
 * Writes an analyst may make. Each one only changes the caller's own state or is a read sent as POST. Anything else
 * that writes must be registered as route(..., 'marketer') or route(..., 'admin').
 */
const analystWrites = new Map<string, string>([
  ['POST ^platform\\/notifications\\/read$', 'marks the caller\'s own notifications read'],
  ['POST ^platform\\/marks\\/(star|recent)$', 'the caller\'s own favourites and recents'],
  ['DELETE ^platform\\/marks\\/star\\/(deal|contact|company|campaign|page|flow)\\/([0-9a-f-]{36}|\\d{1,18})$', 'the caller\'s own favourites'],
  ['PATCH ^platform\\/preferences$', 'the caller\'s own preferences'],
  ['POST ^websites\\/([0-9a-f-]+)\\/funnel$', 'a funnel report query sent as POST'],
  ['POST ^websites\\/([0-9a-f-]+)\\/breakdown$', 'a breakdown report query sent as POST'],
  ['POST ^channel-rules\\/test$', 'evaluates channel rules against a sample without saving'],
]);

/** Workspace administration: secrets, team, signing keys, domains, tax and refunds. Writes here must be admin-only. */
const adminOnly = /^(settings|api-keys|webhooks|journeys\/hooks|sites\/domains(\/[^/]+)?$|revenue\/(settings|tax-rates)|revenue\/payments\/[^/]+\/refund|channels\/settings)/;

/** A path that the entry's pattern matches, built from the pattern itself (anchors, groups, classes, quantifiers). */
function sample(pattern: RegExp): string {
  const source = pattern.source.replace(/^\^/, '').replace(/\$$/, '');
  let index = 0;
  const escape = (char: string) => ({ d: '1', w: 'a', s: ' ' } as Record<string, string>)[char] ?? char;
  const classFirst = (body: string) => {
    if (body.startsWith('^')) return 'a';
    return body[0] === '\\' ? escape(body[1]) : body[0];
  };
  const alternatives = (): string => {
    const first = sequence();
    while (source[index] === '|') { index++; sequence(); }
    return first;
  };
  const sequence = (): string => {
    let out = '';
    while (index < source.length && source[index] !== '|' && source[index] !== ')') {
      let atom: string;
      const char = source[index];
      if (char === '(') {
        index++;
        if (source.startsWith('?:', index)) index += 2;
        else if (source[index] === '?') throw new Error(`Unsupported group in ${pattern.source}`);
        atom = alternatives();
        index++;
      } else if (char === '[') {
        const end = source.indexOf(']', index + 2);
        atom = classFirst(source.slice(index + 1, end));
        index = end + 1;
      } else if (char === '\\') {
        atom = escape(source[index + 1]);
        index += 2;
      } else {
        atom = char === '.' ? 'a' : char;
        index++;
      }
      const quantifier = /^(?:\{(\d+)(?:,\d*)?\}|[+*?])\??/.exec(source.slice(index));
      let count = 1;
      if (quantifier) {
        index += quantifier[0].length;
        count = quantifier[1] !== undefined ? Number(quantifier[1]) : quantifier[0][0] === '+' ? 1 : 0;
      }
      out += atom.repeat(count);
    }
    return out;
  };
  return alternatives();
}

/** The entry the gateway would dispatch a request to, by the same first-match rule. */
const resolve = (entries: Entry[], method: string, path: string) => entries.find(entry => entry.method === method && entry.path.test(path));

const workStore = { route: '/api/console/[...path]', page: '/api/console/[...path]/route', afterContext: { after: () => undefined } };

async function call(method: string, path: string, options: { cookie?: string; origin?: string | null } = {}) {
  const headers = new Headers({ host: new URL(ORIGIN).host, 'x-forwarded-proto': 'https' });
  if (options.cookie) headers.set('cookie', options.cookie);
  if (options.origin) headers.set('origin', options.origin);
  if (method !== 'GET') headers.set('content-type', 'application/json');
  const url = `${ORIGIN}/api/console/${path}`;
  const request = new Request(url, { method, headers, body: method === 'GET' ? undefined : '{}' });
  const handler = gateway[method];
  assert.ok(handler, `the gateway exports ${method}`);
  const store = (createRequestStoreForAPI as unknown as (...args: unknown[]) => object)({ headers }, new URL(url), undefined, undefined, undefined);
  const run = () => handler(request, { params: Promise.resolve({ path: path.split('/') }) });
  const response = await (workAsyncStorage.run as (store: unknown, fn: () => unknown) => Promise<Response>)(workStore,
    () => (workUnitAsyncStorage.run as (store: unknown, fn: () => unknown) => Promise<Response>)(store, run));
  return { status: response.status, error: ((await response.json().catch(() => ({}))) as { error?: string }).error ?? '' };
}

const originError = 'Open this page from the configured OVELIO address and try again.';
const preview = () => { process.env.OVELIO_DEV_PREVIEW = 'true'; };
const production = () => { delete process.env.OVELIO_DEV_PREVIEW; };

// Sessions for the preview team (seeded on boot): Liam is an analyst, Maya a marketer, the developer user an admin.
await db.query('SELECT 1');
const sessions: Record<Role, string> = { analyst: '', marketer: '', admin: '' };
const team: Record<Role, { id: string; email: string; name: string }> = {
  admin: { id: '00000000-0000-4000-8000-000000000001', email: 'dev@ovelio.test', name: 'Developer Test' },
  marketer: { id: '00000000-0000-4000-8000-000000000002', email: 'maya@ovelio.test', name: 'Maya Chen' },
  analyst: { id: '00000000-0000-4000-8000-000000000003', email: 'liam@ovelio.test', name: 'Liam Brooks' },
};
for (const role of Object.keys(sessions) as Role[]) {
  const token = randomBytes(32).toString('base64url');
  await db.query(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '1 hour')`,
    [createHash('sha256').update(token).digest('hex'), team[role].id]);
  sessions[role] = `ovelio_session=${token}`;
}

test('SEC-01 every console write endpoint names a role above analyst unless it only touches the caller\'s own state', () => {
  assert.ok(native.length > 250 && engine.length > 200, `endpoints enumerated (${native.length} native, ${engine.length} engine)`);
  const unexplained = all.filter(entry => entry.method !== 'GET' && entry.role === 'analyst' && !analystWrites.has(label(entry))).map(label);
  assert.deepEqual(unexplained, [], 'write endpoints registered without a marketer or admin role');
  const stale = [...analystWrites.keys()].filter(key => !all.some(entry => label(entry) === key && entry.role === 'analyst'));
  assert.deepEqual(stale, [], 'allow-list entries that no longer match an analyst endpoint');
  const weakAdmin = all.filter(entry => entry.method !== 'GET' && adminOnly.test(sample(entry.path)) && entry.role !== 'admin'
    && !/^sites\/domains\/[^/]+\/verify$/.test(sample(entry.path))).map(label);
  assert.deepEqual(weakAdmin, [], 'workspace administration writes must be admin-only');
  for (const entry of all) assert.ok(['analyst', 'marketer', 'admin'].includes(entry.role), `${label(entry)} has a known role`);
});

test('SEC-02 every registered method is served by the gateway and every pattern resolves to a reachable path', () => {
  for (const method of new Set(all.map(entry => entry.method))) assert.equal(typeof gateway[method], 'function', `gateway exports ${method}`);
  for (const entry of all) {
    const path = sample(entry.path);
    assert.ok(entry.path.test(path), `sample path ${path} matches ${label(entry)}`);
  }
});

test('SEC-03 production gateway: signed-out calls get 401, analysts and marketers are refused above their role, cross-origin writes are refused', async () => {
  production();
  try {
    let checked = 0;
    for (const entry of all) {
      const path = sample(entry.path);
      const target = resolve(native, entry.method, path) ?? resolve(engine, entry.method, path)!;
      const signedOut = await call(entry.method, path, { origin: ORIGIN });
      assert.equal(signedOut.status, 401, `signed out ${entry.method} ${path}`);
      if (rank[target.role] > rank.analyst) {
        const analyst = await call(entry.method, path, { cookie: sessions.analyst, origin: ORIGIN });
        assert.equal(analyst.status, 403, `analyst ${entry.method} ${path} (${target.role})`);
      }
      if (target.role === 'admin') {
        const marketer = await call(entry.method, path, { cookie: sessions.marketer, origin: ORIGIN });
        assert.equal(marketer.status, 403, `marketer ${entry.method} ${path}`);
      }
      if (entry.method !== 'GET') {
        for (const origin of ['https://attacker.example', null]) {
          const forged = await call(entry.method, path, { cookie: sessions.admin, origin });
          assert.deepEqual(forged, { status: 403, error: originError }, `cross-origin ${entry.method} ${path} from ${origin}`);
        }
      }
      checked++;
    }
    assert.equal(checked, all.length);
  } finally {
    preview();
  }
});

test('SEC-04 preview gateway applies the same roles, including to the sample-data stand-ins for engine endpoints', async () => {
  Object.assign(process.env, { AUTH0_DOMAIN: 'ovelio-test.eu.auth0.com', AUTH0_CLIENT_ID: 'sec-04-client', AUTH0_CLIENT_SECRET: randomBytes(32).toString('hex') });
  try {
    const { getAuth0Config } = await import('../../src/server/auth0');
    const config = getAuth0Config()!;
    const cookie = (role: Role) => `ovelio_auth0_preview=${signAuth0PreviewUser({ ...team[role], role, disabled: false } as never, config)}`;
    for (const entry of all) {
      const path = sample(entry.path);
      // In the preview, engine domains are served by sample data under the engine endpoint's role.
      const target = resolve(native, entry.method, path) ?? resolve(engine, entry.method, path)!;
      const signedOut = await call(entry.method, path, { origin: ORIGIN });
      assert.equal(signedOut.status, 401, `preview signed out ${entry.method} ${path}`);
      if (rank[target.role] > rank.analyst) {
        assert.equal((await call(entry.method, path, { cookie: cookie('analyst'), origin: ORIGIN })).status, 403, `preview analyst ${entry.method} ${path}`);
      }
      if (target.role === 'admin') {
        assert.equal((await call(entry.method, path, { cookie: cookie('marketer'), origin: ORIGIN })).status, 403, `preview marketer ${entry.method} ${path}`);
      }
      if (entry.method !== 'GET') {
        const forged = await call(entry.method, path, { cookie: cookie('admin'), origin: 'https://attacker.example' });
        assert.deepEqual(forged, { status: 403, error: originError }, `preview cross-origin ${entry.method} ${path}`);
      }
    }
  } finally {
    for (const key of ['AUTH0_DOMAIN', 'AUTH0_CLIENT_ID', 'AUTH0_CLIENT_SECRET']) delete process.env[key];
  }
});

test('SEC-04 public endpoints that accept writes are rate limited before they do any work', () => {
  const root = join(process.cwd(), 'src/app/api/public');
  const routes: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name === 'route.ts') routes.push(full);
    }
  };
  walk(root);
  assert.ok(routes.length >= 8, 'public routes found');
  const writes = routes.filter(file => /export\s+(async\s+)?function\s+(POST|PUT|PATCH|DELETE)\b|as\s+(POST|PUT|PATCH|DELETE)\b/.test(readFileSync(file, 'utf8')));
  assert.ok(writes.length >= 5, 'public write routes found');
  const unlimited = writes.filter(file => !/\brateLimit\(/.test(readFileSync(file, 'utf8'))).map(file => file.slice(root.length + 1));
  assert.deepEqual(unlimited, [], 'public write routes without a rate limit');
});
