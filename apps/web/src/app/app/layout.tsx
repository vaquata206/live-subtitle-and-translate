import { redirect } from 'next/navigation';
import { getCurrentUser, getServerDb } from '@/lib/auth/server';
import { getUserPermissions, getUserRole, hasPermission } from '@/lib/auth/authorization';
import { getActiveSubscriptionPlan } from '@/lib/subscriptions';
import { AppShell } from './_components/shell/app-shell';

export default async function AuthenticatedAppLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect('/login?returnTo=%2Fapp');

  const db = getServerDb();
  const [permissions, role, plan] = await Promise.all([
    getUserPermissions(db, user.id),
    getUserRole(db, user.id),
    getActiveSubscriptionPlan(db, user.id),
  ]);
  return (
    <AppShell
      userName={user.name ?? user.email}
      planName={plan?.name ?? null}
      roleName={role?.name ?? null}
      canManageRoles={hasPermission(permissions, 'roles.manage')}
      canViewDashboard={
        hasPermission(permissions, 'dashboard.usage.read.own') || hasPermission(permissions, 'dashboard.usage.read.all')
      }
      canViewMeetings={
        (hasPermission(permissions, 'meetings.list.own') || hasPermission(permissions, 'meetings.list.all')) &&
        (hasPermission(permissions, 'meetings.metadata.read.own') ||
          hasPermission(permissions, 'meetings.metadata.read.all'))
      }
    >
      {children}
    </AppShell>
  );
}
