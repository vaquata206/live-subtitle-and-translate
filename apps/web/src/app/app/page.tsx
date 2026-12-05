import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { eq, schema } from '@lst/db';
import { applyRoleEntitlementBypass, getUserPermissions, getUserRole, hasPermission } from '@/lib/auth/authorization';
import { getCurrentUser, getServerDb } from '@/lib/auth/server';
import { resolveUserEntitlements } from '@/lib/auth/entitlements';
import { resolveMetricsRange } from '@/lib/metrics/date-range';
import styles from './page.module.css';
import { Dashboard } from './dashboard';
import { ExtensionToken } from './extension-token';

export const metadata: Metadata = {
  title: 'Tổng quan',
  robots: { index: false, follow: false },
};

function LegacyDashboard({ user }: { user: NonNullable<Awaited<ReturnType<typeof getCurrentUser>>> }) {
  return (
    <section className={styles.legacy}>
      <p className={styles.eyebrow}>Không gian làm việc</p>
      <h1>Xin chào{user.name ? `, ${user.name}` : ''}.</h1>
      <p className={styles.description}>Bạn đã đăng nhập thành công bằng Google.</p>
      <div className={styles.account}>
        <span className={styles.accountMark} aria-hidden="true">
          {user.name?.slice(0, 1).toLocaleUpperCase() ?? user.email.slice(0, 1).toLocaleUpperCase()}
        </span>
        <div>
          <p>{user.name ?? 'Tài khoản Google'}</p>
          <p>{user.email}</p>
        </div>
      </div>
      <ExtensionToken />
    </section>
  );
}

export default async function AppDashboardPage() {
  const user = await getCurrentUser();
  if (!user) redirect('/login?returnTo=%2Fapp');

  if (process.env.APP_DASHBOARD_V1_ENABLED === 'false') {
    return (
      <main className={styles.dashboard}>
        <LegacyDashboard user={user} />
      </main>
    );
  }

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
      />
      {entitlements.values['publish.live'] && (
        <div className={styles.extensionSection}>
          <ExtensionToken />
        </div>
      )}
    </main>
  );
}
