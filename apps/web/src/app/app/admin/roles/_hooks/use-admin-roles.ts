'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from '@lst/ui/components/sonner';
import { ADMIN_USERS_PAGE_SIZE } from '@lst/protocol/auth';
import {
  assignAdminRole,
  createAdminRole,
  deleteAdminRole,
  getAssignableRoles,
  getAdminRoles,
  getAdminUsers,
  updateAdminRole,
} from '../_lib/admin-roles-api';
import { adminErrorMessage, mapPermissionCatalog } from '../_lib/admin-roles-model';
import type { AdminPermission, AdminRole, AdminUser, AssignableRole } from '../_lib/admin-roles-types';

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
  const [permissions, setPermissions] = useState<AdminPermission[]>([]);
  const [busy, setBusy] = useState(true);
  const [usersError, setUsersError] = useState('');
  const [canManageRoles, setCanManageRoles] = useState(false);
  const [canAssignRoles, setCanAssignRoles] = useState(false);
  const [savingRole, setSavingRole] = useState(false);
  const [deletingRoleId, setDeletingRoleId] = useState<string | null>(null);
  const [assigningUserId, setAssigningUserId] = useState<string | null>(null);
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
        setUsersError('');
      } catch (cause) {
        if (controller.signal.aborted) return;
        setUsers([]);
        setUsersTotalCount(0);
        setCanAssignRoles(false);
        const message = adminErrorMessage(cause);
        setUsersError(message);
        showToast(message, 'error');
      } finally {
        if (!controller.signal.aborted) setUsersLoading(false);
      }
    },
    [showToast],
  );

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

  function changeUserSearch(search: string) {
    if (search === userSearch && userOffset === 0) return;
    usersRequest.current?.abort();
    setUsersLoading(true);
    setUsersError('');
    usersQuery.current = { offset: 0, search };
    setUserOffset(0);
    setUserSearch(search);
  }

  function changeUserPage(offset: number) {
    if (offset === userOffset) return;
    usersRequest.current?.abort();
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
    permissions,
    busy,
    usersError,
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
