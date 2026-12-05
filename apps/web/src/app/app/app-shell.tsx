'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { AudioLines, Captions, LayoutDashboard, LogOut, Menu, UsersRound, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import styles from './app-shell.module.css';

export function AppShell({
  children,
  userName,
  canManageRoles,
  canViewDashboard,
  canViewMeetings,
}: {
  children: React.ReactNode;
  userName: string;
  canManageRoles: boolean;
  canViewDashboard: boolean;
  canViewMeetings: boolean;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const pathname = usePathname();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const media = window.matchMedia('(max-width: 40rem)');
    const updateViewport = () => {
      setIsMobile(media.matches);
      setMobileOpen(false);
      if (media.matches) setCollapsed(false);
    };
    updateViewport();
    media.addEventListener('change', updateViewport);
    return () => media.removeEventListener('change', updateViewport);
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    sidebarRef.current?.querySelector<HTMLElement>('a')?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setMobileOpen(false);
        toggleRef.current?.focus();
        return;
      }
      if (event.key !== 'Tab' || !sidebarRef.current) return;

      const focusable = sidebarRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }

    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen]);

  function toggleNavigation() {
    if (isMobile) {
      setMobileOpen((open) => !open);
    } else {
      setCollapsed((value) => !value);
    }
  }

  function closeMobileNavigation() {
    setMobileOpen(false);
    toggleRef.current?.focus();
  }

  return (
    <div className={`${styles.shell} ${collapsed ? styles.collapsed : ''} ${mobileOpen ? styles.mobileOpen : ''}`}>
      <button
        type="button"
        className={styles.backdrop}
        aria-label="Đóng menu"
        tabIndex={mobileOpen ? 0 : -1}
        onClick={closeMobileNavigation}
      />
      <aside
        ref={sidebarRef}
        className={styles.sidebar}
        role={isMobile && mobileOpen ? 'dialog' : undefined}
        aria-modal={isMobile && mobileOpen ? true : undefined}
        aria-label="Điều hướng không gian làm việc"
        aria-hidden={isMobile && !mobileOpen}
      >
        <Link href="/" className={styles.brand} aria-label="Live Subtitles, về trang chủ">
          <span className={styles.brandIcon}>
            <AudioLines size={19} aria-hidden="true" />
          </span>
          <span className={styles.brandName}>Live Subtitles</span>
        </Link>
        <p className={styles.sectionLabel}>Không gian làm việc</p>
        <nav id="app-navigation" className={styles.navigation}>
          {canViewDashboard && (
            <Link
              href="/app"
              aria-label="Tổng quan"
              aria-current={pathname === '/app' ? 'page' : undefined}
              onClick={isMobile ? closeMobileNavigation : undefined}
            >
              <LayoutDashboard size={18} aria-hidden="true" />
              <span>Tổng quan</span>
            </Link>
          )}
          {canViewMeetings && (
            <Link
              href="/app/meetings"
              aria-label="Cuộc họp"
              aria-current={pathname.startsWith('/app/meetings') ? 'page' : undefined}
              onClick={isMobile ? closeMobileNavigation : undefined}
            >
              <Captions size={18} aria-hidden="true" />
              <span>Cuộc họp</span>
            </Link>
          )}
          {canManageRoles && (
            <Link
              href="/app/admin"
              aria-label="Vai trò và người dùng"
              aria-current={pathname.startsWith('/app/admin') ? 'page' : undefined}
              onClick={isMobile ? closeMobileNavigation : undefined}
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
            ref={toggleRef}
            type="button"
            className={styles.menuToggle}
            aria-label={
              isMobile ? (mobileOpen ? 'Đóng menu' : 'Mở rộng menu') : collapsed ? 'Mở rộng menu' : 'Thu gọn menu'
            }
            aria-expanded={isMobile ? mobileOpen : !collapsed}
            aria-controls="app-navigation"
            onClick={toggleNavigation}
          >
            {mobileOpen ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
          </button>
          <span className={styles.topbarTitle}>Không gian làm việc</span>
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
