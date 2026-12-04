'use client';

// Marketing › Newsletters: persistent newsletter drafts (OVELIO 3.0, ./newsletter.tsx) above the newsletters in the
// engine (Listmonk). "Create newsletter" opens a draft page that saves as you go; the old ?create=1 links redirect to it.
import { Copy, PenLine, Plus, Search, Trash2 } from 'lucide-react';
import NextLink from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Selector } from '@astryxdesign/core/Selector';
import { Table } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import type { Campaign, Page } from '@/contracts';
import { api, date, number, useAction, useResource } from '../client';
import { useUser } from '../shell';
import { AsyncState, ConfirmDialog, Empty, Feedback, PageHeader, Pager, Panel, StatusBadge } from '../ui';
import type { Tone } from '../ui';
import { DraftsPanel } from './newsletter';
import '@/styles/studio.css';

const statusTone: Record<string, Tone> = { finished: 'success', running: 'success', scheduled: 'info', paused: 'warning', cancelled: 'error' };
const statusOptions = [
  { value: 'all', label: 'All statuses' }, { value: 'draft', label: 'Draft' }, { value: 'scheduled', label: 'Scheduled' },
  { value: 'running', label: 'Sending' }, { value: 'paused', label: 'Paused' }, { value: 'finished', label: 'Sent' }, { value: 'cancelled', label: 'Cancelled' },
];

function Status({ status }: { status: string }) {
  const label = status === 'running' ? 'Sending' : status === 'finished' ? 'Sent' : status ? status[0].toUpperCase() + status.slice(1) : 'Unknown';
  return <StatusBadge label={label} tone={statusTone[status] ?? 'neutral'} />;
}

const rate = (part: number | null, whole: number | null) => part == null || !whole ? '—' : `${Math.round((part / whole) * 1000) / 10}%`;

