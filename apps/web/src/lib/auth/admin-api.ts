import { NextResponse } from 'next/server';
import { getCurrentUser, getServerDb } from './server';
import { getUserPermissions, hasPermission } from './authorization';
import type { PermissionKey } from '@lst/db/permissions';

export async function requireAdminApiPermission(permission: PermissionKey) {
  const actor = await getCurrentUser();
  if (!actor) return { response: NextResponse.json({ error: 'unauthorized' }, { status: 401 }) } as const;
  const db = getServerDb();
  const permissions = await getUserPermissions(db, actor.id);
  if (!hasPermission(permissions, permission)) {
    return { response: NextResponse.json({ error: 'forbidden' }, { status: 403 }) } as const;
  }
  return { actor, db, permissions } as const;
}
