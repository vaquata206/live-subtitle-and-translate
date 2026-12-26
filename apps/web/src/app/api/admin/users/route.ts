import { and, asc, count, eq, schema, sql } from '@lst/db';
import {
  AdminUsersQuerySchema,
  AdminUsersResponseSchema,
  AdminUsersSearchSchema,
  type AdminUsersSearch,
} from '@lst/protocol/auth';
import { NextResponse } from 'next/server';
import { hasPermission } from '@/lib/auth/authorization';
import { requireAdminApiPermission } from '@/lib/auth/admin-api';
import { withWebAuth } from '@/lib/auth/api-middleware';

type AdminAuth = Exclude<Awaited<ReturnType<typeof requireAdminApiPermission>>, { response: NextResponse }>;

async function respondWithUsers(auth: AdminAuth, query: AdminUsersSearch) {
  try {
    const notDeleted = sql`${schema.users.accountStatus} <> 'deleted'`;
    const filter = query.search
      ? and(
          notDeleted,
          sql`(
            position(lower(${query.search}) in lower(coalesce(${schema.users.name}, 'Tài khoản Google'))) > 0
            or position(lower(${query.search}) in lower(${schema.users.email})) > 0
            or position(lower(${query.search}) in lower(coalesce(${schema.roles.name}, ''))) > 0
          )`,
        )
      : notDeleted;
    const [{ totalCount }] = await auth.db
      .select({ totalCount: count() })
      .from(schema.users)
      .leftJoin(schema.roles, eq(schema.users.roleId, schema.roles.id))
      .where(filter);
    const rows = await auth.db
      .select({
        id: schema.users.id,
        name: schema.users.name,
        email: schema.users.email,
        roleName: schema.roles.name,
        roleId: schema.roles.id,
      })
      .from(schema.users)
      .leftJoin(schema.roles, eq(schema.users.roleId, schema.roles.id))
      .where(filter)
      .orderBy(asc(schema.users.createdAt), asc(schema.users.id))
      .limit(query.limit)
      .offset(query.offset);
    const response = AdminUsersResponseSchema.parse({
      users: rows.map((row) => ({
        id: row.id,
        name: row.name ?? 'Tài khoản Google',
        email: row.email,
        roleId: row.roleId,
        roleName: row.roleName,
        isCurrentUser: row.id === auth.actor.id,
      })),
      totalCount,
      canAssignRole: hasPermission(auth.permissions, 'users.assign_role'),
    });
    return NextResponse.json(response, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    // Database errors can include the search text and must not be logged.
    console.error('admin.users.list_failed', { actorId: auth.actor.id });
    return NextResponse.json({ error: 'internal_error' }, { status: 500 });
  }
}

export const GET = withWebAuth(
  { permission: 'users.read', query: AdminUsersQuerySchema },
  async (_request, _actor, { admin, query }) => respondWithUsers(admin, { ...query, search: '' }),
);

export const POST = withWebAuth(
  { permission: 'users.read', body: AdminUsersSearchSchema },
  async (_request, _actor, { admin, body }) => respondWithUsers(admin, body),
);
