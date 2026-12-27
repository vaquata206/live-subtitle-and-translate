'use client';

import { ConfirmationDialog } from '@lst/ui/components/confirmation-dialog';

type DeleteAccountDialogProps = {
  accountName: string | null;
  deleting: boolean;
  onClose: () => void;
  onConfirm: () => Promise<boolean>;
};

/**
 * Purpose: require explicit confirmation before an account is soft-deleted.
 * Inputs: target account name, mutation loading state, and close/confirm callbacks.
 * Output: shared accessible AlertDialog for the irreversible account-removal action.
 * Errors: the parent reports mutation failures and controls whether the dialog remains open.
 * Side effects: invokes the parent mutation callback after explicit confirmation.
 * Constraints: cannot submit twice while deleting and does not provide a restore path.
 */
export function DeleteAccountDialog({ accountName, deleting, onClose, onConfirm }: DeleteAccountDialogProps) {
  return (
    <ConfirmationDialog
      open={Boolean(accountName)}
      title="Xóa người dùng?"
      description={
        <>Người dùng “{accountName}” sẽ không thể đăng nhập. Không thể khôi phục người dùng qua giao diện.</>
      }
      confirmLabel="Xóa người dùng"
      pendingLabel="Đang xóa..."
      pending={deleting}
      onClose={onClose}
      onConfirm={onConfirm}
    />
  );
}
