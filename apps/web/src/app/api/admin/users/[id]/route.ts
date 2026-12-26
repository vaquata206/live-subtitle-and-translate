import { eq, schema } from '@lst/db';
import { AdminUserDetailResponseSchema, UserIdParamsSchema } from '@lst/protocol/auth';
import { NextResponse } from 'next/server';
import { requireAdminApiPermission } from '../../../../../lib/auth/admin-api';
import { withWebAuth } from '../../../../../lib/auth/api-middleware';
import { getActiveSubscriptionPlan } from '../../../../../lib/subscriptions';
import type { CurrentUser } from '../../../../../lib/auth/server';

type Context = { params: Promise<{ id: string }> };

export const GET = withWebAuth(async (_request: Request, actor: CurrentUser, context: Context) => {
  const auth = await requireAdminApiPermission(actor, 'users.read');
  if ('response' in auth) return auth.response;

  const params = UserIdParamsSchema.safeParse(await context.params);
  if (!params.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });

  const [account] = await auth.db
    .select({
      name: schema.users.name,
      email: schema.users.email,
      roleName: schema.roles.name,
      legacyRole: schema.users.role,
      status: schema.users.accountStatus,
      createdAt: schema.users.createdAt,
    })
    .from(schema.users)
    .leftJoin(schema.roles, eq(schema.users.roleId, schema.roles.id))
    .where(eq(schema.users.id, params.data.id))
    .limit(1);

  if (!account) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  const plan = await getActiveSubscriptionPlan(auth.db, params.data.id);
  const response = AdminUserDetailResponseSchema.parse({
    user: {
      name: account.name,
      email: account.email,
      role: account.roleName ?? account.legacyRole,
      plan: plan?.name ?? null,
      status: account.status,
      createdAt: account.createdAt.toISOString(),
    },
  });
  return NextResponse.json(response);
});
