import { ADMIN_USERS_PAGE_SIZE, AdminUsersResponseSchema, type AdminUsersResponse } from '@lst/protocol/auth';
import type { AdminRole, AssignableRole } from './admin-roles-types';

async function adminApi<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? 'request_failed');
  }
  return response.json() as Promise<T>;
}

export function getAdminRoles() {
  return adminApi<{ roles: AdminRole[]; permissionCatalog: Record<string, string> }>('/api/admin/roles');
}

export function getAssignableRoles() {
  return adminApi<{ roles: AssignableRole[] }>('/api/admin/roles/assignable');
}

export async function getAdminUsers(offset: number, search: string, signal?: AbortSignal): Promise<AdminUsersResponse> {
  const response = await adminApi<unknown>('/api/admin/users', {
    method: 'POST',
    body: JSON.stringify({ limit: ADMIN_USERS_PAGE_SIZE, offset, search }),
    signal,
    cache: 'no-store',
  });
  return AdminUsersResponseSchema.parse(response);
}

export function createAdminRole(input: { name: string; permissions: string[] }) {
  return adminApi<{ id: string }>('/api/admin/roles', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateAdminRole(roleId: string, input: { name: string; permissions: string[] }) {
  return adminApi<{ ok: true }>(`/api/admin/roles/${roleId}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export function deleteAdminRole(roleId: string) {
  return adminApi<{ ok: true }>(`/api/admin/roles/${roleId}`, {
    method: 'DELETE',
  });
}

export function assignAdminRole(userId: string, roleId: string) {
  return adminApi<{ ok: true }>(`/api/admin/users/${userId}/role`, {
    method: 'PATCH',
    body: JSON.stringify({ roleId }),
  });
}
