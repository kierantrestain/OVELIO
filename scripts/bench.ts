// PERF-01: representative-volume benchmark of OVELIO's own PostgreSQL code paths.
//
//   DATABASE_URL=postgres://… OVELIO_ADMIN_EMAIL=… OVELIO_ADMIN_PASSWORD=… npm run migrate
//   DATABASE_URL=postgres://… node --import tsx scripts/bench.ts [--scale 1] [--iterations 15]
//
// Seeds synthetic records (example.test addresses, names prefixed "Bench") into an EMPTY database, then times the
// application functions behind the CRM board, deal list, forecast, timelines and analytics, and measures write
// throughput through the same contracts the console uses. It refuses to run against a database that already holds
// deals, so it can never touch customer data. Results are printed as JSON for the release evidence.
import { performance } from 'node:perf_hooks';
import { cpus, totalmem } from 'node:os';

if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL to an empty, migrated PostgreSQL database.');
delete process.env.OVELIO_DEV_PREVIEW;

const arg = (name: string, fallback: number) => {
  const index = process.argv.indexOf('--' + name);
  return index > 0 ? Number(process.argv[index + 1]) : fallback;
};
const scale = arg('scale', 1);
const iterations = arg('iterations', 15);
const volume = {
  users: 25, campaigns: 60,
  deals: Math.round(50_000 * scale), stageMoves: Math.round(150_000 * scale),
  events: Math.round(2_000_000 * scale), activities: Math.round(300_000 * scale), tasks: Math.round(60_000 * scale),
};

const { db } = await import('../src/server/db');
const { dealBoard, listDeals } = await import('../src/server/crm/deals');
const { forecast: crmForecast } = await import('../src/server/crm/forecast');
const { listEvents, emitEvent } = await import('../src/server/events');
const { createDeal, moveDeal, createTask } = await import('../src/server/records');
const { parseInsightsQuery } = await import('../src/server/insights/params');
const { sales } = await import('../src/server/insights/sales');
const { summary } = await import('../src/server/insights/summary');
const { marketing } = await import('../src/server/insights/marketing');
const { attribution } = await import('../src/server/insights/attribution');
const { home } = await import('../src/server/insights/home');

const existing = await db.query<{ n: string }>('SELECT count(*) AS n FROM deals');
if (Number(existing.rows[0].n) > 0) throw new Error('The benchmark only runs on an empty database (deals table is not empty).');

async function timed(label: string, fn: () => Promise<unknown>) {
  const start = performance.now();
  await fn();
  const ms = performance.now() - start;
  console.error(`${label}: ${(ms / 1000).toFixed(1)} s`);
  return ms;
}

// ---- Seed ---------------------------------------------------------------------------------------------------------
const seedMs: Record<string, number> = {};
seedMs.users = await timed('users', () => db.query(
  `INSERT INTO users (email, name, role, password_hash) SELECT 'bench-rep-' || g || '@example.test', 'Bench rep ' || g, 'marketer', 'disabled:benchmark'
   FROM generate_series(1, $1) g`, [volume.users]));
seedMs.campaigns = await timed('campaigns', () => db.query(
  `INSERT INTO marketing_campaigns (name, objective, status, utm_campaign)
   SELECT 'Bench campaign ' || g, 'leads', 'active', 'bench-' || g FROM generate_series(1, $1) g`, [volume.campaigns]));
seedMs.deals = await timed('deals', () => db.query(
  `WITH s AS (SELECT array_agg(id ORDER BY position) ids, array_agg(outcome ORDER BY position) outcomes, min(pipeline_id::text)::uuid p
              FROM pipeline_stages WHERE pipeline_id = (SELECT id FROM pipelines WHERE is_default LIMIT 1)),
        u AS (SELECT array_agg(id) ids FROM users WHERE email LIKE 'bench-rep-%'),
        c AS (SELECT array_agg(id) ids FROM marketing_campaigns WHERE name LIKE 'Bench campaign %')
   INSERT INTO deals (pipeline_id, stage_id, name, amount, currency, status, owner_id, contact_id, contact_name, contact_email,
                      campaign_id, source, expected_close_date, closed_at, board_position, created_at, updated_at)
   SELECT s.p, s.ids[k], 'Bench deal ' || g, (500 + (g * 37) % 49500)::numeric, 'GBP',
          CASE s.outcomes[k] WHEN 'won' THEN 'won' WHEN 'lost' THEN 'lost' ELSE 'open' END,
          u.ids[1 + g % array_length(u.ids, 1)], 1000000 + g % 100000, 'Bench contact ' || (g % 100000),
          'bench-' || (g % 100000) || '@example.test', CASE WHEN g % 3 = 0 THEN NULL ELSE c.ids[1 + g % array_length(c.ids, 1)] END,
          (ARRAY['form', 'import', 'webhook', 'manual'])[1 + g % 4], (now() + ((g % 360) - 180) * interval '1 day')::date,
          CASE WHEN s.outcomes[k] <> 'open' THEN now() - (g % 365) * interval '1 day' END, g,
          now() - (g % 540) * interval '1 day', now() - (g % 90) * interval '1 day'
   FROM generate_series(1, $1) g, s, u, c, LATERAL (SELECT 1 + g % array_length(s.ids, 1) AS k) pick`, [volume.deals]));
