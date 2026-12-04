'use client';

// CRM › Leads (OVELIO 3.0): qualification for contacts being worked as leads. Status tabs (new, working, qualified,
// disqualified), owner/source/overdue filters, saved views, bulk assign and status, a drawer for the next action and
// status, and conversion to a deal that never creates a duplicate. Qualifying also moves the contact to a matching
// lifecycle stage through the existing stage endpoint when the workspace has one.
import '@/styles/crm.css';
import { ArrowRightLeft, Handshake, Plus, UserPlus } from 'lucide-react';
import NextLink from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { DateTimeInput } from '@astryxdesign/core/DateTimeInput';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Switch } from '@astryxdesign/core/Switch';
import { Table, pixel } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import type { Stage } from '@/contracts';
import type { Lead, LeadConversion, LeadPage, LeadStatus, Pipeline } from '@/contracts/crm';
import { leadStatusLabels, leadStatuses } from '@/contracts/crm';
import { api, useAction, useResource } from '../client';
import {
  AsyncState, DataTable, Empty, Feedback, FilterBar, FilterRow, FormActions, Modal, PageHeader, Pager, Panel, SlideDrawer, StatusBadge, Tabs, Toolbar,
} from '../ui';
import type { Tone } from '../ui';
import { ContactPicker, OwnerSelect, dateTime, relative, useTeam } from './common';
import type { RecordOption } from './common';
import { SavedViews } from './lists';

const statusTone: Record<LeadStatus, Tone> = { new: 'info', working: 'warning', qualified: 'success', disqualified: 'neutral' };
const tabs = ['Open', 'New', 'Working', 'Qualified', 'Disqualified', 'All'] as const;
type TabName = (typeof tabs)[number];
const tabStatus: Record<TabName, string> = { Open: 'open', New: 'new', Working: 'working', Qualified: 'qualified', Disqualified: 'disqualified', All: '' };
const sources = [
  { value: 'form', label: 'Form' }, { value: 'import', label: 'Import' }, { value: 'manual', label: 'Added by hand' },
  { value: 'chat', label: 'Live chat' }, { value: 'booking', label: 'Booking' },
];
const disqualifyReasons = ['No budget', 'Not a fit', 'No response', 'Chose a competitor', 'Wrong contact', 'Spam or test'];

type Filters = { status: string; ownerId: string; source: string; q: string; overdue: string };

/** Lifecycle stage names a qualified lead maps to, most specific first. */
const qualifiedStageNames = ['sales qualified lead', 'sales qualified', 'sql', 'qualified lead', 'qualified', 'opportunity'];

/** Moves the contact to the workspace's "qualified" lifecycle stage, when one exists. Returns a sentence for the notice. */
async function syncLifecycle(lead: Pick<Lead, 'contactId' | 'lifecycleStage'>): Promise<string> {
  const stages = await api<Stage[]>('/stages').catch(() => [] as Stage[]);
  const match = qualifiedStageNames.map(name => stages.find(stage => stage.name.trim().toLowerCase() === name)).find(Boolean);
  if (!match) return ' No “Qualified” lifecycle stage exists yet, so the contact\'s stage was left as it is.';
  if (lead.lifecycleStage === match.name) return '';
  await api(`/contacts/${lead.contactId}/stage`, 'POST', { stageId: match.id });
  return ` Lifecycle stage set to ${match.name}.`;
}

