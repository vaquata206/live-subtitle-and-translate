'use client';

import { useRef, type MouseEvent, type ReactNode } from 'react';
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
} from './alert-dialog';

type ConfirmationDialogProps = {
  open: boolean;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  pendingLabel: string;
  pending: boolean;
  onClose: () => void;
  onConfirm: () => Promise<boolean>;
};

/**
 * Purpose: confirm a destructive action using the shared accessible dialog.
 * Inputs: open and pending state, localized title/description/button labels, and close/confirm callbacks.
 * Output: a controlled AlertDialog that closes only after cancellation or successful confirmation.
 * Errors: onConfirm must report failures and resolve false; a rejected promise is propagated.
 * Side effects: invokes onConfirm once per submission and onClose when canceled or confirmed successfully.
 * Constraints: dismissal and duplicate submissions are blocked while confirmation is pending.
 */
export function ConfirmationDialog({
  open,
  title,
  description,
  confirmLabel,
  pendingLabel,
  pending,
  onClose,
  onConfirm,
}: ConfirmationDialogProps) {
  const submitting = useRef(false);

  /**
   * Purpose: dismiss an idle confirmation when Radix requests a close.
   * Inputs: the next open state requested by the dialog primitive.
   * Output: none.
   * Errors: none.
   * Side effects: calls the parent's close callback for an idle dismissal.
   * Constraints: ignores open requests and prevents closing while a submission is pending.
   */
  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen && !pending && !submitting.current) onClose();
  }

  /**
   * Purpose: execute a confirmed destructive action without Radix automatically dismissing the dialog.
   * Inputs: the action button click event.
   * Output: a promise that settles after the supplied confirmation callback.
   * Errors: rejection from onConfirm is propagated; false leaves error reporting to the caller.
   * Side effects: prevents default dismissal, invokes onConfirm, and closes after success.
   * Constraints: a ref prevents rapid duplicate submissions before pending state renders.
   */
  async function handleConfirm(event: MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    if (pending || submitting.current) return;
    submitting.current = true;
    try {
      if (await onConfirm()) onClose();
    } finally {
      submitting.current = false;
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={handleOpenChange}>
      <AlertDialogContent
        size="sm"
        className="max-h-[calc(100dvh-2rem)] w-[min(28rem,calc(100vw-2rem))] gap-0 overflow-y-auto rounded-xl bg-card p-0 text-foreground motion-reduce:data-[state=closed]:animate-none motion-reduce:data-[state=open]:animate-none"
      >
        <AlertDialogHeader className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 p-5 text-left">
          <AlertDialogMedia className="col-start-1 row-span-2 m-0 grid size-10 place-items-center self-start rounded-full bg-destructive/10 text-destructive">
            <Trash2 aria-hidden="true" />
          </AlertDialogMedia>
          <AlertDialogTitle className="col-start-2 text-lg break-words">{title}</AlertDialogTitle>
          <AlertDialogDescription className="col-start-2 break-words">{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="flex flex-row justify-end gap-2 border-t px-5 py-4">
          <AlertDialogCancel disabled={pending}>Hủy</AlertDialogCancel>
          <AlertDialogAction variant="destructive" disabled={pending} onClick={(event) => void handleConfirm(event)}>
            {pending ? (
              <LoaderCircle
                data-icon="inline-start"
                className="animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
            ) : (
              <Trash2 data-icon="inline-start" aria-hidden="true" />
            )}
            {pending ? pendingLabel : confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
