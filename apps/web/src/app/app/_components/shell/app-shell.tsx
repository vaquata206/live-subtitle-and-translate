'use client';

import Link, { useLinkStatus } from 'next/link';
import { usePathname } from 'next/navigation';
import {
  AudioLines,
  ArrowUpRight,
  Captions,
  CircleHelp,
  LayoutDashboard,
  Menu,
  PackageCheck,
  UsersRound,
  X,
} from 'lucide-react';
import { AccountMenu } from './account-menu';
import styles from './app-shell.module.css';
import { useAppNavigation } from '../../_hooks/use-app-navigation';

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
  const { collapsed, isMobile, mobileOpen, toggleRef, sidebarRef, toggleNavigation, closeMobileNavigation } =
    useAppNavigation();
  const pathname = usePathname();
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
              <NavigationLabel>Tổng quan</NavigationLabel>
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
              <NavigationLabel>Cuộc họp</NavigationLabel>
            </Link>
          )}
        </nav>
        {canManageRoles && (
          <>
            <p className={styles.sectionLabel}>Quản trị</p>
            <nav className={styles.navigation} aria-label="Quản trị">
              <Link
                href="/app/admin/roles"
                aria-label="Vai trò và người dùng"
                aria-current={pathname.startsWith('/app/admin') ? 'page' : undefined}
                onClick={isMobile ? closeMobileNavigation : undefined}
              >
                <UsersRound size={18} aria-hidden="true" />
                <NavigationLabel>Vai trò và người dùng</NavigationLabel>
              </Link>
            </nav>
          </>
        )}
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
                <strong className={styles.planName}>{planLabel}</strong> <PlanAction />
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
              <span>{currentPage}</span>
            </div>
            <div className={styles.headerActions}>
              <AccountMenu userName={userName} roleLabel={roleLabel} />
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

function NavigationLabel({ children }: { children: React.ReactNode }) {
  const { pending } = useLinkStatus();
  return <span data-navigation-pending={pending ? '' : undefined}>{children}</span>;
}

function PlanAction() {
  const { pending } = useLinkStatus();
  return (
    <span className={styles.planAction} data-navigation-pending={pending ? '' : undefined}>
      Xem quyền lợi <ArrowUpRight size={14} aria-hidden="true" />
    </span>
  );
}
