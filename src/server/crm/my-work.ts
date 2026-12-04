// Home › My work (OVELIO 3.0, workstream B): one aggregate read of what needs the signed-in user today. Everything is
// scoped to the viewer: deals they own, open tasks assigned to them, leads they own, and unread conversations in
// mailboxes they may read (the same mailbox access check as the inbox). The weighted pipeline is an estimate.
import type { User } from '@/contracts';
import type { Deal, MyWork, MyWorkStage } from '@/contracts/crm';
import { db } from '../db';
import { canReadMailbox } from '../mailbox-access';
import { route } from '../routes/shared';
import type { Entry } from '../routes/shared';
import { listThreads } from './inbox';
import { listLeads } from './leads';
import { dealSelect, loadPipelines, taskSelect, toDeal } from './shared';
import type { DealQueryRow, TaskQueryRow } from './shared';
import { mapTasks } from './tasks';

export async function myWork(user: Pick<User, 'id' | 'name'>): Promise<MyWork> {
  const now = Date.now();
  const [dealRows, priorityRows, upcomingRows, taskCounts, leads, newLeads, pipelines, mailbox, any] = await Promise.all([
    db.query<DealQueryRow>(`${dealSelect} WHERE d.owner_id = $1 AND d.status = 'open' AND d.archived_at IS NULL ORDER BY d.amount DESC LIMIT 500`, [user.id]),
    db.query<TaskQueryRow>(`${taskSelect} WHERE t.assignee_id = $1 AND t.status = 'open' AND t.due_at < date_trunc('day', now()) + interval '1 day'
      ORDER BY t.due_at ASC, t.priority = 'high' DESC LIMIT 25`, [user.id]),
    db.query<TaskQueryRow>(`${taskSelect} WHERE t.assignee_id = $1 AND t.status = 'open' AND t.due_at >= date_trunc('day', now()) + interval '1 day'
      AND t.due_at < date_trunc('day', now()) + interval '8 days' ORDER BY t.due_at ASC LIMIT 8`, [user.id]),
    db.query<{ today: string; overdue: string }>(
      `SELECT count(*) FILTER (WHERE due_at >= date_trunc('day', now()) AND due_at < date_trunc('day', now()) + interval '1 day' AND due_at >= now()) AS today,
         count(*) FILTER (WHERE due_at < now()) AS overdue
       FROM tasks WHERE assignee_id = $1 AND status = 'open'`, [user.id]),
    listLeads({ ownerId: user.id, status: 'open' }, { limit: 6 }),
    db.query<{ count: string }>(
      `SELECT count(*) FROM lead_qualifications l JOIN record_owners o ON o.object = 'contact' AND o.record_id = l.contact_id
       WHERE o.owner_id = $1 AND l.status = 'new'`, [user.id]),
    loadPipelines(),
    db.query(`SELECT 1 FROM crm_mailboxes m WHERE ${canReadMailbox('m.id', '$1')} LIMIT 1`, [user.id]),
    db.query(`SELECT EXISTS (SELECT 1 FROM deals WHERE archived_at IS NULL) OR EXISTS (SELECT 1 FROM lead_qualifications) AS any`),
  ]);
  const deals: Deal[] = dealRows.rows.map(row => toDeal(row, now));
  const pipeline = pipelines.find(item => item.isDefault) ?? pipelines[0] ?? null;
  // Totals in one currency only: the default pipeline's. Deals in other currencies are not converted.
  const currency = pipeline?.currency ?? deals[0]?.currency ?? 'GBP';
  const same = deals.filter(deal => deal.currency === currency);
  const sum = (list: Deal[], key: 'amount' | 'weightedAmount') => Math.round(list.reduce((total, deal) => total + deal[key], 0) * 100) / 100;
  const stages: MyWorkStage[] = pipeline ? pipeline.stages.filter(stage => stage.outcome === 'open').map(stage => {
    const inStage = same.filter(deal => deal.stageId === stage.id);
    return { stageId: stage.id, name: stage.name, count: inStage.length, total: sum(inStage, 'amount'), weighted: sum(inStage, 'weightedAmount') };
  }) : [];
  const unreadThreads = mailbox.rows[0]
    ? (await listThreads(user.id, '', true, { status: null, assignment: null })).length
    : null;
  return {
    user: { id: user.id, name: user.name },
    currency,
    kpis: {
      openPipeline: sum(same, 'amount'), weightedPipeline: sum(same, 'weightedAmount'), openDeals: deals.length,
      tasksToday: Number(taskCounts.rows[0].today), tasksOverdue: Number(taskCounts.rows[0].overdue),
      newLeads: Number(newLeads.rows[0].count), unreadThreads,
    },
    priorities: await mapTasks(priorityRows.rows),
    upcoming: await mapTasks(upcomingRows.rows),
    leads: leads.items,
    atRiskDeals: deals.filter(deal => deal.health === 'at_risk').slice(0, 6),
    pipeline: pipeline ? { id: pipeline.id, name: pipeline.name, currency: pipeline.currency, stages } : null,
    hasData: Boolean((any.rows[0] as { any: boolean }).any),
  };
}

export const myWorkEndpoints: Entry[] = [
  route('GET', /^crm\/my-work$/, async ({ user }) => myWork(user), 'analyst'),
];
