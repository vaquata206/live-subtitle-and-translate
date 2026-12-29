import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

// ---------- Users & auth (Auth.js compatible) ----------

export const userRole = pgEnum('user_role', ['user', 'admin']);
export const accountStatus = pgEnum('account_status', ['active', 'locked', 'deleted']);

export const roles = pgTable('roles', {
  id: uuid('id').primaryKey().defaultRandom(),
  key: text('key').notNull().unique(),
  name: text('name').notNull(),
  isSystem: boolean('is_system').notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Database mirror of the versioned, code-owned permission catalog. */
export const permissions = pgTable('permissions', {
  key: text('key').primaryKey(),
  description: text('description').notNull(),
  catalogVersion: integer('catalog_version').notNull(),
});

export const rolePermissions = pgTable(
  'role_permissions',
  {
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    permissionKey: text('permission_key')
      .notNull()
      .references(() => permissions.key, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permissionKey] })],
);

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: text('email').notNull().unique(),
    emailVerified: timestamp('email_verified', { withTimezone: true }),
    name: text('name'),
    image: text('image'),
    passwordHash: text('password_hash'),
    role: userRole('role').notNull().default('user'),
    roleId: uuid('role_id').references(() => roles.id, { onDelete: 'restrict' }),
    accountStatus: accountStatus('account_status').notNull().default('active'),
    locale: text('locale').notNull().default('vi'),
    timezone: text('timezone').notNull().default('UTC'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('users_role_id_idx').on(t.roleId)],
);

export const accounts = pgTable(
  'accounts',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    provider: text('provider').notNull(),
    providerAccountId: text('provider_account_id').notNull(),
    refresh_token: text('refresh_token'),
    access_token: text('access_token'),
    expires_at: integer('expires_at'),
    token_type: text('token_type'),
    scope: text('scope'),
    id_token: text('id_token'),
    session_state: text('session_state'),
  },
  (t) => [primaryKey({ columns: [t.provider, t.providerAccountId] })],
);

export const verificationTokens = pgTable(
  'verification_tokens',
  {
    identifier: text('identifier').notNull(),
    token: text('token').notNull(),
    expires: timestamp('expires', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.identifier, t.token] })],
);

/** Extension sign-ins (OAuth PKCE). Only a hash of the rotating refresh token is stored. */
export const deviceTokens = pgTable(
  'device_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    deviceName: text('device_name').notNull(),
    refreshHash: text('refresh_hash').notNull().unique(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('device_tokens_user_idx').on(t.userId)],
);

/** Opaque web-session tokens are stored as hashes; the raw token stays in the browser cookie. */
export const webSessions = pgTable(
  'web_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('web_sessions_user_idx').on(t.userId), index('web_sessions_expires_idx').on(t.expiresAt)],
);

/** One row per rotated extension refresh token, allowing reuse detection and family revocation. */
export const deviceRefreshTokens = pgTable(
  'device_refresh_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    deviceTokenId: uuid('device_token_id')
      .notNull()
      .references(() => deviceTokens.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    replacedById: uuid('replaced_by_id').references((): AnyPgColumn => deviceRefreshTokens.id, {
      onDelete: 'set null',
    }),
    createdAt: createdAt(),
  },
  (t) => [
    index('device_refresh_tokens_device_idx').on(t.deviceTokenId, t.expiresAt),
    index('device_refresh_tokens_replaced_idx').on(t.replacedById),
  ],
);

/** Short-lived opaque credentials used only by the extension's realtime publisher. */
export const extensionAccessTokens = pgTable(
  'extension_access_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('extension_access_tokens_user_expiry_idx').on(t.userId, t.expiresAt)],
);

// ---------- Plans & entitlements ----------

