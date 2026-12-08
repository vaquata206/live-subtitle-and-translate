import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveEntitlements, type Entitlements } from '@lst/entitlements';

const mocks = vi.hoisted(() => ({
  actor: { id: 'owner-1' },
  permissions: new Set<string>(),
  selections: [] as unknown[][],
  selectedFields: [] as unknown[],
  where: vi.fn(),
  limit: vi.fn(),
  offset: vi.fn(),
  orderBy: vi.fn(),
  insertValues: vi.fn(async () => undefined),
  entitlements: null as Entitlements | null,
}));

vi.mock('@lst/db', () => {
  const table = () => new Proxy({}, { get: (_target, key) => String(key) });
  const schema = {
    meetings: table(),
    segments: table(),
    segmentTranslations: table(),
    summaries: table(),
    auditLogs: table(),
  };
  return {
    schema,
    and: (...values: unknown[]) => values,
    asc: (value: unknown) => value,
    eq: (...values: unknown[]) => values,
    insert: vi.fn(),
  };
});
vi.mock('../src/lib/auth/server', () => ({
  getCurrentUser: vi.fn(async () => mocks.actor),
  getServerDb: () => ({
    select: (fields: unknown) => {
      mocks.selectedFields.push(fields);
      const result = mocks.selections.shift() ?? [];
      const builder: Record<string, unknown> = {};
      for (const method of ['from', 'where', 'orderBy', 'limit', 'offset']) builder[method] = () => builder;
      for (const method of ['where', 'orderBy', 'limit', 'offset'] as const) {
        builder[method] = (...args: unknown[]) => {
          mocks[method](...args);
          return builder;
        };
      }
      builder.then = (resolve: (value: unknown[]) => unknown) => Promise.resolve(resolve(result));
      return builder;
    },
    insert: () => ({ values: mocks.insertValues }),
  }),
}));
vi.mock('../src/lib/auth/authorization', () => ({
  getUserPermissions: async () => mocks.permissions,
  hasPermission: (permissions: Set<string>, key: string) => permissions.has(key),
}));
vi.mock('../src/lib/auth/entitlements', () => ({
  resolveEffectiveUserEntitlements: async () => mocks.entitlements,
}));

import { NextRequest } from 'next/server';
import { GET as getMeetings } from '../src/app/api/meetings/route';
import { GET as getContent } from '../src/app/api/meetings/[id]/content/route';
import { GET as getMetadata } from '../src/app/api/meetings/[id]/route';

describe('meeting metadata API', () => {
  beforeEach(() => {
    mocks.permissions = new Set(['meetings.list.own', 'meetings.metadata.read.own']);
    mocks.selections = [];
    mocks.selectedFields = [];
    mocks.insertValues.mockClear();
    mocks.where.mockClear();
    mocks.limit.mockClear();
    mocks.offset.mockClear();
    mocks.orderBy.mockClear();
  });

  it('scopes a user query to the owner and returns metadata fields only', async () => {
    const metadata = { id: 'meeting-1', ownerId: 'owner-1', title: 'Demo', status: 'ended' };
    mocks.selections = [[metadata]];

    const response = await getMeetings(new NextRequest('http://localhost/api/meetings'));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ meetings: [metadata] });
    expect(JSON.stringify(mocks.selectedFields)).not.toMatch(/segments|translations|minutes|sourceUrl|pinHash/);
  });

  it('applies status and pagination in the owner-scoped database query', async () => {
    mocks.selections = [[]];

    const response = await getMeetings(
      new NextRequest('http://localhost/api/meetings?status=ended&limit=21&offset=20'),
    );

    expect(response.status).toBe(200);
    expect(mocks.where).toHaveBeenCalledWith([
      ['ownerId', 'owner-1'],
      ['status', 'ended'],
    ]);
    expect(mocks.limit).toHaveBeenCalledWith(21);
    expect(mocks.offset).toHaveBeenCalledWith(20);
    expect(mocks.orderBy).toHaveBeenCalledWith('startedAt', 'id');
  });

  it('permits all-owner metadata only with the metadata all permission', async () => {
    mocks.permissions = new Set(['meetings.list.all', 'meetings.metadata.read.all']);
    mocks.selections = [[]];

    const response = await getMeetings(new NextRequest('http://localhost/api/meetings'));

    expect(response.status).toBe(200);
  });

  it('does not use all-owner scope when only one all-scope permission is granted', async () => {
    mocks.permissions = new Set(['meetings.list.own', 'meetings.metadata.read.all']);
    mocks.selections = [[]];
    await getMeetings(new NextRequest('http://localhost/api/meetings?status=live'));
    expect(mocks.where).toHaveBeenCalledWith([
      ['ownerId', 'owner-1'],
      ['status', 'live'],
    ]);
  });

  it('scopes detail metadata to the owner without selecting content fields', async () => {
    const id = '00000000-0000-4000-8000-000000000001';
    mocks.selections = [[{ id, ownerId: 'owner-1', title: 'Synthetic' }]];
    const response = await getMetadata(new Request('http://localhost'), { params: Promise.resolve({ id }) });
    expect(response.status).toBe(200);
    expect(mocks.where).toHaveBeenCalledWith([
      ['id', id],
      ['ownerId', 'owner-1'],
    ]);
    expect(JSON.stringify(mocks.selectedFields)).not.toMatch(/text|minutes|sourceUrl|pinHash/);
  });
});

