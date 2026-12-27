import type { AdminPermission, AdminRole } from './admin-roles-types';

const errorLabels: Record<string, string> = {
  unauthorized: 'Bạn cần đăng nhập lại.',
  forbidden: 'Người dùng chưa được cấp quyền thực hiện thao tác này.',
  permission_denied: 'Bạn chưa có quyền quản lý trạng thái người dùng.',
  self_action_denied: 'Bạn không thể tự khóa hoặc xóa mềm người dùng của mình.',
  permission_delegation_denied: 'Chỉ có thể cấp các quyền mà bạn đang có.',
  system_role_immutable: 'Vai trò hệ thống này không thể sửa hoặc xóa.',
  role_has_users: 'Hãy chuyển người dùng sang vai trò khác trước khi xóa.',
  last_admin_required: 'Hệ thống phải luôn còn ít nhất một quản trị viên.',
  account_deleted: 'Người dùng này đã được xóa mềm và không thể thay đổi trạng thái.',
  not_found: 'Không tìm thấy người dùng. Danh sách sẽ được làm mới.',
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
  'user.manage': 'Quản lý trạng thái người dùng',
};

/**
 * Purpose: describe a user's server-provided state consistently across the list and details.
 * Inputs: account status from the API, or undefined when an older server omits it.
 * Output: a localized status label without assuming an unknown user's state.
 * Errors: none.
 * Side effects: none.
 * Constraints: deleted users are normally excluded from the list.
 */
export function userStatusLabel(status: 'active' | 'locked' | 'deleted' | undefined) {
  if (status === 'active') return 'Đang hoạt động';
  if (status === 'locked') return 'Đã khóa';
  if (status === 'deleted') return 'Đã xóa mềm';
  return 'Không rõ trạng thái';
}

/**
 * Purpose: describe the sign-in methods recorded for a user without claiming their registration origin.
 * Inputs: linked provider identifiers and optional password marker, or undefined from an older server.
 * Output: a Vietnamese label listing methods or explaining when none are known.
 * Errors: none.
 * Side effects: none.
 * Constraints: unknown provider identifiers remain visible; absence of metadata is never inferred as Google.
 */
export function authMethodsLabel(methods: string[] | undefined) {
  if (!methods) return 'Không rõ';
  if (methods.length === 0) return 'Chưa ghi nhận phương thức';
  return methods
    .map((method) => (method === 'google' ? 'Google' : method === 'password' ? 'Mật khẩu' : method))
    .join(', ');
}

/**
 * Purpose: translate known server error codes into safe Vietnamese admin feedback.
 * Inputs: an unknown thrown value from a browser API request.
 * Output: a localized message with no server response body or sensitive data.
 * Errors: none; unrecognized values use the generic request-failed message.
 * Side effects: none.
 * Constraints: only the Error.message code is inspected; arbitrary error text is not displayed.
 */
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

export function countAssignedRoleUsers(roles: AdminRole[]) {
  return roles.reduce((total, role) => total + role.assignedUsers, 0);
}
