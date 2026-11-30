'use client';

// Campaign operations UI (JRN-30..35): lifecycle and review actions, the review history, the budget and expenditure
// ledger, the campaign calendar (month grid, list on phones), asset dates and reusable kits.
import { CalendarClock, ChevronLeft, ChevronRight, Download, Package, Trash2 } from 'lucide-react';
import NextLink from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { DateInput } from '@astryxdesign/core/DateInput';
import { DateTimeInput } from '@astryxdesign/core/DateTimeInput';
import { Heading } from '@astryxdesign/core/Heading';
import { IconButton } from '@astryxdesign/core/IconButton';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Table } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import type { Campaign as Newsletter } from '@/contracts';
import type {
  CampaignAction, CampaignAsset, CampaignCalendar, CampaignCalendarItem, CampaignDetail, CampaignKit, CampaignLedger, KitCampaignResult, LedgerKind,
} from '@/contracts/journeys';
import { campaignStatusLabels, campaignTransitions, canTransition, ledgerCategories } from '@/contracts/journeys';
import { api, date, saveFile, useAction, useResource } from '../client';
import { AsyncState, ConfirmDialog, Empty, Feedback, FormActions, Metric, Modal, Panel } from '../ui';

const money = (amount: number | null | undefined, currency: string) => amount == null ? '—'
  : new Intl.NumberFormat('en-GB', { style: 'currency', currency, maximumFractionDigits: amount % 1 ? 2 : 0 }).format(amount);
const today = () => new Date().toISOString().slice(0, 10);
/** Local "YYYY-MM-DDTHH:mm" for DateTimeInput, from an ISO timestamp. */
function toLocalInput(value: string | null | undefined) {
  if (!value) return undefined;
  const at = new Date(value);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
}
type IsoDay = NonNullable<Parameters<typeof DateInput>[0]['value']>;

/* ── Lifecycle actions and approvals (JRN-30, JRN-31, JRN-32) ───────────────────────────────────────────── */

type Dialog = { action: CampaignAction } | null;

const dialogCopy: Partial<Record<CampaignAction, { title: string; description: string; field?: 'note' | 'comment'; required?: boolean; confirm: string }>> = {
  submit: { title: 'Request review', description: 'An admin, or a marketer other than you, approves or rejects it. Editing assets afterwards sends the campaign back to draft.', field: 'note', confirm: 'Send for review' },
  approve: { title: 'Approve campaign', description: 'Approved campaigns can be launched now or scheduled.', field: 'comment', confirm: 'Approve' },
  reject: { title: 'Reject and request changes', description: 'The campaign goes back to draft with your comment.', field: 'comment', required: true, confirm: 'Reject' },
  reopen: { title: 'Move back to draft', description: 'Approval is cleared and any scheduled launch is cancelled.', field: 'note', confirm: 'Back to draft' },
  launch: { title: 'Launch now', description: 'The campaign becomes active and workflows that start on “Campaign launched” run once. Launching cannot be repeated.', confirm: 'Launch campaign' },
  schedule: { title: 'Schedule launch', description: 'The campaign launches automatically at this time. You can unschedule it until then.', confirm: 'Schedule launch' },
};

