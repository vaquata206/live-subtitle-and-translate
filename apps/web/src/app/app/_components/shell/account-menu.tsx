'use client';

import { ChevronDown, LogOut, UserRound } from 'lucide-react';
import { useEffect, useRef } from 'react';
import styles from './app-shell.module.css';

export function AccountMenu({ userName, roleLabel }: { userName: string; roleLabel: string }) {
  const accountRef = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    function closeOutside(event: Event) {
      const account = accountRef.current;
      if (account?.open && event.target instanceof Node && !account.contains(event.target)) {
        account.open = false;
      }
    }

    function closeOnEscape(event: KeyboardEvent) {
      const account = accountRef.current;
      if (event.key === 'Escape' && account?.open) {
        event.preventDefault();
        account.open = false;
        account.querySelector('summary')?.focus();
      }
    }

    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('focusin', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('focusin', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, []);

  return (
    <details ref={accountRef} className={styles.account}>
      <summary className={styles.accountTrigger} aria-label={`Tài khoản: ${userName} Vai trò: ${roleLabel}`}>
        <span className={styles.avatar} aria-hidden="true">
          <UserRound size={17} />
        </span>
        <span className={styles.accountIdentity} title={`Vai trò: ${roleLabel}`}>
          <span className={styles.accountName}>{userName}</span> <span className={styles.accountRole}>{roleLabel}</span>
        </span>
        <ChevronDown size={16} className={styles.accountChevron} aria-hidden="true" />
      </summary>
      <div className={styles.accountMenu}>
        <div className={styles.accountHeading}>
          <span>Tài khoản</span>
          <strong>{userName}</strong>
          <span>{roleLabel}</span>
        </div>
        <form action="/api/auth/signout" method="post">
          <button className={styles.signOut} type="submit">
            <LogOut size={17} aria-hidden="true" />
            Đăng xuất
          </button>
        </form>
      </div>
    </details>
  );
}
