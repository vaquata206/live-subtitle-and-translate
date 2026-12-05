import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rows: [] as unknown[][], insert: vi.fn() }));

vi.mock('@lst/db', () => {
  const table = () => new Proxy({}, { get: (_target, key) => String(key) });
  const schema = Object.fromEntries(
    ['users', 'plans', 'subscriptions', 'planFeatures', 'userFeatureOverrides', 'extensionAccessTokens'].map((name) => [
      name,
      table(),
    ]),
  );
  return {
    schema,
    and: (...values: unknown[]) => values,
    eq: (...values: unknown[]) => values,
    sql: () => 'active or trialing',
  };
});

vi.mock('../src/lib/auth/server', () => ({
  getCurrentUser: vi.fn(async () => ({ id: '00000000-0000-4000-8000-000000000001' })),
  getServerDb: () => ({
    select: () => {
      const rows = mocks.rows.shift() ?? [];
      const builder: Record<string, unknown> = {};
      for (const method of ['from', 'where', 'limit', 'innerJoin']) builder[method] = () => builder;
      builder.then = (resolve: (value: unknown[]) => unknown) => Promise.resolve(resolve(rows));
      return builder;
    },
    insert: mocks.insert,
  }),
}));

import { POST } from '../src/app/api/auth/extension-token/route';

describe('extension access token API', () => {
  beforeEach(() => {
    mocks.rows = [[{ role: 'user' }], [], []];
    mocks.insert.mockReset();
  });

  it('denies token issuance when publish.live is not entitled', async () => {
    const response = await POST();
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'forbidden' });
    expect(mocks.insert).not.toHaveBeenCalled();
  });
});
