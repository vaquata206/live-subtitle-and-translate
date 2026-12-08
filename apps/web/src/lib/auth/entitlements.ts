import { and, eq, schema, sql, type Database } from '@lst/db';
import { FEATURES, resolveEntitlements, UNLIMITED } from '@lst/entitlements';
import { applyRoleEntitlementBypass, getUserRole } from './authorization';

export async function resolveUserEntitlements(db: Database, userId: string) {
  const [user] = await db
    .select({ role: schema.users.role })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);
  if (!user) return null;
  if (user.role === 'admin') {
    const values = Object.fromEntries(
      Object.entries(FEATURES).map(([key, definition]) => {
        if (definition.type === 'bool') return [key, true];
        if (definition.type === 'int') return [key, UNLIMITED];
        return [key, ['*']];
      }),
    );
    return resolveEntitlements({ code: 'admin', features: values });
  }

  const [subscription] = await db
    .select({ code: schema.plans.code, planId: schema.subscriptions.planId })
    .from(schema.subscriptions)
    .innerJoin(schema.plans, eq(schema.subscriptions.planId, schema.plans.id))
    .where(and(eq(schema.subscriptions.userId, userId), sql`${schema.subscriptions.status} in ('active', 'trialing')`))
    .limit(1);
  const plan = subscription
    ? {
        code: subscription.code,
        features: Object.fromEntries(
          (
            await db
              .select({ key: schema.planFeatures.featureKey, value: schema.planFeatures.value })
              .from(schema.planFeatures)
              .where(eq(schema.planFeatures.planId, subscription.planId))
          ).map((row) => [row.key, row.value]),
        ),
      }
    : { code: 'default', features: {} };
  const overrides = await db
    .select({
      feature: schema.userFeatureOverrides.featureKey,
      value: schema.userFeatureOverrides.value,
      expiresAt: schema.userFeatureOverrides.expiresAt,
    })
    .from(schema.userFeatureOverrides)
    .where(eq(schema.userFeatureOverrides.userId, userId));
  return resolveEntitlements(
    plan,
    overrides.map((row) => ({
      feature: row.feature,
      value: row.value,
      expiresAt: row.expiresAt?.getTime(),
    })),
  );
}

export async function resolveEffectiveUserEntitlements(db: Database, userId: string) {
  const [role, entitlements] = await Promise.all([getUserRole(db, userId), resolveUserEntitlements(db, userId)]);
  if (!role || !entitlements || (role.key !== 'admin' && entitlements.plan === 'admin')) return null;
  return applyRoleEntitlementBypass(role.key, entitlements);
}
