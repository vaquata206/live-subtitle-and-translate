import { describe, expect, it } from 'vitest';
import {
  adminErrorMessage,
  authMethodsLabel,
  countAssignedRoleUsers,
  filterRoles,
  mapPermissionCatalog,
  userStatusLabel,
} from '../src/app/app/admin/roles/_lib/admin-roles-model';

describe('admin roles model', () => {
  it('describes linked methods without guessing when metadata is missing', () => {
    expect(authMethodsLabel(['google', 'password', 'github'])).toBe('Google, Mật khẩu, github');
    expect(authMethodsLabel([])).toBe('Chưa ghi nhận phương thức');
    expect(authMethodsLabel(undefined)).toBe('Không rõ');
  });

  it('distinguishes known user statuses from an older server that omits status', () => {
    expect(userStatusLabel('active')).toBe('Đang hoạt động');
    expect(userStatusLabel('locked')).toBe('Đã khóa');
    expect(userStatusLabel('deleted')).toBe('Đã xóa');
    expect(userStatusLabel(undefined)).toBe('Không rõ trạng thái');
  });

  it('filters roles by name or system key', () => {
    const roles = [
      { id: '1', name: 'Quản trị viên', systemKey: 'admin', permissions: [], assignedUsers: 1 },
      { id: '2', name: 'Nhân sự', systemKey: null, permissions: [], assignedUsers: 2 },
    ];

    expect(filterRoles(roles, 'quản')).toEqual([roles[0]]);
    expect(filterRoles(roles, '  admin  ').map((role) => role.id)).toEqual(['1']);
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
    expect(adminErrorMessage(new Error('account_deleted'))).toBe(
      'Người dùng này đã bị xóa và không thể thay đổi trạng thái.',
    );
    expect(adminErrorMessage(new Error('self_action_denied'))).toBe(
      'Bạn không thể tự khóa hoặc xóa người dùng của mình.',
    );
  });
});
