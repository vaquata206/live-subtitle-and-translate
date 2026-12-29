import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { schema, type createDb } from '@lst/db';
import type { HelloMessage, PublisherEvent } from '@lst/protocol';
import { createRealtimeDeps } from '../src/persistence';
import { buildServer } from '../src/server';

const meetingId = '00000000-0000-4000-8000-000000000001';
const principal = { userId: 'owner', refreshTokenId: 'refresh-id' };
const hello: HelloMessage = { type: 'hello', protocol: 2, clientVersion: '1', token: 'synthetic', meetingId };
const final: PublisherEvent = {
  type: 'segment.final',
  seq: 1,
  segment: { id: 's1', speaker: 0, text: 'synthetic', start: 0, end: 1 },
};

describe('viewer replay cleanup', () => {
  it('can retry a cleanup operation after a transient database failure', async () => {
    const execute = vi
      .fn()
      .mockRejectedValueOnce(new Error('synthetic database failure'))
      .mockResolvedValueOnce([{ seq: 1 }]);
    const deps = createRealtimeDeps({ execute } as unknown as ReturnType<typeof createDb>);

    await expect(deps.cleanupExpiredViewerEvents()).rejects.toThrow('synthetic database failure');
    await expect(deps.cleanupExpiredViewerEvents()).resolves.toBe(1);
    expect(execute).toHaveBeenCalledTimes(2);
  });
});

