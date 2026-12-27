import { and, count, eq, schema, sql, type Database } from '@lst/db';

export type AccountManagementTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

/**
 * Purpose: serialize account-state and role mutations against every system-admin row.
 * Inputs: the caller's open Drizzle transaction.
 * Output: resolves when all matching rows are locked in ascending user-ID order.
 * Errors: database errors propagate so the caller's transaction can roll back.
 * Side effects: acquires row locks only; it does not change account data.
 * Constraints: choose the effective role source from AUTH_ROLE_ID_READ_ENABLED; never fall back between sources.
 */
export async function lockSystemAdminUsers(tx: AccountManagementTransaction) {
  // Keep the lock set inclusive of inactive admins so role and state changes always use the same lock order.
  if (process.env.AUTH_ROLE_ID_READ_ENABLED === 'true') {
    await tx.execute(sql`
      SELECT users.id
      FROM users
      INNER JOIN roles ON roles.id = users.role_id
      WHERE roles.key = 'admin'
      ORDER BY users.id
      FOR UPDATE OF users
    `);
    return;
  }

  await tx.execute(sql`SELECT id FROM users WHERE role = 'admin' ORDER BY id FOR UPDATE`);
}

/**
 * Purpose: count system admins who currently satisfy the protected active-admin invariant.
 * Inputs: the caller's open Drizzle transaction.
 * Output: the number of active system-admin accounts.
 * Errors: database errors propagate to the transaction caller.
 * Side effects: reads account and role rows only.
 * Constraints: use role_id/roles.key only when role-ID reads are enabled; count active status only.
 */
export async function countActiveSystemAdmins(tx: AccountManagementTransaction) {
  // Apply the same effective-role source as the lock query and omit inactive accounts from the invariant count.
  const [result] =
    process.env.AUTH_ROLE_ID_READ_ENABLED === 'true'
      ? await tx
          .select({ adminCount: count() })
          .from(schema.users)
          .innerJoin(schema.roles, eq(schema.users.roleId, schema.roles.id))
          .where(and(eq(schema.roles.key, 'admin'), eq(schema.users.accountStatus, 'active')))
      : await tx
          .select({ adminCount: count() })
          .from(schema.users)
          .where(and(eq(schema.users.role, 'admin'), eq(schema.users.accountStatus, 'active')));

  return Number(result?.adminCount ?? 0);
}

/**
 * Purpose: resolve a user's effective role for account-management safety checks.
 * Inputs: the caller's transaction and the user's legacy role plus nullable role ID.
 * Output: the effective role key, or null when the configured role source is missing or unmapped.
 * Errors: database errors propagate to the transaction caller.
 * Side effects: reads the role table only.
 * Constraints: role-ID mode fails closed; it must never fall back to the legacy role.
 */
export async function getEffectiveUserRoleKey(
  tx: AccountManagementTransaction,
  user: { role: string; roleId: string | null },
) {
  const roleReadEnabled = process.env.AUTH_ROLE_ID_READ_ENABLED === 'true';
  if (roleReadEnabled) {
    // Refuse to infer permissions from the legacy column when role-ID mode is authoritative.
    if (!user.roleId) return null;
    const [role] = await tx
      .select({ key: schema.roles.key })
      .from(schema.roles)
      .where(eq(schema.roles.id, user.roleId))
      .limit(1);
    return role?.key ?? null;
  }

  const [role] = await tx
    .select({ key: schema.roles.key })
    .from(schema.roles)
    .where(eq(schema.roles.key, user.role))
    .limit(1);
  return role?.key ?? null;
}
