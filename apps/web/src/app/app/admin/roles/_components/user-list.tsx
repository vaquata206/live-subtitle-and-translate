'use client';

import { useState } from 'react';
import { LoaderCircle, Search, UserRound } from 'lucide-react';
import { filterUsers } from '../_lib/admin-roles-model';
import type { AdminUser, AssignableRole } from '../_lib/admin-roles-types';
import styles from './admin-roles.module.css';

type UserListProps = {
  users: AdminUser[];
  assignableRoles: AssignableRole[];
  usersError: string;
  canAssignRoles: boolean;
  assigningUserId: string | null;
  onAssignRole: (user: AdminUser, roleId: string) => void;
};

export function UserList({
  users,
  assignableRoles,
  usersError,
  canAssignRoles,
  assigningUserId,
  onAssignRole,
}: UserListProps) {
  const [search, setSearch] = useState('');
  const filteredUsers = filterUsers(users, search);

  if (usersError) {
    return (
      <div className={styles.emptyState}>
        <p role="status">{usersError}</p>
      </div>
    );
  }

  return (
    <>
      <div className={styles.toolbar}>
        <label className={styles.searchField}>
          <Search size={16} aria-hidden="true" />
          <span className={styles.srOnly}>Tìm người dùng</span>
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Tìm tên hoặc vai trò..."
          />
        </label>
        <p>{filteredUsers.length} người dùng</p>
      </div>
      {filteredUsers.length === 0 ? (
        <div className={styles.emptyState}>
          <UserRound size={24} aria-hidden="true" />
          <h2>Không tìm thấy người dùng</h2>
          <p>Thử tên người dùng hoặc vai trò khác.</p>
        </div>
      ) : (
        <div className={styles.userList}>
          {filteredUsers.map((user) => (
            <article
              className={`${styles.userRow}${assigningUserId === user.id ? ` ${styles.updatingRow}` : ''}`}
              key={user.id}
              aria-busy={assigningUserId === user.id}
            >
              <span className={styles.avatar} aria-hidden="true">
                {user.name.trim().charAt(0).toUpperCase()}
              </span>
              <div className={styles.userInfo}>
                <h3>{user.name}</h3>
                <p>{user.isCurrentUser ? 'Tài khoản hiện tại' : 'Tài khoản trong hệ thống'}</p>
              </div>
              <label className={styles.roleSelect}>
                <span>
                  {assigningUserId === user.id && (
                    <LoaderCircle className={styles.spinner} size={14} aria-hidden="true" />
                  )}
                  {assigningUserId === user.id ? 'Đang cập nhật...' : 'Vai trò'}
                </span>
                <select
                  aria-label={`Vai trò của ${user.name}`}
                  value={user.roleId ?? ''}
                  disabled={!canAssignRoles || user.isCurrentUser || assigningUserId === user.id}
                  onChange={(event) => onAssignRole(user, event.target.value)}
                >
                  <option value="" disabled>
                    Chọn vai trò
                  </option>
                  {assignableRoles.map((role) => (
                    <option key={role.id} value={role.id}>
                      {role.name}
                    </option>
                  ))}
                </select>
              </label>
            </article>
          ))}
        </div>
      )}
      <p className={styles.limitNote}>Danh sách hiển thị tối đa 100 tài khoản và không hiển thị email.</p>
      {!canAssignRoles && <p className={styles.permissionNote}>Tài khoản của bạn chưa có quyền gán vai trò.</p>}
      {canAssignRoles && assignableRoles.length === 0 && (
        <p className={styles.permissionNote}>Bạn chưa thể gán vai trò nào với các quyền hiện có.</p>
      )}
    </>
  );
}
