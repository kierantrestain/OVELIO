import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import type { User } from '../../src/contracts';
import type { CalendarConflict, CalendarConnection, CalendarOverview } from '../../src/contracts/calendar';

process.env.OVELIO_DEV_PREVIEW = 'true';
process.env.OVELIO_EMBEDDED_DB = 'true';
process.env.APP_ORIGIN = 'http://localhost:3207';
process.env.GOOGLE_CLIENT_ID = 'synthetic-google-client';
process.env.GOOGLE_CLIENT_SECRET = 'synthetic-google-secret';
process.env.MICROSOFT_CLIENT_ID = 'synthetic-microsoft-client';
process.env.MICROSOFT_CLIENT_SECRET = 'synthetic-microsoft-secret';
process.env.MAILBOX_ENCRYPTION_KEY = Buffer.alloc(32, 23).toString('base64');
delete process.env.DATABASE_URL;

const { db } = await import('../../src/server/db');
const { devPreviewTeam } = await import('../../src/server/dev-preview');
const { encryptToken } = await import('../../src/server/crm/mailboxes');
const { publicBooking } = await import('../../src/server/calendar/booking');
const { calendarModule } = await import('../../src/server/calendar/module');
const { runCalendarSync } = await import('../../src/server/calendar/sync');
const [owner, teammate] = devPreviewTeam();
after(() => db.close());

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const graph = 'https://graph.microsoft.com/v1.0/me/calendarView/delta';
const quarter = 15 * minute;
const base = Math.ceil((Date.now() + 2 * day) / quarter) * quarter;
const iso = (at: number) => new Date(at).toISOString();
const graphTime = (at: number) => ({ dateTime: iso(at).slice(0, -1) + '0000', timeZone: 'UTC' });
const googleEvent = (id: string, start: number, end: number, extra: object = {}) =>
  ({ id, status: 'confirmed', start: { dateTime: iso(start) }, end: { dateTime: iso(end) }, ...extra });

async function connect(user: User, provider: 'google' | 'microsoft', mirror = false) {
  const access = encryptToken('synthetic-access');
  await db.query('INSERT INTO calendar_hosts (user_id, weekly_windows) VALUES ($1,$2) ON CONFLICT (user_id) DO UPDATE SET weekly_windows = EXCLUDED.weekly_windows',
    [user.id, JSON.stringify(Array.from({ length: 7 }, (_, weekday) => ({ weekday, start: '00:00', end: '24:00' })))]);
  await db.query(`INSERT INTO calendar_connections (user_id, provider, calendar_ref, access_token_enc, refresh_token_enc, access_expires_at, mirror_target)
    VALUES ($1,$2,$3,$4,$4,now() + interval '1 hour',$5)`,
  [user.id, provider, provider === 'google' ? 'primary' : 'calendar@example.test', access, mirror ? 'fixture-target' : null]);
}

const state = async (user: User, provider: string) => (await db.query<{
  checkpoint: string | null; page_token: string | null; status: string; error: string | null; failures: number; last_synced_at: Date | null;
}>('SELECT * FROM calendar_sync_state WHERE user_id = $1 AND provider = $2', [user.id, provider])).rows[0];
const cache = async (user: User, provider: string) => (await db.query<{ event_key: string; starts_at: Date; ends_at: Date; transparent: boolean }>(
  'SELECT event_key, starts_at, ends_at, transparent FROM calendar_busy_cache WHERE user_id = $1 AND provider = $2 ORDER BY starts_at', [user.id, provider])).rows;
const nextRun = async (user: User, provider: string) => (await db.query<{ run_at: Date }>(
  "SELECT run_at FROM jobs WHERE dedupe_key = $1 AND status IN ('pending', 'working')", [`platform:calendar.inbound_sync:${user.id}:${provider}`])).rows[0]?.run_at;

async function consoleEndpoint<T>(user: User, method: string, path: string) {
  const route = calendarModule.endpoints.find(entry => entry.method === method && entry.path.test(path));
  assert.ok(route, path);
  const request = new Request(`${process.env.APP_ORIGIN}/api/console/${path}`, { method });
  return await route.handler({ request, user, params: route.path.exec(path)!.slice(1), query: new URL(request.url).searchParams }) as T;
}

