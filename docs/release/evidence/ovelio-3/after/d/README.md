# O3D Landing Page Studio 2.0: preview journey evidence

Captured 4 Dec 2026 against a local `next start` developer preview (embedded PGlite, sample data, dev-login admin) built with `next build --webpack` from the worktree branch `worktree-agent-ae91aef06e33a080b`. The script is [o3d-journey.cjs](o3d-journey.cjs) (run with `node o3d-journey.cjs <out-dir>` against a preview on port 3213).

Each width (1440, 768, 390) runs the same journey:

1. `01` template gallery with search, industry filter, "With a form" and "Favourites" switches, and category counts.
2. `02` device preview modal of a template (real render served by `GET /sites/templates/:key/preview`).
3. `03` one-click "Use template" creates the page and opens the builder.
4. `04` Insert panel: search "testimon", click inserts the Testimonials section after the selected section, with its "Needs your real content" notice.
5. `05` Publish drawer: the server check blocks with "Template placeholders need real content" and the Publish button is disabled.
6. `06` after clearing the placeholder notice in the editor, checks report nothing blocking (advice only).
7. `07` published, live address shown.
8. `08` the live page at `/s/<slug>` (HTTP 200).

Results: all three widths published; no page errors logged.

Honest notes:
- Step 6 clears the placeholder with "Done, it’s my content" without editing the quote text. That is the escape hatch for a marketer who has already replaced content; the screenshots show the check works, not good copy.
- Real custom domains, DNS verification and HTTPS issuance were not exercised; an unverified domain is a warning in the checks (covered by unit test O3D-04).