/** The primary buttons for the campaign's current status; rarer moves sit in `menuItems`. */
export function useLifecycle(campaign: CampaignDetail, onChanged: (next: CampaignDetail) => void) {
  const action = useAction();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [text, setText] = useState('');
  const [launchAt, setLaunchAt] = useState<string | undefined>(toLocalInput(campaign.launchAt));
  const run = (move: CampaignAction, body: Record<string, unknown> = {}) => void action.run(async () => {
    onChanged(await api<CampaignDetail>(`/journeys/campaigns/${campaign.id}/${move}`, 'POST', body));
    setDialog(null);
    setText('');
  }, `${campaignTransitions[move].label}: done.`);
  const allowed = (move: CampaignAction) => canTransition(campaign.status, move);
  const open = (move: CampaignAction) => dialogCopy[move] ? setDialog({ action: move }) : run(move);
  const primary: CampaignAction[] = (['submit', 'approve', 'reject', 'schedule', 'launch', 'unschedule', 'pause', 'resume', 'complete', 'restore'] as CampaignAction[]).filter(allowed);
  const menuItems = (['reopen', 'archive'] as CampaignAction[]).filter(allowed).map(move => ({ label: campaignTransitions[move].label, onClick: () => open(move) }));
  const copy = dialog ? dialogCopy[dialog.action] : undefined;
  const buttons = primary.map(move => <Button key={move} label={campaignTransitions[move].label} isLoading={action.busy && !dialog}
    variant={['submit', 'approve', 'launch', 'schedule', 'resume', 'restore'].includes(move) ? 'primary' : undefined}
    icon={move === 'schedule' ? <CalendarClock size={16} /> : undefined} onClick={() => open(move)} />);
  const dialogs = dialog && copy ? <Modal title={copy.title} onClose={() => setDialog(null)}>
    <form className="ov-stack-sm" onSubmit={event => {
      event.preventDefault();
      if (dialog.action === 'schedule') run('schedule', { launchAt: launchAt ? new Date(launchAt).toISOString() : undefined });
      else run(dialog.action, copy.field ? { [copy.field]: text } : {});
    }}>
      <Text color="secondary">{copy.description}</Text>
      {dialog.action === 'schedule' ? <DateTimeInput label="Launch at" isRequired value={launchAt as never} onChange={value => setLaunchAt(value ?? undefined)} description="Your local time." /> : null}
      {copy.field ? <TextArea label={copy.field === 'note' ? 'Note' : 'Comment'} isOptional={!copy.required} isRequired={copy.required} value={text} onChange={setText}
        placeholder={dialog.action === 'submit' ? 'What should the reviewer check?' : dialog.action === 'reject' ? 'What needs to change?' : ''} /> : null}
      <Feedback error={action.error} />
      <FormActions>
        <Button label="Cancel" onClick={() => setDialog(null)} />
        <Button type="submit" variant={dialog.action === 'reject' ? 'destructive' : 'primary'} label={copy.confirm} isLoading={action.busy}
          isDisabled={(copy.required && !text.trim()) || (dialog.action === 'schedule' && !launchAt)} />
      </FormActions>
    </form>
  </Modal> : null;
  return { buttons, menuItems, dialogs, error: dialog ? undefined : action.error };
}

/** What the reviewer and the team need to know about the campaign's state. */
export function LifecycleNotices({ campaign }: { campaign: CampaignDetail }) {
  return <>
    {campaign.status === 'scheduled' && campaign.launchAt ? <Banner status="info" title={`Launches automatically on ${date(campaign.launchAt)}`} description="Unschedule it to change the time, or launch it now." /> : null}
    {campaign.status === 'in_review' ? <Banner status="info" title="Waiting for review" description={campaign.reviews[0]?.note ? `${campaign.reviews[0].requestedByName ?? 'The requester'}: “${campaign.reviews[0].note}”` : 'An admin, or a marketer other than the requester, approves or rejects it.'} /> : null}
    {campaign.changedSinceApproval.length ? <Banner status="warning" title="Changed after approval" description={`${campaign.changedSinceApproval.join(', ')} changed after approval. Launching or scheduling sends the campaign back to draft for another review.`} /> : null}
    {campaign.statusReason && ['draft', 'failed'].includes(campaign.status) ? <Banner status={campaign.status === 'failed' ? 'error' : 'warning'} title={campaign.status === 'failed' ? 'The scheduled launch failed' : 'Back in draft'} description={campaign.statusReason} /> : null}
  </>;
}

