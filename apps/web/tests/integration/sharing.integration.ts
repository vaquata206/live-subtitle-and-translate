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

import { POST } from '../../src/app/api/extension/share/route';
import { PUT } from '../../src/app/api/meetings/[id]/share/route';
import { hashSharePin, verifySharePin } from '../../src/lib/shares/pin';

function share(clientMeetingId: string, legacyPin?: string) {
  return POST(
    new NextRequest('http://localhost/api/extension/share', {
      method: 'POST',
      headers: { authorization: `Bearer ${'T'.repeat(43)}` },
      body: JSON.stringify({
        clientMeetingId,
        title: 'Synthetic',
        sourceLanguage: 'en',
        startedAt: Date.now(),
        legacyPin,
      }),
    }),
  );
}

describe('sharing transactions (local PostgreSQL)', () => {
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

  it('rolls back a newly created meeting on invalid recovery and enforces quota under concurrency', async () => {
    expect((await share('rollback', '123456')).status).toBe(409);
    expect(await db.select().from(schema.meetings).where(eq(schema.meetings.ownerId, state.userId))).toEqual([]);
    state.quota = 1;
    const responses = await Promise.all([share('first'), share('second')]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 403]);
    expect(await db.select().from(schema.meetings).where(eq(schema.meetings.ownerId, state.userId))).toHaveLength(1);
  });

  it('recovers a hash-only share without changing its hash and denies another owner', async () => {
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
    expect((await share('legacy', '654321')).status).toBe(409);
    const responses = await Promise.all([share('legacy', '012345'), share('legacy', '012345')]);
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    const [stored] = await db.select().from(schema.meetingShares).where(eq(schema.meetingShares.meetingId, meeting.id));
    expect(stored.pinPlain).toBe('012345');
    expect(stored.pinHash).toBe(pinHash);
    state.userId = randomUUID();
    const response = await PUT(
      new NextRequest(`http://localhost/api/meetings/${meeting.id}/share`, {
        method: 'PUT',
        body: JSON.stringify({ legacyPin: '012345' }),
      }),
      { params: Promise.resolve({ id: meeting.id }) },
    );
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'not_found' });
  });
});
