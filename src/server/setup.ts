// OVELIO 3.0 first-run setup state (workstream A, O3A-). Each step's status comes from the workspace's real state:
// company profile, brand kit, contacts, pipeline, the user's connected mailbox, the sending configuration and DNS,
// and a first newsletter. Provider errors are reported as found; nothing is shown as connected unless it is.
import type { User } from '@/contracts';
import type { SetupState, SetupStep, SetupStepKey } from '@/contracts/setup';
import { db } from './db';
import { devPreviewCompany, isDevPreviewMode } from './dev-preview';
import { searchContacts } from './directory';
import { AppError } from './config';
import { providerStatus } from './crm/mailboxes';
import { company, senderDomain, settings } from './reporting';

const skippable = new Set<SetupStepKey>(['brand', 'contacts', 'pipeline', 'mailbox', 'campaign']);
const confirmable = new Set<SetupStepKey>(['pipeline']);

type Check = Pick<SetupStep, 'status' | 'detail'>;
const safely = async (check: () => Promise<Check>): Promise<Check> => {
  try {
    return await check();
  } catch (error) {
    return { status: 'unknown', detail: `Could not check this right now: ${error instanceof Error ? error.message : 'unexpected error'}.` };
  }
};

async function companyCheck(): Promise<Check> {
  const profile = isDevPreviewMode() ? devPreviewCompany() : await company();
  const missing = [
    !profile.name.trim() || profile.name === 'OVELIO' ? 'company name' : '',
    !profile.postalAddress.trim() ? 'postal address (required in the footer of marketing email)' : '',
    !profile.privacyUrl.trim() ? 'privacy policy link' : '',
  ].filter(Boolean);
  return missing.length ? { status: 'todo', detail: `Add your ${missing.join(', ')}.` } : { status: 'done', detail: `${profile.name} · ${profile.postalAddress}` };
}

async function brandCheck(): Promise<Check> {
  const row = (await db.query<{ name: string; edited: boolean }>(
    `SELECT name, (updated_by IS NOT NULL) AS edited FROM studio_brands WHERE is_default ORDER BY updated_at DESC LIMIT 1`,
  )).rows[0];
  if (!row) return { status: 'todo', detail: 'No brand kit yet.' };
  return row.edited ? { status: 'done', detail: `Default brand: ${row.name}.` } : { status: 'todo', detail: 'The default brand kit has not been customised: add your logo, colours and fonts.' };
}

async function contactsCheck(): Promise<Check> {
  const found = await searchContacts('', 1);
  return found.length ? { status: 'done', detail: 'Your CRM has contacts.' } : { status: 'todo', detail: 'No contacts yet. Import a CSV or add people one at a time.' };
}

async function pipelineCheck(): Promise<Check> {
  const row = (await db.query<{ name: string; stages: string; deals: string; edited: boolean }>(
    `SELECT p.name, (SELECT count(*) FROM pipeline_stages s WHERE s.pipeline_id = p.id) AS stages,
            (SELECT count(*) FROM deals d WHERE d.pipeline_id = p.id) AS deals, p.updated_at > p.created_at + interval '1 second' AS edited
     FROM pipelines p WHERE p.archived_at IS NULL ORDER BY p.is_default DESC, p.position LIMIT 1`,
  )).rows[0];
  if (!row) return { status: 'todo', detail: 'No pipeline exists. Create one with the stages your team uses.' };
  if (row.edited || Number(row.deals) > 0) return { status: 'done', detail: `${row.name}: ${row.stages} stages, ${row.deals} deals.` };
  return { status: 'todo', detail: `${row.name} still has the default ${row.stages} stages. Review them or confirm they fit.` };
}

async function mailboxCheck(user: User, origin: string): Promise<Check> {
  const rows = (await db.query<{ email: string; status: string; last_error: string }>(
    'SELECT email, status, last_error FROM crm_mailboxes WHERE user_id = $1 ORDER BY updated_at DESC', [user.id],
  )).rows;
  const connected = rows.find(row => row.status === 'connected');
  if (connected) return { status: 'done', detail: `${connected.email} is connected.` };
  const failing = rows.find(row => row.status !== 'connected');
  if (failing) return { status: 'attention', detail: `${failing.email} needs reconnecting${failing.last_error ? `: ${failing.last_error}` : ''}.` };
  const providers = (['google', 'microsoft'] as const).map(provider => providerStatus(provider, origin));
  if (!providers.some(item => item.configured)) {
    const missing = [...new Set(providers.flatMap(item => item.missing))].join(', ');
    return { status: 'todo', detail: `An administrator must first register OAuth credentials with Google or Microsoft (missing: ${missing}). See the install guide.` };
  }
  return { status: 'todo', detail: 'Connect your Gmail or Outlook mailbox to send and track one-to-one sales email.' };
}