describe('meeting content API', () => {
  beforeEach(() => {
    mocks.permissions = new Set(['meetings.content.read.own']);
    mocks.selections = [];
    mocks.selectedFields = [];
    mocks.insertValues.mockReset().mockResolvedValue(undefined);
    mocks.entitlements = resolveEntitlements({ code: 'user', features: {} });
  });

  it('allows an admin to read owned meeting content and audits before returning it', async () => {
    mocks.entitlements = resolveEntitlements({ code: 'admin', features: { 'history.retention_days': -1 } });
    mocks.selections = [
      [
        {
          id: '00000000-0000-4000-8000-000000000001',
          ownerId: 'owner-1',
          status: 'ended',
          endedAt: new Date('2020-01-01'),
        },
      ],
      [{ id: 'segment-1', text: 'synthetic content' }],
      [],
      [],
    ];

    const response = await getContent(new Request('http://localhost'), {
      params: Promise.resolve({ id: '00000000-0000-4000-8000-000000000001' }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ segments: [{ text: 'synthetic content' }] });
    expect(mocks.insertValues).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'meeting.content.read',
        targetId: '00000000-0000-4000-8000-000000000001',
        data: { reasonCode: 'owner_read' },
      }),
    );
  });

  it('denies and audits cross-owner content without returning content fields', async () => {
    mocks.selections = [[{ id: '00000000-0000-4000-8000-000000000002', ownerId: 'someone-else' }]];

    const response = await getContent(new Request('http://localhost'), {
      params: Promise.resolve({ id: '00000000-0000-4000-8000-000000000002' }),
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'forbidden' });
    expect(mocks.insertValues).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'meeting.content.read_denied',
        data: { reasonCode: 'cross_owner' },
      }),
    );
  });

  it('does not return content when the read audit write fails', async () => {
    mocks.selections = [
      [{ id: '00000000-0000-4000-8000-000000000001', ownerId: 'owner-1', status: 'live', endedAt: null }],
      [{ text: 'private' }],
      [],
      [],
    ];
    mocks.insertValues.mockRejectedValue(new Error('audit unavailable'));

    const response = await getContent(new Request('http://localhost'), {
      params: Promise.resolve({ id: '00000000-0000-4000-8000-000000000001' }),
    });

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'request_failed' });
  });

  it('denies and audits expired content without querying content', async () => {
    mocks.entitlements = resolveEntitlements({ code: 'user', features: { 'history.retention_days': 1 } });
    mocks.selections = [
      [
        {
          id: '00000000-0000-4000-8000-000000000001',
          ownerId: 'owner-1',
          status: 'ended',
          endedAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
        },
      ],
    ];
    const response = await getContent(new Request('http://localhost'), {
      params: Promise.resolve({ id: '00000000-0000-4000-8000-000000000001' }),
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'retention_expired' });
    expect(mocks.insertValues).toHaveBeenCalledWith(expect.objectContaining({ data: { reasonCode: 'retention' } }));
    expect(mocks.selectedFields).toHaveLength(1);
  });

  it('denies and audits a missing content permission', async () => {
    mocks.permissions = new Set();
    mocks.selections = [[{ id: '00000000-0000-4000-8000-000000000001', ownerId: 'owner-1' }]];
    const response = await getContent(new Request('http://localhost'), {
      params: Promise.resolve({ id: '00000000-0000-4000-8000-000000000001' }),
    });
    expect(response.status).toBe(403);
    expect(mocks.insertValues).toHaveBeenCalledWith(
      expect.objectContaining({ data: { reasonCode: 'missing_permission' } }),
    );
  });
});
