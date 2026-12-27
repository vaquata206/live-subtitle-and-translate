import { eq, schema } from '@lst/db';
import { UpdateRoleSchema, RoleIdParamsSchema } from '@lst/protocol/auth';
import { NextResponse } from 'next/server';
import { canDelegatePermissions, canModifyRole } from '@/lib/auth/authorization';
import { withWebAuth } from '@/lib/auth/api-middleware';

const { auditLogs, rolePermissions, roles } = schema;

export const PATCH = withWebAuth(
  {
    permission: 'roles.manage',
    params: RoleIdParamsSchema,
    body: UpdateRoleSchema,
    order: ['permission', 'params', 'body'],
  },
  async (_request, _actor, { admin: auth, params, body }) => {
    if (!canDelegatePermissions(auth.permissions, body.permissions)) {
      return NextResponse.json({ error: 'permission_delegation_denied' }, { status: 403 });
    }

    const result = await auth.db.transaction(async (tx) => {
      const [role] = await tx.select().from(roles).where(eq(roles.id, params.id)).limit(1);
      if (!role) return 'missing' as const;
      if (!canModifyRole(role.key, role.isSystem, 'update')) return 'system' as const;
      await tx
        .update(roles)
        .set({ ...(role.isSystem ? {} : { name: body.name }), updatedAt: new Date() })
        .where(eq(roles.id, role.id));
      await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, role.id));
      if (body.permissions.length) {
        await tx
          .insert(rolePermissions)
          .values(body.permissions.map((permissionKey) => ({ roleId: role.id, permissionKey })));
      }
      await tx.insert(auditLogs).values({
        actorId: auth.actor.id,
        action: 'role.permissions_updated',
        targetType: 'role',
        targetId: role.id,
        data: { permissionKeys: body.permissions },
      });
      return 'updated' as const;
    });
    if (result === 'missing') return NextResponse.json({ error: 'not_found' }, { status: 404 });
    if (result === 'system') return NextResponse.json({ error: 'system_role_immutable' }, { status: 403 });
    return NextResponse.json({ ok: true });
  },
);

export const DELETE = withWebAuth(
  { permission: 'roles.manage', params: RoleIdParamsSchema, order: ['permission', 'params'] },
  async (_request, _actor, { admin: auth, params }) => {
    const result = await auth.db.transaction(async (tx) => {
      const [role] = await tx.select().from(roles).where(eq(roles.id, params.id)).limit(1);
      if (!role) return 'missing' as const;
      if (!canModifyRole(role.key, role.isSystem, 'delete')) return 'system' as const;
      const assigned = await tx
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.roleId, role.id))
        .limit(1);
      if (assigned.length) return 'assigned' as const;
      await tx.delete(roles).where(eq(roles.id, role.id));
      await tx.insert(auditLogs).values({
        actorId: auth.actor.id,
        action: 'role.deleted',
        targetType: 'role',
        targetId: role.id,
        data: null,
      });
      return 'deleted' as const;
    });
    if (result === 'missing') return NextResponse.json({ error: 'not_found' }, { status: 404 });
    if (result === 'system') return NextResponse.json({ error: 'system_role_immutable' }, { status: 403 });
    if (result === 'assigned') return NextResponse.json({ error: 'role_has_users' }, { status: 409 });
    return NextResponse.json({ ok: true });
  },
);
