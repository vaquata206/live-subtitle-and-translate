'use client';

import { LoaderCircle, Search, UserRound } from 'lucide-react';
import type { AdminUser, AssignableRole } from '../_lib/admin-roles-types';
import styles from './admin-roles.module.css';

type UserListProps = {
  users: AdminUser[];
  totalCount: number;
  offset: number;
  search: string;
  pageSize: number;
  usersLoading: boolean;
  assignableRoles: AssignableRole[];
  usersError: string;
  canAssignRoles: boolean;
  assigningUserId: string | null;
  onPageChange: (offset: number) => void;
  onSearchChange: (search: string) => void;
  onAssignRole: (user: AdminUser, roleId: string) => void;
};

export function UserList({
  users,
  totalCount,
  offset,
  search,
  pageSize,
  usersLoading,
  assignableRoles,
  usersError,
  canAssignRoles,
  assigningUserId,
  onPageChange,
  onSearchChange,
  onAssignRole,
}: UserListProps) {
  const pageCount = Math.ceil(totalCount / pageSize);
  const currentPage = pageCount === 0 ? 0 : Math.floor(offset / pageSize) + 1;

  return (
    <>
      <div className={styles.toolbar}>
        <label className={styles.searchField}>
          <Search size={16} aria-hidden="true" />
          <span className={styles.srOnly}>Tìm người dùng</span>
          <input
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            maxLength={254}
            placeholder="Tìm tên, email hoặc vai trò..."
          />
        </label>
        <p>{usersLoading ? 'Đang tải...' : `${totalCount} người dùng`}</p>
      </div>
      {usersError ? (
        <div className={styles.emptyState}>
          <p role="status">{usersError}</p>
        </div>
      ) : users.length === 0 && !usersLoading ? (
        <div className={styles.emptyState}>
          <UserRound size={24} aria-hidden="true" />
          <h2>Không tìm thấy người dùng</h2>
          <p>Thử tên, email hoặc vai trò khác.</p>
        </div>
      ) : (
        <div className={styles.userList} aria-busy={usersLoading}>
          {users.map((user) => (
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
                <p>
                  {user.email}
                  {user.isCurrentUser && ' · Tài khoản hiện tại'}
                </p>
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
                  disabled={usersLoading || !canAssignRoles || user.isCurrentUser || assigningUserId === user.id}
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
      <p className={styles.limitNote}>Mỗi trang hiển thị tối đa 25 tài khoản.</p>
      {!canAssignRoles && <p className={styles.permissionNote}>Tài khoản của bạn chưa có quyền gán vai trò.</p>}
      {canAssignRoles && assignableRoles.length === 0 && (
        <p className={styles.permissionNote}>Bạn chưa thể gán vai trò nào với các quyền hiện có.</p>
      )}
      <nav className={styles.pagination} aria-label="Phân trang người dùng" aria-busy={usersLoading}>
        <button
          type="button"
          onClick={() => onPageChange(Math.max(0, offset - pageSize))}
          disabled={usersLoading || offset === 0}
          aria-label="Trang trước"
        >
          Trang trước
        </button>
        <p role="status" aria-live="polite">
          {usersLoading ? 'Đang tải...' : `Trang ${currentPage} / ${pageCount}`}
        </p>
        <button
          type="button"
          onClick={() => onPageChange(offset + pageSize)}
          disabled={usersLoading || offset + users.length >= totalCount}
          aria-label="Trang sau"
        >
          Trang sau
        </button>
      </nav>
    </>
  );
}