export const plans = pgTable('plans', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  description: text('description'),
  priceLabel: text('price_label'),
  isPublic: boolean('is_public').notNull().default(true),
  isDefault: boolean('is_default').notNull().default(false),
  sortOrder: integer('sort_order').notNull().default(0),
  archivedAt: timestamp('archived_at', { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Feature catalog mirrored from @lst/entitlements on deploy (for admin UI and FK integrity). */
export const features = pgTable('features', {
  key: text('key').primaryKey(),
  type: text('type').notNull(),
  defaultValue: jsonb('default_value').notNull(),
  description: text('description').notNull(),
});

export const planFeatures = pgTable(
  'plan_features',
  {
    planId: uuid('plan_id')
      .notNull()
      .references(() => plans.id, { onDelete: 'cascade' }),
    featureKey: text('feature_key')
      .notNull()
      .references(() => features.key, { onDelete: 'cascade' }),
    value: jsonb('value').notNull(),
  },
  (t) => [primaryKey({ columns: [t.planId, t.featureKey] })],
);

export const subscriptionStatus = pgEnum('subscription_status', ['active', 'trialing', 'past_due', 'canceled']);

export const subscriptions = pgTable(
  'subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    planId: uuid('plan_id')
      .notNull()
      .references(() => plans.id),
    status: subscriptionStatus('status').notNull().default('active'),
    source: text('source').notNull().default('manual'),
    periodStart: timestamp('period_start', { withTimezone: true }).notNull().defaultNow(),
    periodEnd: timestamp('period_end', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('subscriptions_user_idx').on(t.userId, t.status)],
);

export const userFeatureOverrides = pgTable(
  'user_feature_overrides',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    featureKey: text('feature_key')
      .notNull()
      .references(() => features.key, { onDelete: 'cascade' }),
    value: jsonb('value').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    note: text('note'),
  },
  (t) => [primaryKey({ columns: [t.userId, t.featureKey] })],
);

/** Aggregated usage per metered feature per period (e.g. '2026-11'). */
export const usageCounters = pgTable(
  'usage_counters',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    featureKey: text('feature_key').notNull(),
    period: text('period').notNull(),
    used: bigint('used', { mode: 'number' }).notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.featureKey, t.period] })],
);

export const usageEvents = pgTable(
  'usage_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    meetingId: uuid('meeting_id'),
    kind: text('kind').notNull(),
    qty: real('qty').notNull(),
    sourceEventKey: text('source_event_key'),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('usage_events_user_at_idx').on(t.userId, t.at),
    index('usage_events_kind_at_idx').on(t.kind, t.at),
    uniqueIndex('usage_events_source_event_key_uidx').on(t.sourceEventKey),
  ],
);

// ---------- Meetings ----------

export const meetingStatus = pgEnum('meeting_status', ['live', 'ended']);
export const meetingShareStatus = pgEnum('meeting_share_status', ['active', 'paused']);

export const meetings = pgTable(
  'meetings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    clientMeetingId: text('client_meeting_id'),
    title: text('title').notNull(),
    sourceUrl: text('source_url'),
    platform: text('platform'),
    status: meetingStatus('status').notNull().default('live'),
    sourceLanguage: text('source_language').notNull().default('multi'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    lastSeq: bigint('last_seq', { mode: 'number' }).notNull().default(0),
    retentionUntil: timestamp('retention_until', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('meetings_owner_started_idx').on(t.ownerId, t.startedAt.desc()),
    index('meetings_started_status_idx').on(t.startedAt, t.status),
    index('meetings_retention_idx').on(t.retentionUntil),
    uniqueIndex('meetings_owner_client_id_uidx').on(t.ownerId, t.clientMeetingId),
  ],
);

export const meetingShares = pgTable('meeting_shares', {
  meetingId: uuid('meeting_id')
    .primaryKey()
    .references(() => meetings.id, { onDelete: 'cascade' }),
  slug: text('slug').notNull().unique(),
  pinHash: text('pin_hash'),
  pinPlain: text('pin_plain'),
  enabled: boolean('enabled').notNull().default(true),
  status: meetingShareStatus('status').notNull().default('active'),
  revision: integer('revision').notNull().default(1),
  pausedAt: timestamp('paused_at', { withTimezone: true }),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  allowTranscriptAfter: boolean('allow_transcript_after').notNull().default(true),
  allowDownload: boolean('allow_download').notNull().default(false),
  /** Bumped on PIN change/disable to invalidate existing viewer sessions. */
  version: integer('version').notNull().default(1),
  updatedAt: updatedAt(),
});

export const publisherEventIdentities = pgTable(
  'publisher_event_identities',
  {
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meetings.id, { onDelete: 'cascade' }),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    digest: text('digest').notNull(),
  },
  (t) => [primaryKey({ columns: [t.meetingId, t.seq] })],
);

