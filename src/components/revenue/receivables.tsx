'use client';

// Sales › Revenue › Receivables (REV-13) and Reconciliation (REV-10..12).
import { Download, Upload } from 'lucide-react';
import { useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { DateInput } from '@astryxdesign/core/DateInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Table } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import type { AgedReceivables, AgingBucket, ImportResult, MatchCandidates, Reconciliation, StatementLine, StatementStatus } from '@/contracts/revenue';
import { agingBuckets, agingLabels } from '@/contracts/revenue';
import { api, date, saveFile, useAction, useResource } from '../client';
import { AsyncState, Empty, Feedback, FormActions, PageHeader, Panel, SlideDrawer, StatusBadge, Tabs } from '../ui';
import type { Tone } from '../ui';
import { InvoiceDrawer, RevenueDashboard } from './billing';
import { cash } from './common';

const today = () => new Date().toISOString().slice(0, 10);

export const revenueViews = ['Overview', 'Receivables', 'Reconciliation'] as const;
export type RevenueView = (typeof revenueViews)[number];

/** Sales › Revenue: the overview, aged receivables and reconciliation, one tab each (`?view=receivables` links straight in). */
export function RevenueWorkspace({ initialView = 'Overview' }: { initialView?: RevenueView }) {
  const [view, setView] = useState<RevenueView>(initialView);
  const tabs = <Tabs label="Revenue view" value={view} items={revenueViews} onChange={next => {
    setView(next);
    window.history.replaceState(null, '', next === 'Overview' ? '/sales/revenue' : `/sales/revenue?view=${next.toLowerCase()}`);
  }} />;
  if (view === 'Overview') return <RevenueDashboard views={tabs} />;
  return <div className="ov-stack">
    <PageHeader title="Revenue" description={view === 'Receivables'
      ? 'What clients still owe, by how late it is. Overdue invoices are marked daily and reminded automatically.'
      : 'Match Stripe and bank statement lines to recorded payments and invoices.'} />
    {tabs}
    {view === 'Receivables' ? <AgedReceivablesView /> : <ReconciliationView />}
  </div>;
}

/* ── Aged receivables (REV-13) ─────────────────────────────────────────── */

export function AgedReceivablesView() {
  const [asOf, setAsOf] = useState(today);
  const [focus, setFocus] = useState<{ currency: string; bucket: AgingBucket | null } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const report = useResource<AgedReceivables>(`/revenue/receivables?asOf=${asOf}`);
  const action = useAction();
  const data = report.data;
  const exportCsv = (bucket?: AgingBucket | null) => void action.run(async () => {
    const response = await fetch(`/api/console/revenue/receivables/export?asOf=${asOf}${bucket ? `&bucket=${bucket}` : ''}`, { cache: 'no-store' });
    if (!response.ok) throw new Error('The export could not be created. Try again.');
    saveFile(await response.text(), `ovelio-aged-receivables-${asOf}${bucket ? `-${bucket}` : ''}.csv`, 'text/csv');
  }, 'Export downloaded.');
  const currency = focus?.currency ?? data?.currencies[0]?.currency;
  const rows = (data?.invoices ?? []).filter(item => item.currency === currency && (!focus?.bucket || item.bucket === focus.bucket));
  return <div className="ov-stack">
    <Panel title="Aged receivables" description="Unpaid balances of open invoices by how long they are past their due date, per currency. Balances are as of today; ages as of the date you choose."
      action={<Button label="Export CSV" icon={<Download size={15} />} isLoading={action.busy} onClick={() => exportCsv(focus?.bucket)} />}>
      <div className="ov-stack-sm">
        <div className="ov-revenue-toolbar">
          <DateInput label="Age as of" value={asOf as never} onChange={value => { if (typeof value === 'string' && value) setAsOf(value); }} />
        </div>
        <Feedback error={action.error} />
        {!data ? <AsyncState loading={report.loading} error={report.error} retry={report.refresh} />
          : !data.currencies.length ? <Empty title="Nothing outstanding" description="Every issued invoice is paid or void. Open balances appear here as soon as an invoice is issued." />
            : data.currencies.map(item => <div key={item.currency} className="ov-stack-sm">
              <Text weight="semibold">{item.currency} · {cash(item.total, item.currency)} outstanding on {item.count} invoice{item.count === 1 ? '' : 's'}</Text>
              <div className="ov-revenue-buckets" role="group" aria-label={`${item.currency} balances by age`}>
                {agingBuckets.map(bucket => {
                  const active = currency === item.currency && focus?.bucket === bucket;
                  return <button key={bucket} type="button" className="ov-revenue-bucket" data-bucket={bucket} aria-pressed={active}
                    onClick={() => setFocus(active ? { currency: item.currency, bucket: null } : { currency: item.currency, bucket })}>
                    <span>{agingLabels[bucket]}</span><strong>{cash(item[bucket], item.currency)}</strong>
                  </button>;
                })}
              </div>
            </div>)}
      </div>
    </Panel>
    {data && data.currencies.length ? <Panel title={`${currency} invoices${focus?.bucket ? `: ${agingLabels[focus.bucket]}` : ''}`}
      description={focus?.bucket ? 'Select the bucket again to show every bucket.' : 'Select a bucket above to narrow the list.'}>
      {rows.length ? <Table data={rows} idKey="id" hasHover columns={[
        { key: 'number', header: 'Invoice', renderCell: item => <button type="button" className="ov-revenue-row-link" onClick={() => setOpenId(item.id)}>{item.number}</button> },
        { key: 'companyName', header: 'Client', renderCell: item => item.companyName || item.contactName || item.contactEmail || '—' },
        { key: 'dueDate', header: 'Due', renderCell: item => item.dueDate ? date(item.dueDate) : 'No due date' },
        { key: 'daysOverdue', header: 'Overdue', renderCell: item => item.daysOverdue ? `${item.daysOverdue} day${item.daysOverdue === 1 ? '' : 's'}` : 'Not yet due' },
        { key: 'balance', header: 'Balance', renderCell: item => cash(item.balance, item.currency) },
        { key: 'remindersSent', header: 'Reminders', renderCell: item => item.remindersSent ? <span className="ov-cell">{item.remindersSent} sent<Text type="supporting" color="secondary">{item.reminderStatus}</Text></span> : '—' },
      ]} /> : <Empty title="No invoices in this bucket" description="Choose another bucket or date." />}
    </Panel> : null}
    {openId ? <InvoiceDrawer id={openId} onClose={() => setOpenId(null)} onChanged={report.refresh} /> : null}
  </div>;
}

/* ── Reconciliation (REV-10..12) ───────────────────────────────────────── */

const statusViews = ['Unmatched', 'Matched', 'Set aside'] as const;
const statusOf: Record<(typeof statusViews)[number], StatementStatus> = { Unmatched: 'unmatched', Matched: 'matched', 'Set aside': 'ignored' };
const methodLabels: Record<string, string> = {
  provider_id: 'Stripe payment', reference: 'Invoice reference', amount: 'Same amount', payout: 'Stripe payout', fee: 'Stripe fee', manual: 'By hand',
};
const lineTone = (line: StatementLine): Tone => line.status === 'matched' ? 'success' : line.status === 'ignored' ? 'neutral' : 'warning';

function ImportPanel({ stripe, onImported }: { stripe: Reconciliation['stripe']; onImported: () => void }) {
  const action = useAction();
  const [since, setSince] = useState(() => new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10));
  const [file, setFile] = useState<File | null>(null);
  const [currency, setCurrency] = useState('GBP');
  const [dateFormat, setDateFormat] = useState<'dmy' | 'mdy' | 'ymd'>('dmy');
  const [result, setResult] = useState<ImportResult>();
  return <Panel title="Import" description="Imported lines are matched to recorded payments and invoices straight away; the rest wait below for you.">
    <div className="ov-revenue-imports">
      <div className="ov-stack-sm">
        <Text weight="semibold">Stripe balance</Text>
        {stripe.configured ? <>
          <DateInput label="Transactions since" value={since as never} onChange={value => { if (typeof value === 'string' && value) setSince(value); }} />
          <div><Button label="Import from Stripe" isLoading={action.busy} onClick={() => void action.run(async () => {
            setResult(await api<ImportResult>('/revenue/reconciliation/stripe', 'POST', { since })); onImported();
          })} /></div>
          <Text type="supporting" color="secondary">Charges, refunds, fees and payouts ({stripe.mode === 'live' ? 'live' : 'test'} mode). Importing the same period again adds nothing twice.</Text>
        </> : <Text color="secondary">Stripe is not connected. Set <code>STRIPE_SECRET_KEY</code> to import balance transactions and payouts; bank statements work without it.</Text>}
      </div>
      <div className="ov-stack-sm">
        <Text weight="semibold">Bank statement (CSV)</Text>
        <label className="ov-stack-sm">
          <Text type="label">CSV file</Text>
          <input type="file" accept=".csv,text/csv" aria-label="Bank statement CSV file" onChange={event => setFile(event.target.files?.[0] ?? null)} />
        </label>
        <div className="ov-form-grid">
          <TextInput label="Currency" value={currency} onChange={value => setCurrency(value.trim().toUpperCase().slice(0, 3))} description="Used when the file has no currency column." />
          <Selector label="Date format" value={dateFormat} onChange={value => setDateFormat(value === 'mdy' ? 'mdy' : value === 'ymd' ? 'ymd' : 'dmy')}
            options={[{ value: 'dmy', label: 'Day/month/year' }, { value: 'mdy', label: 'Month/day/year' }, { value: 'ymd', label: 'Year-month-day' }]} />
        </div>
        <div><Button label="Import CSV" icon={<Upload size={15} />} isDisabled={!file || currency.length !== 3} isLoading={action.busy} onClick={() => void action.run(async () => {
          if (file!.size > 3 * 1024 * 1024) throw new Error('The CSV is larger than 3 MB. Split it into smaller periods.');
          setResult(await api<ImportResult>('/revenue/reconciliation/bank', 'POST', { csv: await file!.text(), currency, dateFormat, label: file!.name }));
          onImported();
        })} /></div>
        <Text type="supporting" color="secondary">Recognises Date, Description, Reference and Amount (or Paid in / Paid out) columns. Re-importing overlapping statements adds each row once.</Text>
      </div>
    </div>
    <Feedback error={action.error} />
    {result ? <Banner status={result.issues.length ? 'warning' : 'success'} title={`${result.inserted} new line${result.inserted === 1 ? '' : 's'}, ${result.matched} matched automatically${result.duplicates ? `, ${result.duplicates} already imported` : ''}`}
      description={[result.more ? 'Stripe has more transactions: import again from a later date to continue.' : '',
        ...result.issues.slice(0, 3).map(issue => `Row ${issue.row}: ${issue.message}`)].filter(Boolean).join(' ') || undefined} /> : null}
  </Panel>;
}

