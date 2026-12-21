import { eq, schema } from '@lst/db';
import { UpdateRoleSchema, RoleIdParamsSchema } from '@lst/protocol/auth';
import { NextResponse, type NextRequest } from 'next/server';
import { canDelegatePermissions, canModifyRole } from '@/lib/auth/authorization';
import { requireAdminApiPermission } from '@/lib/auth/admin-api';
import { withWebAuth } from '@/lib/auth/api-middleware';
import type { CurrentUser } from '@/lib/auth/server';

const { auditLogs, rolePermissions, roles } = schema;

type Context = { params: Promise<{ id: string }> };

export const PATCH = withWebAuth(async (request: NextRequest, actor: CurrentUser, context: Context) => {
  const auth = await requireAdminApiPermission(actor, 'roles.manage');
  if ('response' in auth) return auth.response;
  const params = RoleIdParamsSchema.safeParse(await context.params);
  const parsed = UpdateRoleSchema.safeParse(await request.json().catch(() => null));
  if (!params.success || !parsed.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });
  if (!canDelegatePermissions(auth.permissions, parsed.data.permissions)) {
    return NextResponse.json({ error: 'permission_delegation_denied' }, { status: 403 });
  }

  const result = await auth.db.transaction(async (tx) => {
    const [role] = await tx.select().from(roles).where(eq(roles.id, params.data.id)).limit(1);
    if (!role) return 'missing' as const;
    if (!canModifyRole(role.key, role.isSystem, 'update')) return 'system' as const;
    await tx
      .update(roles)
      .set({ ...(role.isSystem ? {} : { name: parsed.data.name }), updatedAt: new Date() })
      .where(eq(roles.id, role.id));
    await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, role.id));
    if (parsed.data.permissions.length) {
      await tx
        .insert(rolePermissions)
        .values(parsed.data.permissions.map((permissionKey) => ({ roleId: role.id, permissionKey })));
    }
    await tx.insert(auditLogs).values({
      actorId: auth.actor.id,
      action: 'role.permissions_updated',
      targetType: 'role',
      targetId: role.id,
      data: { permissionKeys: parsed.data.permissions },
    });
    return 'updated' as const;
  });
  if (result === 'missing') return NextResponse.json({ error: 'not_found' }, { status: 404 });
  if (result === 'system') return NextResponse.json({ error: 'system_role_immutable' }, { status: 403 });
  return NextResponse.json({ ok: true });
});

export const DELETE = withWebAuth(async (_request: NextRequest, actor: CurrentUser, context: Context) => {
  const auth = await requireAdminApiPermission(actor, 'roles.manage');
  if ('response' in auth) return auth.response;
  const params = RoleIdParamsSchema.safeParse(await context.params);
  if (!params.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });

  const result = await auth.db.transaction(async (tx) => {
    const [role] = await tx.select().from(roles).where(eq(roles.id, params.data.id)).limit(1);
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
});
