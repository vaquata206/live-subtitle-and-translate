import { randomUUID } from 'node:crypto';
import { and, count, eq, schema, sql } from '@lst/db';
import { permissionCatalog } from '@lst/db/permissions';
import { CreateRoleSchema } from '@lst/protocol/auth';
import { NextResponse } from 'next/server';
import { canDelegatePermissions } from '@/lib/auth/authorization';
import { withWebAuth } from '@/lib/auth/api-middleware';

const { auditLogs, rolePermissions, roles, users } = schema;

export const GET = withWebAuth({ permission: 'roles.manage' }, async (_request, _actor, { admin: auth }) => {
  const roleRows = await auth.db.select().from(roles).orderBy(roles.isSystem, roles.name);
  const result = await Promise.all(
    roleRows.map(async (role) => {
      const [permissionRows, [assignment]] = await Promise.all([
        auth.db
          .select({ key: rolePermissions.permissionKey })
          .from(rolePermissions)
          .where(eq(rolePermissions.roleId, role.id)),
        auth.db
          .select({ count: count() })
          .from(users)
          .where(and(eq(users.roleId, role.id), sql`${users.accountStatus} <> 'deleted'`)),
      ]);
      return {
        id: role.id,
        name: role.name,
        systemKey: role.isSystem ? role.key : null,
        permissions: permissionRows.map((row) => row.key),
        assignedUsers: assignment ? assignment.count : 0,
      };
    }),
  );
  return NextResponse.json({ roles: result, permissionCatalog });
});

export const POST = withWebAuth(
  { permission: 'roles.manage', body: CreateRoleSchema },
  async (_request, _actor, { admin: auth, body }) => {
    if (!canDelegatePermissions(auth.permissions, body.permissions)) {
      return NextResponse.json({ error: 'permission_delegation_denied' }, { status: 403 });
    }

    const id = randomUUID();
    const key = `custom_${id.replaceAll('-', '')}`;
    await auth.db.transaction(async (tx) => {
      await tx.insert(roles).values({ id, key, name: body.name, isSystem: false });
      if (body.permissions.length) {
        await tx
          .insert(rolePermissions)
          .values(body.permissions.map((permissionKey) => ({ roleId: id, permissionKey })));
      }
      await tx.insert(auditLogs).values({
        actorId: auth.actor.id,
        action: 'role.created',
        targetType: 'role',
        targetId: id,
        data: { permissionKeys: body.permissions },
      });
    });
    return NextResponse.json({ id }, { status: 201 });
  },
);
