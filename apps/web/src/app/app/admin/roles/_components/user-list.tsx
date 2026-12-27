'use client';

import { LoaderCircle, Search, UserRound } from 'lucide-react';
import { Badge } from '@lst/ui/components/badge';
import { GoogleMark } from '@lst/ui/components/google-mark';
import { Skeleton } from '@lst/ui/components/skeleton';
import { userStatusLabel } from '../_lib/admin-roles-model';
import type { AdminUser, AssignableRole } from '../_lib/admin-roles-types';
import styles from './admin-roles.module.css';

type UserListProps = {
  users: AdminUser[];
  selectedUserId: string | null;
  totalCount: number;
  offset: number;
  search: string;
  pageSize: number;
  usersLoading: boolean;
  assignableRoles: AssignableRole[];
  usersError: string;
  canAssignRoles: boolean;
  assigningUserId: string | null;
  accountActionUserId: string | null;
  onPageChange: (offset: number) => void;
  onSearchChange: (search: string) => void;
  onSelectUser: (userId: string | null) => void;
  onAssignRole: (user: AdminUser, roleId: string) => void;
};

/**
 * Purpose: render a searchable, paginated account list with keyboard-accessible detail selection.
 * Inputs: list/query state, role-assignment state, selected account, and parent-owned callbacks.
 * Output: list controls and account rows inside the admin users workspace.
 * Errors: renders the provided list error state; it does not initiate network requests.
 * Side effects: invokes search, pagination, selection, and role-assignment callbacks.
 * Constraints: the row-wide selection button leaves role assignment independent and rows stay stable while loading.
 */
export function UserList({
  users,
  selectedUserId,
  totalCount,
  offset,
  search,
  pageSize,
  usersLoading,
  assignableRoles,
  usersError,
  canAssignRoles,
  assigningUserId,
  accountActionUserId,
  onPageChange,
  onSearchChange,
  onSelectUser,
  onAssignRole,
}: UserListProps) {
  const pageCount = Math.ceil(totalCount / pageSize);
  const currentPage = pageCount === 0 ? 0 : Math.floor(offset / pageSize) + 1;

  return (
    <div className={styles.usersListColumn}>
      <div className={styles.toolbar}>
        <label className={styles.searchField}>
          <Search size={16} aria-hidden="true" />
          <span className={styles.srOnly}>Tìm người dùng</span>
          <input
            value={search}
            disabled={Boolean(accountActionUserId)}
            onChange={(event) => onSearchChange(event.target.value)}
            maxLength={254}
            placeholder="Tìm tên, email hoặc vai trò..."
          />
        </label>
        {usersLoading ? <Skeleton className="h-4 w-20 shrink-0" aria-hidden="true" /> : <p>{totalCount} người dùng</p>}
      </div>
      <span className={styles.srOnly} role="status" aria-live="polite">
        {usersLoading ? 'Đang tải danh sách người dùng' : ''}
      </span>
      {usersError ? (
        <div className={styles.emptyState}>
          <p role="status">{usersError}</p>
        </div>
      ) : usersLoading && users.length === 0 ? (
        <div className={styles.userList} role="region" aria-busy="true" aria-label="Danh sách người dùng">
          {[0, 1, 2, 3].map((row) => (
            <div className={styles.userRow} key={row} aria-hidden="true">
              <div className="flex min-w-0 items-center gap-3">
                <Skeleton className="size-10 shrink-0 rounded-full" />
                <div className="grid min-w-0 gap-2">
                  <Skeleton className="h-4 w-32 max-w-full" />
                  <Skeleton className="h-3 w-44 max-w-full" />
                </div>
              </div>
              <Skeleton className="h-9 w-28 max-w-full" />
            </div>
          ))}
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
              className={`${styles.userRow} ${styles.userAccountRow}${
                assigningUserId === user.id || accountActionUserId === user.id ? ` ${styles.updatingRow}` : ''
              }`}
              key={user.id}
              aria-busy={assigningUserId === user.id || accountActionUserId === user.id}
            >
              <button
                type="button"
                className={styles.userSelection}
                aria-pressed={selectedUserId === user.id}
                disabled={Boolean(accountActionUserId)}
                onClick={() => onSelectUser(user.id)}
              >
                <span className={styles.srOnly}>Xem chi tiết</span>
                <span className={styles.avatar} aria-hidden="true">
                  {user.name.trim().charAt(0).toUpperCase()}
                </span>
                <span className={styles.userInfo}>
                  <span role="heading" aria-level={3}>
                    {user.name}
                  </span>
                  <span>
                    {user.email}
                    {user.isCurrentUser && ' · Người dùng hiện tại'}
                  </span>
                </span>
                {user.authMethods?.includes('google') && (
                  <Badge id={`user-google-${user.id}`} variant="outline">
                    <GoogleMark className="size-3" />
                    Google
                  </Badge>
                )}
                <Badge id={`user-status-${user.id}`} variant={user.status === 'active' ? 'secondary' : 'outline'}>
                  {userStatusLabel(user.status)}
                </Badge>
              </button>
              <label className={styles.roleSelect}>
                <span>
                  {(assigningUserId === user.id || accountActionUserId === user.id) && (
                    <LoaderCircle className={styles.spinner} size={14} aria-hidden="true" />
                  )}
                  {assigningUserId === user.id || accountActionUserId === user.id ? 'Đang cập nhật...' : 'Vai trò'}
                </span>
                <select
                  aria-label={`Vai trò của ${user.name}`}
                  value={user.roleId ?? ''}
                  disabled={
                    usersLoading ||
                    !canAssignRoles ||
                    user.isCurrentUser ||
                    assigningUserId === user.id ||
                    accountActionUserId === user.id
                  }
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
      <p className={styles.limitNote}>Mỗi trang hiển thị tối đa 25 người dùng.</p>
      {!canAssignRoles && <p className={styles.permissionNote}>Bạn chưa có quyền gán vai trò.</p>}
      {canAssignRoles && assignableRoles.length === 0 && (
        <p className={styles.permissionNote}>Bạn chưa thể gán vai trò nào với các quyền hiện có.</p>
      )}
      <nav className={styles.pagination} aria-label="Phân trang người dùng" aria-busy={usersLoading}>
        <button
          type="button"
          onClick={() => onPageChange(Math.max(0, offset - pageSize))}
          disabled={usersLoading || Boolean(accountActionUserId) || offset === 0}
          aria-label="Trang trước"
        >
          Trang trước
        </button>
        {usersLoading ? (
          <Skeleton className="h-4 w-20" aria-hidden="true" />
        ) : (
          <p role="status" aria-live="polite">
            Trang {currentPage} / {pageCount}
          </p>
        )}
        <button
          type="button"
          onClick={() => onPageChange(offset + pageSize)}
          disabled={usersLoading || Boolean(accountActionUserId) || offset + users.length >= totalCount}
          aria-label="Trang sau"
        >
          Trang sau
        </button>
      </nav>
    </div>
  );
}
