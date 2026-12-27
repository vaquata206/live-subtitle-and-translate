'use client';

import { ConfirmationDialog } from '@lst/ui/components/confirmation-dialog';
import type { AdminRole } from '../_lib/admin-roles-types';

type DeleteRoleDialogProps = {
  role: AdminRole | null;
  deleting: boolean;
  onClose: () => void;
  onConfirm: (role: AdminRole) => Promise<boolean>;
};

/**
 * Purpose: confirm deletion of the selected role using the common destructive-action dialog.
 * Inputs: selected role, deletion state, close callback, and asynchronous role deletion callback.
 * Output: a localized confirmation dialog for the selected role.
 * Errors: the deletion callback reports failures and keeps the dialog open when it returns false.
 * Side effects: invokes the supplied close and role deletion callbacks.
 * Constraints: a missing role cannot initiate deletion; submission is blocked while pending.
 */
export function DeleteRoleDialog({ role, deleting, onClose, onConfirm }: DeleteRoleDialogProps) {
  return (
    <ConfirmationDialog
      open={Boolean(role)}
      title="Xóa vai trò?"
      description={<>Vai trò “{role?.name}” sẽ bị xóa khỏi hệ thống. Thao tác này không thể hoàn tác.</>}
      confirmLabel="Xóa vai trò"
      pendingLabel="Đang xóa..."
      pending={deleting}
      onClose={onClose}
      onConfirm={() => (role ? onConfirm(role) : Promise.resolve(false))}
    />
  );
}