export function ReviewHistory({ campaign }: { campaign: CampaignDetail }) {
  const decision = { approved: 'Approved', rejected: 'Rejected', withdrawn: 'Withdrawn' } as const;
  return <Panel title="Approvals" description={campaign.approvedAt ? `Approved by ${campaign.approvedByName ?? 'a reviewer'} on ${date(campaign.approvedAt)}.` : 'Request a review before launching. Each request and decision is kept here.'}>
    {campaign.reviews.length ? <ul className="ov-journeys-timeline">{campaign.reviews.map(review => <li key={review.id}>
      <span className="ov-cell">
        <Text weight="medium">{review.decision ? decision[review.decision] : 'Waiting for a decision'}{review.decidedByName ? ` by ${review.decidedByName}` : ''}</Text>
        <Text type="supporting" color="secondary">Requested by {review.requestedByName ?? 'a former user'}{review.note ? `: “${review.note}”` : ''}</Text>
        {review.comment ? <Text type="supporting">{review.comment}</Text> : null}
      </span>
      <Text type="supporting" color="secondary">{date(review.decidedAt ?? review.requestedAt)}</Text>
    </li>)}</ul> : <Text color="secondary">No reviews requested yet.</Text>}
  </Panel>;
}

/* ── Ledger (JRN-33) ─────────────────────────────────────────────────────────────────────────────────── */

