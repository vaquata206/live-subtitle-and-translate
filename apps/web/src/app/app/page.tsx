import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { eq, schema } from '@lst/db';
import { applyRoleEntitlementBypass, getUserPermissions, getUserRole, hasPermission } from '@/lib/auth/authorization';
import { getCurrentUser, getServerDb } from '@/lib/auth/server';
import { resolveUserEntitlements } from '@/lib/auth/entitlements';
import { resolveMetricsRange } from '@/lib/metrics/date-range';
import styles from './page.module.css';
import { Dashboard } from './_components/dashboard/dashboard';
import { ExtensionConnection } from './_components/dashboard/extension-connection';

export const metadata: Metadata = {
  title: 'Tổng quan',
  robots: { index: false, follow: false },
};

export default async function AppDashboardPage() {
  const user = await getCurrentUser();
  if (!user) redirect('/login?returnTo=%2Fapp');

  const db = getServerDb();
  const [account, permissions, role, baseEntitlements] = await Promise.all([
    db
      .select({ timezone: schema.users.timezone })
      .from(schema.users)
      .where(eq(schema.users.id, user.id))
      .limit(1)
      .then(([row]) => row),
    getUserPermissions(db, user.id),
    getUserRole(db, user.id),
    resolveUserEntitlements(db, user.id),
  ]);
  if (!account || !baseEntitlements) throw new Error('Could not resolve dashboard account settings.');

  const entitlements = applyRoleEntitlementBypass(role?.key, baseEntitlements);
  const initialRange = resolveMetricsRange(account.timezone);
  const metricsScope = hasPermission(permissions, 'dashboard.usage.read.all') ? 'all' : 'own';

  return (
    <main className={styles.dashboard}>
      <Dashboard
        userName={user.name ?? 'Tài khoản'}
        timezone={account.timezone}
        metricsScope={metricsScope}
        canReadMetrics={
          hasPermission(permissions, 'dashboard.usage.read.own') ||
          hasPermission(permissions, 'dashboard.usage.read.all')
        }
        canViewMeetings={
          (hasPermission(permissions, 'meetings.list.own') || hasPermission(permissions, 'meetings.list.all')) &&
          (hasPermission(permissions, 'meetings.metadata.read.own') ||
            hasPermission(permissions, 'meetings.metadata.read.all'))
        }
        initialMonth={initialRange.startDate.slice(0, 7)}
        initialStartDate={initialRange.startDate}
        initialEndDate={initialRange.endDate}
        isAdmin={role?.key === 'admin'}
        sttLimit={entitlements.values['ai.managed_stt_minutes']}
        llmTokenLimit={entitlements.values['ai.managed_llm_tokens']}
        canUseManagedStt={entitlements.values['ai.managed_stt']}
        canUseManagedLlm={entitlements.values['ai.managed_llm']}
        canPublishLive={entitlements.values['publish.live']}
        canSharePinLink={entitlements.values['share.pin_link']}
        extension={<ExtensionConnection />}
      />
    </main>
  );
}
