import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDb, eq, schema, type Database } from '@lst/db';
import { resolveEntitlements } from '@lst/entitlements';
import { NextRequest } from 'next/server';
import {
  createTemporaryDatabase,
  migrateTemporaryDatabase,
} from '../../../../packages/db/tests/helpers/temporary-database';

const state = vi.hoisted(() => ({ db: undefined as Database | undefined, userId: '', quota: 10 }));
vi.mock('../../src/lib/auth/server', () => ({
  getServerDb: () => {
    if (!state.db) throw new Error('Test database is not initialized');
    return state.db;
  },
  getCurrentUser: async () => ({ id: state.userId }),
}));
vi.mock('../../src/lib/auth/extension-session', () => ({
  getExtensionSession: async () => ({ userId: state.userId, expiresAt: new Date(Date.now() + 60_000) }),
}));
vi.mock('../../src/lib/auth/entitlements', () => ({
  resolveEffectiveUserEntitlements: async () =>
    resolveEntitlements({
      code: 'synthetic',
      features: {
        'publish.live': true,
        'share.pin_link': true,
        'meetings.live_concurrent': state.quota,
      },
    }),
}));

import { GET, POST } from '../../src/app/api/extension/share/route';
import { POST as pauseShare } from '../../src/app/api/extension/share/pause/route';
import { POST as resumeShare } from '../../src/app/api/extension/share/resume/route';
import { POST as stopShare } from '../../src/app/api/extension/share/stop/route';
import { PUT } from '../../src/app/api/meetings/[id]/share/route';
import { POST as getPublicContent } from '../../src/app/api/public/meetings/[slug]/content/route';
import { hashSharePin, verifySharePin } from '../../src/lib/shares/pin';

function share(clientMeetingId: string) {
  return POST(
    new NextRequest('http://localhost/api/extension/share', {
      method: 'POST',
      headers: { authorization: `Bearer ${'T'.repeat(43)}` },
      body: JSON.stringify({
        clientMeetingId,
        title: 'Synthetic',
        sourceLanguage: 'en',
        startedAt: Date.now(),
      }),
    }),
  );
}

function control(action: 'pause' | 'resume', clientMeetingId: string, revision: number) {
  const handler = action === 'pause' ? pauseShare : resumeShare;
  return handler(
    new NextRequest(`http://localhost/api/extension/share/${action}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${'T'.repeat(43)}` },
      body: JSON.stringify({ action, clientMeetingId, revision }),
    }),
  );
}

function readStatus(clientMeetingId: string) {
  return GET(
    new NextRequest(`http://localhost/api/extension/share?clientMeetingId=${encodeURIComponent(clientMeetingId)}`, {
      headers: { authorization: `Bearer ${'T'.repeat(43)}` },
    }),
  );
}