export function EmailsPage() {
  const router = useRouter();
  const params = useSearchParams();
  const canEdit = useUser().role !== 'analyst';
  // 2.0 entry points (/marketing/emails?create=1&design=…) open the 3.0 newsletter flow.
  const legacyCreate = params.get('create') === '1';
  const legacyDesign = params.get('design');
  useEffect(() => {
    if (legacyCreate) router.replace(`/marketing/emails/new${legacyDesign ? `?design=${encodeURIComponent(legacyDesign)}` : ''}`);
  }, [legacyCreate, legacyDesign, router]);
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [deleting, setDeleting] = useState<Campaign>();
  const action = useAction();
  const query = new URLSearchParams({ page: String(page) });
  if (status !== 'all') query.set('status', status);
  if (search) query.set('q', search);
  const campaigns = useResource<Page<Campaign>>(`/campaigns?${query}`);

  return <div className="ov-stack">
    <PageHeader title="Newsletters" description="Write, review, schedule and report on newsletters. Drafts save as you go."
      actions={canEdit ? <Button variant="primary" icon={<Plus size={16} />} label="Create newsletter" href="/marketing/emails/new" /> : undefined} />
    <Feedback error={action.error} notice={action.notice} />
    <DraftsPanel />
    <Panel title="In the newsletter engine" description="Scheduled, sending and sent newsletters with delivery, click and unsubscribe reporting. Opens are approximate: privacy features and security scanners inflate them.">
      <div className="ov-studio-toolbar">
        <form className="ov-actions" onSubmit={event => { event.preventDefault(); setPage(1); setSearch(draft.trim()); }}>
          <TextInput label="Search emails" isLabelHidden type="search" placeholder="Search by name or subject…" value={draft} onChange={setDraft} startIcon={<Search size={14} />} width={280} />
          <Button type="submit" label="Search" />
        </form>
        <Selector label="Status" isLabelHidden value={status} onChange={value => { setStatus(value ?? 'all'); setPage(1); }} options={statusOptions} width={180} />
      </div>
      {!campaigns.data ? <AsyncState loading={campaigns.loading} error={campaigns.error} retry={campaigns.refresh} /> : <>
        <Table data={campaigns.data.items} idKey="id" hasHover
          emptyState={<Empty title={search || status !== 'all' ? 'No matching newsletters' : 'No newsletters in the engine yet'} description="Newsletters appear here once they are launched from a draft."
            action={canEdit ? <Button variant="primary" label="Create newsletter" href="/marketing/emails/new" /> : undefined} />}
          columns={[
            { key: 'name', header: 'Email', renderCell: item => <span className="ov-cell"><NextLink href={`/marketing/emails/${item.id}`}><strong>{item.name}</strong></NextLink><Text type="supporting" color="secondary">{item.subject}</Text></span> },
            { key: 'status', header: 'Status', width: { type: 'pixel', value: 120 } as const, renderCell: item => <Status status={item.status} /> },
            { key: 'sendAt', header: 'Send date', width: { type: 'pixel', value: 170 } as const, renderCell: item => <span className="ov-cell--nowrap">{item.sendAt ? date(item.sendAt) : item.status === 'draft' ? 'Not scheduled' : '—'}</span> },
            { key: 'toSend', header: 'Recipients', width: { type: 'pixel', value: 110 } as const, align: 'end', renderCell: item => <span className="ov-studio-count">{number(item.metrics.sent || item.toSend || null)}</span> },
            { key: 'metrics', header: 'Opens (approx.)', width: { type: 'pixel', value: 90 } as const, align: 'end', renderCell: item => <span className="ov-studio-count">{rate(item.metrics.opens, item.metrics.sent)}</span> },
            { key: 'tags', header: 'Clicks', width: { type: 'pixel', value: 90 } as const, align: 'end', renderCell: item => <span className="ov-studio-count">{rate(item.metrics.clicks, item.metrics.sent)}</span> },
            ...(canEdit ? [{
              key: 'id' as const, header: '', width: { type: 'pixel', value: 96 } as const, align: 'end' as const, renderCell: (item: Campaign) => <span className="ov-actions ov-actions--end">
                <IconButton size="sm" variant="ghost" label={`Duplicate ${item.name}`} tooltip="Duplicate" icon={<Copy size={15} />} isDisabled={action.busy}
                  onClick={() => void action.run(async () => { await api(`/campaigns/${item.id}/clone`, 'POST'); campaigns.refresh(); }, 'Email duplicated as a new draft.')} />
                {['draft', 'cancelled', 'finished'].includes(item.status) ? <IconButton size="sm" variant="ghost" label={`Delete ${item.name}`} tooltip="Delete" icon={<Trash2 size={15} />} onClick={() => setDeleting(item)} /> : null}
              </span>,
            }] : []),
          ]} />
        <Pager {...campaigns.data} onPage={setPage} />
      </>}
    </Panel>
    {deleting ? <ConfirmDialog title="Delete email" description={`Delete “${deleting.name}” permanently? This cannot be undone.`} actionLabel="Delete" busy={action.busy}
      onClose={() => setDeleting(undefined)} onConfirm={() => void action.run(async () => { await api(`/campaigns/${deleting.id}`, 'DELETE'); setDeleting(undefined); campaigns.refresh(); }, 'Email deleted.')} /> : null}
  </div>;
}

/** "Edit design" on a newsletter: opens its linked studio design, or imports the newsletter's HTML as one first. */
export function EditDesignButton({ campaign }: { campaign: Campaign }) {
  const router = useRouter();
  const action = useAction();
  return <>
    <Button label="Edit design" icon={<PenLine size={15} />} isLoading={action.busy} onClick={() => void action.run(async () => {
      const found = await api<{ designId: string | null }>(`/studio/links?engine=listmonk_campaign&id=${campaign.id}`);
      if (found.designId) { router.push(`/studio/email/${found.designId}`); return; }
      const created = await api<{ id: string }>('/studio/designs', 'POST', {
        name: campaign.name, subject: campaign.subject, importHtml: campaign.body || '<p></p>', link: { engine: 'listmonk_campaign', engineId: String(campaign.id), label: campaign.name },
      });
      router.push(`/studio/email/${created.id}`);
    })} />
    {action.error ? <Text type="supporting" color="secondary">{action.error}</Text> : null}
  </>;
}
