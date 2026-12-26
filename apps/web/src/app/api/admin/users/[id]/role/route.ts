import { eq, schema } from '@lst/db';
import { AssignRoleSchema, RoleIdParamsSchema } from '@lst/protocol/auth';
import { NextResponse } from 'next/server';
import {
  countActiveSystemAdmins,
  getEffectiveUserRoleKey,
  lockSystemAdminUsers,
} from '../../../../../../lib/auth/account-management';
import {
  canAssignRolePermissions,
  legacyRoleForRoleKey,
  wouldRemoveLastAdmin,
} from '../../../../../../lib/auth/authorization';
import { withWebAuth } from '../../../../../../lib/auth/api-middleware';

const { auditLogs, permissions, rolePermissions, roles, users } = schema;

/**
 * Purpose: assign a user's role without bypassing permission delegation or the final-admin invariant.
 * Inputs: authenticated actor, validated user-ID route parameter, and validated role-ID request body.
 * Output: JSON success or a specific not-found, deletion, delegation, admin-role, or last-admin error.
 * Errors: database errors propagate and roll back role and audit changes.
 * Side effects: on success, dual-writes the legacy/effective role columns and inserts an audit row.
 * Constraints: rejects self-assignment and deleted targets; locks system admins before the target user.
 */
export const PATCH = withWebAuth(
  {
    permission: 'users.assign_role',
    params: RoleIdParamsSchema,
    body: AssignRoleSchema,
    order: ['permission', 'params', 'body'],
  },
  async (_request, _actor, { admin: auth, params, body }) => {
    const targetId = params.id;
    if (targetId === auth.actor.id) return NextResponse.json({ error: 'self_role_assignment_denied' }, { status: 403 });

    /**
     * Purpose: serialize the role change against account-state mutations and validate delegation in-transaction.
     * Inputs: the transaction supplied by Drizzle.
     * Output: a result tag used to select the endpoint's HTTP response.
     * Errors: database errors propagate; business denials return tags without committing mutations.
     * Side effects: only the assigned result updates user role columns and inserts an audit row.
     * Constraints: the effective role source follows AUTH_ROLE_ID_READ_ENABLED and deleted users stay immutable.
     */
    const result = await auth.db.transaction(async (tx) => {
      // Acquire locks in the same order as account-state mutations before reading the target row.
      await lockSystemAdminUsers(tx);
      const [target] = await tx
        .select({ id: users.id, role: users.role, roleId: users.roleId, accountStatus: users.accountStatus })
        .from(users)
        .where(eq(users.id, targetId))
        .limit(1)
        .for('update');
      if (!target) return 'user_missing' as const;
      // A soft-deleted account must remain unchanged, including its role and audit history.
      if (target.accountStatus === 'deleted') return 'account_deleted' as const;

      const [role] = await tx
        .select({ id: roles.id, key: roles.key })
        .from(roles)
        .where(eq(roles.id, body.roleId))
        .limit(1);
      if (!role) return 'role_missing' as const;
      let actorRoleKey: string | null = auth.actor.role;
      if (process.env.AUTH_ROLE_ID_READ_ENABLED === 'true') {
        // In role-ID mode, fail closed when the actor's current role mapping cannot be resolved.
        const [actorAccount] = await tx
          .select({ roleId: users.roleId })
          .from(users)
          .where(eq(users.id, auth.actor.id))
          .limit(1);
        if (!actorAccount?.roleId) return 'admin_role_denied' as const;
        const [actorRole] = await tx
          .select({ key: roles.key })
          .from(roles)
          .where(eq(roles.id, actorAccount.roleId))
          .limit(1);
        actorRoleKey = actorRole?.key ?? null;
      }
      if (role.key === 'admin' && actorRoleKey !== 'admin') return 'admin_role_denied' as const;

      const assignedRows = await tx
        .select({ key: permissions.key })
        .from(rolePermissions)
        .innerJoin(permissions, eq(rolePermissions.permissionKey, permissions.key))
        .where(eq(rolePermissions.roleId, role.id));
      const requested =
        role.key === 'admin' ? ['roles.manage', 'users.assign_role', 'users.read'] : assignedRows.map((row) => row.key);
      // Actors may assign only permission sets already contained in their own effective permissions.
      if (!canAssignRolePermissions(auth.permissions, requested)) return 'delegation_denied' as const;

      const oldRoleId = target.roleId;
      const legacyRole = legacyRoleForRoleKey(role.key);
      const currentRoleKey = await getEffectiveUserRoleKey(tx, target);
      if (!currentRoleKey) return 'admin_role_denied' as const;
      // Count only when an active system admin would actually be demoted.
      if (
        target.accountStatus === 'active' &&
        currentRoleKey === 'admin' &&
        role.key !== 'admin' &&
        wouldRemoveLastAdmin(currentRoleKey, role.key, await countActiveSystemAdmins(tx))
      ) {
        return 'last_admin' as const;
      }

      // Dual-write role representations and the audit record in the same transaction.
      await tx
        .update(users)
        .set({ role: legacyRole, roleId: role.id, updatedAt: new Date() })
        .where(eq(users.id, target.id));
      await tx.insert(auditLogs).values({
        actorId: auth.actor.id,
        action: 'user.role_assigned',
        targetType: 'user',
        targetId: target.id,
        data: { previousRoleId: oldRoleId, roleId: role.id },
      });
      return 'assigned' as const;
    });

    if (result === 'user_missing') return NextResponse.json({ error: 'not_found' }, { status: 404 });
    if (result === 'account_deleted') return NextResponse.json({ error: 'account_deleted' }, { status: 409 });
    if (result === 'role_missing') return NextResponse.json({ error: 'role_not_found' }, { status: 404 });
    if (result === 'admin_role_denied')
      return NextResponse.json({ error: 'admin_role_requires_system_admin' }, { status: 403 });
    if (result === 'delegation_denied')
      return NextResponse.json({ error: 'permission_delegation_denied' }, { status: 403 });
    if (result === 'last_admin') return NextResponse.json({ error: 'last_admin_required' }, { status: 409 });
    return NextResponse.json({ ok: true });
  },
);
