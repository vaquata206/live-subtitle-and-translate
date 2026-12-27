'use client';

import { useState } from 'react';
import { LoaderCircle, Pencil, Search, ShieldCheck, Trash2 } from 'lucide-react';
import { Badge } from '@lst/ui/components/badge';
import { Button } from '@lst/ui/components/button';
import { filterRoles } from '../_lib/admin-roles-model';
import type { AdminRole } from '../_lib/admin-roles-types';
import styles from './admin-roles.module.css';

type RoleListProps = {
  roles: AdminRole[];
  canManageRoles: boolean;
  deletingRoleId: string | null;
  onEdit: (role: AdminRole) => void;
  onDelete: (role: AdminRole) => void;
};

/**
 * Purpose: display and filter manageable roles with edit and deletion actions.
 * Inputs: roles, permission and deletion state, and edit/delete callbacks.
 * Output: the filtered role list or an explicit permission/empty state.
 * Errors: none.
 * Side effects: updates the local filter and delegates role actions to the caller.
 * Constraints: system roles cannot be deleted and the administrator role cannot be edited.
 */
export function RoleList({ roles, canManageRoles, deletingRoleId, onEdit, onDelete }: RoleListProps) {
  const [search, setSearch] = useState('');
  const filteredRoles = filterRoles(roles, search);

  if (!canManageRoles) {
    return (
      <div className={styles.emptyState}>
        <ShieldCheck size={24} aria-hidden="true" />
        <h2>Chưa có quyền quản lý vai trò</h2>
        <p>Bạn không thể xem hoặc thay đổi danh sách vai trò.</p>
      </div>
    );
  }

  return (
    <>
      <div className={styles.toolbar}>
        <label className={styles.searchField}>
          <Search size={16} aria-hidden="true" />
          <span className={styles.srOnly}>Tìm vai trò</span>
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm vai trò..." />
        </label>
        <p>{filteredRoles.length} vai trò</p>
      </div>
      {filteredRoles.length === 0 ? (
        <div className={styles.emptyState}>
          <ShieldCheck size={24} aria-hidden="true" />
          <h2>Không tìm thấy vai trò</h2>
          <p>Thử tên vai trò khác hoặc tạo vai trò mới.</p>
        </div>
      ) : (
        <div className={styles.roleList}>
          {filteredRoles.map((role) => (
            <article className={styles.roleRow} key={role.id}>
              <span className={styles.roleIcon}>
                <ShieldCheck size={18} aria-hidden="true" />
              </span>
              <div className={styles.roleInfo}>
                <div className={styles.roleNameLine}>
                  <h3>{role.name}</h3>
                  {role.systemKey && <Badge variant="outline">Vai trò hệ thống</Badge>}
                </div>
                <p>
                  {role.permissions.length} quyền · {role.assignedUsers} người dùng
                </p>
              </div>
              <div className={styles.rowActions}>
                {role.systemKey !== 'admin' && (
                  <Button type="button" variant="outline" size="sm" onClick={() => onEdit(role)}>
                    <Pencil size={15} aria-hidden="true" /> Sửa
                  </Button>
                )}
                {!role.systemKey && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Xóa vai trò ${role.name}`}
                    disabled={deletingRoleId === role.id}
                    onClick={() => onDelete(role)}
                  >
                    {deletingRoleId === role.id ? (
                      <LoaderCircle className={styles.spinner} size={16} aria-hidden="true" />
                    ) : (
                      <Trash2 size={16} aria-hidden="true" />
                    )}
                  </Button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </>
  );
}
