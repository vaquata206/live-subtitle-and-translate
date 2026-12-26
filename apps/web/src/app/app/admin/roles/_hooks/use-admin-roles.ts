'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from '@lst/ui/components/sonner';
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

      try {
        const userResult = await getAdminUsers();
        setUsers(userResult.users);
        setCanAssignRoles(userResult.canAssignRole);
        setUsersError('');
      } catch (cause) {
        setUsers([]);
        setCanAssignRoles(false);
        const message = adminErrorMessage(cause);
        setUsersError(message);
        showToast(message, 'error');
      }
    } finally {
      setBusy(false);
    }
  }, [showToast]);

  useEffect(() => {
    void Promise.resolve().then(refresh);
  }, [refresh]);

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
      await refresh();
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
      await refresh();
    } catch (cause) {
      showToast(adminErrorMessage(cause), 'error');
      await refresh();
    } finally {
      setAssigningUserId(null);
    }
  }

  return {
    roles,
    assignableRoles,
    users,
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
