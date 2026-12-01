import { defaultRolePermissions, permissionCatalog, type PermissionKey } from '@lst/db/permissions';
import { eq, schema, type Database } from '@lst/db';
import { FEATURES, FEATURE_KEYS, UNLIMITED, type Entitlements } from '@lst/entitlements';

const { permissions, rolePermissions, roles, users } = schema;

export function isPermissionKey(value: string): value is PermissionKey {
  return Object.hasOwn(permissionCatalog, value);
}

export function legacyRoleForRoleKey(roleKey: string): 'user' | 'admin' {
  return roleKey === 'admin' ? 'admin' : 'user';
}

/** The legacy enum projects custom roles to user while preserving the admin boundary. */
export function isRoleProjectionCompatible(legacyRole: string, assignedRoleKey: string): boolean {
  return legacyRole === 'admin' ? assignedRoleKey === 'admin' : legacyRole === 'user' && assignedRoleKey !== 'admin';
}

export function canModifyRole(roleKey: string, isSystem: boolean, action: 'update' | 'delete'): boolean {
  return !isSystem || (roleKey === 'user' && action === 'update');
}

export function wouldRemoveLastAdmin(currentRole: string, nextRole: string, adminCount: number): boolean {
  return currentRole === 'admin' && nextRole !== 'admin' && adminCount <= 1;
}

/** Custom roles become active only after the operator enables the role_id read flag. */
export function resolveRolePermissions(roleKey: unknown, assignedKeys: readonly string[]): ReadonlySet<PermissionKey> {
  if (roleKey === 'admin') return new Set(defaultRolePermissions.admin);
  if (roleKey !== 'user') return new Set();

  return new Set(
    assignedKeys.filter((key): key is PermissionKey => isPermissionKey(key) && key !== 'meetings.content.read.all'),
  );
}

export function resolveCustomRolePermissions(assignedKeys: readonly string[]): ReadonlySet<PermissionKey> {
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

/** Role assignment is separate from role management but stays inside the actor's permission set. */
export function canAssignRolePermissions(
  actorPermissions: ReadonlySet<PermissionKey>,
  requestedKeys: readonly string[],
): boolean {
  return requestedKeys.every((key) => hasPermission(actorPermissions, key) && key !== 'meetings.content.read.all');
}

export async function getUserPermissions(db: Database, userId: string): Promise<ReadonlySet<PermissionKey>> {
  const roleIdReadsEnabled = process.env.AUTH_ROLE_ID_READ_ENABLED === 'true';
  const [user] = await db
    .select({ role: users.role, roleId: users.roleId })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) return new Set();
  if (roleIdReadsEnabled && !user.roleId) return new Set();

  const [role] =
    roleIdReadsEnabled && user.roleId
      ? await db.select({ id: roles.id, key: roles.key }).from(roles).where(eq(roles.id, user.roleId)).limit(1)
      : await db.select({ id: roles.id, key: roles.key }).from(roles).where(eq(roles.key, user.role)).limit(1);
  if (!role) return resolveRolePermissions(user.role, []);

  const rows = await db
    .select({ key: permissions.key })
    .from(rolePermissions)
    .innerJoin(permissions, eq(rolePermissions.permissionKey, permissions.key))
    .where(eq(rolePermissions.roleId, role.id));

  return role.key === 'admin'
    ? resolveRolePermissions('admin', [])
    : resolveCustomRolePermissions(rows.map((row) => row.key));
}

export async function getUserRole(db: Database, userId: string) {
  const roleIdReadsEnabled = process.env.AUTH_ROLE_ID_READ_ENABLED === 'true';
  const [user] = await db
    .select({ role: users.role, roleId: users.roleId })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) return null;
  if (roleIdReadsEnabled && !user.roleId) return null;

  if (roleIdReadsEnabled && user.roleId) {
    const [role] = await db
      .select({ id: roles.id, key: roles.key, name: roles.name, isSystem: roles.isSystem })
      .from(roles)
      .where(eq(roles.id, user.roleId))
      .limit(1);
    return role ?? null;
  }
  const [role] = await db
    .select({ id: roles.id, key: roles.key, name: roles.name, isSystem: roles.isSystem })
    .from(roles)
    .where(eq(roles.key, user.role))
    .limit(1);
  return role ?? null;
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
