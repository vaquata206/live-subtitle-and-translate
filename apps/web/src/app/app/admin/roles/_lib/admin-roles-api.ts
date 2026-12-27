import {
  ADMIN_USERS_PAGE_SIZE,
  AdminUserAccountStateResponseSchema,
  AdminUserDetailResponseSchema,
  AdminUsersResponseSchema,
  type AdminUserAccountStateResponse,
  type AdminUserDetailResponse,
  type AdminUsersResponse,
} from '@lst/protocol/auth';
import { requestJson } from '@/lib/api-client';
import type { AdminRole, AdminUserAccountAction, AssignableRole } from './admin-roles-types';

export function getAdminRoles() {
  return requestJson<{ roles: AdminRole[]; permissionCatalog: Record<string, string> }>('/api/admin/roles');
}

export function getAssignableRoles() {
  return requestJson<{ roles: AssignableRole[] }>('/api/admin/roles/assignable');
}

/**
 * Purpose: retrieve a paginated user list with status and linked sign-in methods when supported.
 * Inputs: page offset, search text, and optional abort signal.
 * Output: runtime-validated user list and capabilities; older servers may omit user status.
 * Errors: propagates HTTP, network, abort, and response-schema failures.
 * Side effects: performs a no-store POST request with a backward-compatible status preference.
 * Constraints: older clients and servers can continue using the original response shape.
 */
export async function getAdminUsers(offset: number, search: string, signal?: AbortSignal): Promise<AdminUsersResponse> {
  const response = await requestJson('/api/admin/users', {
    method: 'POST',
    json: { limit: ADMIN_USERS_PAGE_SIZE, offset, search },
    headers: { 'x-lst-include-user-status': '1', 'x-lst-include-auth-methods': '1' },
    signal,
    cache: 'no-store',
  });
  return AdminUsersResponseSchema.parse(response);
}

/**
 * Purpose: fetch and runtime-validate the selected account's allowlisted detail fields.
 * Inputs: account ID and optional abort signal for selection changes.
 * Output: validated account detail response with linked sign-in methods when supported.
 * Errors: propagates HTTP, network, abort, and response-schema errors.
 * Side effects: performs a no-store browser request to the account-detail endpoint.
 * Constraints: never requests or returns fields outside AdminUserDetailResponseSchema.
 */
export async function getAdminUserDetail(userId: string, signal?: AbortSignal): Promise<AdminUserDetailResponse> {
  const response = await requestJson(`/api/admin/users/${encodeURIComponent(userId)}`, {
    signal,
    cache: 'no-store',
    headers: { 'x-lst-include-auth-methods': '1' },
  });
  return AdminUserDetailResponseSchema.parse(response);
}

/**
 * Purpose: submit one account lock, unlock, or soft-delete action and validate its result.
 * Inputs: target account ID and a contract-defined account-state action.
 * Output: validated response indicating whether the state changed.
 * Errors: propagates HTTP, network, and response-schema errors from the request.
 * Side effects: performs a PATCH request to the protected account-state endpoint.
 * Constraints: the server remains authoritative for permission, self-action, and last-admin rules.
 */
export async function updateAdminUserAccountState(
  userId: string,
  action: AdminUserAccountAction,
): Promise<AdminUserAccountStateResponse> {
  const response = await requestJson(`/api/admin/users/${encodeURIComponent(userId)}`, {
    method: 'PATCH',
    json: { action },
  });
  return AdminUserAccountStateResponseSchema.parse(response);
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
