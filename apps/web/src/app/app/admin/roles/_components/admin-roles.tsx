'use client';

import { useState } from 'react';
import { Plus, ShieldCheck, UserRound, UsersRound } from 'lucide-react';
import { Badge } from '@lst/ui/components/badge';
import { Button } from '@lst/ui/components/button';
import { Card, CardContent, CardHeader, CardTitle } from '@lst/ui/components/card';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@lst/ui/components/sheet';
import { useAdminRoles } from '../_hooks/use-admin-roles';
import { countAssignedRoleUsers } from '../_lib/admin-roles-model';
import type { AdminRole } from '../_lib/admin-roles-types';
import { DeleteRoleDialog } from './delete-role-dialog';
import { AccountDetailPanel } from './account-detail-panel';
import { DeleteAccountDialog } from './delete-account-dialog';
import { RoleDialog } from './role-dialog';
import { RoleList } from './role-list';
import { UserList } from './user-list';
import { AdminRolesSkeleton } from './admin-roles-loading';
import styles from './admin-roles.module.css';

/**
 * Purpose: render the existing admin role screen with selectable, permission-aware account management.
 * Inputs: none; role, user, selection, and mutation state come from useAdminRoles.
 * Output: the roles/users workspace, account-detail Sheet, and shared confirmation dialogs.
 * Errors: list errors remain visible; detail and mutation errors use shared toast feedback.
 * Side effects: none directly; user interactions are delegated to the admin roles hook.
 * Constraints: reuse the existing shell, preserve role assignment, and offer no account restoration.
 */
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
    selectUser,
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
    saveRole,
    deleteRole,
    assignRole,
    performAccountAction,
  } = useAdminRoles();
  const [activeTab, setActiveTab] = useState<'roles' | 'users'>('roles');
  const [roleDialogOpen, setRoleDialogOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<AdminRole | null>(null);
  const [confirmRole, setConfirmRole] = useState<AdminRole | null>(null);
  const [deleteAccountName, setDeleteAccountName] = useState<string | null>(null);

  if (busy && !roles.length) return <AdminRolesSkeleton />;

  const roleUserCount = countAssignedRoleUsers(roles);

  function openCreateRole() {
    setEditingRole(null);
    setRoleDialogOpen(true);
  }

  /**
   * Purpose: switch between role and user management without retaining a hidden account selection.
   * Inputs: the tab to display.
   * Output: none.
   * Errors: none.
   * Side effects: updates the active tab and clears account detail state when leaving users.
   * Constraints: selecting the users tab preserves the current list and opens no panel until a row is chosen.
   */
  function changeActiveTab(tab: 'roles' | 'users') {
    if (tab === 'roles') selectUser(null);
    setActiveTab(tab);
  }

  /**
   * Purpose: synchronize Sheet dismissal with the selected account detail state.
   * Inputs: the next open state reported by the shared Sheet primitive.
   * Output: none.
   * Errors: none.
   * Side effects: clears the selected account when the panel closes.
   * Constraints: opening remains driven by selecting a user row.
   */
  function handleAccountSheetOpenChange(open: boolean) {
    if (!open) selectUser(null);
  }

  function openEditRole(role: AdminRole) {
    if (role.systemKey === 'admin') return;
    setEditingRole(role);
    setRoleDialogOpen(true);
  }

  /**
   * Purpose: open the shared confirmation dialog for the selected account's soft deletion.
   * Inputs: none; the selected detail supplies the display name.
   * Output: none.
   * Errors: none.
   * Side effects: sets the target name that controls the confirmation dialog.
   * Constraints: the panel only exposes this action when server permission and self-action rules allow it.
   */
  function openDeleteAccountConfirmation() {
    setDeleteAccountName(selectedUser?.name ?? 'Người dùng');
  }

  /**
   * Purpose: run the selected account's confirmed soft-delete action.
   * Inputs: none; the account ID is held by the admin hook.
   * Output: true after a completed server response; false after a blocked or rejected action.
   * Errors: the hook closes the panel and displays mapped server failures in a toast.
   * Side effects: performs the mutation and clears the confirmation target on failure.
   * Constraints: server-side permission and final-admin rules remain authoritative.
   */
  async function confirmDeleteAccount() {
    const deleted = await performAccountAction('soft_delete');
    if (!deleted) setDeleteAccountName(null);
    return deleted;
  }

  /**
   * Purpose: clear the target so the shared account confirmation dialog closes.
   * Inputs: none.
   * Output: none.
   * Errors: none.
   * Side effects: clears the dialog target state.
   * Constraints: does not alter account data.
   */
  function closeDeleteAccountConfirmation() {
    setDeleteAccountName(null);
  }

  return (
    <main className={styles.page}>
      <header className={styles.pageHeading}>
        <div className={styles.headingRow}>
          <div>
            <h1>Vai trò và người dùng</h1>
            <p>Quản lý quyền truy cập và vai trò được gán cho người dùng.</p>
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
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'roles'}
            onClick={() => changeActiveTab('roles')}
          >
            Vai trò <Badge variant="secondary">{roles.length}</Badge>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'users'}
            onClick={() => changeActiveTab('users')}
          >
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
            <div className={styles.userManagementLayout}>
              <UserList
                users={users}
                selectedUserId={selectedUserId}
                totalCount={usersTotalCount}
                offset={userOffset}
                search={userSearch}
                pageSize={userPageSize}
                usersLoading={usersLoading}
                assignableRoles={assignableRoles}
                usersError={usersError}
                canAssignRoles={canAssignRoles}
                assigningUserId={assigningUserId}
                accountActionUserId={accountActionUserId}
                onPageChange={changeUserPage}
                onSearchChange={changeUserSearch}
                onSelectUser={selectUser}
                onAssignRole={(user, roleId) => void assignRole(user, roleId)}
              />
              <Sheet open={Boolean(selectedUserId)} onOpenChange={handleAccountSheetOpenChange}>
                <SheetContent side="right" className="w-full max-w-md overflow-y-auto p-6 sm:max-w-md">
                  <SheetTitle className="sr-only">Chi tiết người dùng</SheetTitle>
                  <SheetDescription className="sr-only">
                    Thông tin và thao tác của người dùng được chọn.
                  </SheetDescription>
                  <AccountDetailPanel
                    selectedUserId={selectedUserId}
                    user={selectedUser}
                    loading={selectedUserLoading}
                    canManageAccount={canManageAccount}
                    isCurrentUser={Boolean(users.find((user) => user.id === selectedUserId)?.isCurrentUser)}
                    actionLoading={accountActionUserId === selectedUserId || assigningUserId === selectedUserId}
                    action={accountAction}
                    onAction={performAccountAction}
                    onDelete={openDeleteAccountConfirmation}
                  />
                </SheetContent>
              </Sheet>
            </div>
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
      <DeleteAccountDialog
        accountName={deleteAccountName}
        deleting={Boolean(accountActionUserId)}
        onClose={closeDeleteAccountConfirmation}
        onConfirm={confirmDeleteAccount}
      />
    </main>
  );
}
