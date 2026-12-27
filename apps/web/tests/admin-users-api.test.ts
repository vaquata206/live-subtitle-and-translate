import { beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq, schema, sql } from '@lst/db';
import { AdminUserDetailSchema, AdminUserSummarySchema } from '@lst/protocol/auth';

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  requireAdminApiPermission: vi.fn(),
  hasPermission: vi.fn(),
  getActiveSubscriptionPlan: vi.fn(),
}));

vi.mock('../src/lib/auth/server', () => ({ getCurrentUser: mocks.getCurrentUser }));
vi.mock('../src/lib/auth/admin-api', () => ({
  requireAdminApiPermission: mocks.requireAdminApiPermission,
}));
vi.mock('../src/lib/auth/authorization', () => ({
  hasPermission: mocks.hasPermission,
}));
vi.mock('../src/lib/subscriptions', () => ({
  getActiveSubscriptionPlan: mocks.getActiveSubscriptionPlan,
}));

import { GET as getAdminUser } from '../src/app/api/admin/users/[id]/route';
import { GET as getAdminUsers, POST as searchAdminUsers } from '../src/app/api/admin/users/route';
import { GET as getAdminRoles } from '../src/app/api/admin/roles/route';

const actor = {
  id: '00000000-0000-4000-8000-000000000010',
  email: 'admin@example.test',
  name: 'Synthetic admin',
  image: null,
  role: 'admin',
} as const;
const targetId = '00000000-0000-4000-8000-000000000011';

function makeDatabase(results: unknown[][]) {
  const whereConditions: unknown[] = [];
  const builders: Array<{
    limit: ReturnType<typeof vi.fn>;
    offset: ReturnType<typeof vi.fn>;
  }> = [];
  const db = {
    select: vi.fn(() => {
      const result = results.shift() ?? [];
      const builder = {
        from: vi.fn(() => builder),
        leftJoin: vi.fn(() => builder),
        where: vi.fn((condition: unknown) => {
          whereConditions.push(condition);
          return builder;
        }),
        orderBy: vi.fn(() => builder),
        limit: vi.fn(() => builder),
        offset: vi.fn(() => builder),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve),
      };
      builders.push(builder);
      return builder;
    }),
  };
  return { db, whereConditions, builders };
}

function authorize(db: unknown, permissions = new Set(['users.read'])) {
  mocks.requireAdminApiPermission.mockResolvedValue({ actor, db, permissions });
  mocks.hasPermission.mockImplementation((actual: Set<string>, permission: string) => actual.has(permission));
}

function makeRoleCountDatabase() {
  const roleId = '00000000-0000-4000-8000-000000000012';
  const whereConditions: unknown[] = [];
  const db = {
    select: vi.fn((selection?: Record<string, unknown>) => {
      const selectedField = selection ? Object.keys(selection)[0] : null;
      const result =
        selectedField === null
          ? [{ id: roleId, name: 'Synthetic role', key: 'custom_synthetic', isSystem: false }]
          : selectedField === 'key'
            ? []
            : [{ count: 2 }];
      const builder = {
        from: vi.fn(() => builder),
        where: vi.fn((condition: unknown) => {
          whereConditions.push(condition);
          return builder;
        }),
        orderBy: vi.fn(() => builder),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve),
      };
      return builder;
    }),
  };
  return { db, roleId, whereConditions };
}

