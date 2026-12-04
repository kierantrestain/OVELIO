// Email studio contracts (lane 2, docs/rebuild/TRACKER.md §3). Designs live in the shared `designs` table; the studio
// owns kinds 'email' (a whole email) and 'email_block' (a saved, reusable MJML fragment).

export type EmailDesignKind = 'email' | 'email_block';
export type DesignStatus = 'draft' | 'ready' | 'archived';

/** The cross-lane contract row (GET /api/console/studio/designs?kind=email) plus studio extras. */
export type DesignSummary = {
  id: string;
  name: string;
  subject: string;
  kind: EmailDesignKind;
  status: DesignStatus;
  updatedAt: string;
  preheader: string;
  category: string;
  templateKey: string | null;
  /** The brand kit the design uses; null means the workspace default. */
  brandId: string | null;
  version: number;
  createdAt: string;
  updatedBy: string | null;
};

export type CompileIssue = { line: number; message: string; tagName?: string };

export type Design = DesignSummary & {
  /** GrapesJS project data. Empty object until the editor first saves. */
  document: Record<string, unknown>;
  /** MJML (or, for a saved block, an MJML fragment of mj-section/mj-wrapper elements). */
  source: string;
  /** Compiled, sanitised HTML with OVELIO merge tags. */
  html: string;
  /** Engine records this design feeds (a Listmonk newsletter or transactional template). */
  links: DesignLink[];
};

export type DesignLink = { engine: 'listmonk_campaign' | 'listmonk_template' | 'mautic_email'; engineId: string; label: string; syncedAt: string | null };

export type DesignSaveResult = {
  design: DesignSummary;
  html: string;
  errors: CompileIssue[];
  /** Set when this save also stored an automatic version (at most one every 10 minutes of edits). */
  autoVersion: number | null;
};

export type DesignVersion = { version: number; label: string; createdAt: string; createdBy: string | null; automatic: boolean };

export type BrandSocial = { network: SocialNetwork; url: string };
export const socialNetworks = ['website', 'linkedin', 'instagram', 'facebook', 'x', 'youtube', 'tiktok'] as const;
export type SocialNetwork = (typeof socialNetworks)[number];

export type BrandKit = {
  name: string;
  logoUrl: string;
  /** Logo width in pixels inside the 600px email. */
  logoWidth: number;
  primary: string;
  accent: string;
  text: string;
  muted: string;
  background: string;
  surface: string;
  headingFont: string;
  bodyFont: string;
  website: string;
  footerText: string;
  social: BrandSocial[];
  /** Global button style: corner radius in px, and filled (brand colour) or outline. */
  buttonRadius: number;
  buttonStyle: 'filled' | 'outline';
  updatedAt: string | null;
};

export type BrandSummary = { id: string; name: string; isDefault: boolean; kit: BrandKit; updatedAt: string };

/** Email-safe font stacks offered by the brand kit (no web font downloads, so nothing is hotlinked). */
export const emailFonts: { value: string; label: string }[] = [
  { value: "'Helvetica Neue', Helvetica, Arial, sans-serif", label: 'Helvetica / Arial' },
  { value: "-apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif", label: 'System UI' },
  { value: "Georgia, 'Times New Roman', serif", label: 'Georgia (serif)' },
  { value: "'Trebuchet MS', Tahoma, sans-serif", label: 'Trebuchet' },
  { value: 'Verdana, Geneva, sans-serif', label: 'Verdana' },
  { value: "'Palatino Linotype', Palatino, 'Book Antiqua', serif", label: 'Palatino (serif)' },
  { value: "'Courier New', Courier, monospace", label: 'Courier (mono)' },
];

export const templateCategories = [
  'Newsletter', 'Announcement', 'Promotion', 'Welcome series', 'Event', 'B2B marketing', 'Product launch', 'Transactional',
  'E-commerce', 'Customer retention', 'Sales',
] as const;
export type TemplateCategory = (typeof templateCategories)[number];

