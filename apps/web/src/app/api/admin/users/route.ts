import { asc, eq, schema } from '@lst/db';
import { NextResponse } from 'next/server';
import { hasPermission } from '@/lib/auth/authorization';
import { requireAdminApiPermission } from '@/lib/auth/admin-api';
import { withWebAuth } from '@/lib/auth/api-middleware';

export const GET = withWebAuth(async (_request: Request, actor) => {
  const auth = await requireAdminApiPermission(actor, 'users.read');
  if ('response' in auth) return auth.response;

  const rows = await auth.db
    .select({ id: schema.users.id, name: schema.users.name, roleName: schema.roles.name, roleId: schema.roles.id })
    .from(schema.users)
    .leftJoin(schema.roles, eq(schema.users.roleId, schema.roles.id))
    .orderBy(asc(schema.users.createdAt))
    .limit(100);
  return NextResponse.json({
    users: rows.map((row) => ({
      id: row.id,
      name: row.name ?? 'Tài khoản Google',
      roleId: row.roleId,
      roleName: row.roleName,
      isCurrentUser: row.id === auth.actor.id,
    })),
    canAssignRole: hasPermission(auth.permissions, 'users.assign_role'),
  });
});