function database() {
  const state = {
    tokenActive: true,
    tokenExpiresAt: new Date(Date.now() + 60_000),
    tokenRevoked: false,
    tokenOwner: 'owner',
    accountStatus: 'active' as 'active' | 'locked' | 'deleted',
    meeting: {
      id: meetingId,
      ownerId: 'owner',
      status: 'live',
      lastSeq: 0,
      title: 'Synthetic',
      startedAt: new Date('2026-01-01T00:00:00.000Z'),
      endedAt: null,
    },
    share: {
      enabled: true,
      expiresAt: null as Date | null,
      status: 'active' as 'active' | 'paused',
      revision: 1,
      version: 1,
    },
    grant: { meetingId, shareVersion: 1, expiresAt: new Date(Date.now() + 60_000), revokedAt: null as Date | null },
    user: { role: 'user', roleId: 'role-id' } as { role: 'user' | 'admin'; roleId: string | null },
    role: { key: 'user' } as { key: string } | null,
    subscription: { code: 'pro', planId: 'plan' } as { code: string; planId: string } | null,
    features: [
      { key: 'publish.live', value: true },
      { key: 'share.pin_link', value: true },
    ],
    overrides: [] as Array<{ feature: string; value: boolean; expiresAt: Date | null }>,
    identities: new Map<number, string>(),
    speakerRows: [] as Array<{ index: number; name: string }>,
    segmentRows: [] as Array<{
      id: string;
      seq: number;
      speaker: number | null;
      startMs: number;
      endMs: number;
      text: string;
    }>,
    translationRows: [] as Array<{ segmentId: string; lang: string; text: string }>,
    summaryRows: [] as Array<{
      liveText: string | null;
      liveLang: string | null;
      minutes: unknown;
    }>,
    replayRows: [] as Array<{ seq: number; payload: unknown }>,
    lifecycleRows: [] as Array<{ revision: number; action: 'paused' | 'resumed'; at: Date; afterSeq: number }>,
    viewerPayloads: [] as unknown[],
    failTable: undefined as unknown,
  };
  const conditions: Array<{ table: unknown; expression: unknown }> = [];
  const joins: unknown[] = [];
  const writes: string[] = [];
  const transactionConfigs: unknown[] = [];
  let inTransaction = false;
  const db = {
    select: vi.fn(() => {
      let table: unknown;
      let condition: unknown;
      const rows = () => {
        if (table === state.failTable) throw new Error('sensitive database parameters');
        if (table === schema.deviceRefreshTokens) {
          const rendered = render(condition);
          const accountStatusCondition =
            rendered.sql.includes('"account_status" =') && rendered.params.includes('active');
          return state.tokenActive &&
            !state.tokenRevoked &&
            state.tokenExpiresAt.getTime() > Date.now() &&
            (!accountStatusCondition || state.accountStatus === 'active')
            ? [{ userId: state.tokenOwner, refreshTokenId: 'refresh-id' }]
            : [];
        }
        if (table === schema.meetings) return state.meeting ? [state.meeting] : [];
        if (table === schema.meetingShares) return state.share ? [state.share] : [];
        if (table === schema.viewerGrants) return state.grant ? [state.grant] : [];
        if (table === schema.users) return state.user ? [state.user] : [];
        if (table === schema.roles) return state.role ? [state.role] : [];
        if (table === schema.subscriptions) return state.subscription ? [state.subscription] : [];
        if (table === schema.planFeatures) return state.features;
        if (table === schema.userFeatureOverrides) return state.overrides;
        if (table === schema.publisherEventIdentities)
          return Array.from(state.identities.values(), (digest) => ({ digest }));
        if (table === schema.segments) return state.segmentRows;
        if (table === schema.segmentTranslations) return state.translationRows;
        if (table === schema.summaries) return state.summaryRows;
        if (table === schema.speakers) return state.speakerRows;
        if (table === schema.viewerEvents) return state.replayRows;
        if (table === schema.shareLifecycleEvents) return state.lifecycleRows;
        throw new Error('unexpected table');
      };
      const query = {
        from: (value: unknown) => {
          table = value;
          return query;
        },
        innerJoin: (joined: unknown) => {
          joins.push(joined);
          return query;
        },
        where: (expression: unknown) => {
          condition = expression;
          conditions.push({ table, expression });
          return query;
        },
        for: () => query,
        orderBy: () => query,
        limit: async () => rows(),
        then: (resolve: (value: unknown[]) => unknown, reject: (error: unknown) => unknown) =>
          Promise.resolve().then(rows).then(resolve, reject),
      };
      return query;
    }),
    insert: vi.fn((table: unknown) => {
      if (!inTransaction) throw new Error('write outside transaction');
      writes.push('insert');
      return {
        values: (value: { seq?: number; digest?: string; payload?: unknown }) => {
          if (table === schema.publisherEventIdentities && value.seq !== undefined && value.digest !== undefined)
            state.identities.set(value.seq, value.digest);
          if (table === schema.viewerEvents) state.viewerPayloads.push(value.payload);
          return { onConflictDoNothing: async () => undefined, onConflictDoUpdate: async () => undefined };
        },
      };
    }),
    update: vi.fn(() => {
      if (!inTransaction) throw new Error('write outside transaction');
      writes.push('update');
      return { set: () => ({ where: async () => undefined }) };
    }),
    transaction: async <T>(run: (tx: unknown) => Promise<T>, config?: unknown): Promise<T> => {
      inTransaction = true;
      transactionConfigs.push(config);
      const start = writes.length;
      const identities = new Map(state.identities);
      try {
        return await run(db);
      } catch (error) {
        writes.splice(start);
        state.identities = identities;
        throw error;
      } finally {
        inTransaction = false;
      }
    },
  };
  return { db: db as unknown as ReturnType<typeof createDb>, state, conditions, joins, writes, transactionConfigs };
}

function render(expression: unknown) {
  const sql = expression as { toQuery: (config: unknown) => { sql: string; params: unknown[] } };
  return sql.toQuery({
    casing: { getColumnCasing: (column: { name: string }) => column.name },
    escapeName: (name: string) => `"${name}"`,
    escapeParam: (index: number) => `$${index + 1}`,
    escapeString: (value: string) => `'${value}'`,
  });
}

afterEach(() => vi.unstubAllEnvs());