describe('sharing transactions (PostgreSQL)', () => {
  let temporary: Awaited<ReturnType<typeof createTemporaryDatabase>> | undefined;
  let db: Database;
  beforeAll(async () => {
    temporary = await createTemporaryDatabase();
    await migrateTemporaryDatabase(temporary.url);
    db = createDb(temporary.url, { max: 10 });
    state.db = db;
  });
  afterAll(async () => {
    try {
      await state.db?.$client.end({ timeout: 5 });
    } finally {
      state.db = undefined;
      await temporary?.cleanup();
    }
  });
  beforeEach(async () => {
    state.userId = randomUUID();
    state.quota = 10;
    await db.insert(schema.users).values({ id: state.userId, email: `${state.userId}@example.test` });
  });

  it('returns shared content and creates a viewer grant in PostgreSQL after PIN verification', async () => {
    const createdResponse = await share('viewer-content');
    expect(createdResponse.status).toBe(200);
    const created = await createdResponse.json();
    await db.insert(schema.segments).values({
      meetingId: created.meetingId,
      id: 'synthetic-segment',
      seq: 1,
      startMs: 0,
      endMs: 1000,
      text: 'Synthetic viewer content',
    });

    const response = await getPublicContent(
      new NextRequest(`http://localhost/api/public/meetings/${created.slug}/content`, {
        method: 'POST',
        body: JSON.stringify({ pin: created.pin }),
      }),
      { params: Promise.resolve({ slug: created.slug }) },
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.meeting.id).toBe(created.meetingId);
    expect(body.segments).toEqual([expect.objectContaining({ text: 'Synthetic viewer content' })]);
    expect(body.grantToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const grants = await db
      .select()
      .from(schema.viewerGrants)
      .where(eq(schema.viewerGrants.meetingId, created.meetingId));
    expect(grants).toHaveLength(1);
    expect(grants[0].tokenHash).not.toBe(body.grantToken);
  });

  it('serializes simultaneous creation, retries, and web/extension writers to one canonical PIN', async () => {
    const responses = await Promise.all(Array.from({ length: 6 }, () => share('same-local-meeting')));
    expect(responses.map((response) => response.status)).toEqual(Array(6).fill(200));
    const results = await Promise.all(responses.map((response) => response.json()));
    for (const result of results) expect(result).toEqual(results[0]);
    const meetings = await db.select().from(schema.meetings).where(eq(schema.meetings.ownerId, state.userId));
    expect(meetings).toHaveLength(1);
    const [stored] = await db
      .select()
      .from(schema.meetingShares)
      .where(eq(schema.meetingShares.meetingId, meetings[0].id));
    expect(stored.pinPlain).toBe(results[0].pin);
    expect(await verifySharePin(results[0].pin, stored.pinHash!)).toBe(true);

    const [second] = await db
      .insert(schema.meetings)
      .values({
        ownerId: state.userId,
        clientMeetingId: 'mixed-writers',
        title: 'Synthetic',
        sourceLanguage: 'en',
        startedAt: new Date(),
      })
      .returning();
    const mixed = await Promise.all([
      share('mixed-writers'),
      PUT(
        new NextRequest(`http://localhost/api/meetings/${second.id}/share`, {
          method: 'PUT',
          body: JSON.stringify({}),
        }),
        { params: Promise.resolve({ id: second.id }) },
      ),
    ]);
    expect(mixed.map((response) => response.status)).toEqual([200, 200]);
    expect(await mixed[0].json()).toEqual(await mixed[1].json());
  });

  it('enforces quota under concurrency', async () => {
    state.quota = 1;
    const responses = await Promise.all([share('first'), share('second')]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 403]);
    expect(await db.select().from(schema.meetings).where(eq(schema.meetings.ownerId, state.userId))).toHaveLength(1);
  });

  it('serializes competing controls and preserves the paused share across create retries', async () => {
    state.quota = 1;
    const created = await (await share('controlled')).json();
    expect(created).toMatchObject({ status: 'active', revision: 1 });
    await db.update(schema.meetings).set({ lastSeq: 7 }).where(eq(schema.meetings.id, created.meetingId));

    const pauses = await Promise.all([control('pause', 'controlled', 1), control('pause', 'controlled', 1)]);
    expect(pauses.map((response) => response.status).sort()).toEqual([200, 409]);
    expect(await pauses.find((response) => response.status === 409)!.json()).toEqual({
      error: 'stale_revision',
      revision: 2,
    });
    expect(await (await readStatus('controlled')).json()).toEqual({
      ...created,
      status: 'paused',
      meetingStatus: 'live',
      revision: 2,
    });
    expect(await (await share('controlled')).json()).toEqual({ ...created, status: 'paused', revision: 2 });
    expect((await share('another-meeting')).status).toBe(403);
    expect(await (await control('pause', 'controlled', 2)).json()).toEqual({ status: 'paused', revision: 2 });

    const resumes = await Promise.all([control('resume', 'controlled', 2), control('resume', 'controlled', 2)]);
    expect(resumes.map((response) => response.status).sort()).toEqual([200, 409]);
    expect(await resumes.find((response) => response.status === 409)!.json()).toEqual({
      error: 'stale_revision',
      revision: 3,
    });
    expect((await control('pause', 'controlled', 1)).status).toBe(409);
    expect(await (await readStatus('controlled')).json()).toEqual({
      ...created,
      meetingStatus: 'live',
      revision: 3,
    });
    expect(await (await control('resume', 'controlled', 3)).json()).toEqual({ status: 'active', revision: 3 });
    const meetings = await db.select().from(schema.meetings).where(eq(schema.meetings.ownerId, state.userId));
    expect(meetings).toHaveLength(1);
    const [stored] = await db
      .select()
      .from(schema.meetingShares)
      .where(eq(schema.meetingShares.meetingId, created.meetingId));
    expect(stored).toMatchObject({ slug: created.slug, pinPlain: created.pin, status: 'active', revision: 3 });
    const lifecycle = await db
      .select()
      .from(schema.shareLifecycleEvents)
      .where(eq(schema.shareLifecycleEvents.meetingId, created.meetingId))
      .orderBy(schema.shareLifecycleEvents.revision);
    expect(lifecycle.map(({ action, revision, afterSeq }) => ({ action, revision, afterSeq }))).toEqual([
      { action: 'paused', revision: 2, afterSeq: 7 },
      { action: 'resumed', revision: 3, afterSeq: 7 },
    ]);
    expect(new Set(lifecycle.map((event) => event.id)).size).toBe(2);
    expect(lifecycle.every((event) => event.at instanceof Date)).toBe(true);
  });

  it('accepts one meeting through share, pause reload, resume and end without duplicate quota or paused backfill', async () => {
    state.quota = 1;
    const firstCreate = await (await share('v1-acceptance')).json();
    expect(firstCreate).toMatchObject({ status: 'active', revision: 1 });

    await db.insert(schema.segments).values({
      meetingId: firstCreate.meetingId,
      id: 'accepted-before-pause',
      seq: 1,
      startMs: 0,
      endMs: 1000,
      text: 'Synthetic accepted content',
    });
    await db.update(schema.meetings).set({ lastSeq: 1 }).where(eq(schema.meetings.id, firstCreate.meetingId));

    const activeView = await getPublicContent(
      new NextRequest(`http://localhost/api/public/meetings/${firstCreate.slug}/content`, {
        method: 'POST',
        body: JSON.stringify({ pin: firstCreate.pin }),
      }),
      { params: Promise.resolve({ slug: firstCreate.slug }) },
    );
    expect(activeView.status).toBe(200);
    expect(await activeView.json()).toMatchObject({
      segments: [{ id: 'accepted-before-pause', seq: 1 }],
      shareStatus: 'active',
    });

    expect(await (await control('pause', 'v1-acceptance', 1)).json()).toEqual({
      status: 'paused',
      revision: 2,
    });

    expect(await (await readStatus('v1-acceptance')).json()).toEqual({
      ...firstCreate,
      status: 'paused',
      meetingStatus: 'live',
      revision: 2,
    });
    expect(await (await share('v1-acceptance')).json()).toEqual({
      ...firstCreate,
      status: 'paused',
      revision: 2,
    });

    const pausedView = await getPublicContent(
      new NextRequest(`http://localhost/api/public/meetings/${firstCreate.slug}/content`, {
        method: 'POST',
        body: JSON.stringify({ pin: firstCreate.pin }),
      }),
      { params: Promise.resolve({ slug: firstCreate.slug }) },
    );
    expect(pausedView.status).toBe(200);
    expect(await pausedView.json()).toMatchObject({
      segments: [{ id: 'accepted-before-pause', seq: 1 }],
      shareStatus: 'paused',
    });

    expect(await (await control('resume', 'v1-acceptance', 2)).json()).toEqual({
      status: 'active',
      revision: 3,
    });
    expect(await (await readStatus('v1-acceptance')).json()).toEqual({
      ...firstCreate,
      status: 'active',
      meetingStatus: 'live',
      revision: 3,
    });

    await db.insert(schema.segments).values({
      meetingId: firstCreate.meetingId,
      id: 'accepted-after-resume',
      seq: 2,
      startMs: 1000,
      endMs: 2000,
      text: 'Synthetic resumed content',
    });
    await db.update(schema.meetings).set({ lastSeq: 2 }).where(eq(schema.meetings.id, firstCreate.meetingId));

    const stop = await stopShare(
      new NextRequest('http://localhost/api/extension/share/stop', {
        method: 'POST',
        headers: { authorization: `Bearer ${'T'.repeat(43)}` },
        body: JSON.stringify({ clientMeetingId: 'v1-acceptance' }),
      }),
    );
    expect(stop.status).toBe(200);
    expect(await stop.json()).toEqual({ ok: true });

    expect((await share('v1-acceptance')).status).toBe(409);
    expect((await share('another-v1-meeting')).status).toBe(403);

    const meetings = await db.select().from(schema.meetings).where(eq(schema.meetings.ownerId, state.userId));
    expect(meetings).toHaveLength(1);
    expect(meetings[0]).toMatchObject({ status: 'ended', lastSeq: 2 });

    const endedView = await getPublicContent(
      new NextRequest(`http://localhost/api/public/meetings/${firstCreate.slug}/content`, {
        method: 'POST',
        body: JSON.stringify({ pin: firstCreate.pin }),
      }),
      { params: Promise.resolve({ slug: firstCreate.slug }) },
    );
    expect(endedView.status).toBe(404);
    expect(await endedView.json()).toEqual({ error: 'not_found' });

    const lifecycle = await db
      .select()
      .from(schema.shareLifecycleEvents)
      .where(eq(schema.shareLifecycleEvents.meetingId, firstCreate.meetingId))
      .orderBy(schema.shareLifecycleEvents.revision);
    expect(lifecycle.map(({ action, revision, afterSeq }) => ({ action, revision, afterSeq }))).toEqual([
      { action: 'paused', revision: 2, afterSeq: 1 },
      { action: 'resumed', revision: 3, afterSeq: 1 },
    ]);
  });

  it('rolls back a pause when the lifecycle record cannot be inserted', async () => {
    const created = await (await share('lifecycle-rollback')).json();
    await db.insert(schema.shareLifecycleEvents).values({
      meetingId: created.meetingId,
      revision: 2,
      action: 'paused',
      afterSeq: 0,
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect((await control('pause', 'lifecycle-rollback', 1)).status).toBe(500);
    } finally {
      log.mockRestore();
    }
    const [stored] = await db
      .select()
      .from(schema.meetingShares)
      .where(eq(schema.meetingShares.meetingId, created.meetingId));
    expect(stored).toMatchObject({ status: 'active', revision: 1, pausedAt: null });
  });

  it('ends a paused meeting through the existing stop endpoint and never revives it', async () => {
    const created = await (await share('paused-stop')).json();
    expect((await control('pause', 'paused-stop', 1)).status).toBe(200);
    const stop = () =>
      stopShare(
        new NextRequest('http://localhost/api/extension/share/stop', {
          method: 'POST',
          headers: { authorization: `Bearer ${'T'.repeat(43)}` },
          body: JSON.stringify({ clientMeetingId: 'paused-stop' }),
        }),
      );
    expect(await (await stop()).json()).toEqual({ ok: true });
    expect(await (await stop()).json()).toEqual({ ok: true });
    const [meeting] = await db.select().from(schema.meetings).where(eq(schema.meetings.id, created.meetingId));
    const [stored] = await db
      .select()
      .from(schema.meetingShares)
      .where(eq(schema.meetingShares.meetingId, created.meetingId));
    expect(meeting).toMatchObject({ status: 'ended', endedAt: expect.any(Date) });
    expect(stored).toMatchObject({ status: 'paused', revision: 2 });
    expect((await control('resume', 'paused-stop', 2)).status).toBe(409);
  });

  it('does not allow another owner or an unavailable share to change state', async () => {
    const created = await (await share('protected')).json();
    const ownerId = state.userId;
    state.userId = randomUUID();
    expect((await control('pause', 'protected', 1)).status).toBe(409);
    expect((await control('resume', 'protected', 1)).status).toBe(409);
    expect((await readStatus('protected')).status).toBe(404);
    state.userId = ownerId;

    for (const unavailable of [{ enabled: false }, { enabled: true, expiresAt: new Date(1) }]) {
      await db
        .update(schema.meetingShares)
        .set(unavailable)
        .where(eq(schema.meetingShares.meetingId, created.meetingId));
      expect((await control('pause', 'protected', 1)).status).toBe(409);
      expect((await control('resume', 'protected', 1)).status).toBe(409);
      expect((await readStatus('protected')).status).toBe(409);
    }
    await db
      .update(schema.meetingShares)
      .set({ enabled: true, expiresAt: null })
      .where(eq(schema.meetingShares.meetingId, created.meetingId));
    await db.update(schema.meetings).set({ status: 'ended' }).where(eq(schema.meetings.id, created.meetingId));
    expect((await control('pause', 'protected', 1)).status).toBe(409);
    expect((await control('resume', 'protected', 1)).status).toBe(409);
    expect(await (await readStatus('protected')).json()).toMatchObject({ meetingStatus: 'ended', revision: 1 });
    const [stored] = await db
      .select()
      .from(schema.meetingShares)
      .where(eq(schema.meetingShares.meetingId, created.meetingId));
    expect(stored).toMatchObject({ status: 'active', revision: 1 });
  });

  it('rejects a hash-only share without changing it and denies another owner', async () => {
    const [meeting] = await db
      .insert(schema.meetings)
      .values({
        ownerId: state.userId,
        clientMeetingId: 'legacy',
        title: 'Synthetic',
        sourceLanguage: 'en',
        startedAt: new Date(),
      })
      .returning();
    const pinHash = await hashSharePin('012345');
    await db.insert(schema.meetingShares).values({ meetingId: meeting.id, slug: randomUUID(), pinHash });
    expect((await share('legacy')).status).toBe(409);
    const responses = await Promise.all([share('legacy'), share('legacy')]);
    expect(responses.map((response) => response.status)).toEqual([409, 409]);
    const [stored] = await db.select().from(schema.meetingShares).where(eq(schema.meetingShares.meetingId, meeting.id));
    expect(stored.pinPlain).toBeNull();
    expect(stored.pinHash).toBe(pinHash);
    state.userId = randomUUID();
    const response = await PUT(
      new NextRequest(`http://localhost/api/meetings/${meeting.id}/share`, {
        method: 'PUT',
        body: JSON.stringify({}),
      }),
      { params: Promise.resolve({ id: meeting.id }) },
    );
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'not_found' });
  });
});
