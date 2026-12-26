import type { AdminPermission, AdminRole, AdminUser } from './admin-roles-types';

const errorLabels: Record<string, string> = {
  unauthorized: 'Bạn cần đăng nhập lại.',
  forbidden: 'Tài khoản chưa được cấp quyền thực hiện thao tác này.',
  permission_delegation_denied: 'Chỉ có thể cấp các quyền mà bạn đang có.',
  system_role_immutable: 'Vai trò hệ thống này không thể sửa hoặc xóa.',
  role_has_users: 'Hãy chuyển người dùng sang vai trò khác trước khi xóa.',
  last_admin_required: 'Hệ thống phải luôn còn ít nhất một quản trị viên.',
  self_role_assignment_denied: 'Bạn không thể tự đổi vai trò của mình.',
  admin_role_requires_system_admin: 'Chỉ quản trị viên hệ thống mới có thể gán vai trò quản trị viên.',
  invalid_input: 'Thông tin gửi lên chưa hợp lệ.',
  request_failed: 'Không thể hoàn tất yêu cầu. Vui lòng thử lại.',
};

const permissionLabels: Record<string, string> = {
  'dashboard.usage.read.own': 'Xem mức sử dụng của mình',
  'dashboard.usage.read.all': 'Xem mức sử dụng toàn hệ thống',
  'meetings.list.own': 'Liệt kê cuộc họp của mình',
  'meetings.list.all': 'Liệt kê cuộc họp toàn hệ thống',
  'meetings.metadata.read.own': 'Xem thông tin cuộc họp của mình',
  'meetings.metadata.read.all': 'Xem thông tin cuộc họp toàn hệ thống',
  'meetings.content.read.own': 'Xem nội dung cuộc họp của mình',
  'meetings.content.read.all': 'Xem nội dung cuộc họp của người khác (không cấp trong V1)',
  'users.read': 'Xem danh sách người dùng',
  'users.create': 'Tạo người dùng',
  'users.assign_role': 'Gán vai trò cho người dùng',
  'roles.manage': 'Quản lý vai trò',
};

export function adminErrorMessage(cause: unknown) {
  const code = cause instanceof Error ? cause.message : 'request_failed';
  return errorLabels[code] ?? errorLabels.request_failed;
}

export function mapPermissionCatalog(permissionCatalog: Record<string, string>): AdminPermission[] {
  return Object.keys(permissionCatalog).map((key) => ({
    key,
    label: permissionLabels[key] ?? key,
  }));
}

export function filterRoles(roles: AdminRole[], search: string) {
  const normalized = search.trim().toLowerCase();
  return normalized
    ? roles.filter((role) => `${role.name} ${role.systemKey ?? ''}`.toLowerCase().includes(normalized))
    : roles;
}

export function filterUsers(users: AdminUser[], search: string) {
  const normalized = search.trim().toLowerCase();
  return normalized
    ? users.filter((user) => `${user.name} ${user.roleName ?? ''}`.toLowerCase().includes(normalized))
    : users;
}

export function countAssignedRoleUsers(roles: AdminRole[]) {
  return roles.reduce((total, role) => total + role.assignedUsers, 0);
}