test('CAL-11 Google changes start from a bounded window, continue from the sync token and feed availability', async t => {
  await connect(owner, 'google');
  const { rows: [type] } = await db.query<{ id: string }>(
    "INSERT INTO calendar_booking_types (owner_id, slug, name, duration_minutes) VALUES ($1, 'sync-fixture', 'Sync fixture', 30) RETURNING id", [owner.id]);
  await db.query('INSERT INTO calendar_type_hosts (booking_type_id, host_id) VALUES ($1,$2)', [type.id, owner.id]);
  const requests: URL[] = [];
  let respond = (url: URL): Response => {
    assert.ok(url.searchParams.get('timeMin') && url.searchParams.get('timeMax'));
    assert.equal(url.searchParams.get('syncToken'), null);
    if (!url.searchParams.get('pageToken')) {
      return Response.json({ timeZone: 'America/New_York', nextPageToken: 'page-2', items: [
        googleEvent('busy-1', base, base + hour, { summary: 'Never stored' }),
        googleEvent('free-1', base + 3 * hour, base + 4 * hour, { transparency: 'transparent' }),
      ] });
    }
    assert.equal(url.searchParams.get('pageToken'), 'page-2');
    return Response.json({ timeZone: 'America/New_York', nextSyncToken: 'sync-1', items: [{ id: 'all-day', status: 'confirmed', start: { date: '2027-01-05' }, end: { date: '2027-01-06' } }] });
  };
  t.mock.method(globalThis, 'fetch', async (raw: string, init: RequestInit) => {
    const url = new URL(raw);
    requests.push(url);
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer synthetic-access');
    if (url.pathname.endsWith('/freeBusy')) return Response.json({ calendars: { primary: { busy: [] } } });
    assert.equal(url.origin + url.pathname, 'https://www.googleapis.com/calendar/v3/calendars/primary/events');
    assert.equal(url.searchParams.get('fields'), 'items(id,status,start,end,transparency),nextPageToken,nextSyncToken,timeZone');
    assert.equal(url.searchParams.get('singleEvents'), 'true');
    return respond(url);
  });

  await runCalendarSync({ userId: owner.id, provider: 'google' });
  const span = Date.parse(requests[0].searchParams.get('timeMax')!) - Date.parse(requests[0].searchParams.get('timeMin')!);
  assert.equal(span, 61 * day, 'the initial full sync is bounded');
  let saved = await state(owner, 'google');
  assert.equal(saved.checkpoint, 'sync-1');
  assert.equal(saved.status, 'synced');
  assert.ok(saved.last_synced_at);
  const cached = await cache(owner, 'google');
  assert.equal(cached.length, 3);
  assert.ok(cached.every(row => /^[a-f0-9]{40}$/.test(row.event_key)), 'provider identifiers are not stored');
  assert.deepEqual(cached.map(row => row.transparent), [false, true, false]);
  assert.equal(cached[2].starts_at.toISOString(), '2027-01-05T05:00:00.000Z', 'all-day events use the calendar time zone');
  const columns = (await db.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'calendar_busy_cache'")).rows.map(row => row.column_name).sort();
  assert.deepEqual(columns, ['ends_at', 'event_key', 'provider', 'starts_at', 'transparent', 'user_id']);
  const scheduled = (await nextRun(owner, 'google')).getTime() - Date.now();
  assert.ok(scheduled > 3 * minute && scheduled < 7 * minute, 'the next run waits a jittered interval');

  // Availability reads the fresh cache and does not ask the provider.
  requests.length = 0;
  let slots = (await publicBooking('sync-fixture')).slots;
  assert.equal(requests.length, 0);
  assert.ok(!slots.includes(iso(base)) && !slots.includes(iso(base - quarter)) && slots.includes(iso(base - 2 * quarter)));
  assert.ok(slots.includes(iso(base + 3 * hour)), 'transparent events do not block');

  respond = url => {
    assert.equal(url.searchParams.get('syncToken'), 'sync-1');
    assert.equal(url.searchParams.get('timeMin'), null);
    return Response.json({ nextSyncToken: 'sync-2', items: [{ id: 'busy-1', status: 'cancelled' }] });
  };
  await runCalendarSync({ userId: owner.id, provider: 'google' });
  assert.equal((await state(owner, 'google')).checkpoint, 'sync-2');
  assert.equal((await cache(owner, 'google')).length, 2);
  slots = (await publicBooking('sync-fixture')).slots;
  assert.ok(slots.includes(iso(base)), 'a deleted provider event frees the slot');

  respond = url => url.searchParams.get('syncToken') ? new Response(null, { status: 410 })
    : Response.json({ nextSyncToken: 'sync-3', items: [googleEvent('busy-2', base + day, base + day + hour)] });
  await runCalendarSync({ userId: owner.id, provider: 'google' });
  saved = await state(owner, 'google');
  assert.equal(saved.checkpoint, 'sync-3', 'an expired sync token triggers a full resync');
  assert.deepEqual((await cache(owner, 'google')).map(row => row.starts_at.getTime()), [base + day]);

  await db.query("UPDATE calendar_sync_state SET last_synced_at = now() - interval '20 minutes' WHERE user_id = $1", [owner.id]);
  requests.length = 0;
  slots = (await publicBooking('sync-fixture')).slots;
  assert.deepEqual(requests.map(url => url.pathname), ['/calendar/v3/freeBusy'], 'a stale cache falls back to the on-demand check');
  assert.ok(slots.includes(iso(base + day)), 'the on-demand answer replaces the stale cache');
});

test('CAL-12 Microsoft delta links page, reject foreign continuations and back off on throttling', async t => {
  await connect(owner, 'microsoft');
  const requested: string[] = [];
  let respond = (url: URL): Response => {
    if (url.searchParams.get('startDateTime')) {
      return Response.json({ value: [{ id: 'm-1', showAs: 'busy', start: graphTime(base + 5 * hour), end: graphTime(base + 6 * hour) }],
        '@odata.nextLink': graph + '?$skiptoken=s1' });
    }
    assert.equal(url.searchParams.get('$skiptoken'), 's1');
    return Response.json({ value: [{ id: 'm-2', showAs: 'free', start: graphTime(base + 7 * hour), end: graphTime(base + 8 * hour) }],
      '@odata.deltaLink': graph + '?$deltatoken=d1' });
  };
  t.mock.method(globalThis, 'fetch', async (raw: string, init: RequestInit) => {
    const url = new URL(raw);
    requested.push(url.origin);
    assert.equal(url.origin + url.pathname, graph);
    const prefer = new Headers(init.headers).get('prefer') ?? '';
    assert.match(prefer, /IdType="ImmutableId"/);
    assert.match(prefer, /outlook\.timezone="UTC"/);
    return respond(url);
  });
  await runCalendarSync({ userId: owner.id, provider: 'microsoft' });
  assert.equal((await state(owner, 'microsoft')).checkpoint, graph + '?$deltatoken=d1');
  assert.deepEqual((await cache(owner, 'microsoft')).map(row => row.transparent), [false, true]);

  respond = url => {
    assert.equal(url.searchParams.get('$deltatoken'), 'd1');
    return Response.json({ value: [{ id: 'm-1', '@removed': { reason: 'deleted' } }], '@odata.deltaLink': graph + '?$deltatoken=d2' });
  };
  await runCalendarSync({ userId: owner.id, provider: 'microsoft' });
  assert.equal((await cache(owner, 'microsoft')).length, 1);

  respond = () => new Response(null, { status: 429, headers: { 'Retry-After': '3600' } });
  await runCalendarSync({ userId: owner.id, provider: 'microsoft' });
  let saved = await state(owner, 'microsoft');
  assert.equal(saved.status, 'error');
  assert.equal(saved.failures, 1);
  assert.match(saved.error ?? '', /limited requests/);
  assert.equal(saved.checkpoint, graph + '?$deltatoken=d2', 'throttling keeps the checkpoint');
  assert.ok((await nextRun(owner, 'microsoft')).getTime() - Date.now() > 45 * minute, 'Retry-After is respected');

  respond = () => new Response(null, { status: 503 });
  await runCalendarSync({ userId: owner.id, provider: 'microsoft' });
  saved = await state(owner, 'microsoft');
  assert.equal(saved.failures, 2);
  assert.match(saved.error ?? '', /unavailable/);
  assert.ok((await nextRun(owner, 'microsoft')).getTime() - Date.now() > 15 * minute, 'repeated failures back off');

  respond = () => Response.json({ value: [], '@odata.deltaLink': 'https://attacker.example/v1.0/me/calendarView/delta?$deltatoken=x' });
  await runCalendarSync({ userId: owner.id, provider: 'microsoft' });
  saved = await state(owner, 'microsoft');
  assert.equal(saved.status, 'error');
  assert.equal(saved.checkpoint, null, 'an untrusted continuation is never stored');
  assert.ok(requested.every(origin => origin === 'https://graph.microsoft.com'));

  respond = url => url.searchParams.get('startDateTime')
    ? Response.json({ value: [], '@odata.deltaLink': graph + '?$deltatoken=d3' }) : new Response(null, { status: 500 });
  await runCalendarSync({ userId: owner.id, provider: 'microsoft' });
  saved = await state(owner, 'microsoft');
  assert.equal(saved.status, 'synced');
  assert.equal(saved.failures, 0);
});

async function appointment(typeId: string, startsAt: number, revision = 1) {
  const { rows: [row] } = await db.query<{ id: string }>(
    `INSERT INTO calendar_appointments (booking_type_id, request_id, contact_id, title, host_id, guest_name, guest_email, time_zone,
       starts_at, ends_at, blocked_until, origin, revision) VALUES ($1,$2,1,'Conflict fixture',$3,'Guest','guest@example.test','UTC',$4,$5,$5,$6,$7)
     RETURNING id`, [typeId, randomUUID(), teammate.id, new Date(startsAt), new Date(startsAt + hour), process.env.APP_ORIGIN, revision]);
  return row.id;
}

async function mirror(appointmentId: string, appliedRevision = 1) {
  const id = randomUUID();
  const remote = 'ov' + id.replaceAll('-', '');
  await db.query(`INSERT INTO calendar_event_mirrors (id, appointment_id, host_id, provider, target, remote_id, applied_revision)
    VALUES ($1,$2,$3,'google','fixture-target',$4,$5)`, [id, appointmentId, teammate.id, remote, appliedRevision]);
  return remote;
}

test('CAL-13 deleted or moved copies and new overlapping busy events are flagged once and notified', async t => {
  await connect(teammate, 'google', true);
  const { rows: [type] } = await db.query<{ id: string }>(
    "INSERT INTO calendar_booking_types (owner_id, slug, name, duration_minutes) VALUES ($1, 'conflict-fixture', 'Conflict fixture', 60) RETURNING id", [teammate.id]);
  const removed = await appointment(type.id, base);
  const moved = await appointment(type.id, base + 2 * hour);
  const overlapped = await appointment(type.id, base + 4 * hour);
  const pending = await appointment(type.id, base + 6 * hour, 2);
  const removedCopy = await mirror(removed);
  const movedCopy = await mirror(moved);
  const pendingCopy = await mirror(pending);
  const unrecorded = randomUUID();
  await db.query(`INSERT INTO calendar_event_mirrors (id, appointment_id, host_id, provider, target) VALUES ($1,$2,$3,'google','fixture-target')`,
    [unrecorded, overlapped, teammate.id]);
  const copies = [googleEvent(removedCopy, base, base + hour), googleEvent(movedCopy, base + 2 * hour, base + 3 * hour)];
  let items: object[] = [
    ...copies,
    googleEvent('ov' + unrecorded.replaceAll('-', ''), base + 4 * hour, base + 5 * hour),
    googleEvent('external-busy', base + 4.5 * hour, base + 5.5 * hour),
    googleEvent('external-free', base + 4 * hour, base + 5 * hour, { transparency: 'transparent' }),
  ];
  let token = 0;
  t.mock.method(globalThis, 'fetch', async () => Response.json({ items, nextSyncToken: `conflict-${++token}` }));

  await runCalendarSync({ userId: teammate.id, provider: 'google' });
  const conflicts = async () => (await db.query<{ appointment_id: string; kind: string }>(
    'SELECT appointment_id, kind FROM calendar_conflicts WHERE host_id = $1 ORDER BY kind', [teammate.id])).rows;
  const notices = async () => (await db.query<{ title: string; href: string; body: string }>(
    "SELECT title, href, body FROM notifications WHERE user_id = $1 AND kind = 'calendar.conflict' ORDER BY created_at", [teammate.id])).rows;
  assert.deepEqual(await conflicts(), [{ appointment_id: overlapped, kind: 'overlap' }]);
  assert.equal((await cache(teammate, 'google')).length, 2, 'OVELIO copies are not cached as external busy time');
  let sent = await notices();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].href, `/sales/calendar#meeting-${overlapped}`);
  assert.match(sent[0].body, /overlaps/);

  items = [
    { id: removedCopy, status: 'cancelled' },
    googleEvent(movedCopy, base + 3 * hour, base + 4 * hour),
    googleEvent(pendingCopy, base + 9 * hour, base + 10 * hour),
    googleEvent('external-busy', base + 4.5 * hour, base + 5.5 * hour),
  ];
  await runCalendarSync({ userId: teammate.id, provider: 'google' });
  await runCalendarSync({ userId: teammate.id, provider: 'google' });
  assert.deepEqual((await conflicts()).map(row => [row.appointment_id, row.kind]),
    [[moved, 'copy_moved'], [removed, 'copy_removed'], [overlapped, 'overlap']]);
  sent = await notices();
  assert.equal(sent.length, 3, 'repeated syncs do not duplicate notifications');
  assert.deepEqual((await db.query('SELECT status, starts_at FROM calendar_appointments WHERE id = $1', [moved])).rows[0],
    { status: 'booked', starts_at: new Date(base + 2 * hour) }, 'OVELIO keeps the native appointment unchanged');

  const listed = await consoleEndpoint<{ items: CalendarConflict[] }>(teammate, 'GET', 'calendar/conflicts');
  assert.equal(listed.items.length, 3);
  assert.equal((await consoleEndpoint<{ items: CalendarConflict[] }>(owner, 'GET', 'calendar/conflicts')).items.length, 0);
  const overview = await consoleEndpoint<CalendarOverview>(teammate, 'GET', 'calendar');
  assert.equal(overview.meetings.find(item => item.id === overlapped)?.externalConflict, true);
  assert.equal(overview.meetings.find(item => item.id === pending)?.externalConflict, false);
  const review = listed.items.find(item => item.kind === 'overlap')!;
  await assert.rejects(consoleEndpoint(owner, 'POST', `calendar/conflicts/${review.id}/review`), /not found/);
  assert.equal((await consoleEndpoint<Response>(teammate, 'POST', `calendar/conflicts/${review.id}/review`)).status, 204);
  assert.equal((await consoleEndpoint<{ items: CalendarConflict[] }>(teammate, 'GET', 'calendar/conflicts')).items.length, 2);
  await runCalendarSync({ userId: teammate.id, provider: 'google' });
  assert.equal((await notices()).length, 3, 'a reviewed conflict is not raised again for the same event');
});

