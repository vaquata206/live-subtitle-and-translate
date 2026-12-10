import { and, eq, schema, sql } from '@lst/db';
import { NextResponse, type NextRequest } from 'next/server';
import { getServerDb } from '@/lib/auth/server';
import { getExtensionSession } from '@/lib/auth/extension-session';

export async function GET(request: NextRequest) {
  const match = /^Bearer ([A-Za-z0-9_-]{32,256})$/.exec(request.headers.get('authorization') ?? '');
  if (!match) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const db = getServerDb();
  const session = await getExtensionSession(db, match[1]);
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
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
}
