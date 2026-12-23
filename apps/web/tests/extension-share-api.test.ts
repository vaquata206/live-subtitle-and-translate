import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveEntitlements, type Entitlements } from '@lst/entitlements';
import { schema } from '@lst/db';
import { ExtensionShareStopSchema } from '@lst/protocol/auth';

const mocks = vi.hoisted(() => ({
  getExtensionSession: vi.fn(),
  resolveEffectiveUserEntitlements: vi.fn(),
  transaction: vi.fn(),
  select: vi.fn(),
}));

vi.mock('../src/lib/auth/server', () => ({
  getServerDb: () => ({ transaction: mocks.transaction, select: mocks.select }),
  getCurrentUser: async () => ({ id: 'user-id' }),
}));
vi.mock('../src/lib/auth/extension-session', () => ({
  getExtensionSession: mocks.getExtensionSession,
}));
vi.mock('../src/lib/auth/entitlements', () => ({
  resolveEffectiveUserEntitlements: mocks.resolveEffectiveUserEntitlements,
}));

import { NextRequest } from 'next/server';
import { GET, POST } from '../src/app/api/extension/share/route';
import { POST as pauseShare } from '../src/app/api/extension/share/pause/route';
import { POST as resumeShare } from '../src/app/api/extension/share/resume/route';
import { PUT } from '../src/app/api/meetings/[id]/share/route';
import { withExtensionAuth } from '../src/lib/auth/api-middleware';
import { hashSharePin } from '../src/lib/shares/pin';