async function sendingCheck(): Promise<Check> {
  if (isDevPreviewMode()) return { status: 'attention', detail: 'Developer preview: no sending provider is connected, so email is stored as not sent.' };
  const [state, dns] = await Promise.all([settings(false), senderDomain()]);
  const sender = state.sender;
  if (!sender.fromEmail) return { status: 'todo', detail: 'No sender address is configured (SMTP_FROM_EMAIL).' };
  if (!sender.configured) return { status: 'attention', detail: `Sender ${sender.fromEmail} is set, but the delivery worker has not confirmed a working SMTP relay. ${state.health.worker.message ?? ''}`.trim() };
  const records = [dns.spf ? '' : 'SPF', dns.dkim ? '' : 'DKIM', dns.dmarc ? '' : 'DMARC'].filter(Boolean);
  if (records.length) return { status: 'attention', detail: `Sending works, but ${dns.domain || 'your domain'} is missing ${records.join(', ')} DNS records, so mail may land in spam.` };
  return { status: 'done', detail: `Sending from ${sender.fromEmail} with SPF, DKIM and DMARC in place.` };
}

async function campaignCheck(): Promise<Check> {
  const row = (await db.query<{ linked: string; designs: string }>(
    `SELECT (SELECT count(*) FROM studio_design_links WHERE engine = 'listmonk_campaign') AS linked,
            (SELECT count(*) FROM designs WHERE kind = 'email' AND status <> 'archived') AS designs`,
  )).rows[0];
  if (Number(row.linked) > 0) return { status: 'done', detail: 'You have created a newsletter.' };
  return { status: 'todo', detail: Number(row.designs) > 0 ? 'You have email designs; turn one into a newsletter for a list.' : 'Start a newsletter from a template.' };
}

const definitions: Omit<SetupStep, 'status' | 'detail' | 'essential' | 'confirmable'>[] = [
  { key: 'company', label: 'Company details', description: 'Your company name, postal address and privacy link appear in every marketing email footer.', href: '/settings', action: 'Edit company details' },
  { key: 'brand', label: 'Brand kit', description: 'Logo, colours and fonts used by new emails and landing pages.', href: '/marketing/brand', action: 'Set up brand kit' },
  { key: 'contacts', label: 'Contacts', description: 'Import your existing customers and leads, or add them by hand.', href: '/crm?create=contact', action: 'Add contacts' },
  { key: 'pipeline', label: 'Sales pipeline', description: 'The stages your deals move through, with win probabilities for the forecast.', href: '/sales/pipelines', action: 'Review pipeline' },
  { key: 'mailbox', label: 'Your mailbox', description: 'Connect Gmail or Outlook to send, receive and log sales email from OVELIO.', href: '/settings/mailboxes', action: 'Connect mailbox' },
  { key: 'sending', label: 'Sending domain', description: 'An SMTP relay and verified domain (SPF, DKIM, DMARC) for newsletters and automated email.', href: '/settings/connections', action: 'Check connections' },
  { key: 'campaign', label: 'First newsletter', description: 'Pick a template, choose an audience and send yourself a test.', href: '/marketing/emails/new', action: 'Create newsletter' },
];

export async function setupState(user: User, origin: string): Promise<SetupState> {
  const choices = new Map((await db.query<{ key: SetupStepKey; status: 'skipped' | 'confirmed' }>('SELECT key, status FROM setup_steps')).rows.map(row => [row.key, row.status]));
  const checks: Record<SetupStepKey, () => Promise<Check>> = {
    company: companyCheck, brand: brandCheck, contacts: contactsCheck, pipeline: pipelineCheck,
    mailbox: () => mailboxCheck(user, origin), sending: sendingCheck, campaign: campaignCheck,
  };
  const results = await Promise.all(definitions.map(definition => safely(checks[definition.key])));
  const steps: SetupStep[] = definitions.map((definition, index) => {
    const found = results[index];
    const choice = choices.get(definition.key);
    let status = found.status;
    if (status !== 'done' && choice === 'confirmed' && confirmable.has(definition.key)) status = 'done';
    else if (status !== 'done' && choice === 'skipped' && skippable.has(definition.key)) status = 'skipped';
    return { ...definition, ...found, status, essential: !skippable.has(definition.key), confirmable: confirmable.has(definition.key) };
  });
  const done = steps.filter(step => step.status === 'done').length;
  const complete = steps.every(step => step.status === 'done' || step.status === 'skipped');
  return { steps, done, total: steps.length, complete };
}

export async function chooseSetupStep(key: string, choice: 'skip' | 'confirm' | 'resume', user: User) {
  const step = definitions.find(item => item.key === key);
  if (!step) throw new AppError(404, 'That setup step does not exist.');
  if (choice === 'resume') {
    await db.query('DELETE FROM setup_steps WHERE key = $1', [key]);
    return;
  }
  if (choice === 'skip' && !skippable.has(step.key)) throw new AppError(400, `${step.label} is needed to send compliant email, so it cannot be skipped.`);
  if (choice === 'confirm' && !confirmable.has(step.key)) throw new AppError(400, `${step.label} is checked automatically and cannot be marked done by hand.`);
  await db.query(
    `INSERT INTO setup_steps (key, status, updated_by, updated_at) VALUES ($1, $2, $3, now())
     ON CONFLICT (key) DO UPDATE SET status = EXCLUDED.status, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [key, choice === 'skip' ? 'skipped' : 'confirmed', user.id],
  );
}