export function LedgerPanel({ campaign, onChanged }: { campaign: CampaignDetail; onChanged: () => void }) {
  const ledger = useResource<CampaignLedger>(`/journeys/campaigns/${campaign.id}/ledger`);
  const action = useAction();
  const blank = { kind: 'expense' as LedgerKind, date: today(), category: ledgerCategories[0], amount: null as number | null, currency: campaign.currency, note: '' };
  const [form, setForm] = useState(blank);
  const [local, setLocal] = useState<CampaignLedger>();
  const data = local ?? ledger.data;
  const set = (patch: Partial<typeof form>) => setForm(current => ({ ...current, ...patch }));
  const saved = (next: CampaignLedger) => { setLocal(next); onChanged(); };
  const exportCsv = () => void action.run(async () => {
    const response = await fetch(`/api/console/journeys/campaigns/${campaign.id}/ledger/export`, { cache: 'no-store' });
    if (!response.ok) throw new Error('The ledger export could not be created. Try again.');
    saveFile(await response.text(), `${campaign.utmCampaign}-ledger.csv`, 'text/csv');
  }, 'Ledger exported.');
  const s = data?.summary;
  return <Panel title="Budget and spend" description="Plan budget lines and record actual expenditure. ROI on actual spend uses the won revenue attributed to this campaign."
    action={<Button size="sm" label="Export CSV" icon={<Download size={14} />} isDisabled={!data?.entries.length} onClick={exportCsv} />}>
    {!data || !s ? <AsyncState loading={ledger.loading} error={ledger.error} retry={ledger.refresh} /> : <div className="ov-stack-sm">
      <div className="ov-metrics">
        <Metric flat label="Budget" formatted={money(s.budget, s.currency)} hint={s.planned ? `${money(s.planned, s.currency)} in budget lines` : 'No budget lines yet'} />
        <Metric flat label="Spent" formatted={money(s.spent, s.currency)} hint={s.otherCurrencies.length ? `Plus ${s.otherCurrencies.map(item => money(item.amount, item.currency)).join(', ')} (not converted)` : undefined} />
        <Metric flat label="Remaining" formatted={money(s.remaining, s.currency)} hint={s.remaining != null && s.remaining < 0 ? 'Over budget' : s.budget == null ? 'Set a budget to compare' : undefined} />
      </div>
      {s.byCategory.length ? <Table data={s.byCategory} idKey="category" columns={[
        { key: 'category', header: 'Category' },
        { key: 'planned', header: 'Planned', renderCell: row => money(row.planned, s.currency) },
        { key: 'spent', header: 'Spent', renderCell: row => <span className={row.planned && row.spent > row.planned ? 'ov-journeys-over' : undefined}>{money(row.spent, s.currency)}</span> },
      ]} /> : null}
      {data.entries.length ? <ul className="ov-rows">{data.entries.map(entry => <li key={entry.id}>
        <span className="ov-cell">
          <Text weight="medium">{entry.kind === 'budget' ? 'Budget line' : 'Expense'} · {entry.category} · {money(entry.amount, entry.currency)}</Text>
          <Text type="supporting" color="secondary">{date(entry.date)}{entry.note ? ` · ${entry.note}` : ''}{entry.createdByName ? ` · ${entry.createdByName}` : ''}</Text>
        </span>
        <IconButton size="sm" variant="ghost" label={`Delete ${entry.category} ${entry.kind === 'budget' ? 'budget line' : 'expense'} of ${money(entry.amount, entry.currency)}`} icon={<Trash2 size={14} />}
          onClick={() => void action.run(async () => saved(await api<CampaignLedger>(`/journeys/campaigns/${campaign.id}/ledger/${entry.id}`, 'DELETE')))} />
      </li>)}</ul> : <Empty title="No entries yet" description="Add budget lines to plan, and expenses as you spend." />}
      <form className="ov-stack-sm" onSubmit={event => {
        event.preventDefault();
        void action.run(async () => {
          saved(await api<CampaignLedger>(`/journeys/campaigns/${campaign.id}/ledger`, 'POST', { ...form, amount: form.amount ?? 0 }));
          setForm(current => ({ ...blank, kind: current.kind, category: current.category }));
        }, form.kind === 'budget' ? 'Budget line added.' : 'Expense recorded.');
      }}>
        <div className="ov-form-grid--three ov-form-grid">
          <Selector label="Entry type" value={form.kind} onChange={value => set({ kind: (value as LedgerKind) || 'expense' })}
            options={[{ value: 'expense', label: 'Expense (actual)' }, { value: 'budget', label: 'Budget line (planned)' }]} />
          <DateInput label="Date" isRequired value={form.date as IsoDay} onChange={value => set({ date: value ?? today() })} />
          <Selector label="Category" value={form.category} onChange={value => set({ category: value ?? ledgerCategories[0] })} options={ledgerCategories.map(item => ({ value: item, label: item }))} />
        </div>
        <div className="ov-form-grid--three ov-form-grid">
          <NumberInput label="Amount" isRequired min={0} value={form.amount} onChange={amount => set({ amount })} />
          <TextInput label="Currency" value={form.currency} onChange={currency => set({ currency: currency.toUpperCase().slice(0, 3) })} />
          <TextInput label="Receipt note" isOptional value={form.note} onChange={note => set({ note })} placeholder="Invoice number or supplier" />
        </div>
        <Feedback error={action.error} />
        <FormActions><Button type="submit" label={form.kind === 'budget' ? 'Add budget line' : 'Record expense'} isLoading={action.busy} isDisabled={!form.amount || form.amount <= 0 || form.currency.length !== 3} /></FormActions>
      </form>
    </div>}
  </Panel>;
}

/* ── Asset dates (JRN-34) ──────────────────────────────────────────────────────────────────────────────── */

