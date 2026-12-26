import { NextResponse, type NextRequest } from 'next/server';
import { withExtensionAuth } from '@/lib/auth/api-middleware';
import { getActiveSubscriptionPlan } from '@/lib/subscriptions';

export const GET = withExtensionAuth(async (_request: NextRequest, { actor: session, db }) => {
  const plan = await getActiveSubscriptionPlan(db, session.userId);
  return NextResponse.json(
    {
      name: session.name,
      email: session.email,
      plan: plan?.name ?? 'Chưa có gói',
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
});
