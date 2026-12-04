# OVELIO 3.0 tracker

The working record for the OVELIO 3.0 product and UX overhaul. The 2.0 tracker ([TRACKER.md](TRACKER.md)) stays the
reference for platform contracts (§2), lane conventions and earlier decisions; everything here builds on it.

## 1. Baseline (recorded 2026-12-04)

| Item | Value |
|---|---|
| Base | `main` at `0e6318a6498879cbf0eb2730e0ab1d1a0958f207` (V2.0 integrated, CI "Verify OVELIO" green) |
| Feature branch | `claude/project-thread-dp26gd` |
| Lint / typecheck | clean / clean |
| Unit | 436 / 436 pass (`npm test`, 72 s) |
| Build | `next build` succeeds |
| Preview capture | 53 routes × 3 viewports, 7,087 visible controls, 0 page errors, 0 document overflow, 10 unnamed controls ([before/controls.json](../release/evidence/ovelio-3/before/controls.json)) |
| Known defects at baseline | see §5 (DEF-01…) |
| Compose acceptance | Runs in CI (`.github/workflows/verify.yml`). Local Docker Hub pulls were rate-limited (HTTP 429) in the build container, so the Compose stack is verified through CI on the pushed branch. |

Visual direction: [references/ovelio-3-visual-overview.png](references/ovelio-3-visual-overview.png) (owner-supplied
illustrative mockups 01–12; design direction, not pixel requirements).

## 2. Decisions

| ID | Decision | Why |
|---|---|---|
| O3-D1 | **Seven workspaces**: Home, CRM, Marketing, Sites & Forms, Automation, Reports, Settings (`src/components/nav.ts`). Every 2.0 URL is kept; Sales pages moved under CRM, Analytics is labelled Reports, rare CRM configuration (pipelines, fields, lifecycle, scoring) is filed under Settings › CRM setup at its existing URL. `locate()` resolves the longest leaf across workspaces. | Brief §A navigation; no broken bookmarks. |
| O3-D2 | Side navigation shows each workspace's primary pages; the active workspace's full page list renders as sub-navigation on the page. | Everyday work is one click; nothing becomes unreachable. |
| O3-D3 | Deep-green accent replaces the 2.0 blue default (company accent still overrides). | Visual reference 01–12. |
| O3-D4 | Migration ranges for 3.0: lead 080–081, CRM 082–085, Newsletter 086–089, Sites 090–093, Templates/kits 094–097. Additive only. | Same rules as 2.0 lanes. |
| O3-D5 | Templates never ship fictional customers, logos, statistics, testimonials or prices as if real. They use clearly marked placeholders (`data-ov-placeholder="required|optional"`) that the publish and send checks refuse while required ones remain. | Brief §E; consent and honesty. |

## 3. Workstreams and file ownership

| WS | Scope | Owns | Routes | Migrations | Test IDs |
|---|---|---|---|---|---|
| A (lead) | Design tokens, shell, navigation, sub-navigation, onboarding/setup, shared UI kit | `src/components/{nav,shell,ui,providers,workspace,overview}.tsx`, `src/app/globals.css`, `src/app/(console)/layout.tsx`, `src/app/(console)/setup/`, `src/app/page.tsx`, `src/app/login/`, `src/server/setup/`, tracker and evidence | `/setup`, `/overview` | 080–081 | O3A- |
| B | CRM & sales: My Work, leads, contacts/companies tables and 360, pipeline, tasks, inbox | `src/components/crm/**`, `src/server/crm/**`, `src/contracts/crm.ts`, `src/styles/crm.css`, `src/app/(console)/{my-work,crm,sales}/**`, `src/components/audience.tsx` (contacts only) | `/my-work`, `/crm/**`, `/sales/**` | 082–085 | O3B- |
| C | Newsletter Studio: persistent campaign drafts, editor modes, audience, review, send | `src/components/studio/**` (except gallery cards used by E), `src/server/studio/**`, `src/contracts/studio.ts`, `src/styles/studio.css`, `src/app/(console)/marketing/emails/**`, `src/app/(studio)/studio/email/**` | `/marketing/emails/**`, `/studio/email/[id]` | 086–089 | O3C- |
| D | Landing Page Studio: canvas, sections, gallery, publish wizard, forms | `src/components/sites/**`, `src/server/sites/**`, `src/contracts/sites.ts`, `src/styles/sites.css`, `src/app/(console)/sites/**`, `src/app/(studio)/studio/page/**`, `src/app/(public)/**`, `src/app/api/public/**` | `/sites/**`, `/studio/page/[id]` | 090–093 | O3D- |
| E | Templates, sections, campaign kits, validation | `src/templates/**`, `src/server/templates/**` (new), `src/components/studio/gallery.tsx`, `src/app/(console)/marketing/templates/**`, kit code in `src/server/journeys/campaign-ops.ts` | `/marketing/templates` | 094–097 | O3E- |
| F (lead) | Integration, accessibility, security, QA, evidence | `test/e2e/**`, `scripts/capture-ui.ts`, `docs/release/**` | — | — | O3F- |

Shared files a workstream needs changed (nav entries, contracts used by another lane) go through the lead as
`[shared]` commits.

## 4. Slices

| Slice | Status | Evidence |
|---|---|---|
| 0 Baseline, capture script, IA | in progress | §1 |
| A Foundation | in progress | Green tokens, grouped side navigation, workspace sub-navigation, `?`/`/`/`g x` shortcuts, `/setup` with live status (O3A-01..04) |
| B CRM | not started | |
| C Newsletter | not started | |
| D Landing pages | not started | |
| E Templates & kits | not started | |
| F Integration & release evidence | not started | |

## 5. Defect register

| ID | Severity | Area | Defect | Status |
|---|---|---|---|---|
| DEF-01 | Medium | Shell | 2.0 handover: mobile layout reported as chosen on load. Not reproduced on Astryx 0.7.17: resizing 1440→390→1440 switches to and from the mobile navigation without reload (Playwright, [after/a/crm-after-live-resize-390.png](../release/evidence/ovelio-3/after/a/crm-after-live-resize-390.png)). | not reproduced |
| DEF-02 | Low | Accessibility | 10 visible controls without an accessible name at baseline: `/sales/revenue` textarea, `/sales/tasks`, `/sales/proposals`, `/analytics/website` buttons at tablet/mobile. | open |
| DEF-03 | High | Templates | Page templates present invented companies, statistics ("£1.2bn assets under advice"), named testimonials and client logos as page content. | open |
| DEF-04 | Medium | Newsletter | Create-campaign flow is a modal: closing it loses every choice; no resumable draft; subject edits mutate the shared design. | open |
| DEF-05 | Medium | Navigation | Eight top-level workspaces with Sales separate from CRM; rare configuration mixed into daily navigation. | fixed in slice 0 (O3-D1) |
