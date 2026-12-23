import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, eq, schema, type Database } from '@lst/db';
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

    await db.update(schema.meetingShares).set({ enabled: false }).where(eq(schema.meetingShares.meetingId, meetingId));
    await expect(deps.validateSession(session)).rejects.toThrow();
    await expect(
      deps.handleEvents(session, [
        {
          type: 'segment.final',
          seq: 2,
          segment: { id: 'synthetic-2', speaker: null, text: 'Synthetic content', start: 1, end: 2 },
        },
      ]),
    ).rejects.toThrow();
    expect(await db.select().from(schema.segments).where(eq(schema.segments.meetingId, meetingId))).toHaveLength(1);
  });
});
