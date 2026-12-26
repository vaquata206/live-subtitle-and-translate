import { ADMIN_USERS_PAGE_SIZE, AdminUsersResponseSchema, type AdminUsersResponse } from '@lst/protocol/auth';
import { requestJson } from '@/lib/api-client';
import type { AdminRole, AssignableRole } from './admin-roles-types';

export function getAdminRoles() {
  return requestJson<{ roles: AdminRole[]; permissionCatalog: Record<string, string> }>('/api/admin/roles');
}

export function getAssignableRoles() {
  return requestJson<{ roles: AssignableRole[] }>('/api/admin/roles/assignable');
}

export async function getAdminUsers(offset: number, search: string, signal?: AbortSignal): Promise<AdminUsersResponse> {
  const response = await requestJson('/api/admin/users', {
    method: 'POST',
    json: { limit: ADMIN_USERS_PAGE_SIZE, offset, search },
    signal,
    cache: 'no-store',
  });
  return AdminUsersResponseSchema.parse(response);
}

export function createAdminRole(input: { name: string; permissions: string[] }) {
  return requestJson<{ id: string }>('/api/admin/roles', {
    method: 'POST',
    json: input,
  });
}

export function updateAdminRole(roleId: string, input: { name: string; permissions: string[] }) {
  return requestJson<{ ok: true }>(`/api/admin/roles/${roleId}`, {
    method: 'PATCH',
    json: input,
  });
}

export function deleteAdminRole(roleId: string) {
  return requestJson<{ ok: true }>(`/api/admin/roles/${roleId}`, {
    method: 'DELETE',
  });
}

export function assignAdminRole(userId: string, roleId: string) {
  return requestJson<{ ok: true }>(`/api/admin/users/${userId}/role`, {
    method: 'PATCH',
    json: { roleId },
  });
}