seedMs.stageMoves = await timed('stage history', () => db.query(
  `INSERT INTO deal_stage_history (deal_id, from_stage_id, to_stage_id, changed_at)
   SELECT d.id, d.stage_id, d.stage_id, d.created_at + (g % 30) * interval '1 day'
   FROM (SELECT id, stage_id, created_at, row_number() OVER () AS r FROM deals) d
   JOIN generate_series(1, $1) g ON d.r = 1 + g % $2`, [volume.stageMoves, volume.deals]));
seedMs.events = await timed('events', () => db.query(
  `WITH c AS (SELECT array_agg(id) ids FROM marketing_campaigns WHERE name LIKE 'Bench campaign %')
   INSERT INTO events (type, occurred_at, contact_id, campaign_id, entity_type, entity_id, source, visitor_id, amount, currency, utm, properties)
   SELECT (ARRAY['page.viewed', 'email.sent', 'email.clicked', 'form.submitted', 'page.converted', 'deal.created', 'deal.won', 'activity.logged'])[1 + g % 8],
          now() - (g % 525600) * interval '1 minute', 1000000 + g % 100000,
          CASE WHEN g % 4 = 0 THEN NULL ELSE c.ids[1 + g % array_length(c.ids, 1)] END,
          'page', 'bench-' || (g % 400), 'bench', 'v' || (g % 250000),
          CASE WHEN g % 8 = 6 THEN (g % 20000)::numeric END, CASE WHEN g % 8 = 6 THEN 'GBP' END,
          jsonb_build_object('source', (ARRAY['google', 'newsletter', 'linkedin', 'direct'])[1 + g % 4]), '{}'::jsonb
   FROM generate_series(1, $1) g, c`, [volume.events]));
seedMs.activities = await timed('activities', () => db.query(
  `INSERT INTO activities (type, subject, direction, occurred_at, contact_id, deal_id)
   SELECT (ARRAY['call', 'email', 'meeting', 'note'])[1 + g % 4], 'Bench activity ' || g, 'outbound',
          now() - (g % 365) * interval '1 day', 1000000 + g % 100000, d.id
   FROM generate_series(1, $1) g JOIN (SELECT id, row_number() OVER () AS r FROM deals) d ON d.r = 1 + g % $2`,
  [volume.activities, volume.deals]));
seedMs.tasks = await timed('tasks', () => db.query(
  `WITH u AS (SELECT array_agg(id) ids FROM users WHERE email LIKE 'bench-rep-%')
   INSERT INTO tasks (title, type, status, priority, due_at, assignee_id, contact_id, completed_at)
   SELECT 'Bench task ' || g, 'follow_up', CASE WHEN g % 3 = 0 THEN 'done' ELSE 'open' END, 'normal',
          now() + ((g % 60) - 30) * interval '1 day', u.ids[1 + g % array_length(u.ids, 1)], 1000000 + g % 100000,
          CASE WHEN g % 3 = 0 THEN now() END
   FROM generate_series(1, $1) g, u`, [volume.tasks]));
seedMs.analyze = await timed('analyze', () => db.query('ANALYZE'));

// ---- Read latency -------------------------------------------------------------------------------------------------
const rep = (await db.query<{ id: string; email: string; name: string }>(
  `SELECT id, email, name FROM users WHERE email LIKE 'bench-rep-%' ORDER BY email LIMIT 1`)).rows[0];
