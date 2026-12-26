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

async function listUsers(
  auth: Exclude<Awaited<ReturnType<typeof requireAdminApiPermission>>, { response: NextResponse }>,
  query: AdminUsersSearch,
) {
  const notDeleted = sql`${schema.users.accountStatus} <> 'deleted'`;
  const search = query.search;
  const filter = search
    ? and(
        notDeleted,
        sql`(
          position(lower(${search}) in lower(coalesce(${schema.users.name}, 'Tài khoản Google'))) > 0
          or position(lower(${search}) in lower(${schema.users.email})) > 0
          or position(lower(${search}) in lower(coalesce(${schema.roles.name}, ''))) > 0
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
}

async function respondWithUsers(
  auth: Exclude<Awaited<ReturnType<typeof requireAdminApiPermission>>, { response: NextResponse }>,
  query: AdminUsersSearch,
) {
  try {
    return await listUsers(auth, query);
  } catch {
    // Database errors can include the search text and must not be logged.
    console.error('admin.users.list_failed', { actorId: auth.actor.id });
    return NextResponse.json({ error: 'internal_error' }, { status: 500 });
  }
}

export const GET = withWebAuth(async (request: Request, actor) => {
  const auth = await requireAdminApiPermission(actor, 'users.read');
  if ('response' in auth) return auth.response;

  const parsed = AdminUsersQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams.entries()));
  if (!parsed.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });
  return respondWithUsers(auth, { ...parsed.data, search: '' });
});

export const POST = withWebAuth(async (request: Request, actor) => {
  const auth = await requireAdminApiPermission(actor, 'users.read');
  if ('response' in auth) return auth.response;

  const parsed = AdminUsersSearchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });
  return respondWithUsers(auth, parsed.data);
});
