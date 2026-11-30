# Operating OVELIO 2.0

## Services in one installation

| Service | Role | State |
| --- | --- | --- |
| `gateway` (Caddy 2.11.2) | HTTPS, routing of public paths, the only published ports | certificates volume |
| `app` (Next.js) | Console, console API, public pages, forms, booking, proposals, payments, webhooks | stateless |
| `worker` | Platform jobs: workflows, sequences, reminders, calendar and mailbox sync, engine sync, suppressions | stateless |
| `migrate` | Applies checksummed migrations once at start-up, creates the first administrator | none |
| `smtp-policy` | Consent and suppression check before relaying any email to the provider | none |
| `ovelio-db` (PostgreSQL 17.9) | OVELIO records: CRM, sales, revenue, designs, pages, flows, events, audit, media index | `ovelio-data` |
| `mautic` + `mautic-cron` + `mautic-worker` + `mautic-db` (MariaDB) | Contact/company master, segments, scoring | volumes |
| `listmonk` + `listmonk-db` | Newsletter delivery, bounces, archives | volumes |
| `umami` + `umami-db` | Website analytics collection | volume |
| `mailpit` | Development inbox (local profile only) | volume |

The engines' admin interfaces are not exposed; OVELIO talks to them through authenticated server-side adapters.

## Sizing

Measured OVELIO database growth: 50,000 deals, 2,000,000 events, 300,000 activities and 60,000 tasks use about 706 MB
(560 MB of it events). Plan roughly 300 bytes per recorded event and keep at least three times the database size free
for backups and maintenance. [Performance evidence](PERFORMANCE.md) lists measured latency and throughput.

| Team size (guide) | VM | Disk | Notes |
| --- | --- | --- | --- |
| Evaluation, up to 5 users | 2 vCPU / 6 GB | 30 GB | Everything on one host |
| 5–50 users, up to ~5 M events | 4 vCPU / 8–16 GB | 80 GB SSD | Default Compose stack |
| Larger | 8 vCPU / 32 GB, or managed PostgreSQL for `ovelio-db` | 200 GB+ | Point `DATABASE_URL` at the managed database; keep the worker on a host, not serverless |

## Operating cost model

OVELIO has no per-seat or per-contact runtime fee and no licence server. An operator's recurring costs are:

| Cost | Driver | How to estimate |
| --- | --- | --- |
| Compute | One VM per customer installation (table above) | Provider's monthly price for that VM class |
| Storage and backups | Database + media volumes, plus encrypted off-host backup copies (daily, 30-day retention ≈ 30× the compressed backup) | Provider's per-GB storage price |
| Email delivery | Messages relayed through the customer's SMTP provider | Provider's per-thousand price × monthly sends |
| Optional providers | Stripe card fees, Twilio SMS / Meta WhatsApp conversation fees, Google/Microsoft workspace plans | Those providers' published tariffs for the customer's country |
| Support time | Upgrades (one command plus a backup), backup checks, DNS/sender reputation | Operator's own rate |

Prices vary by provider and region, so this document does not quote them.

## Monitoring and routine tasks

- `GET /api/health` → `status`, `commit`, `mode`, `storage`; Compose health checks gate start-up of every service.
- `docker compose ps --all` shows unhealthy services; `docker compose logs worker` shows job failures (they are also
  visible to users as notifications and in workflow run logs).
- Daily: `sh deploy/backup.sh <dir>` to encrypted storage, keeping the matching `.env`. Rehearse a restore quarterly
  (the restore path runs in CI on every push).
- Upgrades and rollback: [Installation guide §6](INSTALL.md#6-upgrades-and-rollback).

## Licence obligations (summary — read [NOTICE.md](../../NOTICE.md))

- Mautic (GPL-3.0-or-later) and Listmonk (AGPL-3.0-only) run as separate, unmodified upstream images reached over HTTP.
  Whoever distributes those images must offer their corresponding source; Listmonk's AGPL also requires a source offer
  to network users if you modify it. OVELIO never copies their code.
- Umami (MIT): keep its copyright and permission notice.
- OVELIO's own interface and server dependencies are MIT, BSD-3-Clause, ISC, Apache-2.0 or OFL (fonts); keep their
  notices. `npm sbom --omit=dev --sbom-format spdx` produces the runtime inventory for a release.
- The terms on which OVELIO's own code is sold (for example a perpetual licence per installation) are set by its owner.
  Nothing in the runtime checks a licence, phones home or depends on vendor infrastructure.
