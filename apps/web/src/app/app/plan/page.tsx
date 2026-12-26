import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getUserPermissions, getUserRole } from '@/lib/auth/authorization';
import { resolveEffectiveUserEntitlements } from '@/lib/auth/entitlements';
import { getCurrentUser, getServerDb } from '@/lib/auth/server';
import { getActiveSubscriptionPlan } from '@/lib/subscriptions';
import { PlanDetails } from './plan-details';

export const metadata: Metadata = {
  title: 'Gói và quyền',
  robots: { index: false, follow: false },
};

export default async function PlanPage() {
  const user = await getCurrentUser();
  if (!user) redirect('/login?returnTo=%2Fapp%2Fplan');

  const db = getServerDb();
  const [plan, role, permissions, entitlements] = await Promise.all([
    getActiveSubscriptionPlan(db, user.id),
    getUserRole(db, user.id),
    getUserPermissions(db, user.id),
    resolveEffectiveUserEntitlements(db, user.id),
  ]);
  if (!role || !entitlements) throw new Error('Could not resolve account role and entitlements.');

  return (
    <main>
      <PlanDetails
        planName={plan?.name ?? null}
        roleName={role.name}
        permissions={permissions}
        entitlements={entitlements}
      />
    </main>
  );
}
