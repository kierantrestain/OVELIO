# OVELIO 2.0 commercial feature matrix

Status key: **Verified** — exercised by automated unit/integration/browser tests on PostgreSQL in CI.
**Provider credentials** — implemented and tested against the provider's documented formats with fixtures; a live
connection needs the customer's own account and has not been exercised by the release pipeline.
**Not included** — deliberately out of scope for 2.0.

The "category" column names the kind of commercial product the capability competes with; it does not claim feature
parity with any named product.

## CRM and sales (Pipedrive / HubSpot Sales Hub category)

| Capability | Status | Evidence |
| --- | --- | --- |
| Contacts, companies, relationships, custom fields, tags, lifecycle stages, lead scoring | Verified | CRM-01..12, engine integration suite |
| Unified contact/company record: timeline of emails, meetings, deals, campaigns, payments, tasks | Verified | PLT event timeline, IQ-25 |
| Saved views, advanced filters, bulk reassign, inline edit, CSV import (dry run) and export | Verified | CR wave one, IQ-01..19 |
| Duplicate detection and merge with all associations moved | Verified | CR merge tests |
| Lead routing (round-robin, rules) and ownership | Verified | CRM routing tests |
| Configurable pipelines, drag-and-drop Kanban, stage requirements, probabilities, forecast and weighted pipeline (labelled as estimates) | Verified | UX-10, CRM tests |
| Tasks, reminders, notes, activities, sales sequences with send windows and daily limits | Verified | CRM sequence tests |
| Products, price lists, tax, discounts, deal line items, proposals with simple e-signature, deposits, invoices, refunds, subscriptions and renewals | Verified | REV-01..09, IQ-20/21/25 |
| Stripe Checkout, signed webhooks, duplicate-event handling | Provider credentials | REV tests with signed fixtures; IQ-25 synthetic signed delivery in Compose |
| Accounting reconciliation (Stripe balance transactions, bank CSV, auto and manual matching), aged receivables with drill-down and CSV, daily overdue reminders and workflow trigger | Verified (Stripe import: provider credentials) | REV-10..14 unit, v2-automation browser |

## Email marketing (Mailchimp / ActiveCampaign category)

| Capability | Status | Evidence |
| --- | --- | --- |
| Visual email studio (GrapesJS + MJML): blocks, columns, images, buttons, social, products, reusable sections, brand kits, merge tags, conditional content, desktop/mobile preview, undo/redo, autosave, versions, HTML import/export | Verified | UX-11, EML tests |
| Template gallery: 33 hand-built templates in 11 categories (newsletters, announcements, promotions, onboarding, events, B2B, launches, transactional, e-commerce, retention, sales) plus 30 factory variants | Verified | EML-05, EML-30 (zero MJML errors, distinct layouts) |
| Consent-checked test sends, scheduling, newsletter delivery through Listmonk, segmentation through Mautic | Verified | EML-06, engine integration |
| Consent, suppression and unsubscribe re-checked immediately before every send (gateway) | Verified | UX-14, PLT-35, SMTP policy |
| Deliverability report (SPF, DKIM, DMARC, bounces, complaints, links) | Verified | MC wave one |

## Landing pages, forms and funnels (website builder / funnel category)

| Capability | Status | Evidence |
| --- | --- | --- |
| Visual page builder, responsive styles, sections (hero, forms, testimonials, FAQ, pricing, navigation, booking button), brand assets | Verified | UX-12, SIT-17/18 |
| 22 hand-built page templates in 8 categories (lead generation, services, bookings, events, webinars, products, waitlists, lead magnets) plus 30 factory variants, each with SEO metadata | Verified | SIT-01, SIT-16, SIT-19 |
| Multi-step and conditional forms, consent capture, CRM create/update, source attribution, workflow triggers | Verified | UX-12, journey 7 |
| Multi-step funnels, thank-you pages, SEO metadata, publishing, versions and rollback, custom domains (DNS verified) | Verified (custom-domain HTTPS needs a Caddy on-demand TLS block) | SIT tests |

## Campaigns, automation and analytics (marketing automation category)

| Capability | Status | Evidence |
| --- | --- | --- |
| Campaign hub with assets, budgets, attributed leads and revenue | Verified | JRN-07, BI-04 |
| Campaign lifecycle (draft, in review, approved, scheduled, active, paused, completed, failed), approvals, scheduled launch, budget and expenditure ledger with ROI and CSV, calendar, reusable kits, duplicate-send protection | Verified | JRN-30..36 unit, v2-content browser |
| Visual workflow builder on contacts, deals, forms, email, meetings, proposals, payments, webhooks; signed outbound/inbound webhooks; version history and rollback; outcome-based A/B splits | Verified | JRN-01..14, UX-13 |
| Event waits with timeouts, goals with conversion reporting, nested AND/OR conditions, sub-workflows, scheduled enrolment, daily quotas, replay of failed runs, 11 recipes | Verified | JRN-15..24 unit, v2-automation browser |
| Dashboards (executive, sales, marketing), attribution (first, last, linear, position-based), funnels, drill-down, CSV export, comparisons | Verified | BI tests, UX-16 |
| Website analytics through Umami (traffic, sources, events, goals, funnels, retention, Web Vitals) | Verified | engine integration |

## Communications and scheduling (GoHighLevel / HubSpot category)

| Capability | Status | Evidence |
| --- | --- | --- |
| Gmail / Google Workspace and Outlook / Microsoft 365 mailboxes: sync, threads, attachments, replies, search, sharing with immediate revocation, assignment, routing, notes, saved replies, response reporting | Provider credentials (privacy and ACL verified on PostgreSQL) | INB-01..22, IQ-26 |
| Booking pages, personal and team calendars, time zones, buffers, round-robin, reschedule/cancel, reminders, ICS, concurrency-safe reservations | Verified | CAL-01..06, IQ-24 |
| Google / Microsoft calendar availability and private busy copies | Provider credentials | CAL-07..10 |
| Incremental inbound calendar changes (Google sync tokens, Microsoft delta), busy cache, conflict flags and notifications | Provider credentials | CAL-11..14 unit with fixtures, v2-crm browser |
| Native website live chat: embeddable widget, landing-page widget, consented contact capture, assignment, replies, response times, workflow trigger | Verified | CHN-01..05 unit, v2-crm browser (390 px visitor) |
| SMS (Twilio) and WhatsApp Business (Meta Cloud API): channel consent with evidence, STOP/START, 24-hour window and approved templates, signed webhooks, delivery status, contact record sends, workflow Send SMS / Send WhatsApp steps | Provider credentials | CHN-10..18 unit with fixtures (Twilio documented signature vector), v2-channels browser |

## Platform

| Capability | Status | Evidence |
| --- | --- | --- |
| Self-hosted Docker Compose, HTTPS, health checks, persistent PostgreSQL, backup and restore, per-customer isolation | Verified on every push | CI acceptance job |
| Roles (analyst, marketer, admin), server-side permission checks, origin checks, rate limits, audit log, export and erasure | Verified | SEC route matrix, UX-14 |
| Performance at representative volume | Measured | [PERFORMANCE.md](PERFORMANCE.md) |
| Perpetual-licence friendly: no licence server, no vendor runtime dependency | By design | [OPERATIONS.md](OPERATIONS.md) |
| Multi-tenant SaaS control plane | Not included (one Compose project per customer) | |
| Native mobile apps, telephony/dialler, AI content generation | Not included | |
