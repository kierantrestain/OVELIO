# OVELIO 3.0 live-provider verification matrix

Recorded 2026-12-04 on branch `claude/project-thread-dp26gd`. No provider credentials or customer test accounts were
available to this work, and the brief forbids real sends without owner approval. Every live check below is therefore
**BLOCKED**, not passed. What *is* verified is the code path against the preview's simulated engines and documented
provider fixtures (signed webhook vectors, recorded API responses), as listed.

| Provider | Used for | Live status | What was verified instead | What the owner needs to supply |
|---|---|---|---|---|
| SMTP relay (customer's) | Transactional and campaign mail through the worker | BLOCKED: no relay credentials | Compose stack with Mailpit as the SMTP sink (CI `Verify OVELIO`); mailer `sent / blocked / not_sent` outcomes in unit tests | Relay host, port, user, password and a seed list of owned inboxes |
| Listmonk 6.2.0 (self-hosted) | Newsletter send, subscriber sync | Not exercised against a live send. The Compose stack runs the real Listmonk; the preview uses a simulated Listmonk | O3C-05/06 launch idempotency and failure handling against the simulated engine; CI integration suite against the Compose Listmonk | Owner approval for a real send to an owned test list |
| Mautic 7.2.2 (self-hosted) | Segments, automation sync | Compose integration only | CI integration suite | none beyond the stack |
| Umami 3.5.0 (self-hosted) | Web analytics | Compose integration only | CI integration suite | none beyond the stack |
| Stripe | Checkout, deposits, subscriptions, refunds, webhooks | BLOCKED: no test-mode keys | Signed webhook verification with Stripe's documented vector; reconciliation fixtures (REV-10..14) | Test-mode secret and webhook signing secret |
| Google Workspace OAuth | Gmail mailbox, Calendar free/busy | BLOCKED: no OAuth client | Provider fixtures (CAL-11..14, inbox tests) | OAuth client ID and secret, a test Workspace account |
| Microsoft 365 OAuth | Outlook mailbox, Calendar | BLOCKED: no OAuth client | Provider fixtures | Entra app registration, a test tenant account |
| Twilio | SMS | BLOCKED: no account | Twilio's documented signature vector; delivery-status fixtures (CHN-10..18) | Account SID, auth token, a test number |
| Meta WhatsApp Cloud API | WhatsApp messages | BLOCKED: no business account | Signed webhook fixtures | WABA ID, token, app secret, a test number |
| Auth0 / OIDC | Single sign-on | BLOCKED: no tenant | OIDC flow unit tests | Tenant domain, client ID and secret |
| DNS / HTTPS for custom page domains | Sites custom domains | BLOCKED: no domain | Verification-record logic in unit tests (SIT-17) | A domain the owner controls |

The 3.0 starter kits never create Mautic or Listmonk segments and never send; they create drafts only (O3E-11..15).
