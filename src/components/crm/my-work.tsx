'use client';

// Home › My work (OVELIO 3.0): the signed-in user's day. Overdue and today's tasks with one-click complete and
// reschedule, leads waiting for a next action, deals at risk, my pipeline by stage and quick actions. Every number
// comes from GET /api/console/crm/my-work, scoped to the viewer; the weighted pipeline is labelled as an estimate.
import '@/styles/crm.css';
import { AlertTriangle, Building2, CalendarPlus, Handshake, Inbox, ListTodo, Phone, Plus, UserPlus, UsersRound } from 'lucide-react';
import NextLink from 'next/link';
import { useState, useSyncExternalStore } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Text } from '@astryxdesign/core/Text';
import type { CrmTask, MyWork } from '@/contracts/crm';
import { leadStatusLabels, taskTypeLabels } from '@/contracts/crm';
import { useResource } from '../client';
import { useUser } from '../shell';
import { Empty, KpiTile, PageHeader, Panel, SkeletonRows, SlideDrawer, StatusBadge } from '../ui';
import { ActivityLogger, ContactPicker, Estimate, RescheduleMenu, TaskDrawer, TaskLine, dateTime, money, relative } from './common';
import type { RecordOption } from './common';

const noSubscription = () => () => {};
const greeting = () => {
  const hour = new Date().getHours();
  return hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
};
const todayLabel = () => new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());

function PriorityRow({ task, onChanged }: { task: CrmTask; onChanged: () => void }) {
  const links = [
    task.dealId ? <NextLink key="deal" href={`/sales/deals/${task.dealId}`}>{task.dealName || 'Deal'}</NextLink> : null,
    task.contactId ? <NextLink key="contact" href={`/crm/contacts/${task.contactId}`}>{task.contactName || 'Contact'}</NextLink> : null,
    task.companyId ? <NextLink key="company" href={`/crm/companies/${task.companyId}`}>{task.companyName || 'Company'}</NextLink> : null,
  ].filter(Boolean);
  return <li className="ov-crm-mywork-task">
    <TaskLine task={task} onChanged={onChanged} />
    <div className="ov-crm-mywork-task-foot">
      <span className="ov-crm-task-meta">{links.length ? links : <span>Not linked to a record</span>}</span>
      <RescheduleMenu taskIds={[task.id]} label="Reschedule" onDone={onChanged} />
    </div>
  </li>;
}

