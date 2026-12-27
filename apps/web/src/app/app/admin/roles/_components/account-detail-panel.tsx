'use client';

import { CalendarDays, CreditCard, LoaderCircle, LockKeyhole, LockOpen, Mail, Trash2, UserRound } from 'lucide-react';
import { Badge } from '@lst/ui/components/badge';
import { Button } from '@lst/ui/components/button';
import { Skeleton } from '@lst/ui/components/skeleton';
import { authMethodsLabel, userStatusLabel } from '../_lib/admin-roles-model';
import type { AdminUserAccountAction, AdminUserDetail } from '../_lib/admin-roles-types';
import styles from './admin-roles.module.css';

type AccountDetailPanelProps = {
  selectedUserId: string | null;
  user: AdminUserDetail | null;
  loading: boolean;
  canManageAccount: boolean;
  isCurrentUser: boolean;
  actionLoading: boolean;
  action: AdminUserAccountAction | null;
  onAction: (action: Exclude<AdminUserAccountAction, 'soft_delete'>) => void;
  onDelete: () => void;
};

/**
 * Purpose: show the selected account's allowed details and permission-gated state controls.
 * Inputs: selection/detail/action state, server-derived permission, self-account status, and callbacks.
 * Output: an accessible detail panel with skeleton, no-plan, and deleted states.
 * Errors: the parent closes the panel and reports loading or mutation failures.
 * Side effects: invokes lock, unlock, or soft-delete confirmation callbacks.
 * Constraints: never exposes a restore action; the server remains authoritative for every mutation.
 */
export function AccountDetailPanel({
  selectedUserId,
  user,
  loading,
  canManageAccount,
  isCurrentUser,
  actionLoading,
  action,
  onAction,
  onDelete,
}: AccountDetailPanelProps) {
  if (!selectedUserId) return null;

  if (loading || !user) {
    return (
      <>
        <p className={styles.srOnly} role="status" aria-live="polite">
          Đang tải chi tiết người dùng...
        </p>
        <section className={styles.accountPanel} aria-labelledby="account-detail-title" aria-busy="true">
          <h2 id="account-detail-title">Chi tiết người dùng</h2>
          <div className="grid gap-4" aria-hidden="true">
            {[0, 1, 2, 3, 4, 5].map((row) => (
              <div className="grid gap-2" key={row}>
                <Skeleton className="h-3 w-20" />
                <Skeleton className="h-4 w-48 max-w-full" />
              </div>
            ))}
          </div>
        </section>
      </>
    );
  }

  const accountName = user.name?.trim() || 'Người dùng';

  return (
    <section className={styles.accountPanel} aria-labelledby="account-detail-title" aria-busy={actionLoading}>
      <header className={styles.accountPanelHeader}>
        <div>
          <h2 id="account-detail-title">Chi tiết người dùng</h2>
          <p>{accountName}</p>
        </div>
        <Badge variant={user.status === 'active' ? 'secondary' : 'outline'}>{userStatusLabel(user.status)}</Badge>
      </header>

      <dl className={styles.accountDetails}>
        <div>
          <dt>
            <UserRound size={15} aria-hidden="true" />
            Tên
          </dt>
          <dd>{accountName}</dd>
        </div>
        <div>
          <dt>
            <Mail size={15} aria-hidden="true" />
            Email
          </dt>
          <dd>{user.email}</dd>
        </div>
        <div>
          <dt>Phương thức đăng nhập đã liên kết</dt>
          <dd>{authMethodsLabel(user.authMethods)}</dd>
        </div>
        <div>
          <dt>Vai trò</dt>
          <dd>{user.role}</dd>
        </div>
        <div>
          <dt>
            <CreditCard size={15} aria-hidden="true" />
            Gói
          </dt>
          <dd>{user.plan ?? 'Chưa có gói đang hoạt động'}</dd>
        </div>
        <div>
          <dt>
            <CalendarDays size={15} aria-hidden="true" />
            Ngày tạo
          </dt>
          <dd>
            <time dateTime={user.createdAt}>
              {new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium' }).format(new Date(user.createdAt))}
            </time>
          </dd>
        </div>
      </dl>

      {!canManageAccount && user.status !== 'deleted' && (
        <p className={styles.permissionNote} role="status">
          Bạn chưa có quyền quản lý trạng thái người dùng.
        </p>
      )}

      {canManageAccount && user.status !== 'deleted' && (
        <div className={styles.accountActions} aria-label="Thao tác người dùng">
          {user.status === 'active' ? (
            <Button
              type="button"
              variant="outline"
              disabled={actionLoading || isCurrentUser}
              onClick={() => onAction('lock')}
            >
              {action === 'lock' ? (
                <LoaderCircle className={styles.spinner} size={16} aria-hidden="true" />
              ) : (
                <LockKeyhole size={16} aria-hidden="true" />
              )}
              {action === 'lock' ? 'Đang khóa...' : 'Khóa người dùng'}
            </Button>
          ) : (
            <Button type="button" variant="outline" disabled={actionLoading} onClick={() => onAction('unlock')}>
              {action === 'unlock' ? (
                <LoaderCircle className={styles.spinner} size={16} aria-hidden="true" />
              ) : (
                <LockOpen size={16} aria-hidden="true" />
              )}
              {action === 'unlock' ? 'Đang mở khóa...' : 'Mở khóa'}
            </Button>
          )}
          <Button type="button" variant="destructive" disabled={actionLoading || isCurrentUser} onClick={onDelete}>
            <Trash2 size={16} aria-hidden="true" />
            Xóa mềm
          </Button>
        </div>
      )}

      {isCurrentUser && user.status !== 'deleted' && (
        <p className={styles.permissionNote} role="status">
          Bạn không thể tự khóa hoặc xóa chính mình.
        </p>
      )}

      {user.status === 'deleted' && (
        <p className={styles.permissionNote} role="status">
          Người dùng đã xóa mềm; giao diện không hỗ trợ khôi phục.
        </p>
      )}
    </section>
  );
}
