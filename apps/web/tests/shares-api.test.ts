import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveEntitlements, type Entitlements } from '@lst/entitlements';

const mocks = vi.hoisted(() => ({
  actor: { id: 'owner-1' },
  rows: [] as unknown[][],
  inserted: [] as unknown[],
  insert: vi.fn(),
  entitlements: null as Entitlements | null,
}));

vi.mock('@lst/db', () => {
  const table = () => new Proxy({}, { get: (_target, key) => String(key) });
  const schema = Object.fromEntries(
    [
      'users',
      'plans',
      'subscriptions',
      'planFeatures',
      'userFeatureOverrides',
      'meetings',
      'meetingShares',
      'shareAccessLogs',
      'segments',
      'segmentTranslations',
      'summaries',
      'speakers',
      'viewerGrants',
    ].map((name) => [name, table()]),
  );
  return {
    schema,
    and: (...values: unknown[]) => values,
    asc: (value: unknown) => value,
    count: () => 'count',
    eq: (...values: unknown[]) => values,
    gt: (...values: unknown[]) => values,
    sql: () => 'active or trialing',
  };
});

vi.mock('../src/lib/auth/server', () => ({
  getCurrentUser: vi.fn(async () => mocks.actor),
  getServerDb: () => ({
    select: () => {
      const rows = mocks.rows.shift() ?? [];
      const builder: Record<string, unknown> = {};
      for (const method of ['from', 'where', 'limit', 'innerJoin', 'orderBy']) builder[method] = () => builder;
      builder.then = (resolve: (value: unknown[]) => unknown) => Promise.resolve(resolve(rows));
      return builder;
    },
    insert: mocks.insert,
  }),
}));
vi.mock('../src/lib/auth/entitlements', () => ({
  resolveEffectiveUserEntitlements: async () => mocks.entitlements,
}));

import { NextRequest } from 'next/server';
import { POST as getPublicContent } from '../src/app/api/public/meetings/[slug]/content/route';
import { GET as getPublicStatus } from '../src/app/api/public/meetings/[slug]/status/route';
import { PUT as updateShare } from '../src/app/api/meetings/[id]/share/route';
import { hashSharePin } from '../src/lib/shares/pin';

