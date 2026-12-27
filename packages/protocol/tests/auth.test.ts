import { describe, expect, it } from 'vitest';
import {
  AdminUserAccountErrorSchema,
  AdminUserAccountStateRequestSchema,
  AdminUserAccountStateResponseSchema,
  AdminUserIdParamsSchema,
  AssignRoleSchema,
  AdminUserDetailResponseSchema,
  AdminUserDetailQuerySchema,
  AdminAuthMethodsPreferenceSchema,
  AdminUsersQuerySchema,
  AdminUsersResponseSchema,
  AdminUsersSearchSchema,
  AdminUsersStatusPreferenceSchema,
  CreateRoleSchema,
  ExtensionOAuthCompletionSchema,
  ExtensionShareRequestSchema,
  ExtensionShareResponseSchema,
  ExtensionShareControlSchema,
  ExtensionShareStatusSchema,
  ExtensionShareStopResponseSchema,
  ExtensionTokenRevokeSchema,
  GoogleExtensionLoginQuerySchema,
  MeetingShareUpdateSchema,
  PublicMeetingContentRequestSchema,
  UpdateRoleSchema,
} from '../src/auth';

describe('admin user account schemas', () => {
  /**
   * Purpose: verify the strict target-ID and state-action request contracts.
   * Inputs: none; uses fixed synthetic IDs and the supported action set.
   * Output: resolves after asserting valid values pass and malformed/extra values fail.
   * Errors: assertion failures indicate an invalid API request could cross the trust boundary.
   * Side effects: none; only evaluates Zod schemas.
   * Constraints: action values must remain lock, unlock, or soft_delete.
   */
  it('validates target IDs and supported state actions strictly', () => {
    const userId = '00000000-0000-4000-8000-000000000001';
    expect(AdminUserIdParamsSchema.safeParse({ id: userId }).success).toBe(true);
    expect(AdminUserIdParamsSchema.safeParse({ id: 'admin' }).success).toBe(false);
    expect(AdminUserIdParamsSchema.safeParse({ id: userId, extra: true }).success).toBe(false);
    for (const action of ['lock', 'unlock', 'soft_delete']) {
      expect(AdminUserAccountStateRequestSchema.safeParse({ action }).success).toBe(true);
    }
    expect(AdminUserAccountStateRequestSchema.safeParse({ action: 'restore' }).success).toBe(false);
    expect(AdminUserAccountStateRequestSchema.safeParse({ action: 'lock', force: true }).success).toBe(false);
  });

  it('represents changed mutations and successful idempotent no-ops', () => {
    expect(AdminUserAccountStateResponseSchema.safeParse({ ok: true, changed: true }).success).toBe(true);
    expect(AdminUserAccountStateResponseSchema.safeParse({ ok: true, changed: false }).success).toBe(true);
    expect(AdminUserAccountStateResponseSchema.safeParse({ ok: false, changed: false }).success).toBe(false);
  });

  it.each([
    'invalid_input',
    'unauthorized',
    'permission_denied',
    'self_action_denied',
    'not_found',
    'last_admin_required',
    'account_deleted',
    'account_unavailable',
  ])('accepts the documented account error %s', (error) => {
    expect(AdminUserAccountErrorSchema.safeParse({ error }).success).toBe(true);
  });

  it('rejects undocumented account error codes and extra fields', () => {
    expect(AdminUserAccountErrorSchema.safeParse({ error: 'unknown' }).success).toBe(false);
    expect(AdminUserAccountErrorSchema.safeParse({ error: 'account_deleted', message: 'detail' }).success).toBe(false);
  });
});

