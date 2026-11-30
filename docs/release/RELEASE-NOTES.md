# OVELIO 2.0.0

OVELIO 2.0 is a self-hosted CRM, sales, marketing, automation and analytics platform in eight workspaces, deployed as one
Docker Compose project per customer with persistent PostgreSQL. No licence server and no vendor-run infrastructure.
Guides: [installation](INSTALL.md), [operations and costs](OPERATIONS.md), [onboarding and demos](ONBOARDING.md),
[feature matrix](FEATURES.md), [performance](PERFORMANCE.md), [third-party notices](../../NOTICE.md).

## What's new since the 2.0 wave one release

- **Customer lifecycle and revenue**: products, price lists and tax, deal line items, proposals with a simple
  electronic signature, deposits, invoices, Stripe Checkout and signed webhooks, refunds, subscriptions and renewals,
  onboarding tasks; Stripe and bank-statement reconciliation with auto and manual matching, aged receivables, daily
  overdue reminders.
- **Calendar**: personal and team booking pages with time zones, buffers and round-robin; Google and Microsoft
  availability, private busy copies and incremental change tracking that raises conflicts instead of moving bookings.
- **Communications**: Gmail and Outlook shared mailboxes with explicit sharing, routing, assignment, notes, saved
  replies and first-response reporting; native website live chat; Twilio SMS and WhatsApp Business with channel
  consent, signed webhooks and delivery status.
- **Automation**: event waits, goals, nested AND/OR conditions, sub-workflows, scheduled enrolment, daily quotas,
  replay of failed runs, version rollback, signed inbound webhooks, Send SMS / Send WhatsApp steps, 11 recipes,
  outcome-based A/B splits (never opens).
- **Campaigns**: draft → in review → approved → scheduled → active → paused → completed/failed with approvals, a
  scheduled launch job, budget and expenditure ledger with ROI, campaign calendar and reusable kits.
- **Content**: 33 hand-built email templates in 11 categories and 22 hand-built landing pages in 8 categories (plus 30
  generated variants each), template SEO metadata and booking buttons.
- **Security**: an automated permission matrix over every console endpoint (signed out, analyst, marketer, admin,
  cross-origin), per-sender rate limits on every public write route, and fixes it found (registered PUT endpoints were
  unreachable; the preview applied the analyst role to engine endpoints; the Stripe webhook and chat writes had no
  per-sender limit).
- **Operations**: `/api/health` reports the exact commit for Compose builds (checked in CI), a representative-volume
  benchmark in CI, and a tag-gated release job.

## Verification

- Unit: 436 tests on embedded PostgreSQL (PGlite), all passing. Lint and type checking clean.
- Browser (developer preview, production build, Chromium 1440 × 900 and 390 × 844): 177 passed, 1 skipped by design.
- CI on every push: unit, dependency audit (no high or critical findings), the browser suite, the Compose stack with
  the three engines (integration and console suites), restart persistence, a second isolated installation, backup and
  restore into a fresh project, the performance benchmark, and the commit reported by `/api/health`.
- Performance (50,000 deals, 2,000,000 events): every measured read under 1 s on CI's PostgreSQL 17.9; no regression
  against the pre-2.0 baseline in an interleaved A/B ([details](PERFORMANCE.md)).

## Needs the customer's own provider accounts

These are implemented and tested against the providers' documented formats with fixtures, but no live account was
available to the release pipeline: Stripe (Checkout, webhook, refunds, balance-transaction import), Google and Microsoft
OAuth (mailboxes, calendar availability, busy copies, change tracking — existing Google calendar connections must be
reconnected to grant the read-only free/busy event scope), Twilio SMS and the Meta WhatsApp Cloud API, Auth0 sign-in, and
the customer's SMTP relay (Compose CI delivers through Mailpit).

## Upgrading from 2.0 wave one

Back up first ([INSTALL §6](INSTALL.md#6-upgrades-and-rollback)). Migrations 014–019, 042–048 and 071–077 are additive.
Campaigns that were `planned` become drafts, and launching now requires an approval. Set `OVELIO_COMMIT` when building
so `/api/health` reports the release commit.
