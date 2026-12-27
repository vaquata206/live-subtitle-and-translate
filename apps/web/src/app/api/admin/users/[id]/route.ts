import { and, eq, inArray, isNull, schema, sql } from '@lst/db';
import {
  AdminUserAccountStateRequestSchema,
  AdminUserAccountStateResponseSchema,
  AdminUserDetailResponseSchema,
  AdminUserIdParamsSchema,
  AdminUserDetailQuerySchema,
  AdminAuthMethodsPreferenceSchema,
  AdminAuthMethodsSchema,
  UserIdParamsSchema,
} from '@lst/protocol/auth';
import { NextResponse } from 'next/server';
import {
  countActiveSystemAdmins,
  getEffectiveUserRoleKey,
  lockSystemAdminUsers,
  type AccountManagementTransaction,
} from '../../../../../lib/auth/account-management';
import { withWebAuth } from '../../../../../lib/auth/api-middleware';
import { getActiveSubscriptionPlan } from '../../../../../lib/subscriptions';
import { authMethodsSql } from '../auth-methods';

const { auditLogs, deviceRefreshTokens, deviceTokens, users, webSessions } = schema;

/**
 * Purpose: return the allowlisted detail view for one account to an authorized administrator.
 * Inputs: authenticated actor, parsed user ID, and optional linked sign-in method preference.
 * Output: an AdminUserDetailResponseSchema response or an explicit validation/not-found error.
 * Errors: unauthorized, forbidden, invalid_input, not_found, or propagated database failures.
 * Side effects: reads user, role, linked sign-in methods, and active-subscription data; it does not mutate records.
 * Constraints: withWebAuth requires users.read and validates the route parameter before this handler runs.
 */
export const GET = withWebAuth(
  {
    permission: 'users.read',
    params: UserIdParamsSchema,
    query: AdminUserDetailQuerySchema,
    order: ['permission', 'params', 'query'],
  },
  async (request, _actor, { admin: auth, params, query }) => {
    const preference = AdminAuthMethodsPreferenceSchema.safeParse(
      request.headers.get('x-lst-include-auth-methods') ?? undefined,
    );
    if (!preference.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });
    // A query preference takes precedence over the legacy header during the transition.
    const includeAuthMethods =
      query.includeAuthMethods === undefined ? preference.data === '1' : query.includeAuthMethods === '1';
    const [account] = await auth.db
      .select({
        name: schema.users.name,
        email: schema.users.email,
        roleName: schema.roles.name,
        legacyRole: schema.users.role,
        status: schema.users.accountStatus,
        createdAt: schema.users.createdAt,
        ...(includeAuthMethods ? { authMethods: authMethodsSql } : {}),
      })
      .from(schema.users)
      .leftJoin(schema.roles, eq(schema.users.roleId, schema.roles.id))
      .where(eq(schema.users.id, params.id))
      .limit(1);

    if (!account) return NextResponse.json({ error: 'not_found' }, { status: 404 });

    const plan = await getActiveSubscriptionPlan(auth.db, params.id);
    const response = AdminUserDetailResponseSchema.parse({
      user: {
        name: account.name,
        email: account.email,
        role: account.roleName ?? account.legacyRole,
        plan: plan?.name ?? null,
        status: account.status,
        createdAt: account.createdAt.toISOString(),
        ...(includeAuthMethods ? { authMethods: AdminAuthMethodsSchema.parse(account.authMethods) } : {}),
      },
    });
    return NextResponse.json(response, { headers: { 'Cache-Control': 'private, no-store' } });
  },
);

/**
 * Purpose: revoke every web and extension session owned by an account being locked or soft-deleted.
 * Inputs: the account mutation transaction and the target user ID.
 * Output: resolves after all matching session records are marked revoked.
 * Errors: database errors propagate and roll back the account-state mutation.
 * Side effects: updates web_sessions, device_tokens and device_refresh_tokens.
 * Constraints: caller must already hold the user lock; lock session rows by table order, then ascending ID.
 */
async function revokeAccountSessions(tx: AccountManagementTransaction, userId: string) {
  const revokedAt = new Date();

  // Revoke web cookies after locking their rows in stable ID order.
  await tx.execute(sql`SELECT id FROM web_sessions WHERE user_id = ${userId} ORDER BY id FOR UPDATE`);
  await tx
    .update(webSessions)
    .set({ revokedAt })
    .where(and(eq(webSessions.userId, userId), isNull(webSessions.revokedAt)));

  // Revoke device records before their dependent refresh-token rows.
  await tx.execute(sql`SELECT id FROM device_tokens WHERE user_id = ${userId} ORDER BY id FOR UPDATE`);
  await tx
    .update(deviceTokens)
    .set({ revokedAt })
    .where(and(eq(deviceTokens.userId, userId), isNull(deviceTokens.revokedAt)));

  // Include every refresh-token generation for the user's devices, not only the current token.
  await tx.execute(sql`
    SELECT id
    FROM device_refresh_tokens
    WHERE device_token_id IN (SELECT id FROM device_tokens WHERE user_id = ${userId})
    ORDER BY id
    FOR UPDATE
  `);
  const userDeviceIds = tx.select({ id: deviceTokens.id }).from(deviceTokens).where(eq(deviceTokens.userId, userId));
  await tx
    .update(deviceRefreshTokens)
    .set({ revokedAt })
    .where(and(inArray(deviceRefreshTokens.deviceTokenId, userDeviceIds), isNull(deviceRefreshTokens.revokedAt)));
}

