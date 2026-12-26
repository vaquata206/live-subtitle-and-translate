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

const OAuthStateSchema = z
  .string()
  .min(32)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/);

export const GoogleExtensionLoginQuerySchema = z
  .object({
    state: OAuthStateSchema,
    redirect_uri: z.url().max(512),
  })
  .strict();

export const ExtensionOAuthCompletionSchema = z
  .discriminatedUnion('status', [
    z
      .object({
        status: z.literal('success'),
        access_token: z.string().min(32).max(256),
        expires_at: z.iso.datetime(),
        realtime_url: z.url().max(2048).optional(),
        state: OAuthStateSchema,
      })
      .strict(),
    z
      .object({
        status: z.literal('error'),
        error: z.enum(['cancelled', 'failed', 'not_configured', 'forbidden', 'account_link_required']),
        state: OAuthStateSchema,
      })
      .strict(),
  ])
  .refine((value) => value.status !== 'success' || !value.realtime_url || /^wss?:\/\//.test(value.realtime_url));

export const ExtensionTokenRevokeSchema = z
  .object({
    token: z.string().min(32).max(256),
  })
  .strict();

export const ExtensionAccountSchema = z
  .object({
    name: z.string().nullable(),
    email: z.email(),
    plan: z.string().min(1),
  })
  .strict();

export const ExtensionShareRequestSchema = z
  .object({
    clientMeetingId: z.string().min(1).max(128),
    title: z.string().min(1).max(500),
    sourceLanguage: z.string().min(1).max(35),
    startedAt: z.number().int().nonnegative().max(8_640_000_000_000_000),
  })
  .strict();

export const ExtensionShareResponseSchema = z
  .object({
    meetingId: z.uuid(),
    slug: z.string().min(16).max(64),
    pin: z.string().regex(/^\d{6,12}$/),
    status: z.enum(['active', 'paused']).optional(),
    meetingStatus: z.enum(['live', 'ended']).optional(),
    revision: z.number().int().positive().optional(),
  })
  .strict();

export const ExtensionShareStopSchema = z.object({ clientMeetingId: z.string().min(1).max(128) }).strict();
export const ExtensionShareStopResponseSchema = z.object({ ok: z.literal(true) }).strict();
export const ExtensionShareControlSchema = z
  .object({
    action: z.enum(['pause', 'resume']),
    clientMeetingId: z.string().min(1).max(128),
    revision: z.number().int().positive(),
  })
  .strict();
export const ExtensionShareStatusSchema = z
  .object({
    meetingId: z.uuid(),
    slug: z.string().min(16).max(64),
    pin: z.string().regex(/^\d{6,12}$/),
    status: z.enum(['active', 'paused']),
    meetingStatus: z.enum(['live', 'ended']),
    revision: z.number().int().positive(),
  })
  .strict();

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
  'user.manage',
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

export const MeetingShareUpdateSchema = z
  .object({
    expiresAt: z.iso.datetime().nullable().optional(),
    allowTranscriptAfter: z.literal(false).default(false),
    allowDownload: z.boolean().default(false),
  })
  .strict();

export const PublicMeetingContentRequestSchema = z.object({
  pin: z.string().regex(/^\d{6,12}$/),
});

export const PublicViewerGrantQuerySchema = z.object({
  grant: z.string().regex(/^[A-Za-z0-9_-]{32,128}$/),
});

export const AssignRoleSchema = z.object({ roleId: z.uuid() });
export const AdminUserIdParamsSchema = z.object({ id: z.uuid() }).strict();

export const AdminUserDetailResponseSchema = z
  .object({
    user: z
      .object({
        id: z.uuid(),
        name: z.string().nullable(),
        email: z.email(),
        role: z
          .object({
            id: z.uuid(),
            key: z.string().min(1),
            name: z.string().min(1),
          })
          .strict(),
        plan: z
          .object({
            code: z.string().min(1),
            name: z.string().min(1),
          })
          .strict()
          .nullable(),
        status: z.enum(['active', 'locked', 'deleted']),
        createdAt: z.iso.datetime(),
      })
      .strict(),
  })
  .strict();

export const AdminUserAccountStateRequestSchema = z
  .object({
    action: z.enum(['lock', 'unlock', 'soft_delete']),
  })
  .strict();

export const AdminUserAccountStateResponseSchema = z
  .object({
    ok: z.literal(true),
    changed: z.boolean(),
  })
  .strict();

export const AdminUserAccountErrorSchema = z
  .object({
    error: z.enum([
      'invalid_input',
      'unauthorized',
      'permission_denied',
      'self_action_denied',
      'not_found',
      'last_admin_required',
      'account_deleted',
      'account_unavailable',
    ]),
  })
  .strict();

export type AdminUserIdParams = z.infer<typeof AdminUserIdParamsSchema>;
export type AdminUserDetailResponse = z.infer<typeof AdminUserDetailResponseSchema>;
export type AdminUserAccountStateRequest = z.infer<typeof AdminUserAccountStateRequestSchema>;
export type AdminUserAccountStateResponse = z.infer<typeof AdminUserAccountStateResponseSchema>;
export type AdminUserAccountError = z.infer<typeof AdminUserAccountErrorSchema>;

export const ADMIN_USERS_PAGE_SIZE = 25;
export const ADMIN_USERS_MAX_PAGE_SIZE = 100;

export const AdminUsersQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(ADMIN_USERS_MAX_PAGE_SIZE).default(ADMIN_USERS_PAGE_SIZE),
    offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  })
  .strict();

export const AdminUsersSearchSchema = AdminUsersQuerySchema.extend({
  search: z.string().trim().max(254).default(''),
});

export const AdminUserSummarySchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    email: z.email(),
    roleId: z.uuid().nullable(),
    roleName: z.string().nullable(),
    isCurrentUser: z.boolean(),
  })
  .strict();

export const AdminUsersResponseSchema = z
  .object({
    users: z.array(AdminUserSummarySchema),
    totalCount: z.number().int().nonnegative(),
    canAssignRole: z.boolean(),
  })
  .strict();

export const UserIdParamsSchema = z.object({ id: z.uuid() });

export const AdminUserDetailSchema = z
  .object({
    name: z.string().nullable(),
    email: z.email(),
    role: z.string().min(1),
    plan: z.string().min(1).nullable(),
    status: z.enum(['active', 'locked', 'deleted']),
    createdAt: z.iso.datetime(),
  })
  .strict();

export const AdminUserDetailResponseSchema = z.object({ user: AdminUserDetailSchema }).strict();

export type AdminUsersResponse = z.infer<typeof AdminUsersResponseSchema>;
export type AdminUsersSearch = z.infer<typeof AdminUsersSearchSchema>;
export type AdminUserDetailResponse = z.infer<typeof AdminUserDetailResponseSchema>;

export const MeetingMetadataQuerySchema = z.object({
  status: z.enum(['live', 'ended']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
});

export const MeetingIdParamsSchema = z.object({ id: z.uuid() });