export function AssetDateModal({ campaign, asset, onClose, onSaved }: { campaign: CampaignDetail; asset: CampaignAsset; onClose: () => void; onSaved: (next: CampaignDetail) => void }) {
  const [value, setValue] = useState<string | undefined>(toLocalInput(asset.scheduledAt));
  const action = useAction();
  const save = (scheduledAt: string | null) => void action.run(async () => {
    onSaved(await api<CampaignDetail>(`/journeys/campaigns/${campaign.id}/assets/${asset.type}/${encodeURIComponent(asset.id)}`, 'PATCH', { scheduledAt }));
    onClose();
  });
  return <Modal title={`Planned date for ${asset.label}`} onClose={onClose}>
    <Text color="secondary">The date appears on the campaign calendar. {['in_review', 'approved', 'scheduled'].includes(campaign.status) ? 'Changing it sends the campaign back to draft for another review.' : ''}</Text>
    <DateTimeInput label="Planned for" value={value as never} onChange={next => setValue(next ?? undefined)} description="Your local time." />
    <Feedback error={action.error} />
    <FormActions>
      {asset.scheduledAt ? <Button label="Clear date" onClick={() => save(null)} isDisabled={action.busy} /> : null}
      <Button label="Cancel" onClick={onClose} />
      <Button variant="primary" label="Save date" isLoading={action.busy} isDisabled={!value} onClick={() => save(value ? new Date(value).toISOString() : null)} />
    </FormActions>
  </Modal>;
}

/* ── Calendar (JRN-34) ─────────────────────────────────────────────────────────────────────────────────── */

function monthGrid(month: Date) {
  const first = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), 1));
  const offset = (first.getUTCDay() + 6) % 7;
  const start = new Date(first.getTime() - offset * 86_400_000);
  return Array.from({ length: 42 }, (_, index) => new Date(start.getTime() + index * 86_400_000));
}
const isoDay = (day: Date) => day.toISOString().slice(0, 10);
const kindLabel: Record<CampaignCalendarItem['kind'] | 'newsletter', string> = {
  launch: 'Launched', scheduled_launch: 'Scheduled launch', asset: 'Planned asset', end: 'Ends', newsletter: 'Scheduled send',
};

type Entry = { id: string; day: string; at: string; kind: CampaignCalendarItem['kind'] | 'newsletter'; label: string; href: string; title: string };

