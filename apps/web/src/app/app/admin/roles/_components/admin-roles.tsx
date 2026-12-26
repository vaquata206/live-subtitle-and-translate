'use client';

import { useState } from 'react';
import { Plus, ShieldCheck, UserRound, UsersRound } from 'lucide-react';
import { Badge } from '@lst/ui/components/badge';
import { Button } from '@lst/ui/components/button';
import { Card, CardContent, CardHeader, CardTitle } from '@lst/ui/components/card';
import { useAdminRoles } from '../_hooks/use-admin-roles';
import { countAssignedRoleUsers } from '../_lib/admin-roles-model';
import type { AdminRole } from '../_lib/admin-roles-types';
import { DeleteRoleDialog } from './delete-role-dialog';
import { RoleDialog } from './role-dialog';
import { RoleList } from './role-list';
import { UserList } from './user-list';
import { AdminRolesSkeleton } from './admin-roles-loading';
import styles from './admin-roles.module.css';

export default function AdminRolesPage() {
  const {
    roles,
    assignableRoles,
    users,
    usersTotalCount,
    userOffset,
    userSearch,
    userPageSize,
    usersLoading,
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
    saveRole,
    deleteRole,
    assignRole,
  } = useAdminRoles();
  const [activeTab, setActiveTab] = useState<'roles' | 'users'>('roles');
  const [roleDialogOpen, setRoleDialogOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<AdminRole | null>(null);
  const [confirmRole, setConfirmRole] = useState<AdminRole | null>(null);

  if (busy && !roles.length) return <AdminRolesSkeleton />;

  const roleUserCount = countAssignedRoleUsers(roles);

  function openCreateRole() {
    setEditingRole(null);
    setRoleDialogOpen(true);
  }

  function openEditRole(role: AdminRole) {
    if (role.systemKey === 'admin') return;
    setEditingRole(role);
    setRoleDialogOpen(true);
  }

  return (
    <main className={styles.page}>
      <header className={styles.pageHeading}>
        <div className={styles.headingRow}>
          <div>
            <h1>Vai trò và người dùng</h1>
            <p>Quản lý quyền truy cập và vai trò được gán cho tài khoản.</p>
          </div>
          {canManageRoles && (
            <Button type="button" onClick={openCreateRole}>
              <Plus size={16} aria-hidden="true" />
              Tạo vai trò
            </Button>
          )}
        </div>
      </header>

      {usersError && (
        <p role="status" className={styles.inlineNotice}>
          {usersError}
        </p>
      )}

      <section className={styles.summary} aria-label="Tóm tắt phân quyền">
        <Card className={styles.summaryCard}>
          <CardHeader className={styles.summaryHeader}>
            <span className={styles.summaryIcon}>
              <ShieldCheck size={18} aria-hidden="true" />
            </span>
            <div>
              <CardTitle>Vai trò</CardTitle>
              <p>Tập quyền truy cập</p>
            </div>
          </CardHeader>
          <CardContent className={styles.summaryValue}>{roles.length}</CardContent>
        </Card>
        <Card className={styles.summaryCard}>
          <CardHeader className={styles.summaryHeader}>
            <span className={styles.summaryIcon}>
              <UsersRound size={18} aria-hidden="true" />
            </span>
            <div>
              <CardTitle>Người dùng</CardTitle>
              <p>Trong danh sách quản trị</p>
            </div>
          </CardHeader>
          <CardContent className={styles.summaryValue}>{usersTotalCount}</CardContent>
        </Card>
        <Card className={styles.summaryCard}>
          <CardHeader className={styles.summaryHeader}>
            <span className={styles.summaryIcon}>
              <UserRound size={18} aria-hidden="true" />
            </span>
            <div>
              <CardTitle>Lượt gán vai trò</CardTitle>
              <p>Tổng trên toàn vai trò</p>
            </div>
          </CardHeader>
          <CardContent className={styles.summaryValue}>{roleUserCount}</CardContent>
        </Card>
      </section>

      <section className={styles.contentCard} aria-label="Quản lý vai trò và người dùng">
        <div className={styles.tabs} role="tablist" aria-label="Loại quản trị">
          <button type="button" role="tab" aria-selected={activeTab === 'roles'} onClick={() => setActiveTab('roles')}>
            Vai trò <Badge variant="secondary">{roles.length}</Badge>
          </button>
          <button type="button" role="tab" aria-selected={activeTab === 'users'} onClick={() => setActiveTab('users')}>
            Người dùng <Badge variant="secondary">{usersTotalCount}</Badge>
          </button>
        </div>

        {activeTab === 'roles' && (
          <div className={styles.tabPanel} role="tabpanel">
            <RoleList
              roles={roles}
              canManageRoles={canManageRoles}
              deletingRoleId={deletingRoleId}
              onEdit={openEditRole}
              onDelete={setConfirmRole}
            />
          </div>
        )}

        {activeTab === 'users' && (
          <div className={styles.tabPanel} role="tabpanel">
            <UserList
              users={users}
              totalCount={usersTotalCount}
              offset={userOffset}
              search={userSearch}
              pageSize={userPageSize}
              usersLoading={usersLoading}
              assignableRoles={assignableRoles}
              usersError={usersError}
              canAssignRoles={canAssignRoles}
              assigningUserId={assigningUserId}
              onPageChange={changeUserPage}
              onSearchChange={changeUserSearch}
              onAssignRole={(user, roleId) => void assignRole(user, roleId)}
            />
          </div>
        )}
      </section>

      <RoleDialog
        key={editingRole?.id ?? 'create-role'}
        open={roleDialogOpen}
        role={editingRole}
        permissions={permissions}
        saving={savingRole}
        onClose={() => setRoleDialogOpen(false)}
        onSubmit={(input) => saveRole(editingRole?.id ?? null, input)}
      />
      <DeleteRoleDialog
        key={confirmRole?.id ?? 'no-role'}
        role={confirmRole}
        deleting={Boolean(confirmRole && deletingRoleId === confirmRole.id)}
        onClose={() => setConfirmRole(null)}
        onConfirm={deleteRole}
      />
    </main>
  );
}