export function CrmLeads() {
  const router = useRouter();
  const params = useSearchParams();
  const { members } = useTeam();
  const action = useAction();
  const initialOwner = params.get('owner') === 'me' ? 'me' : '';
  const [tab, setTab] = useState<TabName>('Open');
  const [filters, setFilters] = useState<Filters>({ status: 'open', ownerId: initialOwner, source: '', q: '', overdue: '' });
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<number[]>([]);
  const [editing, setEditing] = useState<Lead | null>(null);
  const [converting, setConverting] = useState<Lead | null>(null);
  const [disqualifying, setDisqualifying] = useState<number[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState('');
  const query = new URLSearchParams({ page: String(page), limit: '25' });
  for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value);
  const leads = useResource<LeadPage & { scanned?: boolean }>(`/crm/leads?${query}`);
  const items = leads.data?.items ?? [];
  const counts = leads.data?.counts;
  const set = (patch: Partial<Filters>) => { setFilters(current => ({ ...current, ...patch })); setPage(1); setSelected([]); };
  const tabLabel = (name: TabName) => {
    if (!counts) return name;
    const count = name === 'Open' ? counts.new + counts.working : name === 'All' ? counts.all : counts[tabStatus[name] as LeadStatus];
    return `${name} (${count})` as TabName;
  };
  const ownerLabel = (id: string) => id === 'me' ? 'Mine' : id === 'none' ? 'Unassigned' : members.find(member => member.id === id)?.name ?? 'Owner';
  const active = [
    ...(filters.q ? [{ key: 'q', label: `Search: ${filters.q}` }] : []),
    ...(filters.ownerId ? [{ key: 'ownerId', label: `Owner: ${ownerLabel(filters.ownerId)}` }] : []),
    ...(filters.source ? [{ key: 'source', label: `Source: ${sources.find(item => item.value === filters.source)?.label ?? filters.source}` }] : []),
    ...(filters.overdue ? [{ key: 'overdue', label: 'Next action overdue' }] : []),
  ];
  const pageIds = items.map(item => item.contactId);
  const refresh = () => { setSelected([]); leads.refresh(); };

  const setStatus = (lead: Lead, status: LeadStatus) => {
    if (status === 'disqualified') { setDisqualifying([lead.contactId]); return; }
    void action.run(async () => {
      const updated = await api<Lead>(`/crm/leads/${lead.contactId}`, 'PATCH', { status });
      setNote(status === 'qualified' ? (await syncLifecycle(updated)).trim() : '');
      leads.refresh();
    }, `${lead.name} is now ${leadStatusLabels[status].toLowerCase()}.`);
  };

  return <div className="ov-stack ov-wide">
    <PageHeader title="Leads" description="Qualify inbound and imported leads: who owns each one, what happens next, and which become deals."
      actions={<>
        <Button label="Contacts" icon={<ArrowRightLeft size={15} />} href="/crm" />
        <Button label="Add leads" variant="primary" icon={<UserPlus size={16} />} onClick={() => setAdding(true)} />
      </>} />
    <Tabs label="Lead status" value={tabLabel(tab)} items={tabs.map(tabLabel)}
      onChange={value => { const name = tabs.find(item => tabLabel(item) === value) ?? 'Open'; setTab(name); set({ status: tabStatus[name] }); }} />
    <Feedback error={action.error} notice={action.notice} />
    {note ? <Text type="supporting" color="secondary" role="status">{note}</Text> : null}
    <Panel>
      <Toolbar label="Search and views" end={<SavedViews object="leads" filters={filters} sort={{ field: 'nextActionAt', direction: 'asc' }}
        onApply={next => { setFilters(current => ({ ...current, ...next })); setSearch(next.q ?? ''); setPage(1); }} />}>
        <form onSubmit={event => { event.preventDefault(); set({ q: search.trim() }); }}>
          <TextInput label="Search leads" isLabelHidden type="search" startIcon="search" placeholder="Name, email or company" width={260} value={search} onChange={setSearch} />
        </form>
      </Toolbar>
      <FilterRow>
        <Selector label="Owner" width={170} value={filters.ownerId || 'all'} onChange={value => set({ ownerId: value && value !== 'all' ? value : '' })}
          options={[{ value: 'all', label: 'Any owner' }, { value: 'me', label: 'Mine' }, { value: 'none', label: 'Unassigned' }, ...members.map(member => ({ value: member.id, label: member.name }))]} />
        <Selector label="Source" width={170} value={filters.source || 'any'} onChange={value => set({ source: value && value !== 'any' ? value : '' })}
          options={[{ value: 'any', label: 'Any source' }, ...sources]} />
        <Switch label="Next action overdue" value={filters.overdue === 'true'} onChange={on => set({ overdue: on ? 'true' : '' })} />
      </FilterRow>
      <FilterBar items={active} onRemove={key => { set({ [key]: '' } as Partial<Filters>); if (key === 'q') setSearch(''); }}
        onClear={() => { set({ ownerId: '', source: '', q: '', overdue: '' }); setSearch(''); }} />
      {selected.length ? <div className="ov-filter-bar" role="region" aria-label="Bulk lead actions">
        <Text weight="semibold">{selected.length} selected</Text>
        <Selector label="Assign owner" isLabelHidden width={170} placeholder="Assign owner…" value={null as unknown as string}
          options={[{ value: 'none', label: 'Unassigned' }, ...members.map(member => ({ value: member.id, label: member.name }))]}
          onChange={value => value && void action.run(async () => { await api('/crm/leads/bulk', 'POST', { contactIds: selected, ownerId: value === 'none' ? null : value }); refresh(); }, 'Owner assigned.')} />
        <Button size="sm" label="Mark working" onClick={() => void action.run(async () => { await api('/crm/leads/bulk', 'POST', { contactIds: selected, status: 'working' }); refresh(); }, 'Leads marked as working.')} />
        <Button size="sm" label="Qualify" onClick={() => void action.run(async () => { await api('/crm/leads/bulk', 'POST', { contactIds: selected, status: 'qualified' }); refresh(); }, 'Leads qualified.')} />
        <Button size="sm" label="Disqualify…" onClick={() => setDisqualifying(selected)} />
        <Button size="sm" variant="ghost" label="Clear selection" onClick={() => setSelected([])} />
      </div> : null}
      {leads.data?.scanned ? <Banner status="info" title="Search looked at the 500 most relevant leads. Narrow the filters to search further." /> : null}
      {!leads.data ? <AsyncState loading={leads.loading} error={leads.error} retry={leads.refresh} /> : <>
        <div className="ov-crm-lead-table">
          <DataTable label="Leads" minWidth={1120}>
            <Table data={items} idKey="contactId" hasHover
              emptyState={<Empty title={active.length || filters.status !== 'open' ? 'No leads match' : 'No open leads'}
                description={active.length ? 'Change the filters.' : 'Form submissions, chats and bookings arrive here automatically. You can also add contacts as leads.'}
                action={<Button size="sm" label="Add leads" onClick={() => setAdding(true)} />} />}
              columns={[
                { key: 'select', width: pixel(44), header: <CheckboxInput label="Select all leads on this page" isLabelHidden size="sm"
                  value={pageIds.length > 0 && pageIds.every(id => selected.includes(id)) ? true : selected.length ? 'indeterminate' : false} onChange={checked => setSelected(checked ? pageIds : [])} />,
                  renderCell: (lead: Lead) => <CheckboxInput label={`Select ${lead.name}`} isLabelHidden size="sm" value={selected.includes(lead.contactId)}
                    onChange={checked => setSelected(current => checked ? [...current, lead.contactId] : current.filter(id => id !== lead.contactId))} /> },
                { key: 'name', header: 'Lead', renderCell: (lead: Lead) => <span className="ov-cell ov-cell--nowrap">
                  <NextLink href={`/crm/contacts/${lead.contactId}`}><Text weight="medium">{lead.name}</Text></NextLink>
                  <Text type="supporting" color="secondary">{lead.company || lead.email}</Text></span> },
                { key: 'source', header: 'Source', renderCell: (lead: Lead) => <span className="ov-cell"><span>{lead.sourceLabel}</span>
                  <Text type="supporting" color="secondary">{[lead.sourceDetail, lead.utm.source ? `utm ${lead.utm.source}` : ''].filter(Boolean).join(' · ') || '—'}</Text></span> },
                { key: 'owner', header: 'Owner', width: pixel(150), renderCell: (lead: Lead) => <OwnerSelect label={`Owner of ${lead.name}`} isLabelHidden size="sm" width={138}
                  value={lead.ownerId} members={members}
                  onChange={owner => void action.run(async () => { await api('/crm/leads/bulk', 'POST', { contactIds: [lead.contactId], ownerId: owner }); leads.refresh(); })} /> },
                { key: 'status', header: 'Status', width: pixel(150), renderCell: (lead: Lead) => <Selector label={`Status of ${lead.name}`} isLabelHidden size="sm" width={138}
                  value={lead.status} options={leadStatuses.map(status => ({ value: status, label: leadStatusLabels[status] }))}
                  onChange={value => value && value !== lead.status && setStatus(lead, value as LeadStatus)} /> },
                { key: 'score', header: 'Score', renderCell: (lead: Lead) => <span className="ov-cell"><span>{lead.score}</span>
                  {lead.scoreFactors.length ? <span className="ov-crm-factors" title="Recorded in the last 30 days">{lead.scoreFactors.slice(0, 3).map(factor => <span key={factor.label} className="ov-crm-factor">{factor.label}</span>)}</span>
                    : <Text type="supporting" color="secondary">No recent engagement</Text>}</span> },
                { key: 'next', header: 'Next action', renderCell: (lead: Lead) => <button type="button" className="ov-crm-linkish" onClick={() => setEditing(lead)}>
                  {lead.status === 'disqualified' ? <Text type="supporting" color="secondary">{lead.disqualifyReason}</Text>
                    : lead.nextAction || lead.nextActionAt ? <span className="ov-cell"><span className={lead.nextActionOverdue ? 'ov-crm-overdue' : undefined}>{lead.nextAction || 'Follow up'}</span>
                      <Text type="supporting" color="secondary">{lead.nextActionOverdue ? 'Overdue · ' : ''}{lead.nextActionAt ? dateTime(lead.nextActionAt) : 'No date'}</Text></span>
                      : <Text type="supporting" color="secondary">Set next action</Text>}
                <span className="ov-visually-hidden">, edit next action for {lead.name}</span></button> },
                { key: 'activity', header: 'Last activity', renderCell: (lead: Lead) => lead.lastActivityAt ? relative(lead.lastActivityAt) : 'None logged' },
                { key: 'deal', header: '', width: pixel(150), renderCell: (lead: Lead) => <span className="ov-crm-lead-actions">
                  {lead.dealId ? <Button size="sm" variant="ghost" label="Open deal" href={`/sales/deals/${lead.dealId}`} />
                    : lead.status !== 'disqualified' ? <Button size="sm" label="Convert" icon={<Handshake size={14} />} onClick={() => setConverting(lead)} /> : null}
                </span> },
              ]} />
          </DataTable>
        </div>
        <ul className="ov-crm-lead-cards" aria-label="Leads">
          {items.length ? items.map(lead => <li key={lead.contactId} className="ov-crm-lead-card">
            <div className="ov-crm-lead-card-top">
              <span className="ov-cell"><NextLink href={`/crm/contacts/${lead.contactId}`}><Text weight="medium">{lead.name}</Text></NextLink>
                <Text type="supporting" color="secondary">{[lead.company, lead.sourceLabel].filter(Boolean).join(' · ')}</Text></span>
              <StatusBadge label={leadStatusLabels[lead.status]} tone={statusTone[lead.status]} />
            </div>
            <Text type="supporting" color="secondary" className={lead.nextActionOverdue ? 'ov-crm-overdue' : undefined}>
              {lead.status === 'disqualified' ? lead.disqualifyReason : lead.nextAction ? `${lead.nextActionOverdue ? 'Overdue · ' : ''}${lead.nextAction}${lead.nextActionAt ? ` · ${dateTime(lead.nextActionAt)}` : ''}` : 'No next action set'}
              {` · ${lead.ownerName || 'Unassigned'}`}
            </Text>
            <div className="ov-actions">
              <Button size="sm" label="Update" onClick={() => setEditing(lead)} />
              {lead.dealId ? <Button size="sm" variant="ghost" label="Open deal" href={`/sales/deals/${lead.dealId}`} />
                : lead.status !== 'disqualified' ? <Button size="sm" label="Convert to deal" onClick={() => setConverting(lead)} /> : null}
            </div>
          </li>) : <li><Empty title="No leads here" description="Change the status tab or filters." /></li>}
        </ul>
        <Pager page={page} limit={25} total={leads.data.total} onPage={next => { setPage(next); setSelected([]); }} />
      </>}
    </Panel>
    {editing ? <LeadDrawer lead={editing} onClose={() => setEditing(null)} onSaved={text => { setEditing(null); setNote(text); leads.refresh(); }}
      onConvert={() => { setConverting(editing); setEditing(null); }} /> : null}
    {converting ? <ConvertDialog lead={converting} onClose={() => setConverting(null)}
      onDone={result => { setConverting(null); leads.refresh(); router.push(`/sales/deals/${result.deal.id}`); }} /> : null}
    {disqualifying ? <DisqualifyDialog count={disqualifying.length} onClose={() => setDisqualifying(null)}
      onConfirm={reason => void action.run(async () => {
        await api('/crm/leads/bulk', 'POST', { contactIds: disqualifying, status: 'disqualified', disqualifyReason: reason });
        setDisqualifying(null); refresh();
      }, disqualifying.length === 1 ? 'Lead disqualified.' : 'Leads disqualified.')} busy={action.busy} /> : null}
    {adding ? <AddLeadsDialog onClose={() => setAdding(false)} onAdded={() => { setAdding(false); leads.refresh(); }} /> : null}
  </div>;
}

