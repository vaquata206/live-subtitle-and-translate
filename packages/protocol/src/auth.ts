import { z } from 'zod';

export const GoogleLoginQuerySchema = z.object({
  returnTo: z.string().max(128).optional(),
});

export const GoogleOAuthCallbackSchema = z
  .object({
    code: z.string().min(1).max(4096).optional(),
    state: z.string().min(32).max(128),
    error: z.string().min(1).max(128).optional(),
  })
  .refine(({ code, error }) => Boolean(code) !== Boolean(error));

export const GoogleTokenResponseSchema = z.object({
  access_token: z.string().min(1).max(8192),
  token_type: z.string().regex(/^bearer$/i),
  expires_in: z.number().int().positive().optional(),
  scope: z.string().max(4096).optional(),
});

export const GoogleUserInfoSchema = z.object({
  sub: z.string().min(1).max(255),
  email: z.email().transform((email) => email.trim().toLowerCase()),
  email_verified: z.boolean(),
  name: z.string().trim().max(200).nullish(),
  picture: z.url().max(2048).nullish(),
});

const PermissionKeySchema = z.enum([
  'dashboard.usage.read.own',
  'dashboard.usage.read.all',
  'meetings.list.own',
  'meetings.list.all',
  'meetings.metadata.read.own',
  'meetings.metadata.read.all',
  'meetings.content.read.own',
  'meetings.content.read.all',
  'users.read',
  'users.create',
  'users.assign_role',
  'roles.manage',
]);

export const CreateRoleSchema = z.object({
  name: z.string().trim().min(1).max(80),
  permissions: z
    .array(PermissionKeySchema)
    .max(32)
    .refine((keys) => new Set(keys).size === keys.length),
});

export const UpdateRoleSchema = CreateRoleSchema;

export const RoleIdParamsSchema = z.object({ id: z.uuid() });
export const MeetingShareSlugParamsSchema = z.object({
  slug: z
    .string()
    .min(16)
    .max(64)
    .regex(/^[A-Za-z0-9_-]+$/),
});

export const MeetingShareUpdateSchema = z.object({
  pin: z.string().regex(/^\d{6,12}$/),
  expiresAt: z.iso.datetime().nullable().optional(),
  allowTranscriptAfter: z.boolean().default(true),
  allowDownload: z.boolean().default(false),
});

export const PublicMeetingContentRequestSchema = z.object({
  pin: z.string().regex(/^\d{6,12}$/),
});

export const AssignRoleSchema = z.object({ roleId: z.uuid() });

export const MeetingMetadataQuerySchema = z.object({
  status: z.enum(['live', 'ended']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
});

export const MeetingIdParamsSchema = z.object({ id: z.uuid() });
