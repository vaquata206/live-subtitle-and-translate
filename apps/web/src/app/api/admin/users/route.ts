import { and, asc, count, eq, schema, sql } from '@lst/db';
import {
  AdminUsersQuerySchema,
  AdminUsersResponseSchema,
  AdminUsersSearchSchema,
  AdminUsersStatusPreferenceSchema,
  AdminAuthMethodsPreferenceSchema,
  AdminAuthMethodsSchema,
  type AdminUsersSearch,
} from '@lst/protocol/auth';
import { NextResponse } from 'next/server';
import { hasPermission } from '@/lib/auth/authorization';
import { requireAdminApiPermission } from '@/lib/auth/admin-api';
import { withWebAuth } from '@/lib/auth/api-middleware';
import { authMethodsSql } from './auth-methods';

type AdminAuth = Exclude<Awaited<ReturnType<typeof requireAdminApiPermission>>, { response: NextResponse }>;

/**
 * Purpose: return one authorized, paginated account-list response with server-derived action capabilities.
 * Inputs: authorized admin context, validated search/pagination parameters, and optional-field preferences.
 * Output: a strict AdminUsersResponseSchema JSON response.
 * Errors: query or response validation failures return an explicit internal_error response.
 * Side effects: reads account and role rows; logs only the actor ID if a query fails.
 * Constraints: deleted users stay excluded; legacy clients receive no new user fields unless they opt in.
 */
async function respondWithUsers(
  auth: AdminAuth,
  query: AdminUsersSearch,
  includeStatus: boolean,
  includeAuthMethods: boolean,
) {
  try {
    const notDeleted = sql`${schema.users.accountStatus} <> 'deleted'`;
    const filter = query.search
      ? and(
          notDeleted,
          sql`(
            position(lower(${query.search}) in lower(coalesce(${schema.users.name}, 'Người dùng'))) > 0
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
        status: schema.users.accountStatus,
        ...(includeAuthMethods ? { authMethods: authMethodsSql } : {}),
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
        name: row.name ?? 'Người dùng',
        email: row.email,
        roleId: row.roleId,
        roleName: row.roleName,
        isCurrentUser: row.id === auth.actor.id,
        ...(includeStatus ? { status: row.status } : {}),
        ...(includeAuthMethods ? { authMethods: AdminAuthMethodsSchema.parse(row.authMethods) } : {}),
      })),
      totalCount,
      canAssignRole: hasPermission(auth.permissions, 'users.assign_role'),
      canManageAccount: hasPermission(auth.permissions, 'user.manage'),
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
  async (_request, _actor, { admin, query }) => respondWithUsers(admin, { ...query, search: '' }, false, false),
);

export const POST = withWebAuth(
  { permission: 'users.read', body: AdminUsersSearchSchema },
  /**
   * Purpose: honor optional status and linked sign-in method preferences for an authorized user-list search.
   * Inputs: legacy preference headers, authenticated actor, and validated search body.
   * Output: a paginated user-list response or a 400 response for an invalid preference.
   * Errors: database and response validation failures are reported by respondWithUsers.
   * Side effects: reads user records through respondWithUsers.
   * Constraints: explicit body preferences override legacy headers; omitted preferences preserve the old shape.
   */
  async (request, _actor, { admin, body }) => {
    // Accept older header-based clients while prioritizing the explicit body preferences.
    const preference = AdminUsersStatusPreferenceSchema.safeParse(
      request.headers.get('x-lst-include-user-status') ?? undefined,
    );
    const authPreference = AdminAuthMethodsPreferenceSchema.safeParse(
      request.headers.get('x-lst-include-auth-methods') ?? undefined,
    );
    if (!preference.success || !authPreference.success)
      return NextResponse.json({ error: 'invalid_input' }, { status: 400 });
    return respondWithUsers(
      admin,
      body,
      body.includeStatus ?? preference.data === '1',
      body.includeAuthMethods ?? authPreference.data === '1',
    );
  },
);
