'use client';

import { Button } from '@lst/ui/components/button';
import { AlertCircle } from 'lucide-react';
import styles from './plan-details.module.css';

export default function PlanError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className={styles.errorState}>
      <AlertCircle size={24} aria-hidden="true" />
      <h1>Không tải được gói và quyền</h1>
      <p role="alert">Không thể lấy thông tin tài khoản. Hãy thử lại.</p>
      <Button type="button" onClick={reset}>
        Thử lại
      </Button>
    </main>
  );
}
