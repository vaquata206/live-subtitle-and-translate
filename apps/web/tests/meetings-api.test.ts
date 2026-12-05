import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  actor: { id: 'owner-1' },
  permissions: new Set<string>(),
  selections: [] as unknown[][],
  selectedFields: [] as unknown[],
  insertValues: vi.fn(async () => undefined),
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

import { NextRequest } from 'next/server';
import { GET as getMeetings } from '../src/app/api/meetings/route';
import { GET as getContent } from '../src/app/api/meetings/[id]/content/route';

describe('meeting metadata API', () => {
  beforeEach(() => {
    mocks.permissions = new Set(['meetings.metadata.read.own']);
    mocks.selections = [];
    mocks.selectedFields = [];
    mocks.insertValues.mockClear();
  });

  it('scopes a user query to the owner and returns metadata fields only', async () => {
    const metadata = { id: 'meeting-1', ownerId: 'owner-1', title: 'Demo', status: 'ended' };
    mocks.selections = [[metadata]];

    const response = await getMeetings(new NextRequest('http://localhost/api/meetings'));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ meetings: [metadata] });
    expect(JSON.stringify(mocks.selectedFields)).not.toMatch(/segments|translations|minutes|sourceUrl|pinHash/);
  });

  it('permits all-owner metadata only with the metadata all permission', async () => {
    mocks.permissions = new Set(['meetings.metadata.read.all']);
    mocks.selections = [[]];

    const response = await getMeetings(new NextRequest('http://localhost/api/meetings'));

    expect(response.status).toBe(200);
  });
});

describe('meeting content API', () => {
  beforeEach(() => {
    mocks.permissions = new Set(['meetings.content.read.own']);
    mocks.selections = [];
    mocks.insertValues.mockReset().mockResolvedValue(undefined);
  });

  it('allows an admin to read owned meeting content and audits before returning it', async () => {
    mocks.selections = [
      [{ id: '00000000-0000-4000-8000-000000000001', ownerId: 'owner-1' }],
      [{ id: 'segment-1', text: 'synthetic content' }],
      [],
      [{ minutes: { title: 'synthetic minutes' } }],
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
      [{ id: '00000000-0000-4000-8000-000000000001', ownerId: 'owner-1' }],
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
});