const user = { ...rep, role: 'admin' as const };
const day = 86_400_000;
const q90 = await parseInsightsQuery(new URLSearchParams({ startAt: String(Date.now() - 90 * day), endAt: String(Date.now()), compare: 'previous' }));
const q365 = await parseInsightsQuery(new URLSearchParams({ startAt: String(Date.now() - 365 * day), endAt: String(Date.now()) }));

function stats(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  const pick = (p: number) => sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
  return { p50: +pick(0.5).toFixed(1), p95: +pick(0.95).toFixed(1), max: +sorted[sorted.length - 1].toFixed(1) };
}

async function measure(fn: () => Promise<unknown>) {
  await fn(); // warm
  const samples: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const start = performance.now();
    await fn();
    samples.push(performance.now() - start);
  }
  return stats(samples);
}

const reads: Record<string, ReturnType<typeof stats>> = {
  'crm.dealBoard (default pipeline, open)': await measure(() => dealBoard({})),
  'crm.dealBoard (one owner)': await measure(() => dealBoard({ ownerId: rep.id })),
  'crm.listDeals (page 1, search)': await measure(() => listDeals({ q: 'Bench deal 4' }, { page: 1, limit: 50 })),
  'crm.forecast (quarter)': await measure(() => crmForecast(new URLSearchParams())),
  'events.timeline (one contact)': await measure(() => listEvents({ contactId: 1000042 } as Parameters<typeof listEvents>[0])),
  'insights.summary (90 days + comparison)': await measure(() => summary(q90)),
  'insights.sales (90 days)': await measure(() => sales(q90)),
  'insights.marketing (90 days)': await measure(() => marketing(q90, user)),
  'insights.attribution (365 days)': await measure(() => attribution(q365)),
  'overview.home': await measure(() => home(user)),
};

// ---- Write throughput -------------------------------------------------------------------------------------------
async function throughput(count: number, concurrency: number, fn: (i: number) => Promise<unknown>) {
  let next = 0;
  const start = performance.now();
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (next < count) await fn(next++);
  }));
  const seconds = (performance.now() - start) / 1000;
  return { operations: count, concurrency, seconds: +seconds.toFixed(2), perSecond: Math.round(count / seconds) };
}

const stages = (await db.query<{ id: string }>(
  `SELECT id FROM pipeline_stages WHERE pipeline_id = (SELECT id FROM pipelines WHERE is_default LIMIT 1) AND outcome = 'open' ORDER BY position`)).rows;
const writes = {
  'events.emitEvent (idempotent insert)': await throughput(5000, 8, i => emitEvent({
    type: 'page.viewed', contactId: 2000000 + i, entityType: 'page', entityId: 'bench-write', idempotencyKey: 'bench-write-' + i,
  })),
  'records.createDeal': await throughput(1000, 8, i => createDeal({ name: 'Bench write deal ' + i, amount: 1000 + i, source: 'bench' })),
  'records.moveDeal (stage history + event)': await throughput(1000, 8, async i => {
    const deal = (await db.query<{ id: string }>(`SELECT id FROM deals WHERE name = $1`, ['Bench write deal ' + i])).rows[0];
    await moveDeal(deal.id, { stageId: stages[1 + (i % (stages.length - 1))].id });
  }),
  'records.createTask': await throughput(1000, 8, i => createTask({ title: 'Bench write task ' + i, assigneeId: rep.id })),
};

const size = await db.query<{ db: string; events: string }>(
  `SELECT pg_size_pretty(pg_database_size(current_database())) AS db, pg_size_pretty(pg_total_relation_size('events')) AS events`);
const server = await db.query<{ server_version: string }>('SHOW server_version');
const usage = process.resourceUsage();

console.log(JSON.stringify({
  id: 'PERF-01',
  measuredAt: new Date().toISOString(),
  postgres: server.rows[0].server_version,
  host: { cpus: cpus().length, cpuModel: cpus()[0]?.model, memoryGb: Math.round(totalmem() / 1e9) },
  volume, iterations, seedSeconds: Object.fromEntries(Object.entries(seedMs).map(([k, v]) => [k, +(v / 1000).toFixed(1)])),
  readLatencyMs: reads, writeThroughput: writes,
  resources: {
    databaseSize: size.rows[0].db, eventsTableSize: size.rows[0].events,
    nodeMaxRssMb: Math.round(usage.maxRSS / 1024), nodeCpuSeconds: +((usage.userCPUTime + usage.systemCPUTime) / 1e6).toFixed(1),
  },
}, null, 2));
await db.close();