function MatchDrawer({ line, onClose, onChanged }: { line: StatementLine; onClose: () => void; onChanged: () => void }) {
  const candidates = useResource<MatchCandidates>(`/revenue/reconciliation/lines/${line.id}/candidates`);
  const action = useAction();
  const [reason, setReason] = useState('');
  const match = (body: Record<string, unknown>, notice: string) => void action.run(async () => {
    await api(`/revenue/reconciliation/lines/${line.id}/match`, 'POST', body); onChanged(); onClose();
  }, notice);
  const incoming = line.amount > 0;
  return <SlideDrawer title={`Match ${cash(line.amount, line.currency)}`} subtitle={`${line.source === 'stripe' ? 'Stripe' : 'Bank'} · ${date(line.occurredAt.slice(0, 10))} · ${line.reference || line.description || 'No reference'}`} onClose={onClose} width={600}>
    <div className="ov-stack">
      <Feedback error={action.error} />
      {line.suggestion ? <Banner status="info" title={`Suggested: ${line.suggestion.invoiceNumber}`} description={line.suggestion.reason} /> : null}
      {!candidates.data ? <AsyncState loading={candidates.loading} error={candidates.error} retry={candidates.refresh} /> : <>
        <Panel title="Open invoices" description={incoming ? 'Record this line as the invoice’s payment, or just link it when the payment is recorded elsewhere.' : 'Link this outgoing line to an invoice.'}>
          {candidates.data.invoices.length ? <ul className="ov-rows">{candidates.data.invoices.map(invoice => <li key={invoice.id}>
            <span className="ov-cell">{invoice.number} · {invoice.companyName || invoice.contactName || '—'}
              <Text type="supporting" color="secondary">{cash(invoice.balance, invoice.currency)} due{invoice.reason ? ` · ${invoice.reason}` : ''}</Text></span>
            <span className="ov-actions">
              {incoming ? <Button size="sm" variant="primary" label="Record payment" isDisabled={action.busy} onClick={() => match({ invoiceId: invoice.id, recordPayment: true }, `Payment recorded on ${invoice.number} and matched.`)} /> : null}
              <Button size="sm" label="Link" isDisabled={action.busy} onClick={() => match({ invoiceId: invoice.id }, `Linked to ${invoice.number}.`)} />
            </span>
          </li>)}</ul> : <Text color="secondary">No open invoices in {line.currency}.</Text>}
        </Panel>
        <Panel title="Recorded payments not yet matched">
          {candidates.data.payments.length ? <ul className="ov-rows">{candidates.data.payments.map(payment => <li key={payment.id}>
            <span className="ov-cell">{cash(payment.amount, payment.currency)} · {payment.invoiceNumber}
              <Text type="supporting" color="secondary">{payment.provider === 'stripe' ? 'Stripe' : payment.method || 'Recorded by hand'} · {date(payment.receivedAt)}{payment.reason ? ` · ${payment.reason}` : ''}</Text></span>
            <Button size="sm" label="Match" isDisabled={action.busy} onClick={() => match({ paymentId: payment.id }, `Matched to the payment on ${payment.invoiceNumber}.`)} />
          </li>)}</ul> : <Text color="secondary">No unmatched payments in {line.currency}.</Text>}
        </Panel>
      </>}
      <Panel title="Not revenue?" description="Set aside fees, rent, transfers and anything else that has no invoice. You can undo it later.">
        <div className="ov-stack-sm">
          <TextInput label="Reason" isOptional value={reason} onChange={setReason} placeholder="e.g. Office rent" />
          <FormActions><Button label="Set aside" isLoading={action.busy} onClick={() => void action.run(async () => {
            await api(`/revenue/reconciliation/lines/${line.id}/ignore`, 'POST', { reason }); onChanged(); onClose();
          }, 'Line set aside.')} /></FormActions>
        </div>
      </Panel>
    </div>
  </SlideDrawer>;
}

