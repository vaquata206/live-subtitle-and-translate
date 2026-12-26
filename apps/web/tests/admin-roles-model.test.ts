import { describe, expect, it } from 'vitest';
import {
  adminErrorMessage,
  countAssignedRoleUsers,
  filterRoles,
  filterUsers,
  mapPermissionCatalog,
} from '../src/app/app/admin/roles/_lib/admin-roles-model';

describe('admin roles model', () => {
  it('filters roles by name or system key', () => {
    const roles = [
      { id: '1', name: 'Quản trị viên', systemKey: 'admin', permissions: [], assignedUsers: 1 },
      { id: '2', name: 'Nhân sự', systemKey: null, permissions: [], assignedUsers: 2 },
    ];

    expect(filterRoles(roles, 'quản')).toEqual([roles[0]]);
    expect(filterRoles(roles, '  admin  ').map((role) => role.id)).toEqual(['1']);
  });

  it('filters users by name or role name', () => {
    const users = [
      { id: '1', name: 'Nguyễn An', roleId: 'r1', roleName: 'Quản trị', isCurrentUser: false },
      { id: '2', name: 'Trần Bình', roleId: 'r2', roleName: 'Nhân sự', isCurrentUser: true },
    ];

    expect(filterUsers(users, 'an')).toEqual([users[0]]);
    expect(filterUsers(users, 'nhân')).toEqual([users[1]]);
  });

  it('maps known permissions and preserves unknown keys', () => {
    expect(
      mapPermissionCatalog({
        'users.read': 'users.read',
        'unknown.permission': 'unknown.permission',
      }),
    ).toEqual([
      { key: 'users.read', label: 'Xem danh sách người dùng' },
      { key: 'unknown.permission', label: 'unknown.permission' },
    ]);
  });

  it('counts assigned users and maps API errors to Vietnamese copy', () => {
    const roles = [
      { id: '1', name: 'A', systemKey: null, permissions: [], assignedUsers: 2 },
      { id: '2', name: 'B', systemKey: null, permissions: [], assignedUsers: 3 },
    ];

    expect(countAssignedRoleUsers(roles)).toBe(5);
    expect(adminErrorMessage(new Error('role_has_users'))).toBe(
      'Hãy chuyển người dùng sang vai trò khác trước khi xóa.',
    );
  });
});
