import { afterEach, describe, expect, it, vi } from 'vitest';

const fixtures = vi.hoisted(() => ({
  permissions: ['meetings.list.own', 'meetings.metadata.read.own'],
  user: { id: 'user-id', name: 'User', email: 'user@example.test' },
}));

vi.mock('next/navigation', () => ({
  redirect: () => {
    throw new Error('Unexpected redirect');
  },
  notFound: () => {
    throw new Error('Unexpected notFound');
  },
}));
vi.mock('@/lib/auth/server', () => ({
  getCurrentUser: async () => fixtures.user,
  getServerDb: () => ({
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ timezone: 'UTC' }] }) }) }),
  }),
}));
vi.mock('@/lib/auth/authorization', () => ({
  getUserPermissions: async () => fixtures.permissions,
  getUserRole: async () => ({ key: 'user', name: 'User' }),
  hasPermission: (permissions: string[], permission: string) => permissions.includes(permission),
  applyRoleEntitlementBypass: (_role: string, entitlements: unknown) => entitlements,
}));
vi.mock('@/lib/auth/entitlements', () => ({
  resolveUserEntitlements: async () => ({ values: {} }),
  resolveEffectiveUserEntitlements: async () => ({ values: { 'share.pin_link': false, 'publish.live': false } }),
}));
vi.mock('@/lib/subscriptions', () => ({ getActiveSubscriptionPlan: async () => null }));
vi.mock('../src/app/app/_components/dashboard/dashboard', () => ({ Dashboard: () => null }));
vi.mock('../src/app/app/_components/dashboard/extension-connection', () => ({ ExtensionConnection: () => null }));
vi.mock('../src/app/app/_components/shell/app-shell', () => ({ AppShell: () => null }));
vi.mock('../src/app/app/meetings/_components/meetings-list', () => ({ MeetingsList: () => null }));
vi.mock('../src/app/app/meetings/[id]/_components/meeting-detail', () => ({ MeetingDetail: () => null }));

import AppDashboardPage from '../src/app/app/page';
import AuthenticatedAppLayout from '../src/app/app/layout';
import MeetingsPage from '../src/app/app/meetings/page';
import MeetingDetailPage from '../src/app/app/meetings/[id]/page';

afterEach(() => {
  vi.unstubAllEnvs();
  fixtures.permissions = ['meetings.list.own', 'meetings.metadata.read.own'];
});

describe('retired UI flags', () => {
  it('shows the current dashboard even when the old flag is false', async () => {
    vi.stubEnv('APP_DASHBOARD_V1_ENABLED', 'false');
    const page = await AppDashboardPage();
    expect(page.props.children.props).toMatchObject({ userName: 'User', timezone: 'UTC' });
  });

  it('keeps meeting navigation and pages available when the old flag is false', async () => {
    vi.stubEnv('APP_MEETINGS_V1_ENABLED', 'false');
    const layout = await AuthenticatedAppLayout({ children: null });
    expect(layout.props.canViewMeetings).toBe(true);
    expect((await MeetingsPage()).props.children.props.timezone).toBe('UTC');
    const page = await MeetingDetailPage({ params: Promise.resolve({ id: '00000000-0000-4000-8000-000000000001' }) });
    expect(page.props.children.props.actorId).toBe('user-id');

    fixtures.permissions = [];
    expect((await AuthenticatedAppLayout({ children: null })).props.canViewMeetings).toBe(false);
  });
});
