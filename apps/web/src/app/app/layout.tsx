import { redirect } from 'next/navigation';
import { getCurrentUser, getServerDb } from '@/lib/auth/server';
import { getUserPermissions, hasPermission } from '@/lib/auth/authorization';
import { AppShell } from './app-shell';

export default async function AuthenticatedAppLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect('/login?returnTo=%2Fapp');

  const permissions = await getUserPermissions(getServerDb(), user.id);
  return (
    <AppShell
      userName={user.name ?? user.email}
      canManageRoles={hasPermission(permissions, 'roles.manage')}
      canViewDashboard={
        hasPermission(permissions, 'dashboard.usage.read.own') || hasPermission(permissions, 'dashboard.usage.read.all')
      }
      canViewMeetings={
        process.env.APP_MEETINGS_V1_ENABLED !== 'false' &&
        (hasPermission(permissions, 'meetings.list.own') || hasPermission(permissions, 'meetings.list.all')) &&
        (hasPermission(permissions, 'meetings.metadata.read.own') ||
          hasPermission(permissions, 'meetings.metadata.read.all'))
      }
    >
      {children}
    </AppShell>
  );
}
