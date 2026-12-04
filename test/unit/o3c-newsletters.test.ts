// O3C: Newsletter Studio 2.0 persistent drafts (src/server/studio/newsletters.ts, migration 086), on the embedded
// database in developer-preview mode, where the newsletter engine is the preview's simulated Listmonk.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { withoutPlaceholders } from '../support/placeholders';

process.env.OVELIO_DEV_PREVIEW = 'true';
delete process.env.DATABASE_URL;

const { db } = await import('../../src/server/db');
const { studioModule } = await import('../../src/server/studio/module');
const { devPreviewTeam } = await import('../../src/server/dev-preview');
const { setNewsletterEngine, linkProblems, imagesWithoutAlt } = await import('../../src/server/studio/newsletters');
const { setMailTransport } = await import('../../src/server/mailer');
type Draft = import('../../src/contracts/studio').NewsletterDraft;
type Review = import('../../src/contracts/studio').NewsletterReview;

after(async () => { await db.close(); });

// Touch the database so the preview team is seeded before a user id is used as a foreign key.
await db.query('SELECT 1');
const member = devPreviewTeam()[0];
const user = { id: member.id, email: member.email, name: member.name, role: 'admin' as const };

async function call<T>(method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
  const [pathname, search = ''] = path.split('?');
  for (const entry of studioModule.endpoints) {
    if (entry.method !== method) continue;
    const match = entry.path.exec(pathname);
    if (!match) continue;
    const request = new Request('http://localhost/api/console/' + path, {
      method, headers: body === undefined ? undefined : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    try {
      const result = await entry.handler({ request, user, params: match.slice(1), query: new URLSearchParams(search) });
      if (result instanceof Response) return { status: result.status, data: (result.status === 204 ? null : await result.json()) as T };
      return { status: 200, data: result as T };
    } catch (error) {
      return { status: (error as { status?: number }).status ?? 500, data: { error: (error as Error).message } as T };
    }
  }
  throw new Error('No endpoint for ' + method + ' ' + path);
}

/** A list in the preview whose sample contacts include people with consent. */
async function eligibleList() {
  for (const id of [1, 2, 3, 4, 5]) {
    const estimate = await call<{ eligible: number }>('GET', `studio/audience?listIds=${id}`);
    if (estimate.status === 200 && estimate.data.eligible > 0) return id;
  }
  throw new Error('No preview list with eligible recipients');
}

// The preview's sample brand links to .example addresses, which the review rightly flags as placeholders. Give the
// test workspace's brand real-looking destinations (nothing is fetched).
{
  const brand = await call<Record<string, unknown>>('GET', 'studio/brand');
  const { updatedAt: _updatedAt, ...kit } = brand.data;
  void _updatedAt;
  const saved = await call('PUT', 'studio/brand', { ...kit, website: 'https://northfield-studio.co.uk', social: [{ network: 'linkedin', url: 'https://www.linkedin.com/company/northfield-studio' }] });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
}

const future = () => new Date(Date.now() + 3 * 86_400_000).toISOString();

/** A draft from a hand-built template, with a clean design, an audience and a schedule: every check passes. */
async function readyDraft(name: string) {
  const created = await call<Draft>('POST', 'studio/newsletters', { templateKey: 'announce-update', name });
  assert.equal(created.status, 201);
  // The author replaces the template's required placeholders with their own words (O3-D5).
  const design = await call<{ version: number; source: string }>('GET', `studio/designs/${created.data.designId}`);
  const filled = await call('PATCH', `studio/designs/${created.data.designId}`, { version: design.data.version, source: withoutPlaceholders(design.data.source) });
  assert.equal(filled.status, 200, JSON.stringify(filled.data));
  const listId = await eligibleList();
  const patched = await call<Draft>('PATCH', `studio/newsletters/${created.data.id}`, {
    version: created.data.version, listIds: [listId], subject: 'News for {{contact.first_name | you}}', preheader: 'What changed this month',
    sendMode: 'schedule', sendAt: future(), timezone: 'Europe/London', step: 'review',
  });
  assert.equal(patched.status, 200, JSON.stringify(patched.data));
  return patched.data;
}

test('O3C-01 drafts persist every choice, resume by id and refuse a stale version with a clear 409', async () => {
  const created = await call<Draft>('POST', 'studio/newsletters', { templateKey: 'announce-update' });
  assert.equal(created.status, 201);
  assert.equal(created.data.status, 'draft');
  assert.equal(created.data.step, 'audience', 'a template draft starts at the audience step');
  assert.ok(created.data.designId);
  const saved = await call<Draft>('PATCH', `studio/newsletters/${created.data.id}`, {
    version: 1, name: 'O3C-01 June update', fromName: 'Northfield Team', replyTo: 'replies@ovelio.example', listIds: [2, 2, 1], timezone: 'Europe/London',
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.version, 2);
  assert.deepEqual(saved.data.listIds, [2, 1], 'duplicate list ids are removed');
  const resumed = await call<Draft>('GET', `studio/newsletters/${created.data.id}`);
  assert.equal(resumed.data.name, 'O3C-01 June update');
  assert.equal(resumed.data.fromName, 'Northfield Team');
  assert.equal(resumed.data.replyTo, 'replies@ovelio.example');
  const stale = await call<{ error: string }>('PATCH', `studio/newsletters/${created.data.id}`, { version: 1, name: 'Other tab' });
  assert.equal(stale.status, 409);
  assert.match(stale.data.error, /changed in another tab/);
  const badZone = await call<{ error: string }>('PATCH', `studio/newsletters/${created.data.id}`, { version: 2, timezone: 'Mars/Olympus' });
  assert.equal(badZone.status, 400);
  const listed = await call<{ items: Draft[] }>('GET', 'studio/newsletters');
  assert.ok(listed.data.items.some(item => item.id === created.data.id));
  const blank = await call<Draft>('POST', 'studio/newsletters', {});
  assert.equal(blank.data.step, 'design');
  assert.equal(blank.data.designId, null);
});

test('O3C-02 analysts read drafts; every draft mutation needs the marketer role', () => {
  const drafts = studioModule.endpoints.filter(entry => entry.path.source.includes('newsletters'));
  assert.ok(drafts.length >= 10);
  for (const entry of drafts) {
    const role = (entry as { role?: string }).role ?? 'analyst';
    if (entry.method === 'GET' && !/review|test-addresses/.test(entry.path.source)) assert.equal(role, 'analyst', entry.path.source);
    else assert.equal(role, 'marketer', `${entry.method} ${entry.path.source}`);
  }
});

test('O3C-03 campaign subject and preview text never change the shared design', async () => {
  const draft = await readyDraft('O3C-03 subject isolation');
  const design = await call<{ subject: string; preheader: string }>('GET', `studio/designs/${draft.designId}`);
  assert.notEqual(design.data.subject, draft.subject);
  const rendered = await call<{ subject: string; preheader: string; html: string }>('GET', `studio/newsletters/${draft.id}/render`);
  assert.equal(rendered.data.subject, 'News for you');
  assert.equal(rendered.data.preheader, 'What changed this month');
  assert.match(rendered.data.html, /What changed this month/, 'the preview text is compiled into the newsletter HTML');
  const after = await call<{ subject: string; preheader: string }>('GET', `studio/designs/${draft.designId}`);
  assert.deepEqual(after.data, design.data);
});

test('O3C-04 review checks block on placeholders, missing unsubscribe, starter text, placeholder links, audience and schedule', async () => {
  const draft = await readyDraft('O3C-04 review');
  const clean = await call<Review>('GET', `studio/newsletters/${draft.id}/review`);
  assert.equal(clean.data.blocking, 0, JSON.stringify(clean.data.checks.filter(item => item.status === 'fail')));
  assert.ok(clean.data.checks.find(item => item.id === 'sender')?.status === 'warn', 'the preview says the engine is simulated');

  // Break the design: required placeholder, starter text, a placeholder link, no unsubscribe or address.
  const design = await call<{ version: number }>('GET', `studio/designs/${draft.designId}`);
  const source = `<mjml><mj-body><mj-section><mj-column>
    <mj-text css-class="ov-ph-required">Add a real customer quote</mj-text>
    <mj-text>Your headline here</mj-text>
    <mj-button href="https://www.example.com/offer">Shop</mj-button>
  </mj-column></mj-section></mj-body></mjml>`;
  await call('PATCH', `studio/designs/${draft.designId}`, { version: design.data.version, source });
  const broken = await call<Review>('GET', `studio/newsletters/${draft.id}/review`);
  const failed = new Set(broken.data.checks.filter(item => item.status === 'fail').map(item => item.id));
  for (const id of ['placeholders', 'sample', 'links', 'unsubscribe', 'footer']) assert.ok(failed.has(id), `${id} fails`);

  const launch = await call<{ error: string }>('POST', `studio/newsletters/${draft.id}/launch`, { version: draft.version, idempotencyKey: 'o3c-04-launch' });
  assert.equal(launch.status, 422);
  assert.match(launch.data.error, /Template placeholders/);

  // Audience and schedule.
  const past = await call<Draft>('PATCH', `studio/newsletters/${draft.id}`, { version: draft.version, listIds: [], sendAt: new Date(Date.now() - 60_000).toISOString() });
  const review = await call<Review>('GET', `studio/newsletters/${past.data.id}/review`);
  const ids = new Set(review.data.checks.filter(item => item.status === 'fail').map(item => item.id));
  assert.ok(ids.has('audience') && ids.has('schedule'));
});

test('O3C-05 launch snapshots the content, refuses a second launch and returns the first result for a retried key', async () => {
  const draft = await readyDraft('O3C-05 launch');
  const first = await call<{ draft: Draft; campaignId: number; duplicate: boolean }>('POST', `studio/newsletters/${draft.id}/launch`, { version: draft.version, idempotencyKey: 'o3c-05-key' });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.draft.status, 'scheduled');
  assert.ok(first.data.campaignId);
  assert.ok(first.data.draft.approvedAt);
  const retried = await call<{ draft: Draft; campaignId: number; duplicate: boolean }>('POST', `studio/newsletters/${draft.id}/launch`, { version: draft.version, idempotencyKey: 'o3c-05-key' });
  assert.equal(retried.status, 200);
  assert.equal(retried.data.duplicate, true);
  assert.equal(retried.data.campaignId, first.data.campaignId);
  const second = await call<{ error: string }>('POST', `studio/newsletters/${draft.id}/launch`, { version: first.data.draft.version, idempotencyKey: 'o3c-05-other' });
  assert.equal(second.status, 409);
  assert.match(second.data.error, /cannot be launched twice/);
  const edit = await call<{ error: string }>('PATCH', `studio/newsletters/${draft.id}`, { version: first.data.draft.version, subject: 'Too late' });
  assert.equal(edit.status, 409);
  const snapshot = (await db.query<{ approved_html: string; approved_subject: string; launch_key: string }>('SELECT approved_html, approved_subject, launch_key FROM newsletter_drafts WHERE id = $1', [draft.id])).rows[0];
  assert.equal(snapshot.approved_subject, draft.subject);
  assert.match(snapshot.approved_html, /What changed this month/);
  // Concurrent launches of another draft: exactly one claims it.
  const race = await readyDraft('O3C-05 race');
  const results = await Promise.all(['race-a-key', 'race-b-key'].map(key => call<{ duplicate?: boolean; error?: string }>('POST', `studio/newsletters/${race.id}/launch`, { version: race.version, idempotencyKey: key })));
  assert.equal(results.filter(item => item.status === 200).length, 1, JSON.stringify(results));
  assert.equal(results.filter(item => item.status === 409).length, 1);
  const count = (await db.query<{ n: string }>('SELECT count(*) AS n FROM newsletter_drafts WHERE id = $1 AND engine_campaign_id IS NOT NULL', [race.id])).rows[0];
  assert.equal(Number(count.n), 1);
});

test('O3C-06 a failed engine call marks the draft failed with the reason; the retry reuses the created newsletter', async () => {
  const draft = await readyDraft('O3C-06 failure');
  let created = 0;
  let scheduleCalls = 0;
  setNewsletterEngine({
    templateId: async () => 1,
    create: async () => { created++; return { id: 9001 } as never; },
    update: async () => ({ id: 9001 }) as never,
    get: async () => ({ id: 9001, status: 'scheduled' }) as never,
    start: async () => {},
    schedule: async () => { scheduleCalls++; if (scheduleCalls === 1) throw new Error('Listmonk is unavailable.'); },
  });
  try {
    const failed = await call<{ error: string }>('POST', `studio/newsletters/${draft.id}/launch`, { version: draft.version, idempotencyKey: 'o3c-06-a' });
    assert.equal(failed.status, 502);
    assert.match(failed.data.error, /Listmonk is unavailable\. Nothing was sent/);
    const state = await call<Draft>('GET', `studio/newsletters/${draft.id}`);
    assert.equal(state.data.status, 'failed');
    assert.equal(state.data.engineCampaignId, 9001);
    const retry = await call<{ draft: Draft }>('POST', `studio/newsletters/${draft.id}/launch`, { version: state.data.version, idempotencyKey: 'o3c-06-b' });
    assert.equal(retry.status, 200, JSON.stringify(retry.data));
    assert.equal(retry.data.draft.status, 'scheduled');
    assert.equal(created, 1, 'the retry updates the existing newsletter instead of creating another');
  } finally {
    setNewsletterEngine(null);
  }
});

test('O3C-07 test sends go only to workspace members', async () => {
  const draft = await readyDraft('O3C-07 tests');
  const sent: string[] = [];
  setMailTransport({ sendMail: async (message: { to: string }) => { sent.push(String(message.to)); return { messageId: 'x' }; } } as never);
  try {
    const result = await call<{ results: { to: string; status: string; reason: string }[] }>('POST', `studio/newsletters/${draft.id}/test`, { to: [member.email, 'stranger@elsewhere.test'] });
    assert.equal(result.status, 200);
    const stranger = result.data.results.find(item => item.to === 'stranger@elsewhere.test')!;
    assert.equal(stranger.status, 'blocked');
    assert.match(stranger.reason, /members of this workspace/);
    const own = result.data.results.find(item => item.to === member.email.toLowerCase())!;
    // A member passes the authorisation gate; the mail gateway still applies consent and suppression to the address.
    assert.doesNotMatch(own.reason, /members of this workspace/);
    assert.ok(!sent.some(address => address.includes('stranger')));
  } finally {
    setMailTransport(null as never);
  }
  const addresses = await call<{ items: string[] }>('GET', 'studio/newsletters/test-addresses');
  assert.ok(addresses.data.items.includes(member.email.toLowerCase()));
});

test('O3C-08 duplicate, archive and delete keep launched history', async () => {
  const draft = await readyDraft('O3C-08 manage');
  const copy = await call<Draft>('POST', `studio/newsletters/${draft.id}/duplicate`);
  assert.equal(copy.status, 201);
  assert.equal(copy.data.name, 'O3C-08 manage (copy)');
  assert.deepEqual(copy.data.listIds, draft.listIds);
  assert.equal(copy.data.sharedWith, 1, 'the copy shares the design with the original');
  const archived = await call<Draft>('POST', `studio/newsletters/${copy.data.id}/archive`);
  assert.equal(archived.data.status, 'archived');
  assert.ok(!(await call<{ items: Draft[] }>('GET', 'studio/newsletters')).data.items.some(item => item.id === copy.data.id));
  assert.ok((await call<{ items: Draft[] }>('GET', 'studio/newsletters?status=archived')).data.items.some(item => item.id === copy.data.id));
  const removed = await call('DELETE', `studio/newsletters/${copy.data.id}`);
  assert.equal(removed.status, 204);
  const launched = await call<{ draft: Draft }>('POST', `studio/newsletters/${draft.id}/launch`, { version: draft.version, idempotencyKey: 'o3c-08-launch' });
  assert.equal(launched.status, 200, JSON.stringify(launched.data));
  const kept = await call<{ error: string }>('DELETE', `studio/newsletters/${draft.id}`);
  assert.equal(kept.status, 409);
  const busy = await call<{ error: string }>('POST', `studio/newsletters/${launched.data.draft.id}/archive`);
  assert.equal(busy.status, 409, 'a scheduled newsletter is cancelled in the engine before it can be archived');
});

test('O3C-09 static link and alt-text checks', () => {
  const html = '<a href="#">a</a><a href="">b</a><a href="javascript:x()">c</a><a href="https://shop.example/x">d</a><a href="http://plain.org">e</a>'
    + '<a href="{{unsubscribe_url}}">u</a><a href="mailto:a@b.co">m</a><a href="https://real.org.uk/">ok</a>';
  const problems = linkProblems(html);
  assert.equal(problems.broken.length, 4);
  assert.deepEqual(problems.insecure, ['http://plain.org']);
  assert.equal(imagesWithoutAlt('<img src="a"><img src="b" alt="Team photo"><img src="c" alt="Describe this image"><img src="d" width="1" height="1">'), 2);
});
