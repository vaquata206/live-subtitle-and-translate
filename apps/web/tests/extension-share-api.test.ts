import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveEntitlements } from '@lst/entitlements';
import { schema } from '@lst/db';

const mocks = vi.hoisted(() => ({
  getExtensionSession: vi.fn(),
  resolveEffectiveUserEntitlements: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock('../src/lib/auth/server', () => ({
  getServerDb: () => ({ transaction: mocks.transaction }),
}));
vi.mock('../src/lib/auth/extension-session', () => ({
  getExtensionSession: mocks.getExtensionSession,
}));
vi.mock('../src/lib/auth/entitlements', () => ({
  resolveEffectiveUserEntitlements: mocks.resolveEffectiveUserEntitlements,
}));

import { NextRequest } from 'next/server';
import { POST } from '../src/app/api/extension/share/route';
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
      pin: '123456',
    }),
  });
}

describe('extension share authorization', () => {
  beforeEach(() => {
    mocks.getExtensionSession.mockReset().mockResolvedValue({ userId: 'user-id' });
    mocks.resolveEffectiveUserEntitlements.mockReset();
    mocks.transaction.mockReset();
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

  it('creates a PIN-protected meeting and publisher token only after both permissions pass', async () => {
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
    expect(inserts.map((entry) => entry.table)).toEqual([
      schema.meetings,
      schema.meetingShares,
      schema.extensionAccessTokens,
    ]);
    expect(inserts[1].values.pinHash).not.toBe('123456');
    expect(inserts[1].values.allowTranscriptAfter).toBe(false);
    expect(inserts[2].values.tokenHash).not.toBe(result.token);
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
      [{ slug: 'abcdefghijklmnop', pinHash, enabled: true }],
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
    };
    mocks.transaction.mockImplementation(async (fn: (value: typeof tx) => Promise<unknown>) => fn(tx));
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ meetingId, slug: 'abcdefghijklmnop' });
    expect(inserted).toEqual([schema.extensionAccessTokens]);
  });
});
