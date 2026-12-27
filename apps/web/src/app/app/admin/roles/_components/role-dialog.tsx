'use client';

import { useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import { Button } from '@lst/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@lst/ui/components/dialog';
import type { AdminPermission, AdminRole } from '../_lib/admin-roles-types';
import styles from './admin-roles.module.css';

type RoleDialogProps = {
  open: boolean;
  role: AdminRole | null;
  permissions: AdminPermission[];
  saving: boolean;
  onClose: () => void;
  onSubmit: (input: { name: string; permissions: string[] }) => Promise<boolean>;
};

/**
 * Purpose: create or edit a role and its delegable permissions.
 * Inputs: visibility, existing role, permitted options, saving state, and close/submit callbacks.
 * Output: an accessible role form dialog.
 * Errors: the submit callback reports failures and returns false to keep the form open.
 * Side effects: updates local form state and invokes the supplied callbacks.
 * Constraints: the system user role name stays read-only and the dialog cannot close while saving.
 */
export function RoleDialog({ open, role, permissions, saving, onClose, onSubmit }: RoleDialogProps) {
  const [name, setName] = useState(role?.name ?? '');
  const [selected, setSelected] = useState<string[]>(role?.permissions ?? []);

  function requestClose() {
    if (saving) return;
    onClose();
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const saved = await onSubmit({ name, permissions: selected });
    if (saved) requestClose();
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && requestClose()}>
      <DialogContent className={styles.roleDialog} showCloseButton>
        <DialogHeader className={styles.dialogHeader}>
          <p>{role ? 'Chỉnh sửa quyền truy cập' : 'Thiết lập vai trò mới'}</p>
          <DialogTitle>{role ? 'Sửa vai trò' : 'Tạo vai trò'}</DialogTitle>
          <DialogDescription className="sr-only">
            {role ? 'Chỉnh sửa tên và quyền truy cập của vai trò.' : 'Tạo vai trò mới và chọn quyền truy cập.'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className={styles.dialogForm}>
          <div className={styles.dialogBody}>
            <label className={styles.nameField}>
              <span>Tên vai trò</span>
              <input
                required
                maxLength={80}
                value={name}
                readOnly={role?.systemKey === 'user'}
                onChange={(event) => setName(event.target.value)}
                placeholder="Ví dụ: Trưởng nhóm"
              />
            </label>
            <fieldset className={styles.permissionFieldset}>
              <legend>Quyền được cấp</legend>
              <p>Chỉ hiển thị các quyền bạn được cấp để phân bổ tiếp.</p>
              <div className={styles.permissionList}>
                {permissions.map((permission) => (
                  <label key={permission.key} className={styles.permissionRow}>
                    <input
                      type="checkbox"
                      checked={selected.includes(permission.key)}
                      onChange={(event) =>
                        setSelected((current) =>
                          event.target.checked
                            ? [...current, permission.key]
                            : current.filter((key) => key !== permission.key),
                        )
                      }
                    />
                    <span>{permission.label}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
          <DialogFooter className={styles.dialogFooter}>
            <Button type="button" variant="outline" disabled={saving} onClick={requestClose}>
              Hủy
            </Button>
            <Button type="submit" disabled={saving}>
              {saving && <LoaderCircle className={styles.spinner} size={16} aria-hidden="true" />}
              {saving ? 'Đang lưu...' : role ? 'Lưu thay đổi' : 'Tạo vai trò'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
