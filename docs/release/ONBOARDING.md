# Customer onboarding and demonstration workflows

## Onboarding checklist (first week)

1. **Install and secure** — [install](INSTALL.md), confirm `/api/health` shows `deployment` + `postgresql`, enable
   Auth0 if the customer uses SSO, invite the team in Settings › Team with the least role they need
   (`analyst` reads, `marketer` creates and edits, `admin` manages settings, team and integrations).
2. **Sending domain** — configure the SMTP relay, then Marketing › Deliverability: SPF, DKIM and DMARC must show measured
   values before any marketing send. Send a test to a seed inbox.
3. **Brand** — Marketing › Brand: logo, colours, fonts and footer address. Every template picks these up.
4. **Data** — import contacts (CSV dry run first, record consent source and date for opted-in rows), companies and
   custom fields; review CRM duplicates and merge them; set lead routing (round-robin or rules) and scoring.
5. **Sales set-up** — pipelines and stage rules, products and tax rates, proposal deposit defaults, Stripe if card
   payments are wanted, booking types with weekly hours, and Google/Microsoft calendar and mailbox connections.
6. **Website** — add the site in Analytics › Website and install the snippet; publish the first landing page and form.
7. **Automation** — start from a workflow recipe (lead nurturing, qualification, sales follow-up, onboarding, renewals,
   re-engagement) and check its run log after the first enrolment.
8. **Go-live review** — consent and suppression list imported, unsubscribe link tested, backup schedule running, a
   restore rehearsed.

## Demonstration workflows (developer preview or a fresh install)

Each script uses only real product actions; nothing is pre-faked.

1. **Lead to revenue (15 min).** Publish the "SaaS demo request" page → submit its form from a private window → the
   contact appears in CRM with consent evidence and source → routing assigns a rep → the rep books a meeting from the
   public booking page → create a deal, drag it through the board (stage rules refuse a missing field) → add products,
   send a proposal, sign it at `/proposal/…` → the deal is won and a deposit invoice appears at `/pay/…` → record the
   payment → onboarding tasks are created → Analytics › Attribution credits the campaign.
2. **Email studio (10 min).** Marketing › Templates → pick a template → edit blocks, switch Desktop/Mobile, insert a
   merge tag and a conditional block → preview as a real contact → send a test (consent-checked; shows `not_sent` with
   the reason when no relay is configured) → schedule to a segment.
3. **Campaign (10 min).** Create a campaign from a kit → attach email, page, form and workflow → request approval and
   approve as another user → schedule it → watch the calendar, budget vs spend and attributed revenue.
4. **Automation (10 min).** Open a recipe → add a wait-for-event step and a goal → publish → trigger it with a form
   submission → inspect the run log; roll back to an earlier version.
5. **Inbox and calendar (10 min).** With connected providers: read and reply to a shared-mailbox thread, assign it,
   check the response report; show a calendar conflict raised by an external change.

The developer preview labels all sample data; never present it as customer data.
