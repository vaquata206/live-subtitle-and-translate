import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDb, schema, type Database } from '@lst/db';
import {
  createTemporaryDatabase,
  migrateTemporaryDatabase,
} from '../../../../packages/db/tests/helpers/temporary-database';

const state = vi.hoisted(() => ({ db: undefined as Database | undefined, actorId: '' }));
vi.mock('../../src/lib/auth/server', () => ({
  getCurrentUser: async () => ({ id: state.actorId }),
}));
vi.mock('../../src/lib/auth/admin-api', () => ({
  requireAdminApiPermission: async (actor: { id: string }) => ({
    actor,
    db: state.db,
    permissions: new Set(['users.read']),
  }),
}));

import { POST } from '../../src/app/api/admin/users/route';

function searchUsers(search: string, offset = 0, limit = 25) {
  return POST(
    new Request('http://localhost/api/admin/users', {
      method: 'POST',
      body: JSON.stringify({ search, offset, limit }),
    }),
  );
}

describe('admin user search (PostgreSQL)', () => {
  let temporary: Awaited<ReturnType<typeof createTemporaryDatabase>> | undefined;
  beforeAll(async () => {
    temporary = await createTemporaryDatabase();
    await migrateTemporaryDatabase(temporary.url);
    state.db = createDb(temporary.url);
    state.actorId = randomUUID();
    const roleId = randomUUID();
    await state.db.insert(schema.roles).values({ id: roleId, key: 'synthetic_search', name: 'Synthetic Operator' });
    await state.db.insert(schema.users).values([
      {
        id: state.actorId,
        name: 'Synthetic Alpha',
        email: 'search-one@example.test',
        roleId,
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
      {
        id: randomUUID(),
        name: 'Synthetic Beta',
        email: 'search-two@example.test',
        roleId,
        createdAt: new Date('2026-01-02T00:00:00Z'),
      },
      { id: randomUUID(), name: 'Synthetic Deleted', email: 'search-deleted@example.test', accountStatus: 'deleted' },
    ]);
  });
  afterAll(async () => {
    try {
      await state.db?.$client.end({ timeout: 5 });
    } finally {
      state.db = undefined;
      await temporary?.cleanup();
    }
  });

  it('searches email across pages, ignores deleted accounts, and paginates filtered totals', async () => {
    const response = await searchUsers('SEARCH-', 1, 1);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.totalCount).toBe(2);
    expect(body.users).toHaveLength(1);
    expect(body.users[0].email).toBe('search-two@example.test');
  });

  it('supports name and role search and treats wildcard characters literally', async () => {
    expect((await (await searchUsers('beta')).json()).totalCount).toBe(1);
    expect((await (await searchUsers('operator')).json()).totalCount).toBe(2);
    expect((await (await searchUsers('%')).json()).totalCount).toBe(0);
  });
});