function request(extra: Record<string, unknown> = {}) {
  return new NextRequest('http://localhost:3000/api/extension/share', {
    method: 'POST',
    headers: { authorization: `Bearer ${'T'.repeat(43)}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      clientMeetingId: 'local-123',
      title: 'Synthetic meeting',
      sourceLanguage: 'vi',
      startedAt: 1730000000000,
      ...extra,
    }),
  });
}

function controlRequest(action: 'pause' | 'resume', revision = 1) {
  return new NextRequest(`http://localhost/api/extension/share/${action}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${'T'.repeat(43)}`, 'content-type': 'application/json' },
    body: JSON.stringify({ action, clientMeetingId: 'local-123', revision }),
  });
}

describe('extension share authorization', () => {
  beforeEach(() => {
    mocks.getExtensionSession.mockReset().mockResolvedValue({
      userId: 'user-id',
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    });
    mocks.resolveEffectiveUserEntitlements.mockReset().mockResolvedValue(
      resolveEntitlements({
        code: 'test',
        features: { 'publish.live': true, 'share.pin_link': true, 'meetings.live_concurrent': 2 },
      }),
    );
    mocks.transaction.mockReset();
    mocks.select.mockReset();
  });

  it('rejects a signed-out or revoked session before creating a meeting', async () => {
    mocks.getExtensionSession.mockResolvedValueOnce(null);
    expect((await POST(request())).status).toBe(401);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it.each([
    [{ 'share.pin_link': true }, 'publish.live'],
    [{ 'publish.live': true }, 'share.pin_link'],
  ])('denies sharing if either feature is missing', async (features, feature) => {
    mocks.resolveEffectiveUserEntitlements.mockResolvedValue(resolveEntitlements({ code: 'test', features }));
    const response = await POST(request());
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'forbidden', feature });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it('can guard another feature and passes resolved entitlements only when allowed', async () => {
    const handler = vi.fn(async (_entitlements: Entitlements) => new Response(null, { status: 204 }));
    const route = withExtensionAuth({ features: ['export.docx'] }, (_, { entitlements }) => handler(entitlements));
    const input = () =>
      new Request('http://localhost/api/test', { headers: { authorization: `Bearer ${'T'.repeat(43)}` } });
    const denied = await route(input());
    expect(denied.status).toBe(403);
    expect(await denied.json()).toEqual({ error: 'forbidden', feature: 'export.docx' });
    expect(handler).not.toHaveBeenCalled();

    const entitlements = resolveEntitlements({ code: 'test', features: { 'export.docx': true } });
    mocks.resolveEffectiveUserEntitlements.mockResolvedValueOnce(entitlements);
    expect((await route(input())).status).toBe(204);
    expect(handler).toHaveBeenCalledExactlyOnceWith(entitlements);
  });

  it('enforces live meeting quota inside the create transaction after the feature guard', async () => {
    const rows = [[{ id: 'user-id' }], [], [{ value: 2 }]];
    const queryFor = (values: unknown[]) => {
      const query = {
        from: () => query,
        where: () => query,
        for: () => query,
        limit: async () => values,
        then: (resolve: (value: unknown[]) => unknown) => Promise.resolve(resolve(values)),
      };
      return query;
    };
    const insert = vi.fn();
    const tx = { select: () => queryFor(rows.shift() ?? []), insert };
    mocks.transaction.mockImplementation(async (fn: (value: typeof tx) => Promise<unknown>) => fn(tx));
    const response = await POST(request());
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'forbidden', feature: 'meetings.live_concurrent' });
    expect(insert).not.toHaveBeenCalled();
  });

  it('checks entitlements before validating creation and resume input', async () => {
    mocks.resolveEffectiveUserEntitlements.mockResolvedValue(resolveEntitlements({ code: 'test', features: {} }));
    expect((await POST(request({ clientMeetingId: '' }))).status).toBe(403);
    const invalidResume = () =>
      new NextRequest('http://localhost/api/extension/share/resume', {
        method: 'POST',
        headers: { authorization: `Bearer ${'T'.repeat(43)}`, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'resume', clientMeetingId: 'local-123' }),
      });
    expect((await resumeShare(invalidResume())).status).toBe(403);
    mocks.resolveEffectiveUserEntitlements.mockResolvedValue(
      resolveEntitlements({ code: 'test', features: { 'publish.live': true, 'share.pin_link': true } }),
    );
    expect((await POST(request({ clientMeetingId: '' }))).status).toBe(400);
    expect((await resumeShare(invalidResume())).status).toBe(400);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it('validates and transforms a body without resolving entitlements', async () => {
    const bodySchema = ExtensionShareStopSchema.transform((body) => body.clientMeetingId.toUpperCase());
    const handler = vi.fn(async (_body: string) => new Response(null, { status: 204 }));
    const route = withExtensionAuth({ body: bodySchema }, (_, { body }) => handler(body));
    const input = (body: string) =>
      new Request('http://localhost/api/test', {
        method: 'POST',
        headers: { authorization: `Bearer ${'T'.repeat(43)}` },
        body,
      });
    expect((await route(input('{'))).status).toBe(400);
    expect((await route(input(JSON.stringify({ clientMeetingId: 'local-123' })))).status).toBe(204);
    expect(handler).toHaveBeenCalledExactlyOnceWith('LOCAL-123');
    expect(mocks.resolveEffectiveUserEntitlements).not.toHaveBeenCalled();
  });

  it('authenticates before entitlement and body checks', async () => {
    mocks.getExtensionSession.mockResolvedValueOnce(null);
    const response = await POST(request({ clientMeetingId: '' }));
    expect(response.status).toBe(401);
    expect(mocks.resolveEffectiveUserEntitlements).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it('does not parse malformed JSON when a required feature is denied', async () => {
    mocks.resolveEffectiveUserEntitlements.mockResolvedValue(resolveEntitlements({ code: 'test', features: {} }));
    const invalid = new NextRequest('http://localhost/api/extension/share', {
      method: 'POST',
      headers: { authorization: `Bearer ${'T'.repeat(43)}` },
      body: '{',
    });
    expect((await POST(invalid)).status).toBe(403);
    expect(invalid.bodyUsed).toBe(false);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it.each([
    ['pause', 'resume', pauseShare],
    ['resume', 'pause', resumeShare],
  ] as const)('rejects the wrong action on the %s endpoint', async (endpoint, action, handler) => {
    const input = new NextRequest(`http://localhost/api/extension/share/${endpoint}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${'T'.repeat(43)}` },
      body: JSON.stringify({ action, clientMeetingId: 'local-123', revision: 1 }),
    });
    expect((await handler(input)).status).toBe(400);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it.each([
    ['create', () => POST(request())],
    ['resume', () => resumeShare(controlRequest('resume'))],
  ] as const)('rejects %s if effective entitlements cannot be resolved', async (_action, execute) => {
    mocks.resolveEffectiveUserEntitlements.mockResolvedValueOnce(null);
    const response = await execute();
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'unauthorized' });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it('creates a PIN-protected meeting without issuing another token after both permissions pass', async () => {
    mocks.resolveEffectiveUserEntitlements.mockResolvedValue(
      resolveEntitlements({
        code: 'test',
        features: { 'publish.live': true, 'share.pin_link': true, 'meetings.live_concurrent': 2 },
      }),
    );
    const rows = [[{ id: 'user-id' }], [], [{ value: 0 }], []];
    const inserts: Array<{ table: unknown; values: Record<string, unknown> }> = [];
    const meetingId = '00000000-0000-4000-8000-000000000001';
    const tx = {
      select: () => {
        const row = rows.shift() ?? [];
        const builder = {
          from: () => builder,
          where: () => builder,
          for: () => builder,
          limit: () => Promise.resolve(row),
          then: (resolve: (value: unknown[]) => unknown) => Promise.resolve(resolve(row)),
        };
        return builder;
      },
      insert: (table: unknown) => ({
        values: (values: Record<string, unknown>) => {
          inserts.push({ table, values });
          if (table === schema.meetings) return { returning: async () => [{ id: meetingId, status: 'live' }] };
          if (table === schema.meetingShares)
            return {
              returning: async () => [{ slug: values.slug, pinHash: values.pinHash, enabled: true }],
            };
          return Promise.resolve();
        },
      }),
    };
    mocks.transaction.mockImplementation(async (fn: (value: typeof tx) => Promise<unknown>) => fn(tx));
    const response = await POST(request());
    const result = await response.json();
    expect(response.status).toBe(200);
    expect(result.meetingId).toBe(meetingId);
    expect(inserts.map((entry) => entry.table)).toEqual([schema.meetings, schema.meetingShares]);
    expect(inserts[1].values.pinHash).not.toBe('123456');
    expect(inserts[1].values.pinPlain).toMatch(/^\d{6}$/);
    expect(result.pin).toBe(inserts[1].values.pinPlain);
    expect(result.token).toBeUndefined();
    expect(Object.keys(result).sort()).toEqual(['meetingId', 'pin', 'slug']);
    expect(inserts[1].values.allowTranscriptAfter).toBe(false);
  });

  it('reuses the existing share on retry without creating another meeting', async () => {
    mocks.resolveEffectiveUserEntitlements.mockResolvedValue(
      resolveEntitlements({
        code: 'test',
        features: { 'publish.live': true, 'share.pin_link': true, 'meetings.live_concurrent': 2 },
      }),
    );
    const meetingId = '00000000-0000-4000-8000-000000000001';
    const pinHash = await hashSharePin('123456');
    const rows = [
      [{ id: 'user-id' }],
      [{ id: meetingId, status: 'live' }],
      [{ slug: 'abcdefghijklmnop', pinHash, pinPlain: '123456', enabled: true }],
    ];
    const inserted: unknown[] = [];
    const tx = {
      select: () => {
        const row = rows.shift() ?? [];
        const query = {
          from: () => query,
          where: () => query,
          for: () => query,
          limit: () => Promise.resolve(row),
        };
        return query;
      },
      insert: (table: unknown) => ({
        values: async () => {
          inserted.push(table);
        },
      }),
      update: () => ({
        set: () => ({
          where: async () => undefined,
        }),
      }),
    };
    mocks.transaction.mockImplementation(async (fn: (value: typeof tx) => Promise<unknown>) => fn(tx));
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ meetingId, slug: 'abcdefghijklmnop' });
    expect(inserted).toEqual([]);
  });

  it('rejects removed recovery input at both endpoints before accessing shares', async () => {
    const meetingId = '00000000-0000-4000-8000-000000000001';
    const extensionResponse = await POST(request({ legacyPin: '123456' }));
    const webResponse = await PUT(
      new NextRequest(`http://localhost/api/meetings/${meetingId}/share`, {
        method: 'PUT',
        body: JSON.stringify({ legacyPin: '123456' }),
      }),
      { params: Promise.resolve({ id: meetingId }) },
    );
    for (const response of [extensionResponse, webResponse]) {
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: 'invalid_input' });
    }
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.select).not.toHaveBeenCalled();
  });

  it.each([
    ['hash-only', 'live', true, null, null, 'share_conflict'],
    ['revoked', 'live', false, '123456', null, 'share_conflict'],
    ['expired', 'live', true, '123456', new Date(1), 'share_conflict'],
    ['ended', 'ended', true, '123456', null, 'meeting_ended'],
    ['inconsistent stored PIN', 'live', true, '654321', null, 'share_conflict'],
  ])(
    'does not rotate or revive a %s share from either endpoint',
    async (_label, status, enabled, pinPlain, expiresAt, error) => {
      const meetingId = '00000000-0000-4000-8000-000000000001';
      const pinHash = await hashSharePin('123456');
      const write = vi.fn();
      const makeQuery = (rows: unknown[]) => {
        const query = { from: () => query, where: () => query, for: () => query, limit: async () => rows };
        return query;
      };
      for (const endpoint of ['extension', 'web']) {
        const rows = [
          [{ id: 'user-id' }],
          [{ id: meetingId, status }],
          [{ slug: 'abcdefghijklmnop', pinHash, pinPlain, enabled, expiresAt }],
        ];
        const tx = { select: () => makeQuery(rows.shift() ?? []), insert: write, update: write };
        mocks.transaction.mockImplementation(async (fn: (value: typeof tx) => Promise<unknown>) => fn(tx));
        mocks.select.mockReturnValue(makeQuery([{ id: meetingId, ownerId: 'user-id' }]));
        const response =
          endpoint === 'extension'
            ? await POST(request())
            : await PUT(
                new NextRequest(`http://localhost/api/meetings/${meetingId}/share`, {
                  method: 'PUT',
                  body: JSON.stringify({}),
                }),
                { params: Promise.resolve({ id: meetingId }) },
              );
        expect(response.status).toBe(409);
        expect(await response.json()).toEqual({ error });
      }
      expect(write).not.toHaveBeenCalled();
    },
  );

  it('returns the canonical share through the web endpoint without changing options', async () => {
    const meetingId = '00000000-0000-4000-8000-000000000001';
    const pinHash = await hashSharePin('012345');
    const rows = [
      [{ id: 'user-id' }],
      [{ status: 'live' }],
      [
        {
          slug: 'abcdefghijklmnop',
          pinHash,
          pinPlain: '012345',
          enabled: true,
          expiresAt: null,
        },
      ],
    ];
    const queryFor = (value: unknown[]) => {
      const query = { from: () => query, where: () => query, for: () => query, limit: async () => value };
      return query;
    };
    const write = vi.fn();
    const tx = { select: () => queryFor(rows.shift() ?? []), insert: write, update: write };
    mocks.select.mockReturnValue(queryFor([{ id: meetingId, ownerId: 'user-id' }]));
    mocks.transaction.mockImplementation(async (fn: (value: typeof tx) => Promise<unknown>) => fn(tx));
    const response = await PUT(
      new NextRequest(`http://localhost/api/meetings/${meetingId}/share`, {
        method: 'PUT',
        body: JSON.stringify({ allowDownload: true }),
      }),
      { params: Promise.resolve({ id: meetingId }) },
    );
    expect(await response.json()).toEqual({ meetingId, slug: 'abcdefghijklmnop', pin: '012345' });
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(write).not.toHaveBeenCalled();
  });

  it('reports database failure without logging bound values', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.transaction.mockRejectedValueOnce(new Error('synthetic-sensitive-bound-value'));
    try {
      const response = await POST(request());
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: 'request_failed' });
      expect(log).toHaveBeenCalledExactlyOnceWith('Extension share request failed');
    } finally {
      log.mockRestore();
    }
  });

  it('pauses and resumes the same owner meeting with revisioned idempotency', async () => {
    const meetingId = '00000000-0000-4000-8000-000000000001';
    const makeQuery = (rows: unknown[]) => {
      const query = { from: () => query, where: () => query, for: () => query, limit: async () => rows };
      return query;
    };
    const update = vi.fn(() => ({ set: () => ({ where: async () => undefined }) }));
    const insertValues = vi.fn(async () => undefined);
    const insert = vi.fn(() => ({ values: insertValues }));
    let share = { status: 'active', revision: 1, enabled: true, expiresAt: null };
    const tx = {
      select: vi.fn(() => {
        const next = share
          ? tx.select.mock.calls.length === 1
            ? [{ id: meetingId, status: 'live', lastSeq: 7 }]
            : [share]
          : [];
        return makeQuery(next);
      }),
      update,
      insert,
    };
    mocks.transaction.mockImplementation(async (fn: (value: typeof tx) => Promise<unknown>) => fn(tx));

    const pauseResponse = await pauseShare(
      new NextRequest('http://localhost/api/extension/share/pause', {
        method: 'POST',
        headers: { authorization: `Bearer ${'T'.repeat(43)}`, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'pause', clientMeetingId: 'local-123', revision: 1 }),
      }),
    );
    expect(pauseResponse.status).toBe(200);
    expect(await pauseResponse.json()).toEqual({ status: 'paused', revision: 2 });
    expect(update).toHaveBeenCalled();
    expect(insertValues).toHaveBeenCalledWith({ meetingId, revision: 2, action: 'paused', afterSeq: 7 });

    share = { status: 'paused', revision: 2, enabled: true, expiresAt: null };
    tx.select.mockClear();
    const staleResponse = await pauseShare(
      new NextRequest('http://localhost/api/extension/share/pause', {
        method: 'POST',
        headers: { authorization: `Bearer ${'T'.repeat(43)}`, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'pause', clientMeetingId: 'local-123', revision: 1 }),
      }),
    );
    expect(staleResponse.status).toBe(409);
    expect(await staleResponse.json()).toEqual({ error: 'stale_revision', revision: 2 });

    const resumeTx = {
      select: vi
        .fn()
        .mockImplementationOnce(() => makeQuery([{ id: meetingId, status: 'live', lastSeq: 7 }]))
        .mockImplementationOnce(() => makeQuery([{ status: 'paused', revision: 2, enabled: true, expiresAt: null }])),
      update,
      insert,
    };
    mocks.transaction.mockImplementation(async (fn: (value: typeof resumeTx) => Promise<unknown>) => fn(resumeTx));
    const resumeResponse = await resumeShare(
      new NextRequest('http://localhost/api/extension/share/resume', {
        method: 'POST',
        headers: { authorization: `Bearer ${'T'.repeat(43)}`, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'resume', clientMeetingId: 'local-123', revision: 2 }),
      }),
    );
    expect(resumeResponse.status).toBe(200);
    expect(await resumeResponse.json()).toEqual({ status: 'active', revision: 3 });
    expect(insertValues).toHaveBeenCalledWith({ meetingId, revision: 3, action: 'resumed', afterSeq: 7 });
  });

  it.each([
    ['pause', pauseShare],
    ['resume', resumeShare],
  ] as const)('rejects a %s request without a revision before modifying a share', async (action, handler) => {
    const response = await handler(
      new NextRequest(`http://localhost/api/extension/share/${action}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${'T'.repeat(43)}`, 'content-type': 'application/json' },
        body: JSON.stringify({ action, clientMeetingId: 'local-123' }),
      }),
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'invalid_input' });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it.each([
    ['pause', pauseShare, 'active', 3, 1],
    ['resume', resumeShare, 'paused', 4, 2],
  ] as const)(
    'does not let a stale %s request reverse a newer transition',
    async (action, handler, status, currentRevision, staleRevision) => {
      const makeQuery = (rows: unknown[]) => {
        const query = { from: () => query, where: () => query, for: () => query, limit: async () => rows };
        return query;
      };
      const update = vi.fn();
      const tx = {
        select: vi
          .fn()
          .mockImplementationOnce(() => makeQuery([{ id: '00000000-0000-4000-8000-000000000001', status: 'live' }]))
          .mockImplementationOnce(() =>
            makeQuery([{ status, revision: currentRevision, enabled: true, expiresAt: null }]),
          ),
        update,
      };
      mocks.transaction.mockImplementation(async (fn: (value: typeof tx) => Promise<unknown>) => fn(tx));
      const response = await handler(
        new NextRequest(`http://localhost/api/extension/share/${action}`, {
          method: 'POST',
          headers: { authorization: `Bearer ${'T'.repeat(43)}`, 'content-type': 'application/json' },
          body: JSON.stringify({ action, clientMeetingId: 'local-123', revision: staleRevision }),
        }),
      );
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: 'stale_revision', revision: currentRevision });
      expect(update).not.toHaveBeenCalled();
    },
  );

  it.each(['live', 'ended'] as const)(
    'returns independent share and meeting status for a %s meeting',
    async (status) => {
      const meetingId = '00000000-0000-4000-8000-000000000001';
      const makeQuery = (rows: unknown[]) => {
        const query = { from: () => query, leftJoin: () => query, where: () => query, limit: async () => rows };
        return query;
      };
      mocks.select.mockReturnValueOnce(
        makeQuery([
          {
            meetingId,
            meetingStatus: status,
            share: {
              slug: 'abcdefghijklmnop',
              pinPlain: '012345',
              enabled: true,
              status: 'active',
              revision: 7,
              expiresAt: null,
            },
          },
        ]),
      );
      const response = await GET(
        new NextRequest('http://localhost/api/extension/share?clientMeetingId=local-123', {
          headers: { authorization: `Bearer ${'T'.repeat(43)}` },
        }),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        meetingId,
        slug: 'abcdefghijklmnop',
        pin: '012345',
        status: 'active',
        meetingStatus: status,
        revision: 7,
      });
      expect(response.headers.get('cache-control')).toBe('no-store');
    },
  );

  it('validates status queries with the shared meeting identifier schema', async () => {
    for (const query of ['', '?clientMeetingId=', `?clientMeetingId=${'a'.repeat(129)}`]) {
      const response = await GET(
        new NextRequest(`http://localhost/api/extension/share${query}`, {
          headers: { authorization: `Bearer ${'T'.repeat(43)}` },
        }),
      );
      expect(response.status).toBe(400);
    }
    expect(mocks.select).not.toHaveBeenCalled();
  });

  it.each([
    ['pause', pauseShare],
    ['resume', resumeShare],
  ] as const)('rejects unauthenticated %s before touching share state', async (action, handler) => {
    mocks.getExtensionSession.mockResolvedValueOnce(null);
    expect((await handler(controlRequest(action))).status).toBe(401);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it.each([
    [{ 'share.pin_link': true }, 'publish.live'],
    [{ 'publish.live': true }, 'share.pin_link'],
  ])('denies resume when %s lacks a required entitlement', async (features, feature) => {
    mocks.resolveEffectiveUserEntitlements.mockResolvedValue(resolveEntitlements({ code: 'test', features }));
    const response = await resumeShare(controlRequest('resume'));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'forbidden', feature });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it('allows the owner to pause without resolving entitlements', async () => {
    const queryFor = (rows: unknown[]) => {
      const query = { from: () => query, where: () => query, for: () => query, limit: async () => rows };
      return query;
    };
    const update = vi.fn(() => ({ set: () => ({ where: async () => undefined }) }));
    const tx = {
      select: vi
        .fn()
        .mockReturnValueOnce(queryFor([{ id: 'meeting-id', status: 'live', lastSeq: 0 }]))
        .mockReturnValueOnce(queryFor([{ status: 'active', revision: 1, enabled: true, expiresAt: null }])),
      update,
      insert: () => ({ values: async () => undefined }),
    };
    mocks.transaction.mockImplementation(async (fn: (value: typeof tx) => Promise<unknown>) => fn(tx));
    const response = await pauseShare(controlRequest('pause'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'paused', revision: 2 });
    expect(mocks.resolveEffectiveUserEntitlements).not.toHaveBeenCalled();
  });

  it('reports lifecycle insertion errors instead of claiming the transition succeeded', async () => {
    const queryFor = (rows: unknown[]) => {
      const query = { from: () => query, where: () => query, for: () => query, limit: async () => rows };
      return query;
    };
    const tx = {
      select: vi
        .fn()
        .mockReturnValueOnce(queryFor([{ id: 'meeting-id', status: 'live', lastSeq: 0 }]))
        .mockReturnValueOnce(queryFor([{ status: 'active', revision: 1, enabled: true, expiresAt: null }])),
      update: () => ({ set: () => ({ where: async () => undefined }) }),
      insert: () => ({
        values: async () => {
          throw new Error('private database details');
        },
      }),
    };
    mocks.transaction.mockImplementation(async (fn: (value: typeof tx) => Promise<unknown>) => fn(tx));
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const response = await pauseShare(controlRequest('pause'));
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: 'request_failed' });
      expect(log).toHaveBeenCalledExactlyOnceWith('Extension share pause request failed');
    } finally {
      log.mockRestore();
    }
  });

  it.each([
    ['pause', pauseShare, 'paused'],
    ['resume', resumeShare, 'active'],
  ] as const)('treats a repeated %s at the current revision as a no-op', async (action, handler, status) => {
    const queryFor = (rows: unknown[]) => {
      const query = { from: () => query, where: () => query, for: () => query, limit: async () => rows };
      return query;
    };
    const update = vi.fn();
    const tx = {
      select: vi
        .fn()
        .mockReturnValueOnce(queryFor([{ id: 'meeting-id', status: 'live' }]))
        .mockReturnValueOnce(queryFor([{ status, revision: 2, enabled: true, expiresAt: null }])),
      update,
    };
    mocks.transaction.mockImplementation(async (fn: (value: typeof tx) => Promise<unknown>) => fn(tx));
    const response = await handler(controlRequest(action, 2));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status, revision: 2 });
    expect(update).not.toHaveBeenCalled();
  });

  it.each([
    ['create', () => POST(request())],
    ['resume', () => resumeShare(controlRequest('resume'))],
  ] as const)('reports %s entitlement lookup failures without logging database payloads', async (_action, execute) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.resolveEffectiveUserEntitlements.mockRejectedValueOnce(new Error('synthetic-sensitive-bound-value'));
    try {
      const response = await execute();
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: 'request_failed' });
      expect(log).toHaveBeenCalledExactlyOnceWith('Extension entitlement check failed');
      expect(mocks.transaction).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });

  it.each([
    ['pause', pauseShare],
    ['resume', resumeShare],
  ] as const)('reports a %s transaction failure without claiming success', async (action, handler) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.transaction.mockRejectedValueOnce(new Error('synthetic-sensitive-bound-value'));
    try {
      const response = await handler(controlRequest(action));
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: 'request_failed' });
      expect(log).toHaveBeenCalledExactlyOnceWith(`Extension share ${action} request failed`);
    } finally {
      log.mockRestore();
    }
  });

  it('reports status lookup failures without logging database payloads', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.select.mockImplementationOnce(() => {
      throw new Error('synthetic-sensitive-bound-value');
    });
    try {
      const response = await GET(
        new NextRequest('http://localhost/api/extension/share?clientMeetingId=local-123', {
          headers: { authorization: `Bearer ${'T'.repeat(43)}` },
        }),
      );
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: 'request_failed' });
      expect(log).toHaveBeenCalledExactlyOnceWith('Extension share status request failed');
    } finally {
      log.mockRestore();
    }
  });

  it('denies resume missing an entitlement and rejects cross-owner pause', async () => {
    mocks.resolveEffectiveUserEntitlements.mockResolvedValueOnce(
      resolveEntitlements({ code: 'test', features: { 'publish.live': true, 'share.pin_link': false } }),
    );
    const resumeResponse = await resumeShare(
      new NextRequest('http://localhost/api/extension/share/resume', {
        method: 'POST',
        headers: { authorization: `Bearer ${'T'.repeat(43)}`, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'resume', clientMeetingId: 'local-123', revision: 1 }),
      }),
    );
    expect(resumeResponse.status).toBe(403);
    expect(await resumeResponse.json()).toEqual({ error: 'forbidden', feature: 'share.pin_link' });

    const makeQuery = (rows: unknown[]) => {
      const query = { from: () => query, where: () => query, for: () => query, limit: async () => rows };
      return query;
    };
    mocks.transaction.mockImplementation(async (fn: (value: unknown) => Promise<unknown>) =>
      fn({ select: () => makeQuery([]), update: vi.fn() }),
    );
    const pauseResponse = await pauseShare(
      new NextRequest('http://localhost/api/extension/share/pause', {
        method: 'POST',
        headers: { authorization: `Bearer ${'T'.repeat(43)}`, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'pause', clientMeetingId: 'someone-elses-meeting', revision: 1 }),
      }),
    );
    expect(pauseResponse.status).toBe(409);
    expect(await pauseResponse.json()).toEqual({ error: 'meeting_not_live' });
  });
});
