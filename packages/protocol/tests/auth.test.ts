import { describe, expect, it } from 'vitest';
import {
  AssignRoleSchema,
  CreateRoleSchema,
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