/**
 * Purpose: change an account's active/locked/deleted state through the owner-independent admin API.
 * Inputs: authenticated actor, user ID and strict action body parsed by withWebAuth.
 * Output: JSON success with changed=true/false, or a documented account-management error response.
 * Errors: unauthorized, permission_denied, invalid_input, self_action_denied, not_found,
 *   last_admin_required, account_deleted; database errors propagate and roll back the transaction.
 * Side effects: may update account status, revoke sessions, and write an audit record atomically.
 * Constraints: withWebAuth requires user.manage and validates params/body before this handler runs;
 *   cannot lock/delete self or remove the last active system admin.
 */
export const PATCH = withWebAuth(
  {
    permission: 'user.manage',
    permissionDeniedError: 'permission_denied',
    params: AdminUserIdParamsSchema,
    body: AdminUserAccountStateRequestSchema,
    order: ['permission', 'params', 'body'],
  },
  async (_request, _actor, { admin: auth, params, body }) => {
    const targetId = params.id;
    const action = body.action;
    // Keep the authenticated operator able to correct other accounts; only destructive self-actions are forbidden.
    if (targetId === auth.actor.id && action !== 'unlock') {
      return NextResponse.json({ error: 'self_action_denied' }, { status: 403 });
    }

    /**
     * Purpose: apply the requested state transition under the shared admin/target/session lock order.
     * Inputs: the transaction supplied by Drizzle.
     * Output: a result tag mapped below to the endpoint's stable HTTP response.
     * Errors: database failures propagate and roll back status, session and audit changes together.
     * Side effects: on change, updates the user, optionally revokes sessions, and inserts one audit row.
     * Constraints: deleted targets and unresolved roles fail closed; repeat lock/unlock requests are no-ops.
     */
    const result = await auth.db.transaction(async (tx) => {
      // Lock admins before the target, matching role assignment and serializing last-admin checks.
      await lockSystemAdminUsers(tx);

      const [target] = await tx
        .select({
          id: users.id,
          role: users.role,
          roleId: users.roleId,
          accountStatus: users.accountStatus,
        })
        .from(users)
        .where(eq(users.id, targetId))
        .limit(1)
        .for('update');
      if (!target) return 'user_missing' as const;
      if (target.accountStatus === 'deleted') return 'account_deleted' as const;

      // Resolve role from the configured source while holding the target lock; never trust a stale enum projection.
      const roleKey = await getEffectiveUserRoleKey(tx, target);
      if (!roleKey) return 'permission_denied' as const;

      const nextStatus = action === 'lock' ? 'locked' : action === 'unlock' ? 'active' : 'deleted';
      // Repeated lock/unlock actions must not update timestamps, revoke again, or create duplicate audit events.
      if (target.accountStatus === nextStatus) return 'unchanged' as const;

      // Only transitions that remove an active admin can violate the invariant.
      if (target.accountStatus === 'active' && roleKey === 'admin' && nextStatus !== 'active') {
        if ((await countActiveSystemAdmins(tx)) <= 1) return 'last_admin' as const;
      }

      // Keep state, credential revocation and audit atomic so failed work cannot partially disable an account.
      await tx.update(users).set({ accountStatus: nextStatus, updatedAt: new Date() }).where(eq(users.id, target.id));

      if (nextStatus !== 'active') await revokeAccountSessions(tx, target.id);

      const auditAction =
        action === 'lock'
          ? 'user.account_locked'
          : action === 'unlock'
            ? 'user.account_unlocked'
            : 'user.account_soft_deleted';
      await tx.insert(auditLogs).values({
        actorId: auth.actor.id,
        action: auditAction,
        targetType: 'user',
        targetId: target.id,
        data: { previousStatus: target.accountStatus, status: nextStatus },
      });

      return 'changed' as const;
    });

    if (result === 'user_missing') return NextResponse.json({ error: 'not_found' }, { status: 404 });
    if (result === 'permission_denied') return NextResponse.json({ error: 'permission_denied' }, { status: 403 });
    if (result === 'account_deleted') return NextResponse.json({ error: 'account_deleted' }, { status: 409 });
    if (result === 'last_admin') return NextResponse.json({ error: 'last_admin_required' }, { status: 409 });

    return NextResponse.json(AdminUserAccountStateResponseSchema.parse({ ok: true, changed: result === 'changed' }));
  },
);