export type EmailTemplateSummary = {
  key: string;
  name: string;
  category: TemplateCategory;
  description: string;
  subject: string;
  preheader: string;
  /** Marketing templates carry an unsubscribe link and the postal address. */
  marketing: boolean;
  /** Factory output (src/templates/email/factory) is generated per industry and use case; the rest are hand-built. */
  source?: 'curated' | 'factory';
  industry?: string;
  useCase?: string;
  /** OVELIO 3.0 catalogue metadata (workstream E): layout family and search tags. */
  layout?: string;
  tags?: string[];
};

export type SampleContact = { id: number; name: string; email: string; consent: string; suppressed: boolean };

export type RenderedPreview = { subject: string; preheader: string; html: string; contact: SampleContact | null; unknownTags: string[] };

export type TestSendResult = { to: string; messageId: string | null; status: 'sent' | 'failed' | 'blocked' | 'not_sent' | 'error'; reason: string };

export type SentMessage = {
  id: string;
  to: string;
  subject: string;
  status: 'sent' | 'failed' | 'blocked' | 'not_sent';
  reason: string;
  category: string;
  createdAt: string;
  sentAt: string | null;
  createdBy: string | null;
};

export type StoredMessage = SentMessage & { html: string; text: string; fromEmail: string; fromName: string };

export type EngineExport = {
  engine: 'listmonk' | 'mautic';
  html: string;
  subject: string;
  /** Tags OVELIO does not know (typos); they stay as written so a test shows them. */
  unknownTags: string[];
  /** Notes about tags the engine fills differently (fallbacks, optional attributes). */
  notes: string[];
};

export type AudienceList = {
  id: number;
  name: string;
  subscribers: number | null;
  eligible: number | null;
  excluded: number | null;
  optin: string;
};

export type AudienceEstimate = {
  lists: AudienceList[];
  /** Unique recipients across the chosen lists who will receive the email. */
  eligible: number | null;
  /** Unique subscribers left out: no recorded consent, unsubscribed, bounced or suppressed. */
  excluded: number | null;
  /** True when only the first part of a very large list was counted. */
  sampled: boolean;
  note: string;
  /** Why subscribers are left out, where it can be counted: no recorded consent versus unsubscribed/bounced/suppressed. */
  reasons?: { noConsent: number; suppressed: number };
  /** Subscribers on more than one chosen list, counted once. */
  duplicates?: number;
};

/**
 * Conditional content: a visibility rule on a section or content block. Stored on the MJML element as a class token
 * (`css-class="ov-if--<base64url rule>"`), compiled into marker comments, resolved per contact by the mailer,
 * converted to Go-template conditionals for Listmonk, and resolved in the contact preview.
 */
export const ruleFields = ['company', 'position', 'stage', 'first_name', 'last_name', 'email'] as const;
export type RuleField = (typeof ruleFields)[number];
export type VisibilityRule =
  | { kind: 'tag'; negate: boolean; value: string }
  | { kind: 'field'; negate: boolean; field: RuleField; value: string }
  | { kind: 'consent'; negate: boolean; value: 'opted_in' };

