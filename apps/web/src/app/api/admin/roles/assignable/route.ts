import { eq, schema } from '@lst/db';
import { defaultRolePermissions } from '@lst/db/permissions';
import { NextResponse } from 'next/server';
import { canAssignRolePermissions, getUserRole } from '@/lib/auth/authorization';
import { requireAdminApiPermission } from '@/lib/auth/admin-api';

const { permissions, rolePermissions, roles } = schema;

export async function GET() {
  const auth = await requireAdminApiPermission('users.assign_role');
  if ('response' in auth) return auth.response;
  const actorRole = await getUserRole(auth.db, auth.actor.id);

  const roleRows = await auth.db.select().from(roles).orderBy(roles.name);
  const assignableRoles = await Promise.all(
    roleRows.map(async (role) => {
      const rows = await auth.db
        .select({ key: permissions.key })
        .from(rolePermissions)
        .innerJoin(permissions, eq(rolePermissions.permissionKey, permissions.key))
        .where(eq(rolePermissions.roleId, role.id));
      const assignedKeys = role.key === 'admin' ? defaultRolePermissions.admin : rows.map((row) => row.key);
      if (role.key === 'admin' && actorRole?.key !== 'admin') return null;
      if (!canAssignRolePermissions(auth.permissions, assignedKeys)) return null;
      return { id: role.id, name: role.name };
    }),
  );
  return NextResponse.json({ roles: assignableRoles.filter((role) => role !== null) });
}
