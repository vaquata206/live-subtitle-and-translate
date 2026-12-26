import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ requireAdminApiPermission: vi.fn() }));
vi.mock('../src/lib/auth/admin-api', () => ({ requireAdminApiPermission: mocks.requireAdminApiPermission }));
vi.mock('../src/lib/auth/server', () => ({ getCurrentUser: async () => actor }));

import { PATCH } from '../src/app/api/admin/users/[id]/role/route';

const actor = { id: '00000000-0000-4000-8000-000000000010', role: 'admin' };
const targetId = '00000000-0000-4000-8000-000000000011';
const customRoleId = '00000000-0000-4000-8000-000000000012';

/**
 * Purpose: construct a transaction mock for role-assignment invariant tests.
 * Inputs: expected active-admin count returned by the transaction's count query.
 * Output: database/transaction spies and mutation spy handles for assertions.
 * Errors: none; unconfigured reads resolve to empty mock results.
 * Side effects: allocates in-memory mocks only.
 * Constraints: query-result order mirrors the role route's lock, role, delegation, and admin-count reads.
 */
function makeDatabase(adminCount: number) {
  const updateSet = vi.fn(() => ({ where: vi.fn(async () => []) }));
  const insertValues = vi.fn(async () => []);
  const execute = vi.fn(async () => []);
  const results = [
    [
      {
        id: targetId,
        role: 'admin',
        roleId: '00000000-0000-4000-8000-000000000013',
        accountStatus: 'active',
      },
    ],
    [{ id: customRoleId, key: 'custom_support' }],
    [{ key: 'users.read' }],
    [{ key: 'admin' }],
    [{ adminCount }],
  ];
  const tx = {
    execute,
    select: vi.fn(() => {
      const result = results.shift() ?? [];
      const builder = {
        from: () => builder,
        innerJoin: () => builder,
        where: () => builder,
        limit: () => builder,
        for: () => builder,
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve),
      };
      return builder;
    }),
    update: vi.fn(() => ({ set: updateSet })),
    insert: vi.fn(() => ({ values: insertValues })),
  };
  const db = { transaction: (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx) };
  return { db, tx, execute, updateSet, insertValues };
}

async function assignRole(
  db: ReturnType<typeof makeDatabase>['db'],
  actorPermissions = new Set(['users.assign_role', 'users.read']),
) {
  mocks.requireAdminApiPermission.mockResolvedValue({ actor, db, permissions: actorPermissions });
  const request = new Request('http://localhost/api/admin/users/target/role', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roleId: customRoleId }),
  });
  return PATCH(request as never, { params: Promise.resolve({ id: targetId }) });
}

describe('assign role API', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('AUTH_ROLE_ID_READ_ENABLED', 'false');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('denies a demotion that would leave no system admin', async () => {
    const database = makeDatabase(1);

    const response = await assignRole(database.db);

    expect(response?.status).toBe(409);
    expect(database.execute).toHaveBeenCalledOnce();
    expect(database.updateSet).not.toHaveBeenCalled();
    expect(database.insertValues).not.toHaveBeenCalled();
  });

  it('locks admins, dual-writes the role, and records a safe audit event', async () => {
    const database = makeDatabase(2);

    const response = await assignRole(database.db);

    expect(response?.status).toBe(200);
    expect(database.execute).toHaveBeenCalledOnce();
    expect(database.updateSet).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'user', roleId: customRoleId, updatedAt: expect.any(Date) }),
    );
    expect(database.insertValues).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: actor.id,
        action: 'user.role_assigned',
        targetId,
        data: { previousRoleId: '00000000-0000-4000-8000-000000000013', roleId: customRoleId },
      }),
    );
  });

  it('denies a user missing the assign permission before opening a transaction', async () => {
    const database = makeDatabase(2);
    mocks.requireAdminApiPermission.mockResolvedValue({
      response: Response.json({ error: 'forbidden' }, { status: 403 }),
    });

    const request = new Request('http://localhost/api/admin/users/target/role', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roleId: customRoleId }),
    });
    const response = await PATCH(request as never, { params: Promise.resolve({ id: targetId }) });

    expect(response?.status).toBe(403);
    expect(database.execute).not.toHaveBeenCalled();
  });
});
