'use client';

import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Text } from '@astryxdesign/core/Text';
import NextLink from 'next/link';
import type { CalendarConflict, CalendarConnection } from '@/contracts/calendar';
import { calendarConflictLabels } from '@/contracts/calendar';
import { api, date, useAction, useResource } from '../client';
import { AsyncState, ConfirmDialog, Empty, Feedback, Panel, StatusBadge } from '../ui';

function SyncStatus({ sync }: { sync: CalendarConnection['sync'] }) {
  if (!sync) return null;
  const synced = sync.lastSyncedAt ? `Changes checked ${date(sync.lastSyncedAt)}` : 'Waiting for the first change check';
  return <>
    <Text type="supporting" color="secondary">{synced}</Text>
    {sync.state === 'error' && sync.error ? <Text type="supporting" color="secondary" role="status">Change tracking: {sync.error}</Text> : null}
  </>;
}

/** Differences found in the host's connected calendars. OVELIO keeps the appointment as booked until someone acts. */
export function CalendarConflicts({ changed }: { changed: () => void }) {
  const conflicts = useResource<{ items: CalendarConflict[] }>('/calendar/conflicts');
  const action = useAction();
  const items = conflicts.data?.items;
  return <Panel title="Calendar conflicts" description="Changes in your connected calendars that affect booked appointments. Review each one with the guest.">
    <Feedback error={action.error} />
    {items ? items.length ? <ul className="ov-rows" aria-label="Open calendar conflicts">{items.map(item => <li key={item.id}>
      <span className="ov-stack-sm">
        <span className="ov-actions"><Text weight="semibold">{item.title}</Text>
          <StatusBadge label={calendarConflictLabels[item.kind]} tone="warning" /></span>
        <Text type="supporting">{date(item.startsAt)} · {item.provider === 'google' ? 'Google Calendar' : 'Microsoft Calendar'} · found {date(item.detectedAt)}</Text>
      </span>
      <span className="ov-actions">
        <NextLink href={`/sales/calendar#meeting-${item.appointmentId}`}>Open appointment</NextLink>
        <Button label="Mark reviewed" size="sm" variant="ghost" isDisabled={action.busy} onClick={() => void action.run(async () => {
          await api(`/calendar/conflicts/${item.id}/review`, 'POST');
          conflicts.refresh();
          changed();
        }, 'Conflict marked as reviewed.')} />
      </span>
    </li>)}</ul> : <Empty title="No open conflicts" description="Connected calendars agree with your booked appointments." />
      : <AsyncState loading={conflicts.loading} error={conflicts.error} retry={conflicts.refresh} />}
  </Panel>;
}

export function CalendarConnections({ failed }: { failed: boolean }) {
  const connections = useResource<CalendarConnection[]>('/calendar/connections');
  const [pending, setPending] = useState<{ item: CalendarConnection; action: 'disconnect' | 'mirror' | 'stop' }>();
  const action = useAction();
  const start = (item: CalendarConnection, mirror = false) => void action.run(async () => {
    const { url } = await api<{ url: string }>(`/calendar/connections/${item.provider}${mirror ? '/mirror' : ''}`, 'POST');
    window.location.assign(url);
  });
  const confirm = () => {
    if (!pending) return;
    if (pending.action === 'mirror') {
      start(pending.item, true);
      return;
    }
    const stop = pending.action === 'stop';
    void action.run(async () => {
      await api(`/calendar/connections/${pending.item.provider}${stop ? '/mirror' : ''}`, 'DELETE');
      setPending(undefined);
      connections.refresh();
    }, stop ? 'Appointment mirroring stopped.' : 'Calendar disconnected.');
  };
  return <Panel title="My calendar connections"
    description="Booking links check the primary Google calendar and default Microsoft work or school calendar for conflicts.">
    <Feedback error={action.error || (failed ? 'The calendar could not be connected. Try again or ask your administrator to check its OAuth setup.' : undefined)} />
    {connections.data ? <>
      <ul className="ov-rows">{connections.data.map(item => {
        const active = item.status !== 'disconnected';
        return <li key={item.provider}>
          <span className="ov-stack-sm">
            <Text weight="semibold">{item.label}</Text>
            <StatusBadge label={item.status === 'connected' ? 'Connected' : item.status === 'unavailable' ? 'Needs attention'
              : item.configured ? 'Disconnected' : 'Setup required'}
              tone={item.status === 'connected' ? 'success' : item.status === 'unavailable' ? 'warning' : 'neutral'} />
            {item.mirrorEnabled ? <Text type="supporting" color="secondary">Appointment mirroring enabled</Text> : null}
            <SyncStatus sync={item.sync} />
          </span>
          <span className="ov-actions">
            {item.configured ? <Button label={active ? `Reconnect ${item.label}` : `Connect ${item.label}`} size="sm"
              isDisabled={action.busy} onClick={() => {
                if (item.mirrorEnabled) setPending({ item, action: 'mirror' });
                else start(item);
              }} /> : null}
            {item.mirrorEnabled || (active && item.configured) ? <Button
              label={item.mirrorEnabled ? `Stop mirroring to ${item.label}` : `Mirror to ${item.label}`}
              size="sm" variant="ghost" isDisabled={action.busy}
              onClick={() => setPending({ item, action: item.mirrorEnabled ? 'stop' : 'mirror' })} /> : null}
            {active ? <Button label={`Disconnect ${item.label}`} size="sm" variant="ghost" isDisabled={action.busy}
              onClick={() => setPending({ item, action: 'disconnect' })} /> : null}
          </span>
        </li>;
      })}</ul>
      {connections.data.some(item => !item.configured) ? <Text type="supporting" color="secondary">
        Ask your administrator to configure OAuth for each provider you want to use.
      </Text> : null}
    </> : <AsyncState loading={connections.loading} error={connections.error} retry={connections.refresh} />}
    {pending ? <ConfirmDialog
      title={pending.action === 'mirror' ? `Mirror appointments to ${pending.item.label}`
        : pending.action === 'stop' ? `Stop mirroring to ${pending.item.label}` : `Disconnect ${pending.item.label}`}
      description={pending.action === 'mirror'
        ? 'Allow OVELIO to create busy events for new bookings and reschedules. Copies contain a generic title and their start and end times. OVELIO removes its copies when appointments are cancelled.'
        : pending.action === 'stop' ? 'OVELIO will stop updating copies. Manage earlier copies directly in your provider calendar.'
          : 'Booking links will use your OVELIO availability and any other connected calendar. Manage any earlier copies in your provider calendar.'}
      actionLabel={pending.action === 'mirror' ? 'Authorize mirroring' : pending.action === 'stop' ? 'Stop mirroring' : 'Disconnect calendar'}
      destructive={pending.action !== 'mirror'} busy={action.busy} onClose={() => setPending(undefined)} onConfirm={confirm} /> : null}
  </Panel>;
}
