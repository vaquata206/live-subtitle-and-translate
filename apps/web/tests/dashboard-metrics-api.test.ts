import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  actor: { id: 'owner-1' },
  permissions: new Set<string>(),
  selections: [] as unknown[][],
  where: vi.fn(),
  from: vi.fn(),
  groupBy: vi.fn(),
  limit: vi.fn(),
}));

vi.mock('@lst/db', () => {
  const table = () => new Proxy({}, { get: (_target, key) => String(key) });
  return {
    schema: {
      users: table(),
      usageEvents: table(),
      meetings: table(),
    },
    and: (...values: unknown[]) => values,
    eq: (...values: unknown[]) => values,
    gte: (...values: unknown[]) => values,
    lt: (...values: unknown[]) => values,
    inArray: (...values: unknown[]) => values,
    count: (value: unknown) => value,
    sum: (value: unknown) => value,
  };
});
vi.mock('../src/lib/auth/server', () => ({
  getCurrentUser: vi.fn(async () => mocks.actor),
  getServerDb: () => ({
    select: () => {
      const result = mocks.selections.shift() ?? [];
      const builder: Record<string, unknown> = {};
      builder.from = (...args: unknown[]) => {
        mocks.from(...args);
        return builder;
      };
      builder.where = (...args: unknown[]) => {
        mocks.where(...args);
        return builder;
      };
      builder.groupBy = (...args: unknown[]) => {
        mocks.groupBy(...args);
        return builder;
      };
      builder.limit = (...args: unknown[]) => {
        mocks.limit(...args);
        return builder;
      };
      builder.then = (resolve: (value: unknown[]) => unknown) => Promise.resolve(resolve(result));
      return builder;
    },
  }),
}));
vi.mock('../src/lib/auth/authorization', () => ({
  getUserPermissions: vi.fn(async () => mocks.permissions),
  hasPermission: (permissions: Set<string>, key: string) => permissions.has(key),
}));

import { GET } from '../src/app/api/metrics/route';

describe('dashboard metrics API scope', () => {
  beforeEach(() => {
    mocks.permissions = new Set(['dashboard.usage.read.own']);
    mocks.selections = [];
    mocks.where.mockClear();
    mocks.from.mockClear();
    mocks.groupBy.mockClear();
    mocks.limit.mockClear();
  });

  it('denies all scope when the server permission is missing', async () => {
    const response = await GET(
      new NextRequest('http://localhost/api/metrics?scope=all&startDate=2026-03-01&endDate=2026-03-31'),
    );

    expect(response.status).toBe(403);
  });

  it('always filters own usage and meetings by the authenticated actor', async () => {
    mocks.selections = [
      [{ timezone: 'UTC' }],
      [
        { kind: 'ai.managed_stt_seconds', total: '120' },
        { kind: 'ai.managed_llm_tokens', total: '45' },
      ],
      [{ total: 2 }],
    ];

    const response = await GET(
      new NextRequest('http://localhost/api/metrics?scope=own&startDate=2026-03-31&endDate=2026-03-31'),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      scope: 'own',
      timezone: 'UTC',
      range: {
        start: '2026-03-31T00:00:00.000Z',
        end: '2026-04-01T00:00:00.000Z',
      },
      metrics: { sttSeconds: 120, sttMinutes: 2, llmTokens: 45, meetingCount: 2 },
    });
    expect(JSON.stringify(mocks.where.mock.calls)).toContain('["userId","owner-1"]');
    expect(JSON.stringify(mocks.where.mock.calls)).toContain('["ownerId","owner-1"]');
  });

  it('allows all scope only with the all permission and leaves actor filtering out', async () => {
    mocks.permissions = new Set(['dashboard.usage.read.own', 'dashboard.usage.read.all']);
    mocks.selections = [[{ timezone: 'UTC' }], [], [{ total: 7 }]];

    const response = await GET(
      new NextRequest('http://localhost/api/metrics?scope=all&startDate=2026-03-31&endDate=2026-03-31'),
    );

    expect(response.status).toBe(200);
    expect(JSON.stringify(mocks.where.mock.calls)).not.toContain('["userId","owner-1"]');
    expect(JSON.stringify(mocks.where.mock.calls)).not.toContain('["ownerId","owner-1"]');
  });
});