export const shareLifecycleEvents = pgTable(
  'share_lifecycle_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meetings.id, { onDelete: 'cascade' }),
    revision: integer('revision').notNull(),
    action: text('action').$type<'paused' | 'resumed'>().notNull(),
    afterSeq: bigint('after_seq', { mode: 'number' }).notNull(),
    at: timestamp('at', { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (t) => [
    uniqueIndex('share_lifecycle_events_meeting_revision_uidx').on(t.meetingId, t.revision),
    index('share_lifecycle_events_meeting_order_idx').on(t.meetingId, t.afterSeq, t.revision),
  ],
);

/** Short-lived opaque grant issued after a public viewer verifies a meeting PIN. */
export const viewerGrants = pgTable(
  'viewer_grants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meetings.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    shareVersion: integer('share_version').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('viewer_grants_meeting_expiry_idx').on(t.meetingId, t.expiresAt)],
);

/** Realtime replay payload retained for 24 hours and deduplicated by meeting sequence. */
export const viewerEvents = pgTable(
  'viewer_events',
  {
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meetings.id, { onDelete: 'cascade' }),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    event: text('event').notNull(),
    payload: jsonb('payload').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.meetingId, t.seq] }),
    index('viewer_events_meeting_expiry_idx').on(t.meetingId, t.expiresAt),
    index('viewer_events_expiry_idx').on(t.expiresAt),
  ],
);

export const speakers = pgTable(
  'speakers',
  {
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meetings.id, { onDelete: 'cascade' }),
    idx: integer('idx').notNull(),
    displayName: text('display_name').notNull(),
  },
  (t) => [primaryKey({ columns: [t.meetingId, t.idx] })],
);

export const segments = pgTable(
  'segments',
  {
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meetings.id, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    speakerIdx: integer('speaker_idx'),
    startMs: integer('start_ms').notNull(),
    endMs: integer('end_ms').notNull(),
    text: text('text').notNull(),
    lang: text('lang'),
    // Accent-insensitive search for Vietnamese: simple config over unaccent(text).
    searchTsv: tsvector('search_tsv').generatedAlwaysAs(sql`to_tsvector('simple', f_unaccent(text))`),
  },
  (t) => [
    primaryKey({ columns: [t.meetingId, t.id] }),
    index('segments_meeting_seq_idx').on(t.meetingId, t.seq),
    index('segments_search_idx').using('gin', t.searchTsv),
  ],
);

export const segmentTranslations = pgTable(
  'segment_translations',
  {
    meetingId: uuid('meeting_id').notNull(),
    segmentId: text('segment_id').notNull(),
    lang: text('lang').notNull(),
    text: text('text').notNull(),
    source: text('source').notNull().default('extension'),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.meetingId, t.segmentId, t.lang] })],
);

export const summaries = pgTable('summaries', {
  meetingId: uuid('meeting_id')
    .primaryKey()
    .references(() => meetings.id, { onDelete: 'cascade' }),
  liveText: text('live_text'),
  liveLang: text('live_lang'),
  minutes: jsonb('minutes'),
  minutesMeta: jsonb('minutes_meta'),
  /** Optimistic locking for concurrent minutes edits (extension vs web). */
  version: integer('version').notNull().default(0),
  updatedAt: updatedAt(),
});

// ---------- Audit ----------

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    actorId: uuid('actor_id'),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id').notNull(),
    data: jsonb('data'),
    ip: text('ip'),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('audit_logs_target_idx').on(t.targetType, t.targetId),
    index('audit_logs_actor_idx').on(t.actorId, t.at),
  ],
);

export const shareAccessLogs = pgTable(
  'share_access_logs',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    meetingId: uuid('meeting_id').notNull(),
    ip: text('ip'),
    success: boolean('success').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('share_access_logs_meeting_idx').on(t.meetingId, t.at)],
);