function DisqualifyDialog({ count, onClose, onConfirm, busy }: { count: number; onClose: () => void; onConfirm: (reason: string) => void; busy: boolean }) {
  const [reason, setReason] = useState('');
  return <Modal title={count === 1 ? 'Disqualify lead' : `Disqualify ${count} leads`} onClose={onClose}>
    <form className="ov-stack-sm" onSubmit={event => { event.preventDefault(); if (reason.trim()) onConfirm(reason.trim()); }}>
      <Text color="secondary">Record why, so reporting and future outreach can respect it. You can requalify later.</Text>
      <TextInput label="Reason" isRequired value={reason} onChange={setReason} hasAutoFocus placeholder="No budget, not a fit…" />
      <div className="ov-actions">{disqualifyReasons.map(item => <Button key={item} size="sm" variant="ghost" label={item} onClick={() => setReason(item)} />)}</div>
      <FormActions>
        <Button label="Cancel" onClick={onClose} />
        <Button type="submit" variant="primary" label="Disqualify" isDisabled={!reason.trim()} isLoading={busy} />
      </FormActions>
    </form>
  </Modal>;
}

function LeadDrawer({ lead, onClose, onSaved, onConvert }: { lead: Lead; onClose: () => void; onSaved: (note: string) => void; onConvert: () => void }) {
  const action = useAction();
  const [status, setStatus] = useState<LeadStatus>(lead.status);
  const [nextAction, setNextAction] = useState(lead.nextAction);
  const [due, setDue] = useState<string | undefined>(lead.nextActionAt ?? undefined);
  const [reason, setReason] = useState(lead.disqualifyReason);
  return <SlideDrawer title={lead.name} subtitle={[lead.company, lead.email].filter(Boolean).join(' · ')} onClose={onClose}>
    <form className="ov-stack-sm" onSubmit={event => {
      event.preventDefault();
      void action.run(async () => {
        if (status === 'disqualified' && !reason.trim()) throw new Error('Give a reason for disqualifying this lead.');
        const updated = await api<Lead>(`/crm/leads/${lead.contactId}`, 'PATCH', {
          status, disqualifyReason: status === 'disqualified' ? reason.trim() : undefined, nextAction: nextAction.trim(), nextActionAt: due ? new Date(due).toISOString() : null,
        });
        onSaved(status === 'qualified' && lead.status !== 'qualified' ? (await syncLifecycle(updated)).trim() : '');
      }, 'Lead updated.');
    }}>
      <Selector label="Status" value={status} onChange={value => setStatus((value as LeadStatus) || lead.status)}
        options={leadStatuses.map(item => ({ value: item, label: leadStatusLabels[item] }))} />
      {status === 'disqualified' ? <TextArea label="Disqualification reason" isRequired rows={2} value={reason} onChange={setReason} /> : <>
        <TextInput label="Next action" isOptional value={nextAction} onChange={setNextAction} placeholder="Call to qualify budget and timing" />
        <DateTimeInput label="Due" isOptional value={due as never} onChange={value => setDue(value ?? undefined)} />
      </>}
      <dl className="ov-crm-lead-facts">
        <div><dt>Source</dt><dd>{lead.sourceLabel}{lead.sourceDetail ? ` · ${lead.sourceDetail}` : ''}</dd></div>
        {Object.keys(lead.utm).length ? <div><dt>First touch</dt><dd>{Object.entries(lead.utm).map(([key, value]) => `${key}: ${value}`).join(' · ')}</dd></div> : null}
        <div><dt>Score</dt><dd>{lead.score}{lead.scoreFactors.length ? ` · ${lead.scoreFactors.map(factor => factor.label).join(', ')} in the last 30 days` : ''}</dd></div>
        <div><dt>Lifecycle stage</dt><dd>{lead.lifecycleStage ?? 'No stage'}</dd></div>
        <div><dt>Owner</dt><dd>{lead.ownerName || 'Unassigned'}</dd></div>
      </dl>
      <Feedback error={action.error} />
      <FormActions>
        {!lead.dealId && status !== 'disqualified' ? <Button label="Convert to deal" icon={<Handshake size={15} />} onClick={onConvert} /> : null}
        <Button label="Cancel" onClick={onClose} />
        <Button type="submit" variant="primary" label="Save" isLoading={action.busy} />
      </FormActions>
    </form>
  </SlideDrawer>;
}

