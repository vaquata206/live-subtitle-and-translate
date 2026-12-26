'use client';

import { LoaderCircle, Trash2 } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from '@lst/ui/components/alert-dialog';
import type { AdminRole } from '../_lib/admin-roles-types';
import styles from './admin-roles.module.css';

type DeleteRoleDialogProps = {
  role: AdminRole | null;
  deleting: boolean;
  onClose: () => void;
  onConfirm: (role: AdminRole) => Promise<boolean>;
};

export function DeleteRoleDialog({ role, deleting, onClose, onConfirm }: DeleteRoleDialogProps) {
  function requestClose() {
    if (deleting) return;
    onClose();
  }

  async function confirm() {
    if (!role) return;
    const deleted = await onConfirm(role);
    if (deleted) requestClose();
  }

  return (
    <AlertDialog open={Boolean(role)} onOpenChange={(open) => !open && requestClose()}>
      <AlertDialogContent size="sm" className={styles.confirmDialog}>
        <AlertDialogHeader className={styles.confirmBody}>
          <AlertDialogMedia className={styles.confirmIcon}>
            <Trash2 size={20} aria-hidden="true" />
          </AlertDialogMedia>
          <AlertDialogTitle>Xóa vai trò?</AlertDialogTitle>
          <AlertDialogDescription>
            Vai trò “{role?.name}” sẽ bị xóa khỏi hệ thống. Thao tác này không thể hoàn tác.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className={styles.confirmFooter}>
          <AlertDialogCancel disabled={deleting} onClick={requestClose}>
            Hủy
          </AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={deleting}
            onClick={(event) => {
              event.preventDefault();
              void confirm();
            }}
          >
            {deleting ? (
              <LoaderCircle className={styles.spinner} size={16} aria-hidden="true" />
            ) : (
              <Trash2 size={16} aria-hidden="true" />
            )}
            {deleting ? 'Đang xóa...' : 'Xóa vai trò'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
