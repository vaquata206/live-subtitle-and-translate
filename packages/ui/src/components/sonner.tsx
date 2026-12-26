'use client';

import { Toaster as SonnerToaster } from 'sonner';

export { toast } from 'sonner';

export function Toaster() {
  return (
    <SonnerToaster position="bottom-right" duration={3500} closeButton richColors theme="system" className="toaster" />
  );
}