test('CAL-14 revoking a connection stops its job and purges its checkpoint and cache', async t => {
  await connect(teammate, 'microsoft');
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls += 1;
    return Response.json({ value: [{ id: 'm-9', showAs: 'busy', start: graphTime(base), end: graphTime(base + hour) }],
      '@odata.deltaLink': graph + '?$deltatoken=r1' });
  });
  await runCalendarSync({ userId: teammate.id, provider: 'microsoft' });
  let listed = await consoleEndpoint<CalendarConnection[]>(teammate, 'GET', 'calendar/connections');
  const microsoft = listed.find(item => item.provider === 'microsoft')!;
  assert.equal(microsoft.sync?.state, 'synced');
  assert.ok(microsoft.sync?.lastSyncedAt);
  await db.query("UPDATE calendar_sync_state SET status = 'error', error = 'Reconnect this calendar to allow change tracking.' WHERE user_id = $1 AND provider = 'microsoft'", [teammate.id]);
  listed = await consoleEndpoint<CalendarConnection[]>(teammate, 'GET', 'calendar/connections');
  assert.equal(listed.find(item => item.provider === 'microsoft')?.sync?.error, 'Reconnect this calendar to allow change tracking.');
  assert.ok(await nextRun(teammate, 'microsoft'));
  assert.equal((await cache(teammate, 'microsoft')).length, 1);

  assert.equal((await consoleEndpoint<Response>(teammate, 'DELETE', 'calendar/connections/microsoft')).status, 204);
  assert.equal(await state(teammate, 'microsoft'), undefined);
  assert.equal((await cache(teammate, 'microsoft')).length, 0);
  assert.equal(await nextRun(teammate, 'microsoft'), undefined);
  calls = 0;
  await runCalendarSync({ userId: teammate.id, provider: 'microsoft' });
  assert.equal(calls, 0, 'a queued run after revocation does nothing');
  assert.equal(await nextRun(teammate, 'microsoft'), undefined);
  assert.equal((await consoleEndpoint<CalendarConnection[]>(teammate, 'GET', 'calendar/connections'))
    .find(item => item.provider === 'microsoft')?.sync, null);
});
