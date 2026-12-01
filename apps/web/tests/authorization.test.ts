import { describe, expect, it } from 'vitest';
import { createGoogleUserValues, type GoogleRegistrationProfile } from '../src/lib/auth/google-registration';
import {
  applyRoleEntitlementBypass,
  canAssignRolePermissions,
  canDelegatePermissions,
  canModifyRole,
  hasPermission,
  isRoleProjectionCompatible,
  legacyRoleForRoleKey,
  resolveCustomRolePermissions,
  resolveRolePermissions,
  wouldRemoveLastAdmin,
} from '../src/lib/auth/authorization';
import { requireFeature, requireQuota, resolveEntitlements } from '@lst/entitlements';
import type { PermissionKey } from '@lst/db/permissions';

describe('server role permission resolution', () => {
  it('filters unknown and cross-owner content permissions from user assignments', () => {
    const permissions = resolveRolePermissions('user', [
      'dashboard.usage.read.own',
      'dashboard.usage.read.all',
      'meetings.content.read.all',
      'permission.from-client',
    ]);

    expect(hasPermission(permissions, 'dashboard.usage.read.own')).toBe(true);
    expect(hasPermission(permissions, 'dashboard.usage.read.all')).toBe(true);
    expect(hasPermission(permissions, 'meetings.content.read.all')).toBe(false);
    expect(hasPermission(permissions, 'permission.from-client')).toBe(false);
  });

  it('keeps admin permissions fixed and never grants cross-owner content access', () => {
    const permissions = resolveRolePermissions('admin', []);

    expect(hasPermission(permissions, 'roles.manage')).toBe(true);
    expect(hasPermission(permissions, 'meetings.metadata.read.all')).toBe(true);
    expect(hasPermission(permissions, 'meetings.content.read.all')).toBe(false);
  });

  it('denies every permission for unknown legacy roles until role_id reads ship', () => {
    expect(resolveRolePermissions('support', ['users.read']).size).toBe(0);
    expect(resolveRolePermissions('unexpected', ['dashboard.usage.read.own']).size).toBe(0);
  });

  it('allows delegation only for known permissions the actor already has', () => {
    const permissions = resolveRolePermissions('user', ['roles.manage', 'meetings.list.own', 'users.read']);

    expect(canDelegatePermissions(permissions, ['meetings.list.own'])).toBe(true);
    expect(canDelegatePermissions(permissions, ['meetings.list.own', 'users.create'])).toBe(false);
    expect(canDelegatePermissions(permissions, ['permission.from-client'])).toBe(false);
    expect(canDelegatePermissions(permissions, ['meetings.content.read.all'])).toBe(false);
    expect(canDelegatePermissions(resolveRolePermissions('user', ['meetings.list.own']), ['meetings.list.own'])).toBe(
      false,
    );
  });

  it('allows role assignment without roles.manage when the target permissions are already delegated', () => {
    const actor = new Set<PermissionKey>(['users.assign_role', 'users.read']);
    expect(canAssignRolePermissions(actor, ['users.read'])).toBe(true);
    expect(canAssignRolePermissions(actor, ['roles.manage'])).toBe(false);
    expect(canAssignRolePermissions(actor, ['meetings.content.read.all'])).toBe(false);
  });

  it('keeps custom roles inside the actor delegation set and denies V1 cross-owner content', () => {
    const custom = resolveCustomRolePermissions(['users.read', 'meetings.content.read.all', 'unknown.permission']);
    expect(hasPermission(custom, 'users.read')).toBe(true);
    expect(hasPermission(custom, 'meetings.content.read.all')).toBe(false);
    expect(hasPermission(custom, 'unknown.permission')).toBe(false);
  });

  it('projects custom roles to the legacy user enum without allowing admin mismatch', () => {
    expect(legacyRoleForRoleKey('support')).toBe('user');
    expect(legacyRoleForRoleKey('admin')).toBe('admin');
    expect(isRoleProjectionCompatible('user', 'support')).toBe(true);
    expect(isRoleProjectionCompatible('user', 'user')).toBe(true);
    expect(isRoleProjectionCompatible('user', 'admin')).toBe(false);
    expect(isRoleProjectionCompatible('admin', 'admin')).toBe(true);
    expect(isRoleProjectionCompatible('admin', 'support')).toBe(false);
  });

  it('allows permission edits on the built-in user role but protects admin and both system roles from deletion', () => {
    expect(canModifyRole('user', true, 'update')).toBe(true);
    expect(canModifyRole('admin', true, 'update')).toBe(false);
    expect(canModifyRole('user', true, 'delete')).toBe(false);
    expect(canModifyRole('admin', true, 'delete')).toBe(false);
    expect(canModifyRole('custom_support', false, 'update')).toBe(true);
    expect(canModifyRole('custom_support', false, 'delete')).toBe(true);
  });

  it('prevents demoting the final admin and allows a demotion when another admin remains', () => {
    expect(wouldRemoveLastAdmin('admin', 'user', 1)).toBe(true);
    expect(wouldRemoveLastAdmin('admin', 'user', 2)).toBe(false);
    expect(wouldRemoveLastAdmin('user', 'user', 0)).toBe(false);
    expect(wouldRemoveLastAdmin('admin', 'admin', 1)).toBe(false);
  });
});

describe('server entitlement resolution by role', () => {
  const free = resolveEntitlements({ code: 'free', features: {} }, [], { 'ai.managed_stt_minutes': 4 });

  it('keeps user features and quotas on the assigned plan', () => {
    const effective = applyRoleEntitlementBypass('user', free);

    expect(effective).toBe(free);
    expect(() => requireFeature(effective, 'publish.live')).toThrow();
    expect(() => requireQuota(effective, 'ai.managed_stt_minutes', 1)).toThrow();
  });

  it('gives built-in admin unlimited server entitlements while retaining usage', () => {
    const effective = applyRoleEntitlementBypass('admin', free);

    expect(effective.values['publish.live']).toBe(true);
    expect(effective.values['ai.managed_stt_minutes']).toBe(-1);
    expect(effective.values['ai.models']).toEqual(['*']);
    expect(effective.usage).toEqual(free.usage);
    expect(() => requireFeature(effective, 'publish.live')).not.toThrow();
    expect(() => requireQuota(effective, 'ai.managed_stt_minutes', 1_000_000)).not.toThrow();
  });

  it('does not bypass entitlements for a custom role', () => {
    const effective = applyRoleEntitlementBypass('support', free);

    expect(effective).toBe(free);
    expect(() => requireFeature(effective, 'publish.live')).toThrow();
  });
});

describe('Google registration role defaults', () => {
  it('assigns user even when an unexpected forged admin role property is present', () => {
    const profile: GoogleRegistrationProfile & { role: string } = {
      email: 'spoofed-role@example.test',
      name: 'Synthetic User',
      picture: null,
      role: 'admin',
    };

    expect(createGoogleUserValues(profile).role).toBe('user');
  });
});
