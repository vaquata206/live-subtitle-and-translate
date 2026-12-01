import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  getServerDb: vi.fn<() => object>(() => ({})),
  getUserPermissions: vi.fn(),
  hasPermission: vi.fn(),
}));

vi.mock('../src/lib/auth/server', () => ({
  getCurrentUser: mocks.getCurrentUser,
  getServerDb: mocks.getServerDb,
}));
vi.mock('../src/lib/auth/authorization', () => ({
  getUserPermissions: mocks.getUserPermissions,
  hasPermission: mocks.hasPermission,
}));

import { requireAdminApiPermission } from '../src/lib/auth/admin-api';

describe('admin API permission guard', () => {
  beforeEach(() => vi.clearAllMocks());

  it('denies unauthenticated requests', async () => {
    mocks.getCurrentUser.mockResolvedValue(null);

    const result = await requireAdminApiPermission('roles.manage');

    expect('response' in result && result.response?.status).toBe(401);
    expect(mocks.getUserPermissions).not.toHaveBeenCalled();
  });

  it('denies an authenticated actor missing the required permission', async () => {
    mocks.getCurrentUser.mockResolvedValue({ id: 'actor-id' });
    mocks.getUserPermissions.mockResolvedValue(new Set(['users.read']));
    mocks.hasPermission.mockReturnValue(false);

    const result = await requireAdminApiPermission('roles.manage');

    expect('response' in result && result.response?.status).toBe(403);
    expect(mocks.hasPermission).toHaveBeenCalledWith(expect.any(Set), 'roles.manage');
  });

  it('allows an actor with the required permission', async () => {
    const db = { marker: 'database' };
    const actor = { id: 'actor-id' };
    const permissions = new Set(['roles.manage']);
    mocks.getCurrentUser.mockResolvedValue(actor);
    mocks.getServerDb.mockReturnValue(db);
    mocks.getUserPermissions.mockResolvedValue(permissions);
    mocks.hasPermission.mockReturnValue(true);

    const result = await requireAdminApiPermission('roles.manage');

    expect(result).toEqual({ actor, db, permissions });
  });
});
