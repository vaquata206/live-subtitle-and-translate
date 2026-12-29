import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDb, and, eq, schema, sql, type Database } from '@lst/db';
import { PROTOCOL_VERSION } from '@lst/protocol';
import {
  createTemporaryDatabase,
  migrateTemporaryDatabase,
  type TemporaryDatabase,
} from '../../../../packages/db/tests/helpers/temporary-database';
import { createRealtimeDeps } from '../../src/persistence';

describe('realtime PostgreSQL persistence', () => {
  let temporary: TemporaryDatabase | undefined;
  let db: Database;

  beforeAll(async () => {
    temporary = await createTemporaryDatabase();
    await migrateTemporaryDatabase(temporary.url);
    db = createDb(temporary.url);
  });

  afterAll(async () => {
    try {
      await db?.$client.end({ timeout: 5 });
    } finally {
      await temporary?.cleanup();
    }
  });

  it('observes a web stop API database transition without a publisher end event', async () => {
    const userId = randomUUID();
    const clientMeetingId = randomUUID();
    const meetingId = randomUUID();
    const [adminRole] = await db
      .select({ id: schema.roles.id })
      .from(schema.roles)
      .where(eq(schema.roles.key, 'admin'));
    if (!adminRole) throw new Error('Admin role fixture is missing');

    await db.insert(schema.users).values({
      id: userId,
      email: `${userId}@example.test`,
      role: 'admin',
      roleId: adminRole.id,
    });
    await db.insert(schema.meetings).values({
      id: meetingId,
      ownerId: userId,
      clientMeetingId,
      title: 'Synthetic stop test',
      startedAt: new Date(),
    });

    const deps = createRealtimeDeps(db);
    expect(await deps.isViewerMeetingEnded!(meetingId)).toBe(false);
    await db
      .update(schema.meetings)
      .set({ status: 'ended', endedAt: new Date() })
      .where(
        and(
          eq(schema.meetings.ownerId, userId),
          eq(schema.meetings.clientMeetingId, clientMeetingId),
          eq(schema.meetings.status, 'live'),
        ),
      );
    expect(await deps.isViewerMeetingEnded!(meetingId)).toBe(true);
  });

  it('cleans expired replay rows in bounded batches while preserving meeting history and snapshot fallback', async () => {
    const userId = randomUUID();
    const meetingId = randomUUID();
    const planMeetingId = randomUUID();
    const cutoff = new Date(Date.now() - 10_000);
    const [adminRole] = await db
      .select({ id: schema.roles.id })
      .from(schema.roles)
      .where(eq(schema.roles.key, 'admin'));
    if (!adminRole) throw new Error('Admin role fixture is missing');

    await db.insert(schema.users).values({
      id: userId,
      email: `${userId}@example.test`,
      role: 'admin',
      roleId: adminRole.id,
    });
    await db.insert(schema.meetings).values([
      { id: meetingId, ownerId: userId, title: 'Synthetic cleanup test', startedAt: new Date() },
      { id: planMeetingId, ownerId: userId, title: 'Synthetic planner fixture', startedAt: new Date() },
    ]);
    await db.insert(schema.segments).values({
      meetingId,
      id: 'synthetic-retained',
      seq: 1,
      speakerIdx: null,
      startMs: 0,
      endMs: 1_000,
      text: 'Synthetic meeting content',
    });
    await db.insert(schema.publisherEventIdentities).values({
      meetingId,
      seq: 1,
      digest: 'synthetic-digest',
    });
    await db.insert(schema.shareLifecycleEvents).values({
      meetingId,
      revision: 1,
      action: 'paused',
      afterSeq: 1,
      at: cutoff,
    });
    await db.insert(schema.viewerEvents).values([
      ...Array.from({ length: 1_001 }, (_unused, index) => ({
        meetingId,
        seq: index + 1,
        event: 'segment',
        payload: { type: 'segment', segment: { id: `synthetic-${index + 1}`, text: 'Synthetic replay' } },
        expiresAt: new Date(cutoff.getTime() - 1),
      })),
      {
        meetingId,
        seq: 1_002,
        event: 'segment',
        payload: { type: 'segment', segment: { id: 'synthetic-at-cutoff', text: 'Synthetic replay' } },
        expiresAt: cutoff,
      },
      {
        meetingId,
        seq: 1_003,
        event: 'segment',
        payload: { type: 'segment', segment: { id: 'synthetic-live', text: 'Synthetic replay' } },
        expiresAt: new Date(cutoff.getTime() + 60_000),
      },
    ]);

    await db.execute(sql`
      INSERT INTO viewer_events (meeting_id, seq, event, payload, expires_at)
      SELECT ${planMeetingId}::uuid, seq, 'segment',
        jsonb_build_object('type', 'segment', 'segment', jsonb_build_object('id', 'synthetic-plan')),
        ${new Date(cutoff.getTime() + 60_000)}
      FROM generate_series(1, 50_000) AS generated(seq)
    `);
    await db.execute(sql`ANALYZE viewer_events`);
    const cleanupPlan = await db.execute(sql`
      EXPLAIN (FORMAT JSON)
      SELECT meeting_id, seq
      FROM viewer_events
      WHERE expires_at <= ${cutoff}
      ORDER BY expires_at, meeting_id, seq
      LIMIT 500
      FOR UPDATE SKIP LOCKED
    `);
    expect(JSON.stringify(cleanupPlan[0]?.['QUERY PLAN'])).toContain('viewer_events_expiry_idx');

    const deps = createRealtimeDeps(db);
    await expect(deps.cleanupExpiredViewerEvents(cutoff)).resolves.toBe(500);
    await expect(deps.cleanupExpiredViewerEvents(cutoff)).resolves.toBe(500);
    await expect(deps.cleanupExpiredViewerEvents(cutoff)).resolves.toBe(2);

    const replayRows = await db
      .select({ seq: schema.viewerEvents.seq })
      .from(schema.viewerEvents)
      .where(eq(schema.viewerEvents.meetingId, meetingId));
    expect(replayRows).toEqual([{ seq: 1_003 }]);
    expect(await db.select().from(schema.meetings).where(eq(schema.meetings.id, meetingId))).toHaveLength(1);
    expect(await db.select().from(schema.segments).where(eq(schema.segments.meetingId, meetingId))).toHaveLength(1);
    expect(
      await db
        .select()
        .from(schema.publisherEventIdentities)
        .where(eq(schema.publisherEventIdentities.meetingId, meetingId)),
    ).toHaveLength(1);
    expect(
      await db.select().from(schema.shareLifecycleEvents).where(eq(schema.shareLifecycleEvents.meetingId, meetingId)),
    ).toHaveLength(1);
    await expect(deps.getViewerSnapshot!(meetingId)).resolves.toMatchObject({
      watermark: 0,
      segments: [{ id: 'synthetic-retained', text: 'Synthetic meeting content' }],
    });
    await expect(deps.getViewerReplay!(meetingId, 0)).resolves.toMatchObject([{ seq: 1_003 }]);
  });

  it('persists authenticated publisher content and rejects a disabled share', async () => {
    const userId = randomUUID();
    const meetingId = randomUUID();
    const deviceId = randomUUID();
    const token = randomUUID();
    const [adminRole] = await db
      .select({ id: schema.roles.id })
      .from(schema.roles)
      .where(eq(schema.roles.key, 'admin'));
    if (!adminRole) throw new Error('Admin role fixture is missing');

    await db.insert(schema.users).values({
      id: userId,
      email: `${userId}@example.test`,
      role: 'admin',
      roleId: adminRole.id,
    });
    await db.insert(schema.deviceTokens).values({
      id: deviceId,
      userId,
      deviceName: 'Synthetic device',
      refreshHash: randomUUID(),
    });
    await db.insert(schema.deviceRefreshTokens).values({
      deviceTokenId: deviceId,
      tokenHash: createHash('sha256').update(token).digest('hex'),
      expiresAt: new Date(Date.now() + 60_000),
    });
    await db
      .insert(schema.meetings)
      .values({ id: meetingId, ownerId: userId, title: 'Synthetic', startedAt: new Date() });
    await db.insert(schema.meetingShares).values({ meetingId, slug: randomUUID() });

    const deps = createRealtimeDeps(db);
    const principal = await deps.authenticate(token);
    expect(principal).not.toBeNull();
    if (!principal) throw new Error('Synthetic publisher authentication failed');
    const session = await deps.openSession(principal, {
      type: 'hello',
      protocol: PROTOCOL_VERSION,
      clientVersion: 'test',
      token,
      meetingId,
    });
    await deps.handleEvents(session, [
      {
        type: 'segment.final',
        seq: 1,
        segment: { id: 'synthetic-1', speaker: null, text: 'Synthetic content', start: 0, end: 1 },
      },
    ]);

    const segments = await db.select().from(schema.segments).where(eq(schema.segments.meetingId, meetingId));
    expect(segments).toHaveLength(1);
    expect(segments[0]).toMatchObject({ id: 'synthetic-1', seq: 1 });
    expect(session.ackedSeq).toBe(1);
    expect(await deps.getViewerSnapshot!(meetingId)).toMatchObject({
      watermark: 1,
      segments: [{ id: 'synthetic-1', seq: 1 }],
    });

    const competing = await deps.openSession(principal, {
      type: 'hello',
      protocol: PROTOCOL_VERSION,
      clientVersion: 'test',
      token,
      meetingId,
    });
    const competingEvents = ['synthetic-a', 'synthetic-b'].map(
      (id) =>
        ({
          type: 'segment.final',
          seq: 2,
          segment: { id, speaker: null, text: 'Synthetic content', start: 1, end: 2 },
        }) as const,
    );
    const snapshotRace = Promise.all(Array.from({ length: 8 }, () => deps.getViewerSnapshot!(meetingId)));
    const publicationResults = Promise.allSettled([
      deps.handleEvents(session, [competingEvents[0]!]),
      deps.handleEvents(competing, [competingEvents[1]!]),
    ]);
    const [results, racedSnapshots] = await Promise.all([publicationResults, snapshotRace]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    for (const snapshot of racedSnapshots) {
      if (!snapshot || typeof snapshot.watermark !== 'number' || !Array.isArray(snapshot.segments)) {
        throw new Error('Viewer snapshot is missing its sequence boundary or content');
      }
      const maxSegmentSeq = snapshot.segments.reduce<number>((maxSeq, segment) => {
        if (typeof segment !== 'object' || segment === null || !('seq' in segment) || typeof segment.seq !== 'number')
          return maxSeq;
        return Math.max(maxSeq, segment.seq);
      }, 0);
      expect(maxSegmentSeq).toBeLessThanOrEqual(snapshot.watermark);
    }
    const stored = await db.select().from(schema.segments).where(eq(schema.segments.meetingId, meetingId));
    expect(stored).toHaveLength(2);
    expect(stored.filter((segment) => segment.seq === 2)).toHaveLength(1);

    let unlock!: () => void;
    let locked!: (pid: number) => void;
    const lockAcquired = new Promise<number>((resolve) => (locked = resolve));
    const releaseLock = new Promise<void>((resolve) => (unlock = resolve));
    const pause = db.transaction(async (tx) => {
      await tx.select().from(schema.meetings).where(eq(schema.meetings.id, meetingId)).for('update');
      const [backend] = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
      if (!backend) throw new Error('Could not determine the lock holder');
      locked(backend.pid);
      await releaseLock;
      await tx
        .update(schema.meetingShares)
        .set({ status: 'paused', revision: 2 })
        .where(eq(schema.meetingShares.meetingId, meetingId));
    });
    const lockHolder = await lockAcquired;
    const queued = expect(
      deps.handleEvents(session, [
        {
          type: 'segment.final',
          seq: 3,
          segment: { id: 'queued', speaker: null, text: 'Synthetic', start: 2, end: 3 },
        },
      ]),
    ).rejects.toThrow();
    try {
      await vi.waitFor(
        async () => {
          const [result] = await db.execute<{ waiting: boolean }>(
            sql`select exists (select 1 from pg_stat_activity where ${lockHolder} = any(pg_blocking_pids(pid))) as waiting`,
          );
          expect(result?.waiting).toBe(true);
        },
        { timeout: 10_000, interval: 100 },
      );
    } finally {
      unlock();
      await pause;
    }
    await queued;
    await expect(
      deps.handleEvents(session, [{ type: 'segment.interim', speaker: null, text: 'Synthetic' }]),
    ).rejects.toThrow();

    await db
      .update(schema.meetingShares)
      .set({ status: 'active', revision: 3 })
      .where(eq(schema.meetingShares.meetingId, meetingId));
    await expect(deps.handleEvents(session, [competingEvents[0]!])).rejects.toThrow();
    const resumed = await deps.openSession(principal, {
      type: 'hello',
      protocol: PROTOCOL_VERSION,
      clientVersion: 'test',
      token,
      meetingId,
    });
    expect(resumed.ackedSeq).toBe(2);
    await deps.handleEvents(resumed, [
      { type: 'segment.final', seq: 3, segment: { id: 'resumed', speaker: null, text: 'Synthetic', start: 3, end: 4 } },
    ]);
    expect(resumed.ackedSeq).toBe(3);

    await db.update(schema.meetingShares).set({ enabled: false }).where(eq(schema.meetingShares.meetingId, meetingId));
    await expect(deps.validateSession(resumed)).rejects.toThrow();
    await expect(
      deps.handleEvents(resumed, [
        {
          type: 'segment.final',
          seq: 4,
          segment: { id: 'synthetic-2', speaker: null, text: 'Synthetic content', start: 1, end: 2 },
        },
      ]),
    ).rejects.toThrow();
    expect(await db.select().from(schema.segments).where(eq(schema.segments.meetingId, meetingId))).toHaveLength(3);
  });

  it('rechecks revoked account sessions for protocol 1–2 but keeps protocol 3+ connection authorization', async () => {
    const userId = randomUUID();
    const deviceId = randomUUID();
    const token = randomUUID();
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const legacyMeetingId = randomUUID();
    const currentMeetingId = randomUUID();
    const [adminRole] = await db
      .select({ id: schema.roles.id })
      .from(schema.roles)
      .where(eq(schema.roles.key, 'admin'));
    if (!adminRole) throw new Error('Admin role fixture is missing');

    await db.insert(schema.users).values({
      id: userId,
      email: `${userId}@example.test`,
      role: 'admin',
      roleId: adminRole.id,
    });
    await db.insert(schema.deviceTokens).values({
      id: deviceId,
      userId,
      deviceName: 'Synthetic device',
      refreshHash: randomUUID(),
    });
    await db.insert(schema.deviceRefreshTokens).values({
      deviceTokenId: deviceId,
      tokenHash,
      expiresAt: new Date(Date.now() + 60_000),
    });
    await db.insert(schema.meetings).values([
      { id: legacyMeetingId, ownerId: userId, title: 'Synthetic legacy meeting', startedAt: new Date() },
      { id: currentMeetingId, ownerId: userId, title: 'Synthetic current meeting', startedAt: new Date() },
    ]);
    await db.insert(schema.meetingShares).values([
      { meetingId: legacyMeetingId, slug: randomUUID() },
      { meetingId: currentMeetingId, slug: randomUUID() },
    ]);

    const deps = createRealtimeDeps(db);
    const principal = await deps.authenticate(token);
    expect(principal).not.toBeNull();
    if (!principal) throw new Error('Synthetic publisher authentication failed');

    const legacySession = await deps.openSession(principal, {
      type: 'hello',
      protocol: 2,
      clientVersion: 'test',
      token,
      meetingId: legacyMeetingId,
    });
    const currentSession = await deps.openSession(principal, {
      type: 'hello',
      protocol: PROTOCOL_VERSION,
      clientVersion: 'test',
      token,
      meetingId: currentMeetingId,
    });
    await db.update(schema.users).set({ accountStatus: 'locked' }).where(eq(schema.users.id, userId));
    await db.update(schema.deviceTokens).set({ revokedAt: new Date() }).where(eq(schema.deviceTokens.id, deviceId));
    await db
      .update(schema.deviceRefreshTokens)
      .set({ revokedAt: new Date() })
      .where(eq(schema.deviceRefreshTokens.deviceTokenId, deviceId));

    expect(await deps.authenticate(token)).toBeNull();
    await expect(deps.validateSession(legacySession)).rejects.toThrow();
    await expect(
      deps.handleEvents(legacySession, [
        {
          type: 'segment.final',
          seq: 1,
          segment: { id: 'legacy-after-lock', speaker: null, text: 'Synthetic legacy content', start: 0, end: 1 },
        },
      ]),
    ).rejects.toThrow();

    await expect(deps.validateSession(currentSession)).resolves.toBeUndefined();
    await deps.handleEvents(currentSession, [
      {
        type: 'segment.final',
        seq: 1,
        segment: { id: 'current-after-lock', speaker: null, text: 'Synthetic current content', start: 0, end: 1 },
      },
    ]);

    expect(await db.select().from(schema.segments).where(eq(schema.segments.meetingId, legacyMeetingId))).toHaveLength(
      0,
    );
    expect(await db.select().from(schema.segments).where(eq(schema.segments.meetingId, currentMeetingId))).toHaveLength(
      1,
    );
  });
});