describe('meeting shares API', () => {
  beforeEach(() => {
    mocks.actor = { id: 'owner-1' };
    mocks.rows = [];
    mocks.insert.mockReset().mockImplementation(() => ({
      values: async (value: unknown) => {
        mocks.inserted.push(value);
      },
    }));
    mocks.inserted = [];
    mocks.entitlements = resolveEntitlements({ code: 'user', features: {} });
  });

  it('only discloses an ended state for an enabled, unexpired and entitled share', async () => {
    const request = new Request('http://localhost/api/public/meetings/abcdefghijklmnop/status');
    const context = { params: Promise.resolve({ slug: 'abcdefghijklmnop' }) };
    const share = {
      ownerId: 'owner-1',
      meetingStatus: 'ended',
      enabled: true,
      pinHash: 'synthetic-hash',
      expiresAt: null,
    };
    mocks.entitlements = resolveEntitlements({
      code: 'user',
      features: { 'share.pin_link': true, 'publish.live': true },
    });
    mocks.rows = [[share]];
    const ended = await getPublicStatus(request, context);
    expect(ended.status).toBe(410);
    expect(ended.headers.get('cache-control')).toBe('no-store');
    expect(await ended.text()).toBe('');
    expect(mocks.inserted).toEqual([]);

    for (const hidden of [
      null,
      { ...share, meetingStatus: 'live' },
      { ...share, enabled: false },
      { ...share, pinHash: null },
      { ...share, pinHash: '' },
      { ...share, expiresAt: new Date(0) },
    ]) {
      mocks.rows = [hidden ? [hidden] : []];
      const response = await getPublicStatus(request, context);
      expect(response.status).toBe(204);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.text()).toBe('');
    }
    for (const feature of ['share.pin_link', 'publish.live']) {
      mocks.entitlements = resolveEntitlements({ code: 'user', features: { [feature]: true } });
      mocks.rows = [[share]];
      expect((await getPublicStatus(request, context)).status).toBe(204);
    }
    mocks.entitlements = null;
    mocks.rows = [[share]];
    expect((await getPublicStatus(request, context)).status).toBe(204);
    expect((await getPublicStatus(request, { params: Promise.resolve({ slug: 'invalid' }) })).status).toBe(400);
  });

  it('denies share creation when share.pin_link is not entitled', async () => {
    const meetingId = '00000000-0000-4000-8000-000000000001';
    mocks.rows = [[{ id: meetingId, ownerId: 'owner-1' }]];
    const response = await updateShare(
      new NextRequest(`http://localhost/api/meetings/${meetingId}/share`, {
        method: 'PUT',
        body: JSON.stringify({}),
        headers: { 'content-type': 'application/json' },
      }),
      { params: Promise.resolve({ id: meetingId }) },
    );
    expect(response.status).toBe(403);
    expect(mocks.inserted).toHaveLength(0);
  });

  it('does not return shared content for an incorrect PIN', async () => {
    mocks.rows = [
      [
        {
          meetingId: 'meeting-1',
          ownerId: 'owner-1',
          title: 'Private title',
          status: 'live',
          startedAt: new Date(),
          endedAt: new Date(),
          sourceLanguage: 'en',
          pinHash: 'scrypt-v1$c2FsdA$Zm9v',
          enabled: true,
          expiresAt: null,
          shareStatus: 'active',
          shareVersion: 1,
          allowTranscriptAfter: true,
        },
      ],
      [{ attempts: 0 }],
    ];
    const response = await getPublicContent(
      new NextRequest('http://localhost/api/public/meetings/abcdefghijklmnop/content', {
        method: 'POST',
        body: JSON.stringify({ pin: '123456' }),
        headers: { 'content-type': 'application/json' },
      }),
      { params: Promise.resolve({ slug: 'abcdefghijklmnop' }) },
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'invalid_pin' });
    expect(mocks.inserted).toEqual([{ meetingId: 'meeting-1', success: false }]);
  });

  it('requires both publication and sharing entitlements', async () => {
    mocks.entitlements = resolveEntitlements({ code: 'user', features: { 'share.pin_link': true } });
    const meetingId = '00000000-0000-4000-8000-000000000001';
    mocks.rows = [[{ id: meetingId, ownerId: 'owner-1' }]];
    const response = await updateShare(
      new NextRequest(`http://localhost/api/meetings/${meetingId}/share`, {
        method: 'PUT',
        body: JSON.stringify({}),
        headers: { 'content-type': 'application/json' },
      }),
      { params: Promise.resolve({ id: meetingId }) },
    );
    expect(response.status).toBe(403);
  });

  it('does not expose metadata for a live-only share after the meeting ends', async () => {
    mocks.rows = [
      [
        {
          meetingId: 'meeting-1',
          title: 'Synthetic title',
          status: 'ended',
          enabled: true,
          expiresAt: null,
          shareStatus: 'active',
          shareVersion: 1,
          pinHash: 'synthetic-hash',
          allowTranscriptAfter: false,
        },
      ],
    ];
    const response = await getPublicContent(
      new NextRequest('http://localhost/api/public/meetings/abcdefghijklmnop/content', {
        method: 'POST',
        body: JSON.stringify({ pin: '123456' }),
        headers: { 'content-type': 'application/json' },
      }),
      { params: Promise.resolve({ slug: 'abcdefghijklmnop' }) },
    );
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'not_found' });
  });

  it('uses the PIN of each meeting', async () => {
    mocks.entitlements = resolveEntitlements({
      code: 'user',
      features: { 'share.pin_link': true, 'publish.live': true, 'history.retention_days': 1 },
    });
    const hashOne = await hashSharePin('123456');
    const hashTwo = await hashSharePin('654321');
    const share = (pinHash: string, endedAt: Date) => ({
      meetingId: 'meeting-1',
      ownerId: 'owner-1',
      hostName: 'Synthetic host',
      title: 'Synthetic',
      status: 'live',
      startedAt: endedAt,
      endedAt,
      sourceLanguage: 'en',
      pinHash,
      enabled: true,
      expiresAt: null,
      shareStatus: 'active',
      shareVersion: 1,
      allowTranscriptAfter: true,
    });
    const request = (pin: string) =>
      new NextRequest('http://localhost/api/public/meetings/abcdefghijklmnop/content', {
        method: 'POST',
        body: JSON.stringify({ pin }),
        headers: { 'content-type': 'application/json' },
      });
    const context = { params: Promise.resolve({ slug: 'abcdefghijklmnop' }) };

    mocks.rows = [
      [share(hashOne, new Date())],
      [{ attempts: 0 }],
      [{ id: 'synthetic', seq: 7, text: 'synthetic' }],
      [],
      [],
      [{ index: 0, name: 'Synthetic speaker' }],
    ];
    const allowed = await getPublicContent(request('123456'), context);
    expect(allowed.status).toBe(200);
    expect(await allowed.json()).toMatchObject({
      hostName: 'Synthetic host',
      segments: [{ id: 'synthetic', seq: 7, text: 'synthetic' }],
      shareStatus: 'active',
      speakers: { 0: 'Synthetic speaker' },
    });
    mocks.rows = [[share(hashTwo, new Date())], [{ attempts: 0 }]];
    expect((await getPublicContent(request('123456'), context)).status).toBe(403);
  });
});
