import { describe, expect, it } from 'vitest';
import {
  AssignRoleSchema,
  CreateRoleSchema,
  ExtensionOAuthCompletionSchema,
  ExtensionTokenRevokeSchema,
  GoogleExtensionLoginQuerySchema,
  MeetingShareUpdateSchema,
  PublicMeetingContentRequestSchema,
  UpdateRoleSchema,
} from '../src/auth';

describe('role administration schemas', () => {
  it('requires a separate six digit or longer PIN for meeting shares', () => {
    expect(MeetingShareUpdateSchema.safeParse({ pin: '123456' }).success).toBe(true);
    expect(PublicMeetingContentRequestSchema.safeParse({ pin: '12345' }).success).toBe(false);
  });
  it('accepts a role with known delegated permissions', () => {
    expect(
      CreateRoleSchema.safeParse({ name: 'Điều phối', permissions: ['users.read', 'meetings.list.own'] }).success,
    ).toBe(true);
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
