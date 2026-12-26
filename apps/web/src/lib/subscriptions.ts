import { and, eq, schema, sql, type Database } from '@lst/db';

/** Returns the acting user's active or trial plan, if one is assigned. */
export async function getActiveSubscriptionPlan(db: Database, userId: string) {
  const [plan] = await db
    .select({ name: schema.plans.name })
    .from(schema.subscriptions)
    .innerJoin(schema.plans, eq(schema.subscriptions.planId, schema.plans.id))
    .where(and(eq(schema.subscriptions.userId, userId), sql`${schema.subscriptions.status} in ('active', 'trialing')`))
    .limit(1);
  return plan ?? null;
}
