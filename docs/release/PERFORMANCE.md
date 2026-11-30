# Performance evidence (PERF-01)

`scripts/bench.ts` seeds synthetic records (names prefixed "Bench", `example.test` addresses) into an **empty, migrated**
PostgreSQL database and times the same server functions the console calls. It refuses to run on a database that holds
deals. CI repeats it on every push (job `performance`, PostgreSQL 17.9) and prints the JSON in the job summary.

```sh
DATABASE_URL=postgres://… OVELIO_ADMIN_EMAIL=… OVELIO_ADMIN_PASSWORD=… npm run migrate
DATABASE_URL=postgres://… node --import tsx scripts/bench.ts --scale 1 --iterations 15
```

## Measured 2026-11-30 — PostgreSQL 16.15, 4 vCPU (Intel(R) Xeon(R) Processor @ 2.10GHz), 17 GB, default PostgreSQL settings, app and database on one host

Volume: 50,000 deals, 150,000 stage changes, 2,000,000 timeline/analytics events,
300,000 activities, 60,000 tasks, 25 users, 60 campaigns. Seeding took
54 s. Raw output: [evidence/perf-01-local-pg16.json](evidence/perf-01-local-pg16.json).

### Read latency (server function, excluding HTTP and rendering; 15 warm iterations)

| Code path | p50 ms | max ms |
| --- | --- | --- |
| `crm.dealBoard (default pipeline, open)` | 187 | 252.2 |
| `crm.dealBoard (one owner)` | 135.5 | 164.1 |
| `crm.listDeals (page 1, search)` | 153.5 | 176.8 |
| `crm.forecast (quarter)` | 309 | 523.7 |
| `events.timeline (one contact)` | 0.6 | 0.9 |
| `insights.summary (90 days + comparison)` | 73.8 | 87.5 |
| `insights.sales (90 days)` | 102.6 | 127.4 |
| `insights.marketing (90 days)` | 989 | 1081.9 |
| `insights.attribution (365 days)` | 590 | 704.2 |
| `overview.home` | 36.7 | 42.4 |

### Write throughput (8 concurrent callers through the platform contracts)

| Operation | Operations | Concurrency | Per second |
| --- | --- | --- | --- |
| `events.emitEvent (idempotent insert)` | 5,000 | 8 | 2,483 |
| `records.createDeal` | 1,000 | 8 | 362 |
| `records.moveDeal (stage history + event)` | 1,000 | 8 | 266 |
| `records.createTask` | 1,000 | 8 | 2,109 |

### Resources

Database 706 MB (events table 560 MB); benchmark process peak RSS
240 MB and 10.9 s CPU for the whole run.

## Reading the numbers

- Every measured read stays under 1.1 s at this volume; CRM board, deal list, summary, sales and home stay under 0.3 s.
- The marketing report aggregates the lead events of the window (about 500,000 rows for 90 days here) into five
  breakdowns at once and is the slowest path (~1 s). Attribution over 365 days takes ~0.6 s.
- Deal creation and stage moves include stage-history rows, platform events and lane event fan-out, so they are slower
  than raw inserts; ~270–360 per second is far above interactive sales use.
- Not measured here: Mautic, Listmonk and Umami (they run their own databases and have their own sizing guidance),
  HTTP/rendering time, and email delivery throughput, which is bounded by the SMTP provider.

## V2.0 regression check

After the V2.0 slices were integrated (event waits, goals, schedules, campaign operations, reconciliation, calendar
sync, live chat, SMS and WhatsApp), the benchmark ran again on the same machine and in CI:

- CI, PostgreSQL 17.9: [evidence/perf-01-ci-pg17.json](evidence/perf-01-ci-pg17.json) is the baseline. A later run on
  a different runner CPU (AMD EPYC instead of Intel Xeon) read 20–40% slower and wrote up to 4× slower, so CI numbers
  are only compared within one runner type.
- Same local machine, full volume: every read was equal or faster than the original baseline (CRM board 135 ms,
  marketing 879 ms, attribution 540 ms p50).
- Interleaved A/B of writes at 25% volume, nothing else running, base `87cd127` vs V2.0 head, two rounds each:
  events 2,913 / 3,123 vs 3,333 / 2,912 per second; deals 708 / 700 vs 688 / 672; stage moves 582 / 604 vs 575 / 592;
  tasks 2,318 / 2,288 vs 1,584 / 2,227. No genuine regression: `emitEvent`, the `events`, `jobs` and `tasks` indexes and
  triggers are unchanged, and the spread between rounds is larger than the difference between commits.
