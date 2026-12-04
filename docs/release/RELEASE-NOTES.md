# OVELIO 3.0.0 (release candidate, awaiting owner UAT)

OVELIO 3.0 reorganises the product around everyday work and makes the newsletter, landing page and template tools
usable without training. It upgrades a 2.0 installation in place: migrations 080–094 are additive, every 2.0 URL still
works, and backups taken on 2.0 restore on 2.0 (rollback). Tracker: [OVELIO-3-TRACKER.md](../rebuild/OVELIO-3-TRACKER.md).

- **Navigation**: seven workspaces (Home, CRM, Marketing, Sites & Forms, Automation, Reports, Settings) with grouped
  side navigation and a page sub-navigation; rare CRM configuration lives under Settings › CRM setup at its old URL.
  Keyboard shortcuts: Ctrl/Cmd+K or `/` to search, `?` for the shortcut list, `g` then a letter to jump.
- **First run**: `/setup` shows what is configured (company, brand, contacts, pipeline, mailbox, sending, first
  campaign) from live data, with skip and resume. Sign-in lands on **My work**.
- **CRM**: My work (today's tasks, follow-ups, deals at risk); Leads with qualify, disqualify and convert to contact and
  deal; table column chooser; Log call / Log meeting; move a deal to a stage from its menu; add a deal in a pipeline
  column; task reschedule and bulk reassign.
- **Newsletters**: a newsletter is a saved draft from the first click: Design → Audience → Review → Schedule, resumable
  from the list. Review blocks on template placeholders, starter text, placeholder links, a missing unsubscribe link or
  postal address, an empty audience or a past send time. Launch snapshots the content and is safe to retry. Sender
  name and Reply-To. The Email Studio has a **Write** tab for editing words, buttons and images as plain fields.
- **Landing pages**: template gallery with industry, use case and layout filters, favourites and desktop/tablet/phone
  preview; one-click "Use template"; Insert panel and a section toolbar (move, duplicate, save, delete); saved sections;
  the same publish checks in the builder and on the server.
- **Templates and kits**: 313 email templates, 252 landing pages, 152 page sections and 50 starter campaign kits.
  Templates contain no invented customers, figures, prices or testimonials; such content is a marked placeholder that
  publishing and sending refuse until it is replaced. A kit creates draft campaign, form, pages, emails and an
  unpublished workflow, and never sends.

**Upgrade**: back up with `deploy/backup.sh`, replace the image, start the stack; the `migrate` service applies 080+.
**Known limitations and blockers**: no live provider was exercised (see the
[live-provider matrix](evidence/ovelio-3/live-providers.md)); newsletter list exclusions, recurring editions, A/B
subject tests and a public archive are not built; CRM XLSX import and a quick-add drawer are not built; custom page
domains need real DNS/HTTPS verification.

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
