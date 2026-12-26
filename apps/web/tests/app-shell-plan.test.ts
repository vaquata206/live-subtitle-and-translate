import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  db: { marker: 'db' },
  getCurrentUser: vi.fn(),
  getServerDb: vi.fn(),
  getUserPermissions: vi.fn(),
  getUserRole: vi.fn(),
  getActiveSubscriptionPlan: vi.fn(),
  pathname: '/app',
  redirect: vi.fn(() => {
    throw new Error('redirect');
  }),
}));

vi.mock('next/navigation', () => ({ redirect: mocks.redirect, usePathname: () => mocks.pathname }));
vi.mock('@/lib/auth/server', () => ({
  getCurrentUser: mocks.getCurrentUser,
  getServerDb: mocks.getServerDb,
}));
vi.mock('@/lib/auth/authorization', () => ({
  getUserPermissions: mocks.getUserPermissions,
  getUserRole: mocks.getUserRole,
  hasPermission: (permissions: Set<string>, key: string) => permissions.has(key),
}));
vi.mock('@/lib/subscriptions', () => ({ getActiveSubscriptionPlan: mocks.getActiveSubscriptionPlan }));

import AuthenticatedAppLayout from '../src/app/app/layout';

beforeEach(() => {
  vi.resetAllMocks();
  mocks.pathname = '/app';
  mocks.getCurrentUser.mockResolvedValue({ id: 'synthetic-user', name: 'Synthetic user' });
  mocks.getServerDb.mockReturnValue(mocks.db);
  mocks.getUserPermissions.mockResolvedValue(new Set(['meetings.list.own', 'meetings.metadata.read.own']));
  mocks.getUserRole.mockResolvedValue({ name: 'Synthetic role' });
  mocks.getActiveSubscriptionPlan.mockResolvedValue({ name: 'Synthetic plan' });
});

describe('shared account summary', () => {
  it.each([
    ['/app', 'Tổng quan'],
    ['/app/meetings', 'Cuộc họp'],
    ['/app/plan', 'Gói và quyền'],
    ['/app/admin/roles', 'Vai trò và người dùng'],
  ])('shows only the current page in the header for %s', async (pathname, title) => {
    mocks.pathname = pathname;
    const html = renderToStaticMarkup(await AuthenticatedAppLayout({ children: null }));
    const header = html.match(/<header\b[^>]*>[\s\S]*?<\/header>/)?.[0];
    expect(header).toBeDefined();
    expect(header).toContain(`>${title}</span>`);
    expect(header).not.toContain('Không gian làm việc');
  });

  it('displays the acting user’s plan and role in separate navigation and account areas', async () => {
    const html = renderToStaticMarkup(await AuthenticatedAppLayout({ children: null }));
    expect(html).toContain('>Synthetic plan</strong>');
    expect(html).toContain('Vai trò: Synthetic role');
    expect(html).toContain('aria-label="Gói hiện tại Synthetic plan Xem quyền lợi"');
    expect(html).toContain('title="Gói hiện tại: Synthetic plan"');
    expect(html).toContain('aria-label="Tài khoản: Synthetic user Vai trò: Synthetic role"');
    expect(mocks.getActiveSubscriptionPlan).toHaveBeenCalledWith(mocks.db, 'synthetic-user');
    expect(mocks.getUserRole).toHaveBeenCalledWith(mocks.db, 'synthetic-user');
    expect(mocks.getUserPermissions).toHaveBeenCalledWith(mocks.db, 'synthetic-user');
  });

  it('clearly identifies missing plan and role data without inventing account details', async () => {
    mocks.getActiveSubscriptionPlan.mockResolvedValue(null);
    mocks.getUserRole.mockResolvedValue(null);
    const html = renderToStaticMarkup(await AuthenticatedAppLayout({ children: null }));
    expect(html).toContain('>Chưa có gói đăng ký</strong>');
    expect(html).toContain('Vai trò: Chưa xác định');
  });

  it('hides the plan card when the plan page is active', async () => {
    mocks.pathname = '/app/plan';
    const html = renderToStaticMarkup(await AuthenticatedAppLayout({ children: null }));
    expect(html).not.toContain('aria-label="Gói hiện tại Synthetic plan Xem quyền lợi"');
    expect(html).toContain('Vai trò: Synthetic role');
  });

  it('does not access account data before authentication', async () => {
    mocks.getCurrentUser.mockResolvedValue(null);
    await expect(AuthenticatedAppLayout({ children: null })).rejects.toThrow('redirect');
    expect(mocks.redirect).toHaveBeenCalledWith('/login?returnTo=%2Fapp');
    expect(mocks.getServerDb).not.toHaveBeenCalled();
  });

  it('surfaces plan lookup failures rather than showing a missing plan', async () => {
    mocks.getActiveSubscriptionPlan.mockRejectedValue(new Error('plan lookup failed'));
    await expect(AuthenticatedAppLayout({ children: null })).rejects.toThrow('plan lookup failed');
  });
});
