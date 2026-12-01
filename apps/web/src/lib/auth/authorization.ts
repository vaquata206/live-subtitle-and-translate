import { defaultRolePermissions, permissionCatalog, type PermissionKey } from '@lst/db/permissions';
import { eq, schema, type Database } from '@lst/db';
import { FEATURES, FEATURE_KEYS, UNLIMITED, type Entitlements } from '@lst/entitlements';

const { permissions, rolePermissions, roles, users } = schema;

export function isPermissionKey(value: string): value is PermissionKey {
  return Object.hasOwn(permissionCatalog, value);
}

/** Legacy enum roles are the only roles the resolver reads until PR 3 enables role_id. */
export function resolveRolePermissions(roleKey: unknown, assignedKeys: readonly string[]): ReadonlySet<PermissionKey> {
  if (roleKey === 'admin') return new Set(defaultRolePermissions.admin);
  if (roleKey !== 'user') return new Set();

  return new Set(
    assignedKeys.filter((key): key is PermissionKey => isPermissionKey(key) && key !== 'meetings.content.read.all'),
  );
}

export function hasPermission(permissionsForActor: ReadonlySet<PermissionKey>, key: string): boolean {
  return isPermissionKey(key) && permissionsForActor.has(key);
}

/** Permission can only be delegated when the actor already has every requested known key. */
export function canDelegatePermissions(
  actorPermissions: ReadonlySet<PermissionKey>,
  requestedKeys: readonly string[],
): boolean {
  return (
    actorPermissions.has('roles.manage') &&
    requestedKeys.every((key) => hasPermission(actorPermissions, key) && key !== 'meetings.content.read.all')
  );
}

export async function getUserPermissions(db: Database, userId: string): Promise<ReadonlySet<PermissionKey>> {
  const [user] = await db.select({ role: users.role }).from(users).where(eq(users.id, userId)).limit(1);
  if (!user) return new Set();

  const [role] = await db.select({ id: roles.id }).from(roles).where(eq(roles.key, user.role)).limit(1);
  if (!role) return resolveRolePermissions(user.role, []);

  const rows = await db
    .select({ key: permissions.key })
    .from(rolePermissions)
    .innerJoin(permissions, eq(rolePermissions.permissionKey, permissions.key))
    .where(eq(rolePermissions.roleId, role.id));

  return resolveRolePermissions(
    user.role,
    rows.map((row) => row.key),
  );
}

/** Effective admin entitlements stay server-side; usage accounting remains on the base value. */
export function applyRoleEntitlementBypass(roleKey: unknown, entitlements: Entitlements): Entitlements {
  if (roleKey !== 'admin') return entitlements;

  const values = Object.fromEntries(
    FEATURE_KEYS.map((key) => {
      const feature = FEATURES[key];
      if (feature.type === 'bool') return [key, true];
      if (feature.type === 'int') return [key, UNLIMITED];
      return [key, ['*']];
    }),
  ) as Entitlements['values'];

  return { ...entitlements, values };
}
