# Commercial release audit — 2026-12-02

Status: **NOT CLEARED FOR COMMERCIAL DISTRIBUTION**. This is a preliminary evidence review, not a certification.

Reviewed base commit: `0e6318a6498879cbf0eb2730e0ab1d1a0958f207`.

## Findings

Verify passed: https://github.com/kierantrestain/OVELIO/actions/runs/46523316197; later run cancelled. npm lock: 435 non-dev entries with licence declarations; 14 entries include LGPL (sharp/libvips platform packages). Validate actual shipped platform, required notices, LGPL replacement/relinking obligations as applicable, and upstream Mautic/Listmonk source distribution and network obligations. HTTP separation is documented but not a legal determination.

## Mandatory remaining evidence

- Release-specific dependency and asset inventory with verified licence texts and notices; reconcile shipped binaries/images with source and lockfiles.
- Full repository history secret scan, including tags, branches, workflow artifacts/logs; rotate any exposed credentials. No full-history scan was performed in this review.
- Confirm legal entity, contributor/contractor rights and any assignments, prior grants, upstream terms and customer/service agreements. Do not assert unverified ownership.
- Execute clean install, critical end-to-end journeys, security and data protection checks for the exact deployable release. A workflow success alone is not a security clearance.
- Where copyleft applies, publish/offer complete corresponding source of the exact covered release, including required build materials; test the offer from a customer account. See https://www.gnu.org/licenses/gpl-faq.html and https://www.gnu.org/licenses/agpl-3.0.en.html.
- Record actual approval and evidence before distributing or making production-readiness claims. Do not mark any unverified item as passed.

No application or deployment settings were changed by this audit.
