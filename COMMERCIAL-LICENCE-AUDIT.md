# Commercial licence audit

**Release clearance: NO.** The checks below apply to the candidate source tree. A verified commercial package and complete release-specific inventory are pending.

## Candidate and evidence

- Default branch and PR base `main` at [`0e6318a6498879cbf0eb2730e0ab1d1a0958f207`](https://github.com/kierantrestain/OVELIO/tree/0e6318a6498879cbf0eb2730e0ab1d1a0958f207).
- Compliance candidate inspected at [`c5628f59c324023adc3fc302b84cc26cf2026fe8`](https://github.com/kierantrestain/OVELIO/tree/c5628f59c324023adc3fc302b84cc26cf2026fe8), [PR #5](https://github.com/kierantrestain/OVELIO/pull/5).
- Candidate source version `2.0.0`.
- [Earlier release audit](COMMERCIAL-RELEASE-AUDIT.md) and [product licensing policy](PRODUCT-LICENSING.md).

[Existing notices](NOTICE.md), [Compose engine pins](compose.yaml) and [npm lockfile](package-lock.json). The console reaches Mautic 7.2.2, Listmonk 6.2.0 and Umami 3.5.0 over HTTP. The existing notices identify upstream source and primary licence terms.

The three existing texts in `deploy/licenses` match their upstream release files byte for byte. [Mautic 7.2.2 licence](https://github.com/mautic/mautic/blob/f28a0120d715a441b7a6e4a688076bd7e725c862/LICENSE.txt), [Listmonk 6.2.0 licence](https://github.com/knadh/listmonk/blob/ef0a75872463f10a4848af6c547d1c057405453a/LICENSE), [Umami 3.5.0 licence](https://github.com/umami-software/umami/blob/d3c62a805beda8643cb468924dda38617fb4c286/LICENSE).

[CycloneDX lockfile inventory](sbom.npm-lock.cdx.json) records the production package resolution. Coverage of optional platform packages, operating system and native libraries, build inputs, bundled assets and actual release files still requires artifact reconciliation.

[Installed npm licence evidence](NPM-LICENCE-EVIDENCE.md) records 387 package and version entries, including local notice hashes and packages absent from the audit installation.

## Commercial distribution permissions

| Hosted SaaS | Paid licence | Private deployment | White-label | Required notices | Overall |
| --- | --- | --- | --- | --- | --- |
| NO | NO | NO | NO | NO | NO |

Engineering must reconcile the Mautic, Listmonk and Umami image digests, contained packages and corresponding build sources. Verify Listmonk network source access where applicable, libvips notices and replacement or relinking obligations for the shipped platforms, and the installed Astryx/GrapesJS licence and asset set. A business/legal decision is required on proprietary treatment for the exact console and engine distribution, with any trademark permissions handled separately.

## Pinned npm archive evidence

Each archive below matched the lockfile integrity digest. The manifest field is recorded separately from the text actually supplied in the archive. Linux libvips entries cover only the listed glibc packages.

| Package | Version | Declared terms | Top-level licence or notice supplied |
| --- | --- | --- | --- |
| [@img/sharp-libvips-linux-arm64](https://registry.npmjs.org/@img/sharp-libvips-linux-arm64/-/sharp-libvips-linux-arm64-1.3.4.tgz) | 1.3.4 | LGPL-3.0-or-later | None found |
| [@img/sharp-libvips-linux-x64](https://registry.npmjs.org/@img/sharp-libvips-linux-x64/-/sharp-libvips-linux-x64-1.3.4.tgz) | 1.3.4 | LGPL-3.0-or-later | None found |
