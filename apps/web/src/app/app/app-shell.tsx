'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  AudioLines,
  ArrowUpRight,
  Captions,
  ChevronDown,
  CircleHelp,
  LayoutDashboard,
  LogOut,
  Menu,
  PackageCheck,
  UserRound,
  UsersRound,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import styles from './app-shell.module.css';

export function AppShell({
  children,
  userName,
  planName,
  roleName,
  canManageRoles,
  canViewDashboard,
  canViewMeetings,
}: {
  children: React.ReactNode;
  userName: string;
  planName: string | null;
  roleName: string | null;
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
  const accountRef = useRef<HTMLDetailsElement>(null);
  const planLabel = planName ?? 'Chưa có gói đăng ký';
  const roleLabel = roleName ?? 'Chưa xác định';
  const isPlanPage = pathname === '/app/plan' || pathname.startsWith('/app/plan/');
  const currentPage = pathname.startsWith('/app/admin')
    ? 'Vai trò và người dùng'
    : pathname.startsWith('/app/meetings')
      ? 'Cuộc họp'
      : isPlanPage
        ? 'Gói và quyền'
        : 'Tổng quan';

  useEffect(() => {
    const media = window.matchMedia('(max-width: 48rem)');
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
      <a className={styles.skipLink} href="#workspace-content">
        Bỏ qua đến nội dung chính
      </a>
      <button
        type="button"
        className={styles.backdrop}
        aria-label="Đóng menu"
        tabIndex={mobileOpen ? 0 : -1}
        onClick={closeMobileNavigation}
      />
      <aside
        id="app-navigation"
        ref={sidebarRef}
        className={styles.sidebar}
        role={isMobile && mobileOpen ? 'dialog' : undefined}
        aria-modal={isMobile && mobileOpen ? true : undefined}
        aria-label="Điều hướng không gian làm việc"
        aria-hidden={isMobile && !mobileOpen}
      >
        <Link href="/" className={styles.brand} aria-label="Live Subtitles Phụ đề & biên bản, về trang chủ">
          <span className={styles.brandIcon}>
            <AudioLines size={19} aria-hidden="true" />
          </span>
          <span className={styles.brandText}>
            <span className={styles.brandName}>Live Subtitles</span>{' '}
            <span className={styles.brandDescription}>Phụ đề &amp; biên bản</span>
          </span>
        </Link>
        <p className={styles.sectionLabel}>Không gian làm việc</p>
        <nav className={styles.navigation} aria-label="Không gian làm việc">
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
        <nav className={styles.sidebarFooter} aria-label="Tài khoản và hỗ trợ">
          {!isPlanPage && (
            <Link
              href="/app/plan"
              className={styles.planCard}
              aria-label={`Gói hiện tại ${planLabel} Xem quyền lợi`}
              title={`Gói hiện tại: ${planLabel}`}
              onClick={isMobile ? closeMobileNavigation : undefined}
            >
              <span className={styles.planIcon}>
                <PackageCheck size={17} aria-hidden="true" />
              </span>
              <span className={styles.planInfo}>
                <span className={styles.planLabel}>Gói hiện tại</span>{' '}
                <strong className={styles.planName}>{planLabel}</strong>{' '}
                <span className={styles.planAction}>
                  Xem quyền lợi <ArrowUpRight size={14} aria-hidden="true" />
                </span>
              </span>
            </Link>
          )}
          <Link
            href="/#cach-dung"
            aria-label="Hướng dẫn sử dụng"
            onClick={isMobile ? closeMobileNavigation : undefined}
          >
            <CircleHelp size={18} aria-hidden="true" />
            <span>Hướng dẫn sử dụng</span>
          </Link>
        </nav>
      </aside>

      <div className={styles.mainColumn}>
        <header className={styles.topbar}>
          <div className={styles.topbarInner}>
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
            <span className={styles.headerDivider} aria-hidden="true" />
            <div className={styles.topbarTitle}>
              <span className={styles.topbarSection}>Không gian làm việc</span>
              <span aria-hidden="true" className={styles.topbarDivider}>
                /
              </span>
              <span>{currentPage}</span>
            </div>
            <div className={styles.headerActions}>
              <details ref={accountRef} className={styles.account}>
                <summary className={styles.accountTrigger} aria-label={`Tài khoản: ${userName} Vai trò: ${roleLabel}`}>
                  <span className={styles.avatar} aria-hidden="true">
                    <UserRound size={17} />
                  </span>
                  <span className={styles.accountIdentity} title={`Vai trò: ${roleLabel}`}>
                    <span className={styles.accountName}>{userName}</span>{' '}
                    <span className={styles.accountRole}>{roleLabel}</span>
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
            </div>
          </div>
        </header>
        <div id="workspace-content" className={styles.content} tabIndex={-1}>
          {children}
        </div>
      </div>
    </div>
  );
}