export function CampaignCalendarView({ newsletters, newsletterError }: { newsletters: Newsletter[]; newsletterError?: string }) {
  const [month, setMonth] = useState(() => { const now = new Date(); return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)); });
  const days = monthGrid(month);
  const from = isoDay(days[0]);
  const to = isoDay(days[days.length - 1]);
  const calendar = useResource<CampaignCalendar>(`/journeys/campaigns/calendar?from=${from}&to=${to}`);
  const shift = (delta: number) => setMonth(current => new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth() + delta, 1)));
  const label = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(month);
  const todayKey = isoDay(new Date());
  const linked = calendar.data?.newsletterCampaigns ?? {};
  const entries: Entry[] = [
    ...(calendar.data?.items ?? []).map(item => ({
      id: item.id, day: item.at.slice(0, 10), at: item.at, kind: item.kind, label: item.label, href: `/marketing/campaigns/${item.campaignId}`,
      title: `${kindLabel[item.kind]} · ${item.campaignName} · ${campaignStatusLabels[item.status]}`,
    })),
    ...newsletters.filter(item => item.sendAt && item.sendAt.slice(0, 10) >= from && item.sendAt.slice(0, 10) <= to).map(item => {
      const campaign = linked[String(item.id)];
      return {
        id: `newsletter:${item.id}`, day: item.sendAt!.slice(0, 10), at: item.sendAt!, kind: 'newsletter' as const, label: `Send: ${item.name}`,
        href: campaign ? `/marketing/campaigns/${campaign.id}` : `/marketing/emails/${item.id}`, title: `Scheduled send · ${item.name}${campaign ? ` · ${campaign.name}` : ''}`,
      };
    }),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const inMonth = entries.filter(entry => entry.day.slice(0, 7) === isoDay(month).slice(0, 7));
  return <div className="ov-stack-sm">
    <div className="ov-actions ov-actions--between">
      <div className="ov-actions">
        <IconButton size="sm" variant="ghost" label="Previous month" icon={<ChevronLeft size={16} />} onClick={() => shift(-1)} />
        <Heading level={2}>{label}</Heading>
        <IconButton size="sm" variant="ghost" label="Next month" icon={<ChevronRight size={16} />} onClick={() => shift(1)} />
        <Button size="sm" variant="ghost" label="Today" onClick={() => { const now = new Date(); setMonth(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))); }} />
      </div>
      <div className="ov-journeys-legend">{(['launch', 'scheduled_launch', 'newsletter', 'asset', 'end'] as const).map(kind => <span key={kind} data-kind={kind}>{kindLabel[kind]}</span>)}</div>
    </div>
    {newsletterError ? <Text type="supporting" color="secondary">Scheduled newsletters are not shown: {newsletterError}</Text> : null}
    {!calendar.data ? <AsyncState loading={calendar.loading} error={calendar.error} retry={calendar.refresh} /> : <>
      <div className="ov-journeys-calendar" role="grid" aria-label={`Campaign calendar for ${label}`}>
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(day => <div key={day} className="ov-journeys-calendar-dow" role="columnheader">{day}</div>)}
        {days.map(day => {
          const key = isoDay(day);
          const shown = entries.filter(entry => entry.day === key);
          return <div key={key} className="ov-journeys-day" role="gridcell" data-outside={day.getUTCMonth() !== month.getUTCMonth() ? 'true' : 'false'} data-today={key === todayKey ? 'true' : 'false'}>
            <span className="ov-journeys-day-number">{day.getUTCDate()}</span>
            {shown.slice(0, 3).map(entry => <NextLink key={entry.id} href={entry.href} className="ov-journeys-chip" data-kind={entry.kind} title={entry.title}>{entry.label}</NextLink>)}
            {shown.length > 3 ? <Text type="supporting" color="secondary">+{shown.length - 3} more</Text> : null}
          </div>;
        })}
      </div>
      <div className="ov-journeys-cal-list" aria-label={`Campaign dates in ${label}`}>
        {inMonth.length ? <ul className="ov-rows">{inMonth.map(entry => <li key={entry.id}>
          <span className="ov-cell"><NextLink href={entry.href}>{entry.label}</NextLink><Text type="supporting" color="secondary">{kindLabel[entry.kind]}</Text></span>
          <Text type="supporting" color="secondary">{date(entry.kind === 'end' ? entry.day : entry.at)}</Text>
        </li>)}</ul> : <Empty title="Nothing planned this month" description="Launches, scheduled sends, planned assets and end dates appear here." />}
      </div>
    </>}
  </div>;
}

/* ── Kits (JRN-35) ─────────────────────────────────────────────────────────────────────────────────────── */

export function SaveKitModal({ campaign, onClose }: { campaign: CampaignDetail; onClose: () => void }) {
  const [name, setName] = useState(`${campaign.name} kit`);
  const [description, setDescription] = useState(campaign.description);
  const action = useAction();
  const [saved, setSaved] = useState<CampaignKit>();
  return <Modal title="Save as a campaign kit" onClose={onClose}>
    {saved ? <div className="ov-stack-sm">
      <Banner status="success" title={`Saved “${saved.name}”`} description={`${saved.assets.length} assets, ${saved.budgetLines.length} budget lines and the objective and channels. Start a new campaign from it with “New from kit” on the Campaigns page.`} />
      <FormActions><Button variant="primary" label="Done" onClick={onClose} /></FormActions>
    </div> : <form className="ov-stack-sm" onSubmit={event => {
      event.preventDefault();
      void action.run(async () => setSaved(await api<CampaignKit>(`/journeys/campaigns/${campaign.id}/kit`, 'POST', { name, description })));
    }}>
      <Text color="secondary">A kit keeps this campaign’s objective, channels, UTM defaults, budget lines and assets. New campaigns get fresh draft copies of its emails, pages, forms and workflows.</Text>
      <TextInput label="Kit name" isRequired value={name} onChange={setName} />
      <TextArea label="Description" isOptional value={description} onChange={setDescription} />
      <Feedback error={action.error} />
      <FormActions>
        <Button label="Cancel" onClick={onClose} />
        <Button type="submit" variant="primary" icon={<Package size={16} />} label="Save kit" isLoading={action.busy} isDisabled={!name.trim()} />
      </FormActions>
    </form>}
  </Modal>;
}

