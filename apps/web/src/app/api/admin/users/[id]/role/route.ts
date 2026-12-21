import { count, eq, schema, sql } from '@lst/db';
import { AssignRoleSchema, RoleIdParamsSchema } from '@lst/protocol/auth';
import { NextResponse, type NextRequest } from 'next/server';
import {
  canAssignRolePermissions,
  legacyRoleForRoleKey,
  wouldRemoveLastAdmin,
} from '../../../../../../lib/auth/authorization';
import { requireAdminApiPermission } from '../../../../../../lib/auth/admin-api';
import { withWebAuth } from '../../../../../../lib/auth/api-middleware';
import type { CurrentUser } from '../../../../../../lib/auth/server';

const { auditLogs, permissions, rolePermissions, roles, users } = schema;
type Context = { params: Promise<{ id: string }> };

export const PATCH = withWebAuth(async (request: NextRequest, actor: CurrentUser, context: Context) => {
  const auth = await requireAdminApiPermission(actor, 'users.assign_role');
  if ('response' in auth) return auth.response;
  const params = RoleIdParamsSchema.safeParse(await context.params);
  const parsed = AssignRoleSchema.safeParse(await request.json().catch(() => null));
  if (!params.success || !parsed.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });
  const targetId = params.data.id;
  if (targetId === auth.actor.id) return NextResponse.json({ error: 'self_role_assignment_denied' }, { status: 403 });

  const result = await auth.db.transaction(async (tx) => {
    // Lock admins in one consistent order before reading the target, serializing demotions.
    await tx.execute(sql`SELECT id FROM users WHERE role = 'admin' ORDER BY id FOR UPDATE`);
    const [target] = await tx
      .select({ id: users.id, role: users.role, roleId: users.roleId })
      .from(users)
      .where(eq(users.id, targetId))
      .limit(1)
      .for('update');
    if (!target) return 'user_missing' as const;

    const [role] = await tx
      .select({ id: roles.id, key: roles.key })
      .from(roles)
      .where(eq(roles.id, parsed.data.roleId))
      .limit(1);
    if (!role) return 'role_missing' as const;
    let actorRoleKey: string | null = auth.actor.role;
    if (process.env.AUTH_ROLE_ID_READ_ENABLED === 'true') {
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
    if (!canAssignRolePermissions(auth.permissions, requested)) return 'delegation_denied' as const;

    const oldRoleId = target.roleId;
    const legacyRole = legacyRoleForRoleKey(role.key);
    if (target.role === 'admin' && legacyRole !== 'admin') {
      const [{ adminCount }] = await tx.select({ adminCount: count() }).from(users).where(eq(users.role, 'admin'));
      if (wouldRemoveLastAdmin(target.role, legacyRole, adminCount)) return 'last_admin' as const;
    }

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
  if (result === 'role_missing') return NextResponse.json({ error: 'role_not_found' }, { status: 404 });
  if (result === 'admin_role_denied')
    return NextResponse.json({ error: 'admin_role_requires_system_admin' }, { status: 403 });
  if (result === 'delegation_denied')
    return NextResponse.json({ error: 'permission_delegation_denied' }, { status: 403 });
  if (result === 'last_admin') return NextResponse.json({ error: 'last_admin_required' }, { status: 409 });
  return NextResponse.json({ ok: true });
});