describe('admin user API', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCurrentUser.mockResolvedValue(actor);
  });

  it('returns only the account detail allowlist and represents no active plan as null', async () => {
    const database = makeDatabase([
      [
        {
          name: 'Synthetic account',
          email: 'account@example.test',
          roleName: 'Điều phối',
          legacyRole: 'user',
          status: 'active',
          createdAt: new Date('2026-12-26T00:00:00.000Z'),
        },
      ],
    ]);
    authorize(database.db);
    mocks.getActiveSubscriptionPlan.mockResolvedValue(null);

    const response = await getAdminUser(new Request(`http://localhost/api/admin/users/${targetId}`), {
      params: Promise.resolve({ id: targetId }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      user: {
        name: 'Synthetic account',
        email: 'account@example.test',
        role: 'Điều phối',
        plan: null,
        status: 'active',
        createdAt: '2026-12-26T00:00:00.000Z',
      },
    });
    expect(mocks.getActiveSubscriptionPlan).toHaveBeenCalledWith(database.db, targetId);
  });

  it('returns 404 for an account that does not exist', async () => {
    const database = makeDatabase([[]]);
    authorize(database.db);

    const response = await getAdminUser(new Request(`http://localhost/api/admin/users/${targetId}`), {
      params: Promise.resolve({ id: targetId }),
    });

    expect(response.status).toBe(404);
    expect(mocks.getActiveSubscriptionPlan).not.toHaveBeenCalled();
  });

  it('only exposes linked method names in detail when requested', async () => {
    const account = {
      name: 'Synthetic account',
      email: 'account@example.test',
      roleName: null,
      legacyRole: 'user',
      status: 'active',
      createdAt: new Date('2026-12-26T00:00:00.000Z'),
      authMethods: ['google', 'password'],
    };
    const database = makeDatabase([[account], [account]]);
    authorize(database.db);
    mocks.getActiveSubscriptionPlan.mockResolvedValue(null);
    const params = { params: Promise.resolve({ id: targetId }) };

    const legacy = await getAdminUser(new Request(`http://localhost/api/admin/users/${targetId}`), params);
    const legacyUser = (await legacy.json()).user;
    expect(legacyUser).not.toHaveProperty('authMethods');
    expect(AdminUserDetailSchema.omit({ authMethods: true }).safeParse(legacyUser).success).toBe(true);
    const optedIn = await getAdminUser(
      new Request(`http://localhost/api/admin/users/${targetId}`, { headers: { 'x-lst-include-auth-methods': '1' } }),
      params,
    );
    expect((await optedIn.json()).user.authMethods).toEqual(['google', 'password']);
  });

  it('uses the detail query preference before a legacy header and rejects invalid values', async () => {
    const account = {
      name: 'Synthetic account',
      email: 'account@example.test',
      roleName: null,
      legacyRole: 'user',
      status: 'active',
      createdAt: new Date('2026-12-26T00:00:00.000Z'),
      authMethods: ['google'],
    };
    const database = makeDatabase([[account], [account]]);
    authorize(database.db);
    mocks.getActiveSubscriptionPlan.mockResolvedValue(null);
    const params = { params: Promise.resolve({ id: targetId }) };

    const included = await getAdminUser(
      new Request(`http://localhost/api/admin/users/${targetId}?includeAuthMethods=1`),
      params,
    );
    expect((await included.json()).user.authMethods).toEqual(['google']);
    const excluded = await getAdminUser(
      new Request(`http://localhost/api/admin/users/${targetId}?includeAuthMethods=0`, {
        headers: { 'x-lst-include-auth-methods': '1' },
      }),
      params,
    );
    expect((await excluded.json()).user).not.toHaveProperty('authMethods');
    const invalid = await getAdminUser(
      new Request(`http://localhost/api/admin/users/${targetId}?includeAuthMethods=true`),
      params,
    );
    expect(invalid.status).toBe(400);
    expect(database.db.select).toHaveBeenCalledTimes(2);
  });

  it('requires users.read for account details and the account list', async () => {
    const database = makeDatabase([]);
    mocks.requireAdminApiPermission.mockResolvedValue({
      response: Response.json({ error: 'forbidden' }, { status: 403 }),
    });

    const detailResponse = await getAdminUser(new Request(`http://localhost/api/admin/users/${targetId}`), {
      params: Promise.resolve({ id: targetId }),
    });
    const listResponse = await getAdminUsers(new Request('http://localhost/api/admin/users'));

    expect(detailResponse.status).toBe(403);
    expect(listResponse.status).toBe(403);
    expect(database.db.select).not.toHaveBeenCalled();
  });

  it('returns email in the authorized list without detail-only fields', async () => {
    const database = makeDatabase([
      [{ totalCount: 28 }],
      [
        {
          id: targetId,
          name: 'Synthetic account',
          email: 'account@example.test',
          roleName: 'Điều phối',
          roleId: '00000000-0000-4000-8000-000000000012',
        },
      ],
    ]);
    authorize(database.db);

    const response = await getAdminUsers(new Request('http://localhost/api/admin/users?limit=25&offset=25'));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      users: [
        {
          id: targetId,
          name: 'Synthetic account',
          email: 'account@example.test',
          roleId: '00000000-0000-4000-8000-000000000012',
          roleName: 'Điều phối',
          isCurrentUser: false,
        },
      ],
      totalCount: 28,
      canAssignRole: false,
      canManageAccount: false,
    });
    expect(database.builders[1].limit).toHaveBeenCalledWith(25);
    expect(database.builders[1].offset).toHaveBeenCalledWith(25);
    expect(database.whereConditions).toHaveLength(2);
    expect(database.whereConditions[0]).toBe(database.whereConditions[1]);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });

  it('returns account-management capability only when the actor has user.manage', async () => {
    const database = makeDatabase([[{ totalCount: 0 }], []]);
    authorize(database.db, new Set(['users.read', 'user.manage']));

    const response = await getAdminUsers(new Request('http://localhost/api/admin/users'));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ canAssignRole: false, canManageAccount: true });
  });

  it('only returns account status to clients that opt in and preserves the strict legacy user shape', async () => {
    const row = {
      id: targetId,
      name: 'Synthetic account',
      email: 'account@example.test',
      roleName: null,
      roleId: null,
      status: 'locked',
    };
    const database = makeDatabase([[{ totalCount: 1 }], [row], [{ totalCount: 1 }], [row]]);
    authorize(database.db);
    const request = (includeStatus: boolean) =>
      new Request('http://localhost/api/admin/users', {
        method: 'POST',
        headers: includeStatus ? { 'x-lst-include-user-status': '1' } : {},
        body: JSON.stringify({}),
      });

    const legacy = await searchAdminUsers(request(false));
    const legacyBody = await legacy.json();
    expect(legacy.status).toBe(200);
    expect(legacyBody.users[0]).not.toHaveProperty('status');
    expect(
      AdminUserSummarySchema.omit({ status: true, authMethods: true }).safeParse(legacyBody.users[0]).success,
    ).toBe(true);

    const optedIn = await searchAdminUsers(request(true));
    expect(optedIn.status).toBe(200);
    expect((await optedIn.json()).users[0].status).toBe('locked');
  });

  it('rejects invalid status preference before querying', async () => {
    const database = makeDatabase([]);
    authorize(database.db);
    const response = await searchAdminUsers(
      new Request('http://localhost/api/admin/users', {
        method: 'POST',
        headers: { 'x-lst-include-user-status': 'invalid' },
        body: JSON.stringify({}),
      }),
    );
    expect(response.status).toBe(400);
    expect(database.db.select).not.toHaveBeenCalled();
  });

  it('only returns linked methods when separately requested and rejects invalid preferences', async () => {
    const row = {
      id: targetId,
      name: 'Synthetic account',
      email: 'account@example.test',
      roleName: null,
      roleId: null,
      status: 'active',
      authMethods: ['google', 'password'],
    };
    const database = makeDatabase([[{ totalCount: 1 }], [row], [{ totalCount: 1 }], [row]]);
    authorize(database.db);
    const request = (headers: Record<string, string>) =>
      new Request('http://localhost/api/admin/users', { method: 'POST', headers, body: JSON.stringify({}) });

    const existing = await searchAdminUsers(request({ 'x-lst-include-user-status': '1' }));
    const existingUser = (await existing.json()).users[0];
    expect(existingUser).not.toHaveProperty('authMethods');
    expect(AdminUserSummarySchema.omit({ authMethods: true }).safeParse(existingUser).success).toBe(true);
    const optedIn = await searchAdminUsers(request({ 'x-lst-include-auth-methods': '1' }));
    expect((await optedIn.json()).users[0].authMethods).toEqual(['google', 'password']);
    const invalid = await searchAdminUsers(request({ 'x-lst-include-auth-methods': 'true' }));
    const invalidDetail = await getAdminUser(
      new Request(`http://localhost/api/admin/users/${targetId}`, {
        headers: { 'x-lst-include-auth-methods': 'true' },
      }),
      { params: Promise.resolve({ id: targetId }) },
    );
    expect(invalid.status).toBe(400);
    expect(invalidDetail.status).toBe(400);
    expect(database.db.select).toHaveBeenCalledTimes(4);
  });

  it('uses list body preferences ahead of legacy headers and rejects non-boolean flags', async () => {
    const row = {
      id: targetId,
      name: 'Synthetic account',
      email: 'account@example.test',
      roleName: null,
      roleId: null,
      status: 'locked',
      authMethods: ['google'],
    };
    const database = makeDatabase([[{ totalCount: 1 }], [row], [{ totalCount: 1 }], [row]]);
    authorize(database.db);
    const request = (body: object, headers: Record<string, string> = {}) =>
      new Request('http://localhost/api/admin/users', { method: 'POST', headers, body: JSON.stringify(body) });

    const included = await searchAdminUsers(request({ includeStatus: true, includeAuthMethods: true }));
    expect((await included.json()).users[0]).toMatchObject({ status: 'locked', authMethods: ['google'] });
    const excluded = await searchAdminUsers(
      request(
        { includeStatus: false, includeAuthMethods: false },
        { 'x-lst-include-user-status': '1', 'x-lst-include-auth-methods': '1' },
      ),
    );
    const excludedUser = (await excluded.json()).users[0];
    expect(excludedUser).not.toHaveProperty('status');
    expect(excludedUser).not.toHaveProperty('authMethods');
    const invalid = await searchAdminUsers(request({ includeStatus: 'true' }));
    expect(invalid.status).toBe(400);
    expect(database.db.select).toHaveBeenCalledTimes(4);
  });

  it('does not imply Google for an unnamed user without a linked provider', async () => {
    const database = makeDatabase([
      [{ totalCount: 1 }],
      [{ id: targetId, name: null, email: 'account@example.test', roleName: null, roleId: null, authMethods: [] }],
    ]);
    authorize(database.db);
    const response = await searchAdminUsers(
      new Request('http://localhost/api/admin/users', {
        method: 'POST',
        headers: { 'x-lst-include-auth-methods': '1' },
        body: JSON.stringify({}),
      }),
    );
    expect((await response.json()).users[0]).toMatchObject({ name: 'Người dùng', authMethods: [] });
  });

  it('requires users.read before searching accounts', async () => {
    mocks.requireAdminApiPermission.mockResolvedValue({
      response: Response.json({ error: 'forbidden' }, { status: 403 }),
    });
    const response = await searchAdminUsers(
      new Request('http://localhost/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({ search: 'synthetic@example.test' }),
      }),
    );
    expect(response.status).toBe(403);
    expect(mocks.requireAdminApiPermission).toHaveBeenCalledWith(actor, 'users.read');
  });

  it('validates search input before querying', async () => {
    const database = makeDatabase([]);
    authorize(database.db);
    const response = await searchAdminUsers(
      new Request('http://localhost/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({ search: 'x'.repeat(255) }),
      }),
    );
    expect(response.status).toBe(400);
    expect(database.db.select).not.toHaveBeenCalled();
  });

  it('does not log search text when a database query fails', async () => {
    const database = makeDatabase([]);
    database.db.select.mockImplementation(() => {
      throw new Error('synthetic@example.test');
    });
    authorize(database.db);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const response = await searchAdminUsers(
        new Request('http://localhost/api/admin/users', {
          method: 'POST',
          body: JSON.stringify({ search: 'synthetic@example.test' }),
        }),
      );
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: 'internal_error' });
      expect(log).toHaveBeenCalledWith('admin.users.list_failed', { actorId: actor.id });
    } finally {
      log.mockRestore();
    }
  });

  it('rejects invalid pagination input without querying the database', async () => {
    const database = makeDatabase([]);
    authorize(database.db);

    const response = await getAdminUsers(new Request('http://localhost/api/admin/users?limit=101'));

    expect(response.status).toBe(400);
    expect(database.db.select).not.toHaveBeenCalled();
  });

  it('excludes soft-deleted accounts from role assignment totals', async () => {
    const database = makeRoleCountDatabase();
    authorize(database.db);

    const response = await getAdminRoles(new Request('http://localhost/api/admin/roles'));

    expect(response.status).toBe(200);
    expect((await response.json()).roles[0].assignedUsers).toBe(2);
    expect(database.whereConditions[1]).toEqual(
      and(eq(schema.users.roleId, database.roleId), sql`${schema.users.accountStatus} <> 'deleted'`),
    );
  });
});