export function ReconciliationView() {
  const [view, setView] = useState<(typeof statusViews)[number]>('Unmatched');
  const [open, setOpen] = useState<StatementLine | null>(null);
  const queue = useResource<Reconciliation>(`/revenue/reconciliation?status=${statusOf[view]}`);
  const action = useAction();
  const data = queue.data;
  return <div className="ov-stack">
    {data ? <ImportPanel stripe={data.stripe} onImported={queue.refresh} /> : null}
    <Panel title="Statement lines" description={data ? `${data.counts.unmatched} unmatched${data.unmatchedTotals.length ? ` (${data.unmatchedTotals.map(item => cash(item.amount, item.currency)).join(', ')} net)` : ''} · ${data.counts.matched} matched · ${data.counts.ignored} set aside` : undefined}>
      <div className="ov-stack-sm">
        <Tabs label="Statement line status" value={view} items={statusViews} onChange={setView} />
        <Feedback error={action.error} />
        {!data ? <AsyncState loading={queue.loading} error={queue.error} retry={queue.refresh} />
          : !data.items.length ? <Empty title={view === 'Unmatched' ? (data.counts.matched + data.counts.ignored ? 'Everything is reconciled' : 'Nothing imported yet') : `No ${view.toLowerCase()} lines`}
            description={view === 'Unmatched' ? 'Import a bank statement or Stripe balance above. Lines that cannot be matched automatically wait here.' : 'Lines appear here as they are matched or set aside.'} />
            : <Table data={data.items} idKey="id" hasHover columns={[
              { key: 'occurredAt', header: 'Date', renderCell: item => date(item.occurredAt.slice(0, 10)) },
              { key: 'description', header: 'Line', renderCell: item => <span className="ov-cell">{item.description || item.kind}
                <Text type="supporting" color="secondary">{item.source === 'stripe' ? `Stripe ${item.kind}` : 'Bank'}{item.reference ? ` · ${item.reference}` : ''}</Text></span> },
              { key: 'amount', header: 'Amount', renderCell: item => <span className="ov-cell ov-cell--nowrap">{cash(item.amount, item.currency)}{item.fee ? <Text type="supporting" color="secondary">fee {cash(item.fee, item.currency)}</Text> : null}</span> },
              { key: 'status', header: 'Match', renderCell: item => <span className="ov-cell">
                <StatusBadge label={item.status === 'unmatched' ? 'Unmatched' : item.status === 'ignored' ? 'Set aside' : methodLabels[item.matchMethod] ?? 'Matched'} tone={lineTone(item)} />
                <Text type="supporting" color="secondary">{item.invoiceNumber ?? item.suggestion?.reason ?? item.note}</Text></span> },
              { key: 'id', header: '', renderCell: item => item.status === 'unmatched'
                ? <Button size="sm" label="Match" onClick={() => setOpen(item)} />
                : item.matchMethod === 'fee' ? null : <Button size="sm" variant="ghost" label="Unmatch" isDisabled={action.busy}
                  onClick={() => void action.run(async () => { await api(`/revenue/reconciliation/lines/${item.id}/unmatch`, 'POST'); queue.refresh(); }, 'Line moved back to the unmatched queue.')} /> },
            ]} />}
      </div>
    </Panel>
    {open ? <MatchDrawer line={open} onClose={() => setOpen(null)} onChanged={queue.refresh} /> : null}
  </div>;
}