function ConvertDialog({ lead, onClose, onDone }: { lead: Lead; onClose: () => void; onDone: (result: LeadConversion) => void }) {
  const pipelines = useResource<{ items: Pipeline[] }>('/sales/pipelines');
  const action = useAction();
  const [name, setName] = useState(`${lead.company || lead.name} — new opportunity`);
  const [amount, setAmount] = useState<number | null>(null);
  const [pipelineId, setPipelineId] = useState<string | null>(null);
  const [stageId, setStageId] = useState<string | null>(null);
  const list = pipelines.data?.items ?? [];
  const pipeline = list.find(item => item.id === pipelineId) ?? list.find(item => item.isDefault) ?? list[0];
  const stages = pipeline?.stages.filter(stage => stage.outcome === 'open') ?? [];
  return <Modal title="Convert to deal" onClose={onClose}>
    <form className="ov-stack-sm" onSubmit={event => {
      event.preventDefault();
      void action.run(async () => {
        const result = await api<LeadConversion>(`/crm/leads/${lead.contactId}/convert`, 'POST', {
          name: name.trim(), amount: amount ?? undefined, pipelineId: pipeline?.id, stageId: stageId ?? undefined,
        });
        await syncLifecycle(lead).catch(() => '');
        onDone(result);
      }, 'Lead converted.');
    }}>
      <Text color="secondary">Creates a deal for {lead.name} and marks the lead qualified. If {lead.name} already has an open deal, that deal is linked instead of creating a second one.</Text>
      <TextInput label="Deal name" isRequired value={name} onChange={setName} />
      <NumberInput label="Value" isOptional value={amount} onChange={value => setAmount(value ?? null)} min={0} />
      {!pipelines.data ? <AsyncState loading={pipelines.loading} error={pipelines.error} retry={pipelines.refresh} /> : <div className="ov-form-grid">
        <Selector label="Pipeline" value={pipeline?.id ?? null} onChange={value => { setPipelineId(value); setStageId(null); }} options={list.map(item => ({ value: item.id, label: item.name }))} />
        <Selector label="Stage" value={stageId ?? stages[0]?.id ?? null} onChange={setStageId} options={stages.map(stage => ({ value: stage.id, label: `${stage.name} · ${stage.probability}%` }))} />
      </div>}
      <Feedback error={action.error} />
      <FormActions>
        <Button label="Cancel" onClick={onClose} />
        <Button type="submit" variant="primary" label="Create deal" icon={<Handshake size={15} />} isLoading={action.busy} isDisabled={!name.trim() || !pipeline} />
      </FormActions>
    </form>
  </Modal>;
}

