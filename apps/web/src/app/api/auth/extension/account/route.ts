import { and, eq, schema, sql } from '@lst/db';
import { NextResponse, type NextRequest } from 'next/server';
import { withExtensionAuth } from '@/lib/auth/api-middleware';

export const GET = withExtensionAuth(async (_request: NextRequest, { actor: session, db }) => {
  const [plan] = await db
    .select({ name: schema.plans.name })
    .from(schema.subscriptions)
    .innerJoin(schema.plans, eq(schema.subscriptions.planId, schema.plans.id))
    .where(
      and(
        eq(schema.subscriptions.userId, session.userId),
        sql`${schema.subscriptions.status} in ('active', 'trialing')`,
      ),
    )
    .limit(1);
  return NextResponse.json(
    {
      name: session.name,
      email: session.email,
      plan: plan?.name ?? 'Chưa có gói',
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
});