describe('role administration schemas', () => {
  it('validates optional list body flags and the detail query preference strictly', () => {
    expect(AdminUsersSearchSchema.parse({ includeStatus: true, includeAuthMethods: false })).toMatchObject({
      includeStatus: true,
      includeAuthMethods: false,
    });
    expect(AdminUsersSearchSchema.safeParse({ includeStatus: 'true' }).success).toBe(false);
    expect(AdminUsersSearchSchema.safeParse({ includeAuthMethods: 1 }).success).toBe(false);
    expect(AdminUserDetailQuerySchema.safeParse({}).success).toBe(true);
    expect(AdminUserDetailQuerySchema.safeParse({ includeAuthMethods: '1' }).success).toBe(true);
    expect(AdminUserDetailQuerySchema.safeParse({ includeAuthMethods: '0' }).success).toBe(true);
    expect(AdminUserDetailQuerySchema.safeParse({ includeAuthMethods: 'true' }).success).toBe(false);
    expect(AdminUserDetailQuerySchema.safeParse({ extra: '1' }).success).toBe(false);
  });

  it('accepts linked methods only as optional string arrays and validates the opt-in', () => {
    const user = {
      name: 'Synthetic',
      email: 'synthetic@example.test',
      role: 'user',
      plan: null,
      status: 'active',
      createdAt: '2026-12-26T00:00:00.000Z',
    };
    expect(AdminAuthMethodsPreferenceSchema.safeParse(undefined).success).toBe(true);
    expect(AdminAuthMethodsPreferenceSchema.safeParse('1').success).toBe(true);
    expect(AdminAuthMethodsPreferenceSchema.safeParse('true').success).toBe(false);
    expect(AdminUserDetailResponseSchema.safeParse({ user }).success).toBe(true);
    expect(
      AdminUserDetailResponseSchema.safeParse({ user: { ...user, authMethods: ['google', 'password'] } }).success,
    ).toBe(true);
    expect(AdminUserDetailResponseSchema.safeParse({ user: { ...user, authMethods: [''] } }).success).toBe(false);
  });

  it('accepts a user-status opt-in without requiring it for older clients or servers', () => {
    expect(AdminUsersStatusPreferenceSchema.safeParse(undefined).success).toBe(true);
    expect(AdminUsersStatusPreferenceSchema.safeParse('1').success).toBe(true);
    expect(AdminUsersStatusPreferenceSchema.safeParse('true').success).toBe(false);
    const user = {
      id: '00000000-0000-4000-8000-000000000001',
      name: 'Synthetic',
      email: 'synthetic@example.test',
      roleId: null,
      roleName: null,
      isCurrentUser: false,
    };
    const response = { users: [user], totalCount: 1, canAssignRole: false };
    expect(AdminUsersResponseSchema.safeParse(response).success).toBe(true);
    expect(AdminUsersResponseSchema.safeParse({ ...response, users: [{ ...user, status: 'locked' }] }).success).toBe(
      true,
    );
    expect(AdminUsersResponseSchema.safeParse({ ...response, users: [{ ...user, status: 'invalid' }] }).success).toBe(
      false,
    );
  });

  it('rejects client-selected PINs and removed recovery input', () => {
    expect(MeetingShareUpdateSchema.safeParse({}).success).toBe(true);
    expect(MeetingShareUpdateSchema.safeParse({ legacyPin: '012345' }).success).toBe(false);
    expect(MeetingShareUpdateSchema.safeParse({ pin: '123456' }).success).toBe(false);
    expect(PublicMeetingContentRequestSchema.safeParse({ pin: '12345' }).success).toBe(false);
  });
  it('requires a canonical PIN and never returns another bearer token', () => {
    const request = { clientMeetingId: 'local', title: 'Synthetic', sourceLanguage: 'vi', startedAt: 1730000000000 };
    expect(ExtensionShareRequestSchema.safeParse(request).success).toBe(true);
    expect(ExtensionShareRequestSchema.safeParse({ ...request, legacyPin: '012345' }).success).toBe(false);
    expect(ExtensionShareRequestSchema.safeParse({ ...request, pin: '012345' }).success).toBe(false);
    const response = { meetingId: '00000000-0000-4000-8000-000000000001', slug: 'abcdefghijklmnop', pin: '012345' };
    expect(ExtensionShareResponseSchema.safeParse(response).success).toBe(true);
    expect(ExtensionShareResponseSchema.safeParse({ ...response, pin: undefined }).success).toBe(false);
    expect(ExtensionShareResponseSchema.safeParse({ ...response, token: 'T'.repeat(43) }).success).toBe(false);
  });
  it('validates pause/resume and share status contracts', () => {
    expect(
      ExtensionShareControlSchema.safeParse({
        action: 'pause',
        clientMeetingId: 'local',
        revision: 3,
      }).success,
    ).toBe(true);
    expect(
      ExtensionShareControlSchema.safeParse({ action: 'resume', clientMeetingId: 'local', revision: 3 }).success,
    ).toBe(true);
    expect(
      ExtensionShareControlSchema.safeParse({ action: 'end', clientMeetingId: 'local', revision: 3 }).success,
    ).toBe(false);
    expect(
      ExtensionShareStatusSchema.safeParse({
        meetingId: '00000000-0000-4000-8000-000000000001',
        slug: 'abcdefghijklmnop',
        pin: '123456',
        status: 'paused',
        meetingStatus: 'live',
        revision: 4,
      }).success,
    ).toBe(true);
  });
  it('requires an explicit stop confirmation', () => {
    expect(ExtensionShareStopResponseSchema.safeParse({ ok: true }).success).toBe(true);
    expect(ExtensionShareStopResponseSchema.safeParse({ ok: false }).success).toBe(false);
    expect(ExtensionShareStopResponseSchema.safeParse({}).success).toBe(false);
  });
  it.each([undefined, null, 0, -1, 1.5, '2'])('rejects invalid pause/resume revision %s', (revision) => {
    for (const action of ['pause', 'resume']) {
      expect(ExtensionShareControlSchema.safeParse({ action, clientMeetingId: 'local', revision }).success).toBe(false);
    }
  });
  it('accepts a role with known delegated permissions', () => {
    expect(
      CreateRoleSchema.safeParse({ name: 'Điều phối', permissions: ['users.read', 'meetings.list.own'] }).success,
    ).toBe(true);
  });

  it('accepts the account-management permission from the shared catalog', () => {
    expect(CreateRoleSchema.safeParse({ name: 'Quản lý tài khoản', permissions: ['user.manage'] }).success).toBe(true);
  });

  it('rejects unknown and duplicate permission keys', () => {
    expect(CreateRoleSchema.safeParse({ name: 'Vai trò', permissions: ['roles.root'] }).success).toBe(false);
    expect(UpdateRoleSchema.safeParse({ name: 'Vai trò', permissions: ['users.read', 'users.read'] }).success).toBe(
      false,
    );
  });

  it('requires UUIDs at role assignment boundaries', () => {
    expect(AssignRoleSchema.safeParse({ roleId: '00000000-0000-4000-8000-000000000001' }).success).toBe(true);
    expect(AssignRoleSchema.safeParse({ roleId: 'admin' }).success).toBe(false);
  });

  it('applies bounded defaults to account-list pagination', () => {
    expect(AdminUsersQuerySchema.parse({})).toEqual({ limit: 25, offset: 0 });
    expect(AdminUsersQuerySchema.parse({ limit: '100', offset: '25' })).toEqual({ limit: 100, offset: 25 });
    expect(AdminUsersQuerySchema.safeParse({ limit: '101', offset: '0' }).success).toBe(false);
    expect(AdminUsersQuerySchema.safeParse({ limit: '25', offset: '-1' }).success).toBe(false);
    expect(AdminUsersQuerySchema.safeParse({ limit: '25', offset: '0', includeDeleted: 'true' }).success).toBe(false);
    expect(AdminUsersSearchSchema.parse({ search: '  synthetic  ' })).toEqual({
      limit: 25,
      offset: 0,
      search: 'synthetic',
    });
    expect(AdminUsersSearchSchema.safeParse({ search: 'x'.repeat(255) }).success).toBe(false);
  });

  it('keeps account detail fields explicit and allows a missing active plan', () => {
    const user = {
      name: null,
      email: 'synthetic@example.test',
      role: 'Quản trị viên',
      plan: null,
      status: 'active',
      createdAt: '2026-12-26T00:00:00.000Z',
    };

    expect(AdminUserDetailResponseSchema.safeParse({ user }).success).toBe(true);
    expect(AdminUserDetailResponseSchema.safeParse({ user: { ...user, email: 'invalid' } }).success).toBe(false);
    expect(AdminUserDetailResponseSchema.safeParse({ user: { ...user, token: 'secret' } }).success).toBe(false);
    expect(
      AdminUsersResponseSchema.safeParse({
        users: [
          {
            id: '00000000-0000-4000-8000-000000000001',
            name: 'Synthetic',
            email: 'synthetic@example.test',
            roleId: null,
            roleName: null,
            isCurrentUser: false,
          },
        ],
        totalCount: 1,
        canAssignRole: false,
        canManageAccount: false,
        email: 'synthetic@example.test',
      }).success,
    ).toBe(false);
  });

  it('requires server-derived management capabilities in account-list responses', () => {
    const user = {
      id: '00000000-0000-4000-8000-000000000001',
      name: 'Synthetic',
      email: 'synthetic@example.test',
      roleId: null,
      roleName: null,
      isCurrentUser: false,
    };

    const compatibleResponse = AdminUsersResponseSchema.parse({
      users: [user],
      totalCount: 1,
      canAssignRole: true,
    });

    expect(compatibleResponse.canManageAccount).toBe(false);
    expect(
      AdminUsersResponseSchema.safeParse({
        users: [user],
        totalCount: 1,
        canAssignRole: true,
        canManageAccount: true,
      }).success,
    ).toBe(true);
  });
});