function AddLeadsDialog({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const action = useAction();
  const [picked, setPicked] = useState<RecordOption[]>([]);
  const [current, setCurrent] = useState<RecordOption | null>(null);
  return <Modal title="Add leads" onClose={onClose}>
    <div className="ov-stack-sm">
      <Text color="secondary">Add existing contacts to the leads list. New form submissions, chats and bookings are added automatically. To bring in a file, use Import on the Contacts page first.</Text>
      <ContactPicker label="Contact" value={current} onChange={next => {
        setCurrent(null);
        if (next?.auxiliaryData?.id && !picked.some(item => item.auxiliaryData?.id === next.auxiliaryData?.id)) setPicked(list => [...list, next]);
      }} />
      {picked.length ? <ul className="ov-rows">{picked.map(item => <li key={item.id}><span>{item.label}</span>
        <Button size="sm" variant="ghost" label={`Remove ${item.label}`} onClick={() => setPicked(list => list.filter(other => other.id !== item.id))} /></li>)}</ul> : null}
      <Feedback error={action.error} />
      <FormActions>
        <Button label="Cancel" onClick={onClose} />
        <Button variant="primary" label={picked.length ? `Add ${picked.length} lead${picked.length === 1 ? '' : 's'}` : 'Add leads'} icon={<Plus size={15} />}
          isDisabled={!picked.length} isLoading={action.busy}
          onClick={() => void action.run(async () => {
            const result = await api<{ added: number; skipped: number }>('/crm/leads', 'POST', { contactIds: picked.map(item => item.auxiliaryData!.id) });
            if (!result.added) throw new Error('Those contacts are already on the leads list.');
            onAdded();
          }, 'Leads added.')} />
      </FormActions>
    </div>
  </Modal>;
}
