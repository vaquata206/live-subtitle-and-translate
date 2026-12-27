import type { AdminUserDetailResponse, AdminUsersResponse } from '@lst/protocol/auth';

export type AdminRole = {
  id: string;
  name: string;
  systemKey: string | null;
  permissions: string[];
  assignedUsers: number;
};

export type AdminUser = AdminUsersResponse['users'][number];
export type AdminUserDetail = AdminUserDetailResponse['user'];
export type AdminUserAccountAction = 'lock' | 'unlock' | 'soft_delete';

export type AdminPermission = {
  key: string;
  label: string;
};

export type AssignableRole = {
  id: string;
  name: string;
};
