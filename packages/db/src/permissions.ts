export const PERMISSION_CATALOG_VERSION = 2 as const;

export const permissionCatalog = {
  'dashboard.usage.read.own': 'Read usage metrics for the acting user.',
  'dashboard.usage.read.all': 'Read usage metrics across all users.',
  'meetings.list.own': 'List meetings owned by the acting user.',
  'meetings.list.all': 'List meeting metadata across all users.',
  'meetings.metadata.read.own': 'Read metadata for meetings owned by the acting user.',
  'meetings.metadata.read.all': 'Read meeting metadata across all users.',
  'meetings.content.read.own': 'Read content for meetings owned by the acting user.',
  'meetings.content.read.all': 'Read meeting content across all users; not granted in V1.',
  'users.read': 'Read allowed user profile fields.',
  'users.create': 'Create or invite users through supported flows.',
  'users.assign_role': 'Assign roles to users within delegated permission limits.',
  'roles.manage': 'Manage custom roles and their delegated permissions.',
  'user.manage': 'Change display names and lock, unlock, or soft-delete accounts.',
} as const;

export type PermissionKey = keyof typeof permissionCatalog;

export const systemRoleKeys = ['user', 'admin'] as const;
export type SystemRoleKey = (typeof systemRoleKeys)[number];

export const defaultRolePermissions = {
  user: ['dashboard.usage.read.own', 'meetings.list.own', 'meetings.metadata.read.own', 'meetings.content.read.own'],
  admin: [
    'dashboard.usage.read.own',
    'dashboard.usage.read.all',
    'meetings.list.own',
    'meetings.list.all',
    'meetings.metadata.read.own',
    'meetings.metadata.read.all',
    'meetings.content.read.own',
    'users.read',
    'users.create',
    'users.assign_role',
    'roles.manage',
    'user.manage',
  ],
} as const satisfies Record<SystemRoleKey, readonly PermissionKey[]>;