describe('database publishing authorization', () => {
  it('reads viewer content and its committed watermark in one repeatable-read snapshot', async () => {
    const { db, state, transactionConfigs } = database();
    state.meeting.lastSeq = 7;
    state.segmentRows = [{ id: 'synthetic-7', seq: 7, speaker: 0, startMs: 1000, endMs: 2000, text: 'Synthetic' }];
    state.summaryRows = [
      {
        liveText: 'Synthetic live summary',
        liveLang: 'en',
        minutes: { title: 'Synthetic minutes', summary: 'Synthetic minutes summary' },
      },
    ];

    const snapshot = await createRealtimeDeps(db).getViewerSnapshot!(meetingId);

    expect(snapshot).toMatchObject({
      watermark: 7,
      segments: [{ id: 'synthetic-7', seq: 7 }],
      summary: {
        liveText: 'Synthetic live summary',
        liveLang: 'en',
        minutes: { title: 'Synthetic minutes', summary: 'Synthetic minutes summary' },
      },
    });
    expect(transactionConfigs).toEqual([{ isolationLevel: 'repeatable read', accessMode: 'read only' }]);
  });

  it('preserves sequence boundaries for replayed captions and lifecycle events', async () => {
    const { db, state } = database();
    state.replayRows = [{ seq: 5, payload: { type: 'segment', segment: { id: 'synthetic' } } }];
    state.lifecycleRows = [{ revision: 2, action: 'paused', at: new Date(123), afterSeq: 5 }];
    const deps = createRealtimeDeps(db);
    expect(await deps.getViewerReplay!(meetingId, 0)).toEqual([
      { seq: 5, event: { type: 'segment', seq: 5, segment: { id: 'synthetic' } } },
    ]);
    expect(await deps.getViewerLifecycle!(meetingId, 0)).toEqual([
      { revision: 2, action: 'paused', at: 123, afterSeq: 5 },
    ]);
  });

  it('only authorizes terminal status for an ended meeting when the grant, share and entitlements remain valid', async () => {
    const { db, state } = database();
    const deps = createRealtimeDeps(db);
    state.meeting.status = 'ended';
    expect(await deps.validateViewerGrant!('synthetic', meetingId)).toBe(false);
    expect(await deps.validateViewerEnd!('synthetic', meetingId)).toBe(true);
    state.grant.revokedAt = new Date();
    expect(await deps.validateViewerEnd!('synthetic', meetingId)).toBe(false);
    state.grant.revokedAt = null;
    state.grant.expiresAt = new Date(0);
    expect(await deps.validateViewerEnd!('synthetic', meetingId)).toBe(false);
    state.grant.expiresAt = new Date(Date.now() + 60_000);
    state.grant.meetingId = 'another-meeting';
    expect(await deps.validateViewerEnd!('synthetic', meetingId)).toBe(false);
    state.grant.meetingId = meetingId;
    state.share.version = 2;
    expect(await deps.validateViewerEnd!('synthetic', meetingId)).toBe(false);
    state.share.version = 1;
    state.share.enabled = false;
    expect(await deps.validateViewerEnd!('synthetic', meetingId)).toBe(false);
    state.share.enabled = true;
    state.share.expiresAt = new Date(0);
    expect(await deps.validateViewerEnd!('synthetic', meetingId)).toBe(false);
    state.share.expiresAt = null;
    state.features = [];
    expect(await deps.validateViewerEnd!('synthetic', meetingId)).toBe(false);
    state.failTable = schema.users;
    await expect(deps.validateViewerEnd!('synthetic', meetingId)).rejects.toThrow();
    state.failTable = undefined;
    state.meeting.status = 'live';
    expect(await deps.validateViewerEnd!('synthetic', meetingId)).toBe(false);
  });

  it('observes terminal state committed outside the publisher event path', async () => {
    const { db, state } = database();
    const deps = createRealtimeDeps(db);
    expect(await deps.isViewerMeetingEnded!(meetingId)).toBe(false);
    state.meeting.status = 'ended';
    expect(await deps.isViewerMeetingEnded!(meetingId)).toBe(true);
  });

  it('includes scoped speaker names in snapshots and records name changes for replay', async () => {
    const { db, state } = database();
    state.speakerRows = [{ index: 0, name: 'Synthetic speaker' }];
    const deps = createRealtimeDeps(db);
    expect(await deps.getViewerSnapshot!(meetingId)).toMatchObject({ speakers: { 0: 'Synthetic speaker' } });
    const session = await deps.openSession(principal, hello);
    await deps.handleEvents(session, [{ type: 'speaker.rename', seq: 1, speaker: 0, name: '' }]);
    expect(state.viewerPayloads).toEqual([{ type: 'speakers', names: { 0: '' } }]);
  });

  it('authenticates and rechecks the same active refresh-token session, device and user', async () => {
    const { db, state, conditions, joins } = database();
    const deps = createRealtimeDeps(db);
    expect(await deps.authenticate('synthetic')).toEqual(principal);
    const session = await deps.openSession(principal, hello);
    await deps.validateSession(session);
    const tokenConditions = conditions
      .filter((entry) => entry.table === schema.deviceRefreshTokens)
      .map((entry) => render(entry.expression));
    expect(tokenConditions).toHaveLength(3);
    expect(joins).toContain(schema.deviceTokens);
    expect(joins).toContain(schema.users);
    for (const condition of tokenConditions) {
      expect(condition.sql).toContain('"expires_at" >');
      expect(condition.sql).toContain('"consumed_at" is null');
      expect(condition.sql).toContain('"device_refresh_tokens"."revoked_at" is null');
      expect(condition.sql).toContain('"device_tokens"."revoked_at" is null');
      expect(condition.sql).toContain('"account_status" =');
      expect(condition.params).toContain('active');
    }
    expect(tokenConditions[0]!.sql).toContain('"token_hash" =');
    expect(tokenConditions[1]!.sql).toContain('"device_refresh_tokens"."id" =');
    expect(tokenConditions[1]!.params).toContain(principal.refreshTokenId);
    expect(tokenConditions[1]!.params).toContain(principal.userId);
    state.tokenActive = false;
    expect(await deps.authenticate('synthetic')).toBeNull();
    await expect(deps.validateSession(session)).rejects.toThrow();
    state.tokenActive = true;
    state.tokenOwner = 'another-user';
    await expect(deps.validateSession(session)).rejects.toThrow();
  });

  it.each(['expiry', 'revocation'])('closes an established socket after refresh-token %s', async (reason) => {
    const { db, state, writes } = database();
    const app = await buildServer({ deps: createRealtimeDeps(db), logger: false, validationIntervalMs: 5_000 });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address() as AddressInfo;
    const socket = new WebSocket(`ws://127.0.0.1:${port}/v1/publish`);
    try {
      await once(socket, 'open');
      const welcome = once(socket, 'message');
      socket.send(JSON.stringify(hello));
      expect(JSON.parse((await welcome)[0].toString())).toMatchObject({ type: 'welcome' });
      if (reason === 'expiry') state.tokenExpiresAt = new Date(Date.now() - 1);
      else state.tokenRevoked = true;
      const response = once(socket, 'message');
      const closed = once(socket, 'close');
      socket.send(JSON.stringify(final));
      expect(JSON.parse((await response)[0].toString())).toMatchObject({ type: 'error', fatal: true });
      expect((await closed)[0]).toBe(4400);
      expect(writes).toEqual([]);
    } finally {
      socket.terminate();
      await app.close();
    }
  });

  it.each(['revocation', 'account lock', 'account deletion'] as const)(
    'detects %s while the established protocol 1–2 socket is idle',
    async (reason) => {
      const { db, state } = database();
      const app = await buildServer({ deps: createRealtimeDeps(db), logger: false, validationIntervalMs: 20 });
      await app.listen({ port: 0, host: '127.0.0.1' });
      const { port } = app.server.address() as AddressInfo;
      const socket = new WebSocket(`ws://127.0.0.1:${port}/v1/publish`);
      try {
        await once(socket, 'open');
        const welcome = once(socket, 'message');
        socket.send(JSON.stringify(hello));
        await welcome;
        const closed = once(socket, 'close');
        if (reason === 'revocation') state.tokenRevoked = true;
        else state.accountStatus = reason === 'account lock' ? 'locked' : 'deleted';
        expect((await closed)[0]).toBe(4400);
      } finally {
        socket.terminate();
        await app.close();
      }
    },
  );

  it.each([
    ['owner', (s: ReturnType<typeof database>['state']) => (s.meeting.ownerId = 'someone-else')],
    ['ended meeting', (s: ReturnType<typeof database>['state']) => (s.meeting.status = 'ended')],
    ['disabled share', (s: ReturnType<typeof database>['state']) => (s.share.enabled = false)],
    ['paused share', (s: ReturnType<typeof database>['state']) => (s.share.status = 'paused')],
    ['expired share', (s: ReturnType<typeof database>['state']) => (s.share.expiresAt = new Date(Date.now() - 1))],
    ['revoked token', (s: ReturnType<typeof database>['state']) => (s.tokenActive = false)],
    ['publish.live', (s: ReturnType<typeof database>['state']) => (s.features[0]!.value = false)],
    ['share.pin_link', (s: ReturnType<typeof database>['state']) => (s.features[1]!.value = false)],
  ])('denies %s during admission, validation and before transactional writes', async (_label, deny) => {
    const { db, state, writes } = database();
    const deps = createRealtimeDeps(db);
    const session = await deps.openSession(principal, hello);
    deny(state);
    await expect(deps.openSession(principal, hello)).rejects.toThrow();
    await expect(deps.validateSession(session)).rejects.toThrow();
    await expect(deps.handleEvents(session, [final])).rejects.toThrow();
    expect(writes).toEqual([]);
    expect(session.ackedSeq).toBe(0);
  });

  it('checks status again under the transaction lock and never writes an ended meeting', async () => {
    const { db, state, writes } = database();
    const deps = createRealtimeDeps(db);
    const session = await deps.openSession(principal, hello);
    await deps.validateSession(session);
    state.meeting.status = 'ended';
    await expect(deps.handleEvents(session, [final])).rejects.toThrow();
    expect(writes).toEqual([]);
  });

  it('authorizes protocol 3 at connection but continues enforcing share pause and revision', async () => {
    const { db, state } = database();
    const deps = createRealtimeDeps(db);
    const session = await deps.openSession(principal, { ...hello, protocol: 3 });
    state.tokenRevoked = true;
    state.features = [];
    await expect(deps.validateSession(session)).resolves.toBeUndefined();
    await expect(deps.handleEvents(session, [final])).resolves.toBeUndefined();
    await expect(deps.openSession(principal, { ...hello, protocol: 3 })).rejects.toThrow();
    state.share.status = 'paused';
    await expect(deps.validateSession(session)).rejects.toThrow();
    await expect(deps.handleEvents(session, [{ ...final, seq: 2 }])).rejects.toThrow();
  });

  it.each(['locked', 'deleted'] as const)(
    'rejects new %s publisher sessions and continuously rechecks legacy sessions only',
    async (status) => {
      const { db, state } = database();
      const deps = createRealtimeDeps(db);
      const legacySession = await deps.openSession(principal, hello);
      const connectionOnlySession = await deps.openSession(principal, { ...hello, protocol: 3 });

      state.accountStatus = status;
      expect(await deps.authenticate('synthetic')).toBeNull();
      await expect(deps.openSession(principal, { ...hello, protocol: 3 })).rejects.toThrow();
      await expect(deps.validateSession(legacySession)).rejects.toThrow();
      await expect(deps.validateSession(connectionOnlySession)).resolves.toBeUndefined();
    },
  );

  it('validates interim and duplicate events in the transaction without writing them', async () => {
    const { db, state, writes } = database();
    const deps = createRealtimeDeps(db);
    const session = await deps.openSession(principal, hello);
    await deps.handleEvents(session, [final]);
    writes.length = 0;
    state.meeting.lastSeq = 1;
    await deps.handleEvents(session, [final, { type: 'segment.interim', speaker: 0, text: 'synthetic' }]);
    expect(writes).toEqual([]);
    state.tokenActive = false;
    await expect(deps.handleEvents(session, [final])).rejects.toThrow();
    await expect(
      deps.handleEvents(session, [{ type: 'segment.interim', speaker: 0, text: 'synthetic' }]),
    ).rejects.toThrow();
  });

  it('propagates database failures without writing or advancing the acknowledgement', async () => {
    const { db, state, writes } = database();
    const deps = createRealtimeDeps(db);
    const session = await deps.openSession(principal, hello);
    state.failTable = schema.meetingShares;
    await expect(deps.validateSession(session)).rejects.toThrow();
    await expect(deps.handleEvents(session, [final])).rejects.toThrow();
    expect(writes).toEqual([]);
    expect(session.ackedSeq).toBe(0);
  });

  it('commits writes before updating the in-memory sequence', async () => {
    const { db, writes } = database();
    const deps = createRealtimeDeps(db);
    const session = await deps.openSession(principal, hello);
    await deps.handleEvents(session, [final]);
    expect(writes).toEqual(['insert', 'insert', 'insert', 'update']);
    expect(session.ackedSeq).toBe(1);
  });

  it('rejects conflicting and unverifiable duplicate sequences without acknowledging them', async () => {
    const { db, state } = database();
    const deps = createRealtimeDeps(db);
    const first = await deps.openSession(principal, hello);
    const second = await deps.openSession(principal, hello);
    await deps.handleEvents(first, [final]);
    state.meeting.lastSeq = 1;

    await expect(
      deps.handleEvents(second, [
        { seq: 1, type: 'segment.final', segment: { end: 1, start: 0, text: 'synthetic', speaker: 0, id: 's1' } },
      ]),
    ).resolves.toBeUndefined();
    expect(second.ackedSeq).toBe(1);
    const third = await deps.openSession(principal, hello);
    await expect(
      deps.handleEvents(third, [{ ...final, segment: { ...final.segment, text: 'different' } }]),
    ).rejects.toThrow();
    state.identities.clear();
    await expect(deps.handleEvents(third, [final])).rejects.toThrow();
  });

  it('rolls back in-flight work when the socket is denied before commit', async () => {
    const { db, writes } = database();
    const deps = createRealtimeDeps(db);
    const session = await deps.openSession(principal, hello);
    let checks = 0;
    await expect(deps.handleEvents(session, [final], () => ++checks > 1)).rejects.toThrow();
    expect(writes).toEqual([]);
    expect(session.ackedSeq).toBe(0);
  });

  it('matches effective admin bypass and fails closed on inconsistent role projections', async () => {
    const { db, state } = database();
    const deps = createRealtimeDeps(db);
    state.features.forEach((feature) => (feature.value = false));
    state.overrides.push({ feature: 'publish.live', value: false, expiresAt: null });
    state.role = { key: 'admin' };
    await expect(deps.openSession(principal, hello)).resolves.toBeDefined();
    state.user.role = 'admin';
    state.role = { key: 'user' };
    await expect(deps.openSession(principal, hello)).rejects.toThrow();
  });

  it('requires an assigned role when role_id reads are enabled and rejects a missing role', async () => {
    vi.stubEnv('AUTH_ROLE_ID_READ_ENABLED', 'true');
    const { db, state, conditions } = database();
    const deps = createRealtimeDeps(db);
    state.user.roleId = null;
    await expect(deps.openSession(principal, hello)).rejects.toThrow();
    state.user.roleId = 'role-id';
    state.role = null;
    await expect(deps.openSession(principal, hello)).rejects.toThrow();
    const roleCondition = conditions.find((entry) => entry.table === schema.roles);
    expect(render(roleCondition!.expression).sql).toContain('"roles"."id" =');
  });

  it('rejects a non-admin with a plan named admin and ignores expired feature overrides', async () => {
    const { db, state } = database();
    const deps = createRealtimeDeps(db);
    state.subscription!.code = 'admin';
    await expect(deps.openSession(principal, hello)).rejects.toThrow();
    state.subscription!.code = 'pro';
    state.features[0]!.value = false;
    state.overrides.push({ feature: 'publish.live', value: true, expiresAt: new Date(Date.now() - 1) });
    await expect(deps.openSession(principal, hello)).rejects.toThrow();
  });

  it('rolls back a batch that contains an event after meeting.end', async () => {
    const { db, writes } = database();
    const deps = createRealtimeDeps(db);
    const session = await deps.openSession(principal, hello);
    await expect(
      deps.handleEvents(session, [
        { type: 'meeting.end', seq: 1, endedAt: Date.now() },
        { ...final, seq: 2 },
      ]),
    ).rejects.toThrow();
    expect(writes).toEqual([]);
    expect(session.ackedSeq).toBe(0);
  });
});
