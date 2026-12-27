'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from '@lst/ui/components/sonner';
import { ADMIN_USERS_PAGE_SIZE } from '@lst/protocol/auth';
import {
  assignAdminRole,
  createAdminRole,
  deleteAdminRole,
  getAdminUserDetail,
  getAssignableRoles,
  getAdminRoles,
  getAdminUsers,
  updateAdminRole,
  updateAdminUserAccountState,
} from '../_lib/admin-roles-api';
import { adminErrorMessage, mapPermissionCatalog } from '../_lib/admin-roles-model';
import type {
  AdminPermission,
  AdminRole,
  AdminUser,
  AdminUserAccountAction,
  AdminUserDetail,
  AssignableRole,
} from '../_lib/admin-roles-types';

/**
 * Purpose: coordinate the admin roles/users screen's loading, selection, and mutation state.
 * Inputs: none; data is loaded through the existing protected admin API clients.
 * Output: role, user, selected-account, authorization, loading, and action handlers for the screen.
 * Errors: API failures are converted to localized visible state and shared Sonner feedback.
 * Side effects: performs browser API requests, aborts stale detail loads, and emits mutation toasts.
 * Constraints: server responses remain authoritative for permissions and all account-state rules.
 */
export function useAdminRoles() {
  const [roles, setRoles] = useState<AdminRole[]>([]);
  const [assignableRoles, setAssignableRoles] = useState<AssignableRole[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [usersTotalCount, setUsersTotalCount] = useState(0);
  const [userOffset, setUserOffset] = useState(0);
  const [userSearch, setUserSearch] = useState('');
  const [usersLoading, setUsersLoading] = useState(true);
  const usersRequest = useRef<AbortController | null>(null);
  const usersQuery = useRef({ offset: 0, search: '' });
  const selectedUserRequest = useRef<AbortController | null>(null);
  const accountActionInFlight = useRef(false);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [selectedUser, setSelectedUser] = useState<AdminUserDetail | null>(null);
  const [selectedUserLoading, setSelectedUserLoading] = useState(false);
  const [accountAction, setAccountAction] = useState<AdminUserAccountAction | null>(null);
  const [permissions, setPermissions] = useState<AdminPermission[]>([]);
  const [busy, setBusy] = useState(true);
  const [usersError, setUsersError] = useState('');
  const [canManageRoles, setCanManageRoles] = useState(false);
  const [canAssignRoles, setCanAssignRoles] = useState(false);
  const [canManageAccount, setCanManageAccount] = useState(false);
  const [savingRole, setSavingRole] = useState(false);
  const [deletingRoleId, setDeletingRoleId] = useState<string | null>(null);
  const [assigningUserId, setAssigningUserId] = useState<string | null>(null);
  const [accountActionUserId, setAccountActionUserId] = useState<string | null>(null);
  const showToast = useCallback((message: string, kind: 'success' | 'error' = 'success') => {
    if (kind === 'error') toast.error(message);
    else toast.success(message);
  }, []);

  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      try {
        const roleResult = await getAdminRoles();
        setRoles(roleResult.roles);
        setPermissions(mapPermissionCatalog(roleResult.permissionCatalog));
        setCanManageRoles(true);
      } catch (cause) {
        setRoles([]);
        setPermissions([]);
        setCanManageRoles(false);
        showToast(adminErrorMessage(cause), 'error');
      }

      try {
        const assignableResult = await getAssignableRoles();
        setAssignableRoles(assignableResult.roles);
      } catch (cause) {
        setAssignableRoles([]);
        showToast(adminErrorMessage(cause), 'error');
      }
    } finally {
      setBusy(false);
    }
  }, [showToast]);

  /**
   * Purpose: load a bounded, filtered page of users and its server-derived capabilities.
   * Inputs: zero-based offset and normalized search text.
   * Output: resolves when the list request settles and updates hook state.
   * Errors: displays a localized message and clears list/capability state on failure.
   * Side effects: performs a browser request and aborts any superseded list request.
   * Constraints: stale or aborted responses never replace the current list.
   */
  const loadUsers = useCallback(
    async (offset: number, search: string) => {
      usersRequest.current?.abort();
      const controller = new AbortController();
      usersRequest.current = controller;
      setUsersLoading(true);
      try {
        const userResult = await getAdminUsers(offset, search, controller.signal);
        if (controller.signal.aborted) return;
        setUsers(userResult.users);
        setUsersTotalCount(userResult.totalCount);
        setCanAssignRoles(userResult.canAssignRole);
        setCanManageAccount(userResult.canManageAccount);
        setUsersError('');
      } catch (cause) {
        if (controller.signal.aborted) return;
        setUsers([]);
        setUsersTotalCount(0);
        setCanAssignRoles(false);
        setCanManageAccount(false);
        const message = adminErrorMessage(cause);
        setUsersError(message);
        showToast(message, 'error');
      } finally {
        if (!controller.signal.aborted) setUsersLoading(false);
      }
    },
    [showToast],
  );

  /**
   * Purpose: load the selected account's allowlisted details and discard stale selections.
   * Inputs: selected account ID.
   * Output: resolves after the request settles; result is stored in hook state.
   * Errors: request and schema failures close the panel and show a localized error toast.
   * Side effects: fetches account details, aborts the previous request, and may dismiss the panel.
   * Constraints: only the latest non-aborted selection may update the displayed details.
   */
  const loadSelectedUser = useCallback(
    async (userId: string) => {
      selectedUserRequest.current?.abort();
      const controller = new AbortController();
      selectedUserRequest.current = controller;
      setSelectedUserLoading(true);
      setSelectedUser(null);
      try {
        const result = await getAdminUserDetail(userId, controller.signal);
        if (!controller.signal.aborted) setSelectedUser(result.user);
      } catch (cause) {
        if (controller.signal.aborted) return;
        // Dismiss only the current failed selection; aborted requests cannot close a newer panel.
        setSelectedUserId(null);
        setSelectedUser(null);
        showToast(adminErrorMessage(cause), 'error');
      } finally {
        if (!controller.signal.aborted) setSelectedUserLoading(false);
      }
    },
    [showToast],
  );

  // Stop a pending detail request if the roles screen is left before the server responds.
  useEffect(() => () => selectedUserRequest.current?.abort(), []);

  useEffect(() => {
    void Promise.resolve().then(refresh);
  }, [refresh]);

  useEffect(() => {
    const timer = setTimeout(() => void loadUsers(userOffset, userSearch), userSearch ? 300 : 0);
    return () => {
      clearTimeout(timer);
      usersRequest.current?.abort();
    };
  }, [loadUsers, userOffset, userSearch]);

  /**
   * Purpose: cancel detail loading and remove stale account information after selection is cleared.
   * Inputs: none.
   * Output: none.
   * Errors: none; an aborted request is intentionally ignored by loadSelectedUser.
   * Side effects: aborts the active detail request and resets detail loading state.
   * Constraints: call from an interaction or mutation handler, not while rendering.
   */
  function clearSelectedUser() {
    selectedUserRequest.current?.abort();
    setSelectedUser(null);
    setSelectedUserLoading(false);
  }

  /**
   * Purpose: select or clear the account whose details and actions are shown.
   * Inputs: account ID, or null to clear the current selection.
   * Output: none.
   * Errors: none; detail-load errors are reported by loadSelectedUser.
   * Side effects: updates selected-account state and starts or cancels detail loading.
   * Constraints: selection never grants permission to access or mutate an account.
   */
  function selectUser(userId: string | null) {
    const nextUserId = selectedUserId === userId ? null : userId;
    setSelectedUserId(nextUserId);
    if (nextUserId) void loadSelectedUser(nextUserId);
    else clearSelectedUser();
  }

  /**
   * Purpose: apply one authorized account-state action to the selected account.
   * Inputs: lock, unlock, or soft_delete action from the account detail controls.
   * Output: true after a completed server response; false when blocked or rejected.
   * Errors: closes the panel and maps server denials to a localized shared error toast.
   * Side effects: sends a mutation, updates list/detail state, and displays a toast.
   * Constraints: serializes submissions and relies on server-side user.manage and invariant checks.
   */
  async function performAccountAction(action: AdminUserAccountAction) {
    const userId = selectedUserId;
    if (!userId || !canManageAccount || accountActionInFlight.current) return false;
    accountActionInFlight.current = true;
    setAccountActionUserId(userId);
    setAccountAction(action);
    try {
      const result = await updateAdminUserAccountState(userId, action);
      // Remove soft-deleted users from the list; confirmed lock/unlock updates both visible representations.
      if (action === 'soft_delete' && result.changed) {
        setSelectedUserId(null);
        clearSelectedUser();
        showToast('Đã xóa mềm người dùng.');
        await loadUsers(usersQuery.current.offset, usersQuery.current.search);
      } else {
        if (action === 'lock' || action === 'unlock') {
          const status = action === 'lock' ? 'locked' : 'active';
          setUsers((current) => current.map((user) => (user.id === userId ? { ...user, status } : user)));
          setSelectedUser((current) => (current ? { ...current, status } : current));
        }
        showToast(
          result.changed
            ? action === 'lock'
              ? 'Đã khóa người dùng.'
              : 'Đã mở khóa người dùng.'
            : 'Trạng thái người dùng không thay đổi.',
        );
      }
      return true;
    } catch (cause) {
      const message = adminErrorMessage(cause);
      setSelectedUserId(null);
      clearSelectedUser();
      showToast(message, 'error');
      // A stale selection cannot remain actionable after another administrator removes its target.
      if (cause instanceof Error && ['account_deleted', 'not_found'].includes(cause.message)) {
        await loadUsers(usersQuery.current.offset, usersQuery.current.search);
      }
      return false;
    } finally {
      accountActionInFlight.current = false;
      setAccountActionUserId(null);
      setAccountAction(null);
    }
  }

  /**
   * Purpose: restart the current account-list query after search input changes.
   * Inputs: search text entered by the administrator.
   * Output: none.
   * Errors: list failures are handled by loadUsers.
   * Side effects: aborts stale list requests, clears selection, and updates query state.
   * Constraints: preserves the existing debounce and starts results from the first page.
   */
  function changeUserSearch(search: string) {
    if (search === userSearch && userOffset === 0) return;
    usersRequest.current?.abort();
    setSelectedUserId(null);
    clearSelectedUser();
    setUsersLoading(true);
    setUsersError('');
    usersQuery.current = { offset: 0, search };
    setUserOffset(0);
    setUserSearch(search);
  }

  /**
   * Purpose: switch the paginated admin account list to the requested offset.
   * Inputs: zero-based account-list offset.
   * Output: none.
   * Errors: list failures are handled by loadUsers.
   * Side effects: aborts stale list requests, clears selection, and updates query state.
   * Constraints: does nothing when the requested page is already active.
   */
  function changeUserPage(offset: number) {
    if (offset === userOffset) return;
    usersRequest.current?.abort();
    setSelectedUserId(null);
    clearSelectedUser();
    setUsersLoading(true);
    usersQuery.current = { ...usersQuery.current, offset };
    setUserOffset(offset);
  }

  async function saveRole(editingId: string | null, input: { name: string; permissions: string[] }) {
    if (savingRole) return false;
    setSavingRole(true);
    try {
      if (editingId) {
        await updateAdminRole(editingId, input);
        showToast('Đã cập nhật vai trò.');
      } else {
        await createAdminRole(input);
        showToast('Đã tạo vai trò.');
      }
      await Promise.all([refresh(), loadUsers(usersQuery.current.offset, usersQuery.current.search)]);
      return true;
    } catch (cause) {
      showToast(adminErrorMessage(cause), 'error');
      return false;
    } finally {
      setSavingRole(false);
    }
  }

  async function deleteRole(role: AdminRole) {
    if (deletingRoleId) return false;
    setDeletingRoleId(role.id);
    try {
      await deleteAdminRole(role.id);
      showToast('Đã xóa vai trò.');
      await refresh();
      return true;
    } catch (cause) {
      showToast(adminErrorMessage(cause), 'error');
      return false;
    } finally {
      setDeletingRoleId(null);
    }
  }

  async function assignRole(user: AdminUser, roleId: string) {
    if (assigningUserId) return;
    setAssigningUserId(user.id);
    try {
      await assignAdminRole(user.id, roleId);
      showToast('Đã cập nhật vai trò người dùng.');
      await Promise.all([refresh(), loadUsers(usersQuery.current.offset, usersQuery.current.search)]);
    } catch (cause) {
      showToast(adminErrorMessage(cause), 'error');
      await Promise.all([refresh(), loadUsers(usersQuery.current.offset, usersQuery.current.search)]);
    } finally {
      setAssigningUserId(null);
    }
  }

  return {
    roles,
    assignableRoles,
    users,
    usersTotalCount,
    userOffset,
    userSearch,
    usersLoading,
    userPageSize: ADMIN_USERS_PAGE_SIZE,
    changeUserPage,
    changeUserSearch,
    selectUser,
    performAccountAction,
    permissions,
    busy,
    usersError,
    canManageAccount,
    selectedUserId,
    selectedUser,
    selectedUserLoading,
    accountAction,
    accountActionUserId,
    canManageRoles,
    canAssignRoles,
    savingRole,
    deletingRoleId,
    assigningUserId,
    refresh,
    saveRole,
    deleteRole,
    assignRole,
  };
}
