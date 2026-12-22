import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveEntitlements } from '@lst/entitlements';
import { schema } from '@lst/db';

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
import { POST } from '../src/app/api/extension/share/route';
import { PUT } from '../src/app/api/meetings/[id]/share/route';
import { hashSharePin } from '../src/lib/shares/pin';

function request() {
  return new NextRequest('http://localhost:3000/api/extension/share', {
    method: 'POST',
    headers: { authorization: `Bearer ${'T'.repeat(43)}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      clientMeetingId: 'local-123',
      title: 'Synthetic meeting',
      sourceLanguage: 'vi',
      startedAt: 1730000000000,
    }),
  });
}

function legacyRequest(pin: string) {
  return new NextRequest('http://localhost:3000/api/extension/share', {
    method: 'POST',
    headers: { authorization: `Bearer ${'T'.repeat(43)}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      clientMeetingId: 'local-123',
      title: 'Synthetic meeting',
      sourceLanguage: 'vi',
      startedAt: 1730000000000,
      legacyPin: pin,
    }),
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

  it('restores a legacy PIN only after verifying the existing hash', async () => {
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
      [{ slug: 'abcdefghijklmnop', pinHash, pinPlain: null, enabled: true }],
    ];
    const updates: Record<string, unknown>[] = [];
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
      insert: () => ({ values: async () => undefined }),
      update: () => ({
        set: (value: Record<string, unknown>) => {
          updates.push(value);
          return { where: async () => undefined };
        },
      }),
    };
    mocks.transaction.mockImplementation(async (fn: (value: typeof tx) => Promise<unknown>) => fn(tx));

    expect((await POST(legacyRequest('123456'))).status).toBe(200);
    expect(updates).toEqual([{ pinPlain: '123456' }]);

    const wrongRows = [
      [{ id: 'user-id' }],
      [{ id: meetingId, status: 'live' }],
      [{ slug: 'abcdefghijklmnop', pinHash, pinPlain: null, enabled: true }],
    ];
    tx.select = () => {
      const row = wrongRows.shift() ?? [];
      const query = {
        from: () => query,
        where: () => query,
        for: () => query,
        limit: () => Promise.resolve(row),
      };
      return query;
    };
    expect((await POST(legacyRequest('654321'))).status).toBe(409);
  });

  it.each([
    ['missing recovery', 'live', true, null, null, undefined, 'legacy_pin_required'],
    ['wrong recovery', 'live', true, null, null, '654321', 'invalid_pin'],
    ['wrong recovery after restoration', 'live', true, '123456', null, '654321', 'invalid_pin'],
    ['revoked', 'live', false, '123456', null, undefined, 'share_conflict'],
    ['expired', 'live', true, '123456', new Date(1), undefined, 'share_conflict'],
    ['ended', 'ended', true, '123456', null, undefined, 'meeting_ended'],
    ['inconsistent stored PIN', 'live', true, '654321', null, undefined, 'share_conflict'],
  ])(
    'does not rotate or revive a %s share from either endpoint',
    async (_label, status, enabled, pinPlain, expiresAt, legacyPin, error) => {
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
            ? await POST(legacyPin ? legacyRequest(legacyPin) : request())
            : await PUT(
                new NextRequest(`http://localhost/api/meetings/${meetingId}/share`, {
                  method: 'PUT',
                  body: JSON.stringify(legacyPin ? { legacyPin } : {}),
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
});
