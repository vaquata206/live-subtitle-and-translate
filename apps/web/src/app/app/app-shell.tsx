'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { AudioLines, LayoutDashboard, LogOut, Menu, UsersRound } from 'lucide-react';
import { useState } from 'react';
import styles from './app-shell.module.css';

export function AppShell({
  children,
  userName,
  canManageRoles,
}: {
  children: React.ReactNode;
  userName: string;
  canManageRoles: boolean;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const pathname = usePathname();

  return (
    <div className={`${styles.shell} ${collapsed ? styles.collapsed : ''}`}>
      <aside className={styles.sidebar} aria-label="Điều hướng quản trị">
        <Link href="/" className={styles.brand} aria-label="Live Subtitles, về trang chủ">
          <span className={styles.brandIcon}>
            <AudioLines size={19} aria-hidden="true" />
          </span>
          <span className={styles.brandName}>Live Subtitles</span>
        </Link>
        <p className={styles.sectionLabel}>Không gian làm việc</p>
        <nav className={styles.navigation}>
          <Link href="/app" aria-label="Tổng quan" aria-current={pathname === '/app' ? 'page' : undefined}>
            <LayoutDashboard size={18} aria-hidden="true" />
            <span>Tổng quan</span>
          </Link>
          {canManageRoles && (
            <Link
              href="/app/admin"
              aria-label="Vai trò và người dùng"
              aria-current={pathname.startsWith('/app/admin') ? 'page' : undefined}
            >
              <UsersRound size={18} aria-hidden="true" />
              <span>Vai trò và người dùng</span>
            </Link>
          )}
        </nav>
        <div className={styles.sidebarFooter}>
          <span className={styles.avatar} aria-hidden="true">
            {userName.slice(0, 1).toLocaleUpperCase()}
          </span>
          <span className={styles.userName}>{userName}</span>
        </div>
      </aside>

      <div className={styles.mainColumn}>
        <header className={styles.topbar}>
          <button
            type="button"
            className={styles.menuToggle}
            aria-label={collapsed ? 'Mở rộng menu' : 'Thu gọn menu'}
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((value) => !value)}
          >
            <Menu size={20} aria-hidden="true" />
          </button>
          <span className={styles.topbarTitle}>Quản trị</span>
          <form action="/api/auth/signout" method="post">
            <button className={styles.signOut} type="submit" aria-label="Đăng xuất">
              <LogOut size={17} aria-hidden="true" />
              <span>Đăng xuất</span>
            </button>
          </form>
        </header>
        <div className={styles.content}>{children}</div>
      </div>
    </div>
  );
}