describe('extension Google auth schemas', () => {
  it('accepts a valid extension redirect and rejects malformed state', () => {
    const query = {
      state: 'A'.repeat(43),
      redirect_uri: 'https://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org/extension-auth',
    };

    expect(GoogleExtensionLoginQuerySchema.safeParse(query).success).toBe(true);
    expect(GoogleExtensionLoginQuerySchema.safeParse({ ...query, state: 'short' }).success).toBe(false);
  });

  it('accepts successful and explicit cancellation results', () => {
    expect(
      ExtensionOAuthCompletionSchema.safeParse({
        status: 'success',
        access_token: 'a'.repeat(43),
        expires_at: '2026-12-08T10:00:00.000Z',
        realtime_url: 'wss://realtime.example.test/v1/publish',
        state: 'A'.repeat(43),
      }).success,
    ).toBe(true);
    expect(
      ExtensionOAuthCompletionSchema.safeParse({
        status: 'error',
        error: 'cancelled',
        state: 'A'.repeat(43),
      }).success,
    ).toBe(true);
    expect(
      ExtensionOAuthCompletionSchema.safeParse({
        status: 'success',
        access_token: 'a'.repeat(43),
        expires_at: '2026-12-08T10:00:00.000Z',
        realtime_url: 'https://realtime.example.test/v1/publish',
        state: 'A'.repeat(43),
      }).success,
    ).toBe(false);
  });

  it('accepts only bounded opaque-token revocation requests', () => {
    expect(ExtensionTokenRevokeSchema.safeParse({ token: 'a'.repeat(43) }).success).toBe(true);
    expect(ExtensionTokenRevokeSchema.safeParse({ token: 'short' }).success).toBe(false);
  });
});