export function NewFromKitModal({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const kits = useResource<{ items: CampaignKit[] }>('/journeys/campaign-kits');
  const [kitId, setKitId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [startsOn, setStartsOn] = useState('');
  const [result, setResult] = useState<KitCampaignResult>();
  const [deleting, setDeleting] = useState(false);
  const action = useAction();
  const kit = kits.data?.items.find(item => item.id === kitId);
  return <Modal title="New campaign from a kit" onClose={onClose} size="large">
    {result ? <div className="ov-stack-sm">
      <Banner status={result.skipped.length ? 'warning' : 'success'} title={`Created “${result.campaign.name}” as a draft`}
        description={`${result.copied.length} assets copied or linked${result.skipped.length ? `, ${result.skipped.length} not copied` : ''}.`} />
      <ul className="ov-rows">
        {result.copied.map(item => <li key={item.type + item.id}><span>{item.label}</span><Text type="supporting" color="secondary">Copied</Text></li>)}
        {result.skipped.map(item => <li key={item.type + item.label}><span className="ov-cell"><Text>{item.label}</Text><Text type="supporting" color="secondary">{item.reason}</Text></span><Text type="supporting" color="secondary">Not copied</Text></li>)}
      </ul>
      <FormActions><Button variant="primary" label="Open campaign" onClick={() => router.push(`/marketing/campaigns/${result.campaign.id}`)} /></FormActions>
    </div> : !kits.data ? <AsyncState loading={kits.loading} error={kits.error} retry={kits.refresh} />
      : !kits.data.items.length ? <Empty title="No kits yet" description="Open a campaign and choose “Save as kit” in its menu to reuse its structure." />
        : <form className="ov-stack-sm" onSubmit={event => {
          event.preventDefault();
          void action.run(async () => setResult(await api<KitCampaignResult>(`/journeys/campaign-kits/${kitId}/campaigns`, 'POST', { name, startsOn: startsOn || null })));
        }}>
          <Selector label="Kit" hasClear value={kitId} placeholder="Choose a kit" onChange={value => { setKitId(value); const chosen = kits.data?.items.find(item => item.id === value); if (chosen && !name) setName(chosen.name.replace(/ kit( \(sample\))?$/i, '')); }}
            options={kits.data.items.map(item => ({ value: item.id, label: item.name }))} />
          {kit ? <Text type="supporting" color="secondary">{[kit.objective, kit.channels.join(', '), `${kit.assets.length} assets`, kit.budget != null ? `budget ${money(kit.budget, kit.currency)}` : null].filter(Boolean).join(' · ')}</Text> : null}
          <TextInput label="Campaign name" isRequired value={name} onChange={setName} />
          <DateInput label="Starts" value={(startsOn || undefined) as IsoDay | undefined} onChange={value => setStartsOn(value ?? '')} />
          <Feedback error={action.error} />
          <FormActions>
            {kit ? <Button variant="ghost" label="Delete kit" icon={<Trash2 size={14} />} onClick={() => setDeleting(true)} /> : null}
            <Button label="Cancel" onClick={onClose} />
            <Button type="submit" variant="primary" label="Create campaign" isLoading={action.busy} isDisabled={!kitId || !name.trim()} />
          </FormActions>
        </form>}
    {deleting && kit ? <ConfirmDialog title={`Delete “${kit.name}”`} description="Campaigns already made from it are not affected." actionLabel="Delete kit" busy={action.busy}
      onClose={() => setDeleting(false)} onConfirm={() => void action.run(async () => { await api(`/journeys/campaign-kits/${kit.id}`, 'DELETE'); setKitId(null); setDeleting(false); kits.refresh(); }, 'Kit deleted.')} /> : null}
  </Modal>;
}