const ruleText = (value: string) => value.replace(/["\\{}<>]/g, '').trim().slice(0, 80);

export function formatRule(rule: VisibilityRule): string {
  const prefix = rule.negate ? 'not-' : '';
  if (rule.kind === 'tag') return `${prefix}tag:${ruleText(rule.value)}`;
  if (rule.kind === 'field') return `${prefix}field:${rule.field}=${ruleText(rule.value)}`;
  return `${prefix}consent:opted_in`;
}

export function parseRule(text: string): VisibilityRule | null {
  const match = /^(not-)?(tag|field|consent):(.*)$/.exec(text.trim());
  if (!match) return null;
  const negate = !!match[1];
  if (match[2] === 'tag') return match[3].trim() ? { kind: 'tag', negate, value: ruleText(match[3]) } : null;
  if (match[2] === 'consent') return match[3] === 'opted_in' ? { kind: 'consent', negate, value: 'opted_in' } : null;
  const [field, ...rest] = match[3].split('=');
  return (ruleFields as readonly string[]).includes(field) ? { kind: 'field', negate, field: field as RuleField, value: ruleText(rest.join('=')) } : null;
}

export const ruleFieldLabels: Record<RuleField, string> = {
  company: 'Company', position: 'Job title', stage: 'Lifecycle stage', first_name: 'First name', last_name: 'Last name', email: 'Email',
};

export function describeRule(rule: VisibilityRule): string {
  if (rule.kind === 'tag') return rule.negate ? `Contacts without the tag “${rule.value}”` : `Contacts tagged “${rule.value}”`;
  if (rule.kind === 'field') return `${ruleFieldLabels[rule.field]} ${rule.negate ? 'is not' : 'is'} “${rule.value}”`;
  return rule.negate ? 'Contacts without recorded email consent' : 'Contacts with recorded email consent';
}

function toBase64Url(value: string) {
  let binary = '';
  for (const byte of new TextEncoder().encode(value)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string) {
  const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder().decode(Uint8Array.from(binary, char => char.charCodeAt(0)));
}

export const ruleClassPrefix = 'ov-if--';
export const ruleToClass = (rule: VisibilityRule) => ruleClassPrefix + toBase64Url(formatRule(rule));

export function ruleFromClass(token: string): VisibilityRule | null {
  if (!token.startsWith(ruleClassPrefix)) return null;
  try {
    return parseRule(fromBase64Url(token.slice(ruleClassPrefix.length)));
  } catch {
    return null;
  }
}

/** One line of the deliverability report: a measured value, or "unavailable" with the reason. */
export type DeliverabilityCheck = {
  id: string;
  group: 'Authentication' | 'Reputation' | 'List hygiene';
  label: string;
  status: 'pass' | 'warn' | 'fail' | 'info' | 'unavailable';
  value: string;
  detail: string;
};

export type LinkCheck = { url: string; status: 'ok' | 'redirect' | 'broken' | 'unreachable' | 'skipped'; code: number | null; detail: string };

// ── OVELIO 3.0 Newsletter Studio: persistent newsletter drafts (workstream C, migration 086) ──────────────────────

export const newsletterSteps = ['design', 'audience', 'review', 'send'] as const;
export type NewsletterStep = (typeof newsletterSteps)[number];
export type NewsletterStatus = 'draft' | 'launching' | 'scheduled' | 'sending' | 'sent' | 'failed' | 'cancelled' | 'archived';

export type NewsletterDraft = {
  id: string;
  name: string;
  status: NewsletterStatus;
  step: NewsletterStep;
  designId: string | null;
  designName: string | null;
  /** Campaign-specific: never written back to the design, so campaigns sharing a design stay independent. */
  subject: string;
  preheader: string;
  fromName: string;
  replyTo: string;
  listIds: number[];
  sendMode: 'schedule' | 'now';
  sendAt: string | null;
  timezone: string;
  engineCampaignId: number | null;
  approvedAt: string | null;
  approvedBy: string | null;
  lastError: string;
  version: number;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
  /** Other drafts that use the same design (editing the design changes them too until they are launched). */
  sharedWith: number;
};

export type NewsletterDraftPatch = Partial<Pick<NewsletterDraft, 'name' | 'step' | 'designId' | 'subject' | 'preheader' | 'fromName' | 'replyTo' | 'listIds' | 'sendMode' | 'sendAt' | 'timezone'>> & { version: number };

export type ReviewCheck = {
  id: string;
  group: 'Content' | 'Sender' | 'Audience' | 'Schedule' | 'Compliance';
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
  /** Step that fixes it. */
  step: NewsletterStep;
};

export type NewsletterReview = { checks: ReviewCheck[]; blocking: number; warnings: number; sender: { email: string; name: string; simulated: boolean } };

export type NewsletterLaunchResult = { draft: NewsletterDraft; campaignId: number | null; duplicate: boolean };
