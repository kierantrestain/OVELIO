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
| 0 Baseline, capture script, IA | done | §1; [before/](../release/evidence/ovelio-3/before/) screenshots and controls.json; interaction inventory |
| A Foundation | done | Green tokens, grouped side navigation, workspace sub-navigation, `?` `/` `g x` and Ctrl/Cmd+K shortcuts, `/setup` with live status and skip/confirm (migration 080), `/my-work` landing (O3A-01..04) |
| B CRM | done, with gaps | `/my-work` (tasks, follow-ups, deals at risk), `/crm/leads` with qualify / disqualify / convert (migration 082, `lead.status_changed`, `lead.converted`), column chooser, Log call / meeting, deal Move-to-stage, add deal in a pipeline column, task reschedule and bulk reassign. Evidence [after/b](../release/evidence/ovelio-3/after/b/). Gaps: no XLSX import, no quick-add drawer, "Add to leads" from a message not browser-verified. |
| C Newsletter | done, with gaps | Persistent newsletter drafts (migration 086) with Design → Audience → Review → Schedule, resume by id, review checks (placeholders, starter text, links, unsubscribe, address, audience, schedule), launch snapshot and idempotent retry; sender name and Reply-To; Email Studio Write tab (O3C-13). O3C-12 browser journey. Evidence [after/c](../release/evidence/ovelio-3/after/c/). Gaps: no list exclusions, recurring editions, A/B subject tests or public archive; live Listmonk/SMTP not exercised. |
| D Landing pages | done, with gaps | Template gallery with filters, favourites, device preview and one-click use; Insert panel, section toolbar, saved sections (migration 090); server-side publish checks shared with the UI; safe delete. Evidence [after/d](../release/evidence/ovelio-3/after/d/). Gaps: no real DNS/HTTPS; section drag not browser-tested. |
| E Templates & kits | done | 313 email templates (250 new), 252 landing pages (200 new), 152 page sections, 50 starter campaign kits (migration 094). Counts asserted in `test/unit/o3e-templates.test.ts` and `o3e-kits.test.ts`. Kits create drafts only, with rollback and idempotent retry. |
| F Integration & release evidence | done, with blockers | Merged A–E; full verification; Compose upgrade/rollback; after capture, WCAG sweep, control exerciser, interaction inventory; [live-provider matrix](../release/evidence/ovelio-3/live-providers.md) (all live providers BLOCKED: no credentials). |

### Template and kit counts (exact)

| Kind | Target | Delivered | Notes |
|---|---|---|---|
| Email templates | 250 | **313** (33 hand-built, 30 factory, 250 catalogue) | 25 per industry × 10; all compile with MJML with zero errors; every marketing email has `{{unsubscribe_url}}` and the workspace address |
| Landing pages | 200 | **252** (22 curated, 30 factory, 200 catalogue) | 20 per industry × 10; one `h1`, unique ids, forms with email and consent, no overflow at 390 px |
| Page sections | 150 | **152** | 37 categories; pass the publishing sanitiser |
| Campaign kits | 50 | **50** | 5 per industry; 8 kit types |

Visual review of the generated catalogue was sampled (about 10 pages and 8 emails by eye); structural checks run on all.

## 5. Defect register

| ID | Severity | Area | Defect | Status |
|---|---|---|---|---|
| DEF-01 | Medium | Shell | 2.0 handover: mobile layout reported as chosen on load. Not reproduced on Astryx 0.7.17: resizing 1440→390→1440 switches to and from the mobile navigation without reload (Playwright, [after/a/crm-after-live-resize-390.png](../release/evidence/ovelio-3/after/a/crm-after-live-resize-390.png)). | not reproduced |
| DEF-02 | Low | Accessibility | 10 visible controls without an accessible name at baseline: `/sales/revenue` textarea, `/sales/tasks`, `/sales/proposals`, `/analytics/website` buttons at tablet/mobile. | see §6 after-capture |
| DEF-03 | High | Templates | Page templates present invented companies, statistics ("£1.2bn assets under advice"), named testimonials and client logos as page content. | fixed: invented content is now a required placeholder that publishing and sending refuse (O3-D5, O3E-03..09) |
| DEF-04 | Medium | Newsletter | Create-campaign flow is a modal: closing it loses every choice; no resumable draft; subject edits mutate the shared design. | fixed: persistent drafts (O3C-01..08) |
| DEF-05 | Medium | Navigation | Eight top-level workspaces with Sales separate from CRM; rare configuration mixed into daily navigation. | fixed in slice 0 (O3-D1) |
| DEF-06 | Medium | Sites | 3.0 template preview framed an API URL that the console CSP (`frame-ancestors 'none'`) refuses, so it showed nothing. Found by IQ-19's console guard. | fixed in 72ceb03 (srcdoc preview) |

## 6. Release evidence (2026-12-04)

| Check | Result |
|---|---|
| Lint, typecheck, build | clean |
| Unit (`npm test`) | 484 / 484 pass |
| Preview browser suite | 184 passed, 1 skipped by design (run on 72ceb03); UX-10 and IQ-01 updated after the accessibility fixes and re-run green |
| CI "Verify OVELIO" on PR 6 (60e8ecf) | acceptance (Compose integration, persistence, isolation, backup/restore) and performance green |
| Compose upgrade | 2.0 stack + its integration and browser suites → backup → 3.0 image on the same volumes; migrations 080–094 applied; `verify-state persisted` passed ([compose/](../release/evidence/ovelio-3/compose/)). 3.0 integration on upgraded data: 9/10, the tenth fixed in 166a4c7 (placeholder fill) and green in CI. Rollback restore step **not re-run** on the final image (outstanding). |
| WCAG 2.2 AA (axe, 53 routes) | 1440: 5 Reports pages with label-in-name issues, fixed in be85d4c. 768/390: one critical `button-name` on every page, a regression from 196a26d, fixed in be85d4c. **Re-sweep on the final build outstanding.** |
| Control exerciser | 39 of 53 routes before it was stopped for time: 225 opened a dialog/menu, 51 made an API request, 6 navigated, 12 inert, 4 not clickable, 30 skipped as destructive, 0 errors ([after/exercise-partial.log](../release/evidence/ovelio-3/after/exercise-partial.log)) |
| Interaction inventory | 3,166 control rows: 3,126 rendered, 33 exercised by a named browser spec, 7 unnamed (DEF-02: 5 baseline, plus `/crm/leads` and `/marketing/templates` at narrow widths) ([CSV](../release/evidence/ovelio-3/interaction-inventory.csv)) |
| Live providers | all BLOCKED, no credentials ([matrix](../release/evidence/ovelio-3/live-providers.md)) |
| UX timings with people | not done; no human testing in this work |
