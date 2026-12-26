import { resolveEntitlements } from '@lst/entitlements';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  getServerDb: vi.fn(() => ({ marker: 'db' })),
  getActiveSubscriptionPlan: vi.fn(),
  getUserPermissions: vi.fn(),
  getUserRole: vi.fn(),
  resolveEffectiveUserEntitlements: vi.fn(),
  redirect: vi.fn(() => {
    throw new Error('redirect');
  }),
}));

vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));
vi.mock('@/lib/auth/server', () => ({
  getCurrentUser: mocks.getCurrentUser,
  getServerDb: mocks.getServerDb,
}));
vi.mock('@/lib/subscriptions', () => ({ getActiveSubscriptionPlan: mocks.getActiveSubscriptionPlan }));
vi.mock('@/lib/auth/authorization', () => ({
  getUserPermissions: mocks.getUserPermissions,
  getUserRole: mocks.getUserRole,
}));
vi.mock('@/lib/auth/entitlements', () => ({
  resolveEffectiveUserEntitlements: mocks.resolveEffectiveUserEntitlements,
}));

import PlanPage from '../src/app/app/plan/page';
import PlanError from '../src/app/app/plan/error';
import LoadingPlan from '../src/app/app/plan/loading';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getCurrentUser.mockResolvedValue({ id: 'synthetic-user' });
  mocks.getActiveSubscriptionPlan.mockResolvedValue({ name: 'Synthetic plan' });
  mocks.getUserRole.mockResolvedValue({ name: 'Synthetic role' });
  mocks.getUserPermissions.mockResolvedValue(new Set(['meetings.list.own']));
  mocks.resolveEffectiveUserEntitlements.mockResolvedValue(
    resolveEntitlements({ code: 'synthetic', features: { 'publish.live': true, 'ai.managed_stt_minutes': 1200 } }, [
      { feature: 'ai.managed_stt_minutes', value: 3000 },
    ]),
  );
});

describe('plan and permissions page', () => {
  it('shows the signed-in user’s actual plan, role, permissions and effective entitlement overrides', async () => {
    const html = renderToStaticMarkup(await PlanPage());
    expect(html).toContain('Synthetic plan');
    expect(html).toContain('Synthetic role');
    expect(html).toContain('Xem danh sách cuộc họp');
    expect(html).toContain('Quản lý vai trò và quyền');
    expect(html).toContain('3.000');
    expect(html).toContain('Chưa hỗ trợ thanh toán');
    expect(html).toContain('Đã bật');
    expect(html).toContain('Chưa bật');
    expect(html).not.toContain('Mua thêm gói');
    const row = html.match(/<tr><th scope="row">Xem danh sách cuộc họp<\/th>.*?<\/tr>/)?.[0];
    expect(row).toContain('Được cấp');
    expect(row).toContain('Chưa được cấp');
    expect(mocks.getActiveSubscriptionPlan).toHaveBeenCalledWith({ marker: 'db' }, 'synthetic-user');
    expect(mocks.getUserRole).toHaveBeenCalledWith({ marker: 'db' }, 'synthetic-user');
    expect(mocks.getUserPermissions).toHaveBeenCalledWith({ marker: 'db' }, 'synthetic-user');
    expect(mocks.resolveEffectiveUserEntitlements).toHaveBeenCalledWith({ marker: 'db' }, 'synthetic-user');
  });

  it('distinguishes scoped and unscoped grants and displays unlimited and list values', async () => {
    mocks.getUserPermissions.mockResolvedValue(new Set(['meetings.list.all', 'users.create']));
    mocks.resolveEffectiveUserEntitlements.mockResolvedValue(
      resolveEntitlements({
        code: 'synthetic',
        features: { 'viewer.max_concurrent': -1, 'ai.models': ['synthetic-model'] },
      }),
    );
    const html = renderToStaticMarkup(await PlanPage());
    const row = html.match(/<tr><th scope="row">Xem danh sách cuộc họp<\/th>.*?<\/tr>/)?.[0];
    expect(row).toMatch(/Chưa được cấp.*Được cấp/);
    expect(html).toContain('Không giới hạn');
    expect(html).toContain('synthetic-model');
    expect(html).toMatch(/Tạo hoặc mời tài khoản.*?Được cấp/);
  });

  it('explains missing subscription and permissions without inventing account data', async () => {
    mocks.getActiveSubscriptionPlan.mockResolvedValue(null);
    mocks.getUserPermissions.mockResolvedValue(new Set());
    const html = renderToStaticMarkup(await PlanPage());
    expect(html).toContain('Chưa có gói đăng ký');
    expect(html).toContain('Tài khoản chưa được cấp quyền truy cập chức năng web.');
  });

  it('rejects unauthenticated users before looking up account information', async () => {
    mocks.getCurrentUser.mockResolvedValue(null);
    await expect(PlanPage()).rejects.toThrow('redirect');
    expect(mocks.redirect).toHaveBeenCalledWith('/login?returnTo=%2Fapp%2Fplan');
    expect(mocks.getActiveSubscriptionPlan).not.toHaveBeenCalled();
  });

  it('provides accessible loading and retry states', () => {
    const loading = renderToStaticMarkup(createElement(LoadingPlan));
    const error = renderToStaticMarkup(createElement(PlanError, { error: new Error('test'), reset: vi.fn() }));
    expect(loading).toContain('role="status"');
    expect(loading).toContain('Đang tải gói và quyền');
    expect(error).toContain('role="alert"');
    expect(error).toContain('Thử lại');
  });

  it.each(['role', 'entitlements'] as const)('fails explicitly when %s cannot be resolved', async (missing) => {
    if (missing === 'role') mocks.getUserRole.mockResolvedValue(null);
    else mocks.resolveEffectiveUserEntitlements.mockResolvedValue(null);
    await expect(PlanPage()).rejects.toThrow('Could not resolve account role and entitlements.');
  });
});
