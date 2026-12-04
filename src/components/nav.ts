// OVELIO 3.0 information architecture (lead-owned). Seven workspaces: Home, CRM, Marketing, Sites & Forms,
// Automation, Reports and Settings. Every 2.0 route keeps its URL; it moved under the workspace a user looks for it in.
// The side navigation shows each workspace's primary pages (`primary: true`); every page of the active workspace
// is listed in the page's sub-navigation. Breadcrumbs, the command palette and the Create menu read this file.
import {
  BarChart3, Building2, CalendarDays, FormInput, Globe, House, Inbox, LayoutTemplate, ListChecks, Mail, Megaphone, PanelsTopLeft,
  Settings2, SquareKanban, Target, UsersRound, Workflow,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { Role } from '@/contracts';

export type NavLeaf = { label: string; href: string; role?: Role; aliases?: string[]; primary?: boolean; group?: string; icon?: LucideIcon };
export type Workspace = {
  id: 'home' | 'crm' | 'marketing' | 'sites' | 'automations' | 'reports' | 'settings';
  label: string;
  href: string;
  icon: LucideIcon;
  role: Role;
  description: string;
  items: NavLeaf[];
};

export const workspaces: Workspace[] = [
  {
    id: 'home', label: 'Home', href: '/my-work', icon: House, role: 'analyst',
    description: 'Your day: tasks, leads, deals and messages that need you.',
    items: [
      { label: 'My work', href: '/my-work', primary: true, icon: House, aliases: ['today', 'home', 'dashboard', 'to-do'] },
      { label: 'Overview', href: '/overview', aliases: ['kpi', 'summary', 'pulse'] },
      { label: 'Get set up', href: '/setup', role: 'admin', aliases: ['onboarding', 'getting started', 'first run', 'checklist'] },
    ],
  },
  {
    id: 'crm', label: 'CRM', href: '/crm', icon: UsersRound, role: 'marketer',
    description: 'Contacts, companies, leads, deals and the follow-ups that close them.',
    items: [
      { label: 'Contacts', href: '/crm', primary: true, icon: UsersRound, group: 'Records', aliases: ['people', 'customers'] },
      { label: 'Companies', href: '/crm/companies', primary: true, icon: Building2, group: 'Records', aliases: ['accounts', 'organisations', 'b2b'] },
      { label: 'Leads', href: '/crm/leads', primary: true, icon: Target, group: 'Records', aliases: ['qualification', 'prospects', 'inbound', 'mql', 'sql'] },
      { label: 'Deals', href: '/sales', primary: true, icon: SquareKanban, group: 'Sales', aliases: ['pipeline', 'kanban', 'opportunities'] },
      { label: 'Tasks', href: '/sales/tasks', primary: true, icon: ListChecks, group: 'Sales', aliases: ['to-do', 'follow-ups', 'reminders', 'activities'] },
      { label: 'Inbox', href: '/sales/inbox', primary: true, icon: Inbox, group: 'Sales', aliases: ['email', 'gmail', 'outlook', 'conversations'] },
      { label: 'Calendar', href: '/sales/calendar', primary: true, icon: CalendarDays, group: 'Sales', aliases: ['appointments', 'booking', 'meetings', 'availability'] },
      { label: 'Sequences', href: '/sales/sequences', group: 'Sales', aliases: ['cadences', 'outreach', 'follow-up emails'] },
      { label: 'Proposals', href: '/sales/proposals', group: 'Revenue', aliases: ['quotes', 'quotations', 'estimates', 'contracts', 'e-signature'] },
      { label: 'Invoices', href: '/sales/invoices', group: 'Revenue', aliases: ['billing', 'payments', 'stripe', 'refunds'] },
      { label: 'Revenue', href: '/sales/revenue', group: 'Revenue', aliases: ['cash', 'collected', 'mrr', 'subscriptions', 'recurring revenue'] },
      { label: 'Forecast', href: '/sales/forecast', group: 'Revenue', aliases: ['quota', 'win rate'] },
      { label: 'Products', href: '/sales/products', group: 'Revenue', aliases: ['catalogue', 'catalog', 'services', 'price list', 'tax rates'] },
      { label: 'Segments', href: '/crm/segments', group: 'Audience', aliases: ['lists', 'filters', 'audiences'] },
      { label: 'Consent & suppressions', href: '/crm/consent', group: 'Audience', aliases: ['gdpr', 'unsubscribe', 'bounces', 'dnc'] },
    ],
  },
  {
    id: 'marketing', label: 'Marketing', href: '/marketing/emails', icon: Megaphone, role: 'marketer',
    description: 'Newsletters, campaigns, templates and brand.',
    items: [
      { label: 'Newsletters', href: '/marketing/emails', primary: true, icon: Mail, aliases: ['emails', 'broadcasts', 'sends', 'newsletter studio'] },
      { label: 'Campaigns', href: '/marketing', primary: true, icon: Megaphone, aliases: ['initiatives', 'launches', 'calendar', 'kits'] },
      { label: 'Templates', href: '/marketing/templates', primary: true, icon: LayoutTemplate, aliases: ['gallery', 'designs', 'layouts'] },
      { label: 'Mailing lists', href: '/marketing/lists', aliases: ['subscribers', 'lists'] },
      { label: 'Brand kit', href: '/marketing/brand', aliases: ['logo', 'colours', 'fonts', 'blocks'] },
      { label: 'Media', href: '/marketing/media', aliases: ['images', 'uploads', 'files'] },
      { label: 'Transactional', href: '/marketing/transactional', aliases: ['receipts', 'system email'] },
      { label: 'Deliverability', href: '/marketing/deliverability', aliases: ['spf', 'dkim', 'dmarc', 'bounces', 'complaints', 'broken links', 'inbox'] },
    ],
  },
  {
    id: 'sites', label: 'Sites & Forms', href: '/sites', icon: Globe, role: 'marketer',
    description: 'Landing pages, funnels, forms and publishing.',
    items: [
      { label: 'Landing pages', href: '/sites', primary: true, icon: PanelsTopLeft, aliases: ['pages', 'website', 'builder'] },
      { label: 'Forms', href: '/sites/forms', primary: true, icon: FormInput, aliases: ['lead capture', 'submissions', 'sign-up'] },
      { label: 'Funnels', href: '/sites/funnels', aliases: ['steps', 'conversion path'] },
      { label: 'Domains', href: '/sites/domains', aliases: ['custom domain', 'subdomain', 'publishing'] },
      { label: 'Downloads', href: '/sites/assets', aliases: ['assets', 'lead magnets', 'files'] },
      { label: 'Popups & bars', href: '/sites/popups', aliases: ['modals', 'focus items', 'banners'] },
      { label: 'Dynamic content', href: '/sites/dynamic-content', aliases: ['personalisation', 'slots'] },
    ],
  },
  {
    id: 'automations', label: 'Automation', href: '/automations', icon: Workflow, role: 'marketer',
    description: 'Workflows that act on forms, deals, emails and visits.',
    items: [
      { label: 'Workflows', href: '/automations', primary: true, icon: Workflow, aliases: ['journeys', 'flows', 'nurture'] },
      { label: 'Templates', href: '/automations/templates', aliases: ['recipes', 'playbooks'] },
      { label: 'Run history', href: '/automations/runs', aliases: ['logs', 'enrolments', 'failures'] },
      { label: 'Journey emails', href: '/automations/emails', aliases: ['drip', 'automated emails'] },
      { label: 'Webhooks', href: '/automations/webhooks', role: 'admin', aliases: ['hooks', 'integrations'] },
      { label: 'Categories', href: '/automations/categories', aliases: ['taxonomy', 'organise'] },
    ],
  },
  {
    id: 'reports', label: 'Reports', href: '/analytics', icon: BarChart3, role: 'analyst',
    description: 'Revenue, pipeline, marketing and website performance.',
    items: [
      { label: 'Executive', href: '/analytics', primary: true, icon: BarChart3, aliases: ['dashboard', 'kpi', 'summary', 'analytics'] },
      { label: 'Sales', href: '/analytics/sales', aliases: ['pipeline', 'win rate', 'revenue'] },
      { label: 'Marketing', href: '/analytics/marketing', aliases: ['email performance', 'campaign roi', 'leads'] },
      { label: 'Attribution', href: '/analytics/attribution', aliases: ['first touch', 'last touch', 'linear'] },
      { label: 'Funnels', href: '/analytics/funnels', aliases: ['conversion', 'abandonment'] },
      { label: 'Website', href: '/analytics/website', aliases: ['traffic', 'visitors', 'umami', 'realtime'] },
      { label: 'Saved reports', href: '/analytics/reports', aliases: ['exports', 'tables'] },
    ],
  },
  {
    id: 'settings', label: 'Settings', href: '/settings', icon: Settings2, role: 'marketer',
    description: 'Workspace, team, connections, CRM setup and privacy.',
    items: [
      { label: 'Company', href: '/settings', role: 'admin', group: 'Workspace', aliases: ['branding', 'profile'] },
      { label: 'Team', href: '/settings/team', role: 'admin', group: 'Workspace', aliases: ['users', 'roles', 'permissions'] },
      { label: 'Mailboxes', href: '/settings/mailboxes', group: 'Connections', aliases: ['gmail', 'outlook', 'email accounts'] },
      { label: 'SMS & WhatsApp', href: '/settings/channels', role: 'admin', group: 'Connections', aliases: ['twilio', 'whatsapp', 'text messages', 'sms'] },
      { label: 'Connections', href: '/settings/connections', role: 'admin', group: 'Connections', aliases: ['smtp', 'dns', 'engines', 'health', 'sending domain'] },
      { label: 'Pipelines', href: '/sales/pipelines', group: 'CRM setup', aliases: ['stages', 'sales process', 'stage rules'] },
      { label: 'Custom fields', href: '/crm/fields', group: 'CRM setup', aliases: ['properties', 'attributes', 'schema'] },
      { label: 'Lifecycle & tags', href: '/crm/lifecycle', group: 'CRM setup', aliases: ['stages', 'tags', 'labels'] },
      { label: 'Lead scoring', href: '/crm/scoring', group: 'CRM setup', aliases: ['points', 'score', 'triggers'] },
      { label: 'Data & privacy', href: '/settings/privacy', role: 'admin', group: 'Workspace', aliases: ['gdpr', 'backup', 'export', 'licences'] },
    ],
  },
];

/** Global quick-create actions. Each href opens the creation flow directly. */
export const createActions: { label: string; href: string; role: Role; group: string }[] = [
  { label: 'Contact', href: '/crm?create=contact', role: 'marketer', group: 'CRM' },
  { label: 'Company', href: '/crm/companies?create=company', role: 'marketer', group: 'CRM' },
  { label: 'Deal', href: '/sales?create=deal', role: 'marketer', group: 'CRM' },
  { label: 'Task', href: '/sales/tasks?create=task', role: 'marketer', group: 'CRM' },
  { label: 'Newsletter', href: '/marketing/emails/new', role: 'marketer', group: 'Marketing' },
  { label: 'Campaign', href: '/marketing?create=campaign', role: 'marketer', group: 'Marketing' },
  { label: 'Landing page', href: '/sites?create=page', role: 'marketer', group: 'Sites & Forms' },
  { label: 'Form', href: '/sites/forms?create=form', role: 'marketer', group: 'Sites & Forms' },
  { label: 'Workflow', href: '/automations/templates', role: 'marketer', group: 'Automation' },
];

export const roleRank: Record<Role, number> = { analyst: 0, marketer: 1, admin: 2 };

export function allowed(role: Role, needed: Role | undefined) {
  return roleRank[role] >= roleRank[needed ?? 'analyst'];
}

/** The workspace and sub-page for a pathname. The longest matching leaf href wins across all workspaces, so a page
 * filed under another workspace (Settings › Pipelines at /sales/pipelines) is located where the navigation lists it. */
export function locate(pathname: string): { workspace?: Workspace; leaf?: NavLeaf; isDetail: boolean } {
  const under = (href: string) => pathname === href || pathname.startsWith(href + '/');
  const match = workspaces
    .flatMap(workspace => workspace.items.filter(item => under(item.href)).map(leaf => ({ workspace, leaf })))
    .sort((a, b) => b.leaf.href.length - a.leaf.href.length)[0];
  if (match) return { ...match, isDetail: match.leaf.href !== pathname };
  const workspace = workspaces.filter(item => under(item.href)).sort((a, b) => b.href.length - a.href.length)[0];
  return { workspace, isDetail: Boolean(workspace && workspace.href !== pathname) };
}

/** Where a workspace's navigation entry leads for a role: its own href, or its first page the role may open. */
export function entryHref(workspace: Workspace, role: Role) {
  const own = workspace.items.find(item => item.href === workspace.href);
  if (!own || allowed(role, own.role ?? workspace.role)) return workspace.href;
  return workspace.items.find(item => allowed(role, item.role ?? workspace.role))?.href ?? workspace.href;
}