export function MyWorkPage() {
  const user = useUser();
  const canEdit = user.role !== 'analyst';
  const work = useResource<MyWork>('/crm/my-work');
  const [drawer, setDrawer] = useState<'task' | 'call' | null>(null);
  const hello = useSyncExternalStore(noSubscription, greeting, () => 'Hello');
  const today = useSyncExternalStore(noSubscription, todayLabel, () => '');
  const data = work.data;
  const firstName = user.name.split(' ')[0] || user.name;

  const actions = canEdit ? <>
    <Button label="New task" icon={<ListTodo size={16} />} onClick={() => setDrawer('task')} />
    <Button label="New deal" variant="primary" icon={<Plus size={16} />} href="/sales?create=deal" />
  </> : undefined;

  return <div className="ov-stack ov-crm-mywork">
    <PageHeader title="My work" description={`${hello}, ${firstName}.${today ? ` ${today}.` : ''} What needs you today across your tasks, leads and deals.`} actions={actions} />

    {work.error && !data ? <Panel><Empty title="My work could not load" description={work.error} action={<Button label="Try again" onClick={work.refresh} />} /></Panel> : null}

    <section className="ov-crm-mywork-kpis" aria-label="My numbers">
      {data ? <>
        <KpiTile label="My open pipeline" value={money(data.kpis.openPipeline, data.currency)}
          hint={`${data.kpis.openDeals} open deal${data.kpis.openDeals === 1 ? '' : 's'} · ≈ ${money(data.kpis.weightedPipeline, data.currency)} weighted`} estimate={data.kpis.openDeals > 0}
          info="Weighted value is each deal's value × its win probability. It is an estimate, not revenue. Deals in other currencies than the default pipeline are not included." />
        <KpiTile label="Tasks due today" value={String(data.kpis.tasksToday)} hint={data.kpis.tasksOverdue ? `${data.kpis.tasksOverdue} overdue` : 'Nothing overdue'} />
        <KpiTile label="My new leads" value={String(data.kpis.newLeads)} hint="Assigned to you, not yet worked" />
        <KpiTile label="Unread conversations" value={data.kpis.unreadThreads == null ? '—' : String(data.kpis.unreadThreads)}
          hint={data.kpis.unreadThreads == null ? 'No mailbox connected' : 'In mailboxes you can read'} />
      </> : Array.from({ length: 4 }, (_, index) => <Panel key={index}><SkeletonRows rows={2} columns={1} label="Loading my numbers" /></Panel>)}
    </section>

    {data && !data.hasData ? <Panel title="Your workspace is empty" description="Add the people you work with and your first deal; My work fills in from there.">
      <div className="ov-actions">
        <Button label="Import contacts" icon={<UsersRound size={16} />} href="/crm" />
        <Button label="Create a deal" icon={<Handshake size={16} />} href="/sales?create=deal" />
        <Button label="Connect a mailbox" icon={<Inbox size={16} />} href="/settings/mailboxes" />
      </div>
    </Panel> : null}

    <div className="ov-crm-mywork-grid">
      <div className="ov-stack">
        <Panel title="Today's priorities" description="Overdue and due-today tasks assigned to you."
          action={<NextLink href="/sales/tasks">All tasks</NextLink>}>
          {!data ? <SkeletonRows rows={4} columns={2} label="Loading tasks" />
            : data.priorities.length ? <>
              <div className="ov-actions ov-actions--between">
                <Text type="supporting" color="secondary">{data.priorities.filter(task => task.overdue).length} overdue · {data.priorities.filter(task => !task.overdue).length} due today</Text>
                {canEdit && data.priorities.some(task => task.overdue) ? <RescheduleMenu taskIds={data.priorities.filter(task => task.overdue).map(task => task.id)} label="Move all overdue" onDone={work.refresh} /> : null}
              </div>
              <ul className="ov-crm-mywork-list">{data.priorities.map(task => <PriorityRow key={task.id} task={task} onChanged={work.refresh} />)}</ul>
            </>
              : <Empty title="You're clear for today" description="No overdue tasks and nothing else due today." action={canEdit ? <Button size="sm" label="Plan a follow-up" onClick={() => setDrawer('task')} /> : undefined} />}
        </Panel>

        <Panel title="Leads waiting on you" description="New and working leads you own, soonest next action first."
          action={<NextLink href="/crm/leads?owner=me">All my leads</NextLink>}>
          {!data ? <SkeletonRows rows={3} columns={3} label="Loading leads" />
            : data.leads.length ? <ul className="ov-rows">{data.leads.map(lead => <li key={lead.contactId}>
              <span>
                <NextLink href={`/crm/contacts/${lead.contactId}`}><strong>{lead.name}</strong></NextLink>
                <Text type="supporting" color="secondary">{[lead.company, lead.sourceLabel + (lead.sourceDetail ? ` · ${lead.sourceDetail}` : '')].filter(Boolean).join(' · ')}</Text>
              </span>
              <span className="ov-actions">
                <StatusBadge label={leadStatusLabels[lead.status]} tone={lead.status === 'new' ? 'info' : 'neutral'} />
                {lead.nextAction || lead.nextActionAt
                  ? <Text type="supporting" color={lead.nextActionOverdue ? undefined : 'secondary'} className={lead.nextActionOverdue ? 'ov-crm-overdue' : undefined}>
                    {lead.nextActionOverdue ? 'Overdue · ' : ''}{lead.nextAction || 'Next action'}{lead.nextActionAt ? ` · ${dateTime(lead.nextActionAt)}` : ''}
                  </Text>
                  : <Text type="supporting" color="secondary">No next action set</Text>}
              </span>
            </li>)}</ul>
              : <Empty title="No leads waiting" description="Leads assigned to you from forms, chats, bookings and imports appear here."
                action={<NextLink href="/crm/leads">Open the leads list</NextLink>} />}
        </Panel>

        {data?.upcoming.length ? <Panel title="Coming up" description="Your tasks for the next seven days.">
          <ul className="ov-rows">{data.upcoming.map(task => <li key={task.id}>
            <span><Text weight="medium">{task.title}</Text><Text type="supporting" color="secondary">{taskTypeLabels[task.type]}{task.dealName ? ` · ${task.dealName}` : task.contactName ? ` · ${task.contactName}` : ''}</Text></span>
            <Text type="supporting" color="secondary">{task.dueAt ? dateTime(task.dueAt) : ''}</Text>
          </li>)}</ul>
        </Panel> : null}
      </div>

      <div className="ov-stack">
        <Panel title="My pipeline" description={data?.pipeline ? `${data.pipeline.name} · open deals you own` : 'Open deals you own'}
          action={<NextLink href="/sales">Board</NextLink>}>
          {!data ? <SkeletonRows rows={4} columns={2} label="Loading pipeline" />
            : data.pipeline && data.pipeline.stages.some(stage => stage.count) ? (() => {
              const max = Math.max(...data.pipeline.stages.map(stage => stage.total), 1);
              return <ul className="ov-crm-mywork-stages">
                {data.pipeline.stages.map(stage => <li key={stage.stageId}>
                  <div><span>{stage.name}</span><span className="ov-crm-card-value">{stage.count} · {money(stage.total, data.currency, true)}</span></div>
                  <span className="ov-crm-mywork-track" aria-hidden="true"><span style={{ width: `${Math.max(stage.total ? 4 : 0, (stage.total / max) * 100)}%` }} /></span>
                </li>)}
                <li className="ov-crm-hint">Weighted ≈ {money(data.kpis.weightedPipeline, data.currency)} <Estimate /></li>
              </ul>;
            })() : <Empty title="No open deals" description="Deals you own show here by stage." action={canEdit ? <Button size="sm" label="Create a deal" href="/sales?create=deal" /> : undefined} />}
        </Panel>

        <Panel title="Deals at risk" description="Stalled, past their close date or quiet for 14 days.">
          {!data ? <SkeletonRows rows={3} columns={2} label="Loading deals" />
            : data.atRiskDeals.length ? <ul className="ov-rows">{data.atRiskDeals.map(deal => <li key={deal.id}>
              <span>
                <NextLink href={`/sales/deals/${deal.id}`}><strong>{deal.name}</strong></NextLink>
                <Text type="supporting" color="secondary"><AlertTriangle size={12} aria-hidden="true" /> {deal.healthReasons.join(' · ')}</Text>
              </span>
              <span className="ov-actions">
                <span className="ov-crm-card-value">{money(deal.amount, deal.currency)}</span>
                <Text type="supporting" color="secondary">{deal.stageName}{deal.lastActivityAt ? ` · ${relative(deal.lastActivityAt)}` : ''}</Text>
              </span>
            </li>)}</ul>
              : <Empty title="Nothing at risk" description="Every deal you own has recent activity and a close date ahead." />}
        </Panel>

        {canEdit ? <Panel title="Quick actions">
          <div className="ov-crm-mywork-quick">
            <Button label="Add contact" icon={<UserPlus size={16} />} href="/crm?create=contact" />
            <Button label="Add company" icon={<Building2 size={16} />} href="/crm/companies?create=company" />
            <Button label="New deal" icon={<Handshake size={16} />} href="/sales?create=deal" />
            <Button label="New task" icon={<ListTodo size={16} />} onClick={() => setDrawer('task')} />
            <Button label="Log a call" icon={<Phone size={16} />} onClick={() => setDrawer('call')} />
            <Button label="Book a meeting" icon={<CalendarPlus size={16} />} href="/sales/calendar" />
          </div>
          {data?.priorities.length === 0 && data.upcoming.length === 0 ? <Text type="supporting" color="secondary">Tip: plan your next follow-up now so it lands on this page when it is due.</Text> : null}
        </Panel> : null}
      </div>
    </div>

    {drawer === 'task' ? <TaskDrawer onClose={() => setDrawer(null)} onSaved={() => { setDrawer(null); work.refresh(); }} /> : null}
    {drawer === 'call' ? <LogCallDrawer onClose={() => setDrawer(null)} onLogged={() => { setDrawer(null); work.refresh(); }} /> : null}
  </div>;
}

/** Log a call: pick the contact, then record the outcome on their timeline. */
function LogCallDrawer({ onClose, onLogged }: { onClose: () => void; onLogged: () => void }) {
  const [contact, setContact] = useState<RecordOption | null>(null);
  return <SlideDrawer title="Log a call" subtitle="Choose who you spoke to, then record the outcome." onClose={onClose}>
    <div className="ov-stack-sm">
      <ContactPicker value={contact} onChange={setContact} isOptional={false} />
      {contact?.auxiliaryData?.id ? <ActivityLogger key={contact.auxiliaryData.id} contactId={contact.auxiliaryData.id} onLogged={onLogged} initialType="call" />
        : <Text type="supporting" color="secondary">Pick a contact to log the call against their timeline.</Text>}
    </div>
  </SlideDrawer>;
}
