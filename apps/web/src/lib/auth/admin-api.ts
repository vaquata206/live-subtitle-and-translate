import { NextResponse } from 'next/server';
import { getServerDb, type CurrentUser } from './server';
import { getUserPermissions, hasPermission } from './authorization';
import type { PermissionKey } from '@lst/db/permissions';

export async function requireAdminApiPermission(
  actor: CurrentUser,
  permission: PermissionKey,
): Promise<
  | { response: NextResponse }
  | {
      actor: CurrentUser;
      db: ReturnType<typeof getServerDb>;
      permissions: Awaited<ReturnType<typeof getUserPermissions>>;
    }
> {
  const db = getServerDb();
  const permissions = await getUserPermissions(db, actor.id);
  if (!hasPermission(permissions, permission)) {
    return { response: NextResponse.json({ error: 'forbidden' }, { status: 403 }) } as const;
  }
  return { actor, db, permissions } as const;
}
