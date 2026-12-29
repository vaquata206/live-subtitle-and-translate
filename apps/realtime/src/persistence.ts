import { createHash } from 'node:crypto';
import { and, asc, createDb, eq, gt, isNull, schema, sql } from '@lst/db';
import { EntitlementError, FEATURES, requireFeature, resolveEntitlements, UNLIMITED } from '@lst/entitlements';
import type { HelloMessage, PublisherEvent } from '@lst/protocol';
import {
  PublishDeniedError,
  type Principal,
  type PublishSession,
  type RealtimeDeps,
  type ViewerSnapshot,
} from './server';

const {
  meetings,
  planFeatures,
  segmentTranslations,
  segments,
  speakers,
  subscriptions,
  summaries,
  userFeatureOverrides,
  users,
  meetingShares,
  publisherEventIdentities,
  deviceRefreshTokens,
  deviceTokens,
  roles,
  viewerGrants,
  viewerEvents,
  shareLifecycleEvents,
} = schema;

type Reader = Pick<ReturnType<typeof createDb>, 'select'>;

export interface RealtimePersistenceDeps extends RealtimeDeps {
  /**
   * Removes one bounded batch of replay events expired at the supplied instant.
   * Inputs: `now` is the cutoff used to decide whether an event has expired.
   * Output: The number of deleted replay rows.
   * Errors: Propagates PostgreSQL failures to the process-local scheduler.
   * Side effects: Deletes only rows from `viewer_events`.
   * Constraints: Deletes no more than 500 rows and never changes meeting history or lifecycle data.
   */
  cleanupExpiredViewerEvents(now?: Date): Promise<number>;
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Produces a stable identity for a validated publisher event regardless of object key order. */
function eventDigest(event: Exclude<PublisherEvent, { type: 'segment.interim' }>): string {
  const canonical = JSON.stringify(event, (_key, value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  });
  return createHash('sha256').update(canonical).digest('hex');
}

/**
 * Resolves plan/default values plus unexpired user overrides, then requires both sharing features.
 * Mirrors web effective-role handling, including the role_id rollout flag.
 */
async function resolvePublishFeature(db: Reader, userId: string) {
  const [user] = await db
    .select({ role: users.role, roleId: users.roleId })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) throw new PublishDeniedError();
  const roleIdEnabled = process.env.AUTH_ROLE_ID_READ_ENABLED === 'true';
  if (roleIdEnabled && !user.roleId) throw new PublishDeniedError();
  const [role] = await db
    .select({ key: roles.key })
    .from(roles)
    .where(roleIdEnabled && user.roleId ? eq(roles.id, user.roleId) : eq(roles.key, user.role))
    .limit(1);
  if (!role || (user.role === 'admin' && role.key !== 'admin')) throw new PublishDeniedError();

  let plan = { code: 'default', features: {} as Record<string, unknown> };
  if (user.role === 'admin') {
    // Build the legacy admin entitlement baseline from catalog types, not client-supplied permissions.
    plan = {
      code: 'admin',
      features: Object.fromEntries(
        Object.entries(FEATURES).map(([key, definition]) => [
          key,
          definition.type === 'bool' ? true : definition.type === 'int' ? UNLIMITED : ['*'],
        ]),
      ),
    };
  } else {
    const [subscription] = await db
      .select({ code: schema.plans.code, planId: subscriptions.planId })
      .from(subscriptions)
      .innerJoin(schema.plans, eq(subscriptions.planId, schema.plans.id))
      .where(and(eq(subscriptions.userId, userId), sql`${subscriptions.status} in ('active', 'trialing')`))
      .limit(1);
    if (subscription) {
      const rows = await db
        .select({ key: planFeatures.featureKey, value: planFeatures.value })
        .from(planFeatures)
        .where(eq(planFeatures.planId, subscription.planId));
      plan = { code: subscription.code, features: Object.fromEntries(rows.map((row) => [row.key, row.value])) };
    }
  }

  // The shared resolver validates values and ignores expired overrides, including for the admin baseline.
  const overrides = await db
    .select({
      feature: userFeatureOverrides.featureKey,
      value: userFeatureOverrides.value,
      expiresAt: userFeatureOverrides.expiresAt,
    })
    .from(userFeatureOverrides)
    .where(eq(userFeatureOverrides.userId, userId));
  let entitlement = resolveEntitlements(
    plan,
    overrides.map((row) => ({ feature: row.feature, value: row.value, expiresAt: row.expiresAt?.getTime() })),
  );
  if (role.key !== 'admin' && entitlement.plan === 'admin') throw new PublishDeniedError();
  if (role.key === 'admin') {
    // Effective admins bypass overrides just as the web authorization layer does.
    const values = Object.fromEntries(
      Object.entries(FEATURES).map(([key, definition]) => [
        key,
        definition.type === 'bool' ? true : definition.type === 'int' ? UNLIMITED : ['*'],
      ]),
    ) as typeof entitlement.values;
    entitlement = { ...entitlement, values };
  }
  requireFeature(entitlement, 'publish.live');
  requireFeature(entitlement, 'share.pin_link');
  return entitlement;
}

async function validatePrincipal(db: Reader, principal: Principal) {
  if (!principal.refreshTokenId) throw new PublishDeniedError();
  const [active] = await db
    .select({ userId: deviceTokens.userId })
    .from(deviceRefreshTokens)
    .innerJoin(deviceTokens, eq(deviceRefreshTokens.deviceTokenId, deviceTokens.id))
    .innerJoin(users, eq(deviceTokens.userId, users.id))
    .where(
      and(
        eq(deviceRefreshTokens.id, principal.refreshTokenId),
        eq(deviceTokens.userId, principal.userId),
        gt(deviceRefreshTokens.expiresAt, new Date()),
        isNull(deviceRefreshTokens.consumedAt),
        isNull(deviceRefreshTokens.revokedAt),
        isNull(deviceTokens.revokedAt),
        eq(users.accountStatus, 'active'),
      ),
    )
    .limit(1);
  if (!active || active.userId !== principal.userId) throw new PublishDeniedError();
}

async function validateShareState(db: Reader, session: PublishSession) {
  if (!session.principal) throw new PublishDeniedError();
  const [share] = await db
    .select({
      enabled: meetingShares.enabled,
      expiresAt: meetingShares.expiresAt,
      status: meetingShares.status,
      revision: meetingShares.revision,
    })
    .from(meetingShares)
    .where(eq(meetingShares.meetingId, session.meetingId))
    .limit(1);
  if (
    !share?.enabled ||
    share.status !== 'active' ||
    (share.expiresAt && share.expiresAt.getTime() <= Date.now()) ||
    (session.shareRevision !== undefined && share.revision !== session.shareRevision)
  ) {
    throw new PublishDeniedError();
  }
}

async function validateShareAndFeatures(db: Reader, session: PublishSession) {
  if (!session.principal) throw new PublishDeniedError();
  await validatePrincipal(db, session.principal);
  await validateShareState(db, session);
  await resolvePublishFeature(db, session.principal.userId);
}

async function validateSession(db: Reader, session: PublishSession) {
  const [meeting] = await db
    .select({ ownerId: meetings.ownerId, status: meetings.status })
    .from(meetings)
    .where(eq(meetings.id, session.meetingId))
    .limit(1);
  if (!session.principal || !meeting || meeting.ownerId !== session.principal.userId || meeting.status !== 'live') {
    throw new PublishDeniedError();
  }
  if (session.authorizationMode === 'connection') await validateShareState(db, session);
  else await validateShareAndFeatures(db, session);
}

/**
 * Builds the database-backed publisher, viewer, and replay-cleanup operations used by realtime.
 * Inputs: `db` is the server-only Drizzle database client.
 * Output: Database operations for authentication, authorization, publisher persistence, viewer sync, and cleanup.
 * Errors: Database errors propagate from operations; authorization denials use `PublishDeniedError`.
 * Side effects: Returned operations read or mutate PostgreSQL when invoked.
 * Constraints: Replay cleanup deletes only expired viewer event rows in batches of at most 500.
 */
export function createRealtimeDeps(db = createDb()): RealtimePersistenceDeps {
  async function checkViewerGrant(grantToken: string, meetingId: string, expectedStatus: 'live' | 'ended') {
    const [grant] = await db
      .select({
        meetingId: viewerGrants.meetingId,
        shareVersion: viewerGrants.shareVersion,
        expiresAt: viewerGrants.expiresAt,
        revokedAt: viewerGrants.revokedAt,
      })
      .from(viewerGrants)
      .where(eq(viewerGrants.tokenHash, hashToken(grantToken)))
      .limit(1);
    if (!grant || grant.meetingId !== meetingId || grant.revokedAt || grant.expiresAt.getTime() <= Date.now()) {
      return false;
    }
    const [meeting] = await db
      .select({ id: meetings.id, ownerId: meetings.ownerId, status: meetings.status })
      .from(meetings)
      .where(eq(meetings.id, meetingId))
      .limit(1);
    if (!meeting || meeting.status !== expectedStatus) return false;
    const [share] = await db
      .select({
        enabled: meetingShares.enabled,
        status: meetingShares.status,
        version: meetingShares.version,
        expiresAt: meetingShares.expiresAt,
      })
      .from(meetingShares)
      .where(eq(meetingShares.meetingId, meetingId))
      .limit(1);
    if (
      !share ||
      !share.enabled ||
      (share.status !== 'active' && share.status !== 'paused') ||
      (share.expiresAt && share.expiresAt.getTime() <= Date.now()) ||
      share.version !== grant.shareVersion
    ) {
      return false;
    }
    try {
      await resolvePublishFeature(db, meeting.ownerId);
      return true;
    } catch (error) {
      if (error instanceof PublishDeniedError || error instanceof EntitlementError) return false;
      throw error;
    }
  }

  return {
    /**
     * Deletes one bounded batch of replay events expired at the supplied instant.
     * Inputs: `now` is the cutoff used to decide whether an event has expired.
     * Output: The number of deleted replay rows.
     * Errors: Propagates PostgreSQL failures to the process-local scheduler.
     * Side effects: Deletes only rows from `viewer_events`.
     * Constraints: Deletes no more than 500 rows and never changes meeting history or lifecycle data.
     */
    async cleanupExpiredViewerEvents(now = new Date()): Promise<number> {
      // Lock one expiry-ordered batch before deleting so no concurrent process claims the same rows.
      const deleted = await db.execute(sql`
        WITH expired_events AS (
          SELECT meeting_id, seq
          FROM viewer_events
          WHERE expires_at <= ${now}
          ORDER BY expires_at, meeting_id, seq
          LIMIT 500
          FOR UPDATE SKIP LOCKED
        )
        DELETE FROM viewer_events AS event
        USING expired_events
        WHERE event.meeting_id = expired_events.meeting_id
          AND event.seq = expired_events.seq
        RETURNING event.seq
      `);
      return deleted.length;
    },

    async authenticate(token): Promise<Principal | null> {
      if (token.length > 256) return null;
      // Use the same extension session as the web API; consumed/revoked credentials and devices are denied.
      const [row] = await db
        .select({ userId: deviceTokens.userId, refreshTokenId: deviceRefreshTokens.id })
        .from(deviceRefreshTokens)
        .innerJoin(deviceTokens, eq(deviceRefreshTokens.deviceTokenId, deviceTokens.id))
        .innerJoin(users, eq(deviceTokens.userId, users.id))
        .where(
          and(
            eq(deviceRefreshTokens.tokenHash, hashToken(token)),
            gt(deviceRefreshTokens.expiresAt, new Date()),
            isNull(deviceRefreshTokens.consumedAt),
            isNull(deviceRefreshTokens.revokedAt),
            isNull(deviceTokens.revokedAt),
            eq(users.accountStatus, 'active'),
          ),
        )
        .limit(1);
      return row ? { userId: row.userId, refreshTokenId: row.refreshTokenId } : null;
    },

    async openSession(principal, hello: HelloMessage): Promise<PublishSession> {
      // Share creation and quota admission belong to the web API; this path only resumes an owned live meeting.
      if (hello.meetingId) {
        const [meeting] = await db
          .select({ id: meetings.id, ownerId: meetings.ownerId, lastSeq: meetings.lastSeq, status: meetings.status })
          .from(meetings)
          .where(eq(meetings.id, hello.meetingId))
          .limit(1);
        if (!meeting || meeting.ownerId !== principal.userId || meeting.status !== 'live') {
          throw new PublishDeniedError('Meeting cannot be resumed');
        }
        const [share] = await db
          .select({ revision: meetingShares.revision })
          .from(meetingShares)
          .where(eq(meetingShares.meetingId, meeting.id))
          .limit(1);
        if (!share) throw new PublishDeniedError();
        const session: PublishSession = {
          meetingId: meeting.id,
          ackedSeq: meeting.lastSeq,
          shareRevision: share.revision,
          principal,
          authorizationMode: hello.protocol >= 3 ? 'connection' : 'continuous',
        };
        await validateShareAndFeatures(db, session);
        // The committed database sequence, not the client's resume hint, determines the next accepted event.
        return session;
      }
      throw new PublishDeniedError('A shared live meetingId is required');
    },

    async validateSession(session) {
      await validateSession(db, session);
    },

    async handleEvents(session: PublishSession, events: PublisherEvent[], isStopped = () => false): Promise<void> {
      let committedSeq = session.ackedSeq;
      await db.transaction(async (tx) => {
        // Lock the meeting before checking status, identity and authorization inside the write transaction.
        const [meeting] = await tx
          .select({ lastSeq: meetings.lastSeq, status: meetings.status, ownerId: meetings.ownerId })
          .from(meetings)
          .where(eq(meetings.id, session.meetingId))
          .for('update')
          .limit(1);
        if (
          !session.principal ||
          !meeting ||
          meeting.ownerId !== session.principal.userId ||
          meeting.status !== 'live'
        ) {
          throw new PublishDeniedError();
        }
        if (session.authorizationMode === 'connection') await validateShareState(tx, session);
        else await validateShareAndFeatures(tx, session);
        if (isStopped()) throw new PublishDeniedError();
        let lastSeq = meeting.lastSeq;
        let ended = false;
        for (const event of events) {
          if (ended) throw new PublishDeniedError();
          // Interim text has no durable sequence and must not enter the stored transcript.
          if (event.type === 'segment.interim') continue;
          const digest = eventDigest(event);
          if (event.seq <= lastSeq) {
            // A sequence alone cannot distinguish a retry from another publisher's content.
            const [existing] = await tx
              .select({ digest: publisherEventIdentities.digest })
              .from(publisherEventIdentities)
              .where(
                and(
                  eq(publisherEventIdentities.meetingId, session.meetingId),
                  eq(publisherEventIdentities.seq, event.seq),
                ),
              )
              .limit(1);
            if (!existing || existing.digest !== digest) throw new PublishDeniedError();
            committedSeq = Math.max(committedSeq, event.seq);
            continue;
          }
          if (event.seq !== lastSeq + 1) throw new Error('Event sequence gap');

          switch (event.type) {
            case 'segment.final':
              // Protocol offsets are seconds; storage uses integer milliseconds and stable segment IDs.
              await tx
                .insert(segments)
                .values({
                  meetingId: session.meetingId,
                  id: event.segment.id,
                  seq: event.seq,
                  speakerIdx: event.segment.speaker,
                  startMs: Math.round(event.segment.start * 1000),
                  endMs: Math.round(event.segment.end * 1000),
                  text: event.segment.text,
                  lang: event.segment.lang,
                })
                .onConflictDoNothing();
              break;
            case 'segment.translation':
              // Keep the latest value for this segment/language rather than append duplicate translations.
              await tx
                .insert(segmentTranslations)
                .values({
                  meetingId: session.meetingId,
                  segmentId: event.id,
                  lang: event.lang,
                  text: event.text,
                })
                .onConflictDoUpdate({
                  target: [segmentTranslations.meetingId, segmentTranslations.segmentId, segmentTranslations.lang],
                  set: { text: event.text },
                });
              break;
            case 'speaker.rename':
              await tx
                .insert(speakers)
                .values({ meetingId: session.meetingId, idx: event.speaker, displayName: event.name })
                .onConflictDoUpdate({ target: [speakers.meetingId, speakers.idx], set: { displayName: event.name } });
              break;
            case 'summary.live':
              // Live summary and structured minutes share a row but update separate columns.
              await tx
                .insert(summaries)
                .values({ meetingId: session.meetingId, liveText: event.text, liveLang: event.lang })
                .onConflictDoUpdate({
                  target: summaries.meetingId,
                  set: { liveText: event.text, liveLang: event.lang },
                });
              break;
            case 'minutes.update':
              await tx
                .insert(summaries)
                .values({ meetingId: session.meetingId, minutes: event.minutes, minutesMeta: event.meta })
                .onConflictDoUpdate({
                  target: summaries.meetingId,
                  set: { minutes: event.minutes, minutesMeta: event.meta },
                });
              break;
            case 'meeting.meta':
              await tx.update(meetings).set({ title: event.title }).where(eq(meetings.id, session.meetingId));
              break;
            case 'meeting.end':
              ended = true;
              await tx
                .update(meetings)
                .set({ status: 'ended', endedAt: new Date(event.endedAt) })
                .where(eq(meetings.id, session.meetingId));
              break;
          }
          // Identity, content and sequence commit together under the same meeting lock.
          await tx.insert(publisherEventIdentities).values({ meetingId: session.meetingId, seq: event.seq, digest });
          const replayPayload =
            event.type === 'segment.final'
              ? { type: 'segment', segment: event.segment }
              : event.type === 'segment.translation'
                ? { type: 'translation', id: event.id, lang: event.lang, text: event.text }
                : event.type === 'speaker.rename'
                  ? { type: 'speakers', names: { [event.speaker]: event.name } }
                  : event.type === 'summary.live'
                    ? { type: 'summary', text: event.text, lang: event.lang }
                    : event.type === 'meeting.end'
                      ? { type: 'status', status: 'ended' }
                      : null;
          if (replayPayload) {
            await tx.insert(viewerEvents).values({
              meetingId: session.meetingId,
              seq: event.seq,
              event: replayPayload.type,
              payload: replayPayload,
              expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
            });
          }
          await tx.update(meetings).set({ lastSeq: event.seq }).where(eq(meetings.id, session.meetingId));
          committedSeq = event.seq;
          lastSeq = event.seq;
        }
        // A concurrent idle denial or disconnect must roll back in-flight work before commit.
        if (isStopped()) throw new PublishDeniedError();
      });
      // Publish the in-memory acknowledgement position only after the transaction has committed.
      session.ackedSeq = committedSeq;
    },

    validateViewerGrant: (grantToken, meetingId) => checkViewerGrant(grantToken, meetingId, 'live'),
    validateViewerEnd: (grantToken, meetingId) => checkViewerGrant(grantToken, meetingId, 'ended'),

    /**
     * Reads whether the web stop API has committed a terminal meeting state.
     * Inputs: `meetingId` identifies the meeting whose status is checked.
     * Output: `true` when the meeting status is `ended`; otherwise `false`.
     * Errors: Propagates PostgreSQL lookup failures to the SSE polling handler.
     * Side effects: None.
     * Constraints: Reads only status and never returns meeting content.
     */
    async isViewerMeetingEnded(meetingId: string): Promise<boolean> {
      const [meeting] = await db
        .select({ status: meetings.status })
        .from(meetings)
        .where(eq(meetings.id, meetingId))
        .limit(1);
      return meeting?.status === 'ended';
    },

    /**
     * Reads public viewer content and its highest committed sequence from one repeatable-read snapshot.
     * Inputs: `meetingId` identifies the meeting whose state is requested.
     * Output: A snapshot object with `watermark` and viewer content, or `null` when the meeting is not live.
     * Errors: Propagates PostgreSQL transaction and query failures to the SSE synchronization handler.
     * Side effects: Opens and commits a read-only database transaction.
     * Constraints: Never returns meeting content for a missing or ended meeting.
     */
    async getViewerSnapshot(meetingId: string): Promise<ViewerSnapshot | null> {
      return db.transaction(
        async (tx) => {
          const [meeting] = await tx
            .select({
              id: meetings.id,
              title: meetings.title,
              status: meetings.status,
              startedAt: meetings.startedAt,
              endedAt: meetings.endedAt,
              lastSeq: meetings.lastSeq,
            })
            .from(meetings)
            .where(eq(meetings.id, meetingId))
            .limit(1);
          if (!meeting || meeting.status !== 'live') return null;
          const [share] = await tx
            .select({ status: meetingShares.status })
            .from(meetingShares)
            .where(eq(meetingShares.meetingId, meetingId))
            .limit(1);
          const [segmentRows, translationRows, speakerRows, summaryRows] = await Promise.all([
            tx
              .select({
                id: segments.id,
                seq: segments.seq,
                speaker: segments.speakerIdx,
                startMs: segments.startMs,
                endMs: segments.endMs,
                text: segments.text,
              })
              .from(segments)
              .where(eq(segments.meetingId, meetingId))
              .orderBy(asc(segments.seq)),
            tx
              .select({
                segmentId: segmentTranslations.segmentId,
                lang: segmentTranslations.lang,
                text: segmentTranslations.text,
              })
              .from(segmentTranslations)
              .where(eq(segmentTranslations.meetingId, meetingId)),
            tx
              .select({ index: speakers.idx, name: speakers.displayName })
              .from(speakers)
              .where(eq(speakers.meetingId, meetingId)),
            tx
              .select({
                liveText: summaries.liveText,
                liveLang: summaries.liveLang,
                minutes: summaries.minutes,
              })
              .from(summaries)
              .where(eq(summaries.meetingId, meetingId))
              .limit(1),
          ]);
          const [summary] = summaryRows;
          const minutes = summary?.minutes;
          // Expose only the structured minutes fields rendered by the public viewer.
          const minutesSummary =
            minutes &&
            typeof minutes === 'object' &&
            'title' in minutes &&
            typeof minutes.title === 'string' &&
            'summary' in minutes &&
            typeof minutes.summary === 'string'
              ? { title: minutes.title, summary: minutes.summary }
              : null;
          return {
            watermark: meeting.lastSeq,
            meeting: {
              id: meeting.id,
              title: meeting.title,
              status: meeting.status,
              startedAt: meeting.startedAt.toISOString(),
              endedAt: meeting.endedAt?.toISOString() ?? null,
            },
            shareStatus: share?.status ?? 'active',
            speakers: Object.fromEntries(speakerRows.map((speaker) => [speaker.index, speaker.name])),
            segments: segmentRows,
            translations: translationRows,
            summary: summary
              ? { liveText: summary.liveText, liveLang: summary.liveLang, minutes: minutesSummary }
              : null,
          };
        },
        { isolationLevel: 'repeatable read', accessMode: 'read only' },
      );
    },

    async getViewerReplay(meetingId: string, afterSeq: number) {
      const now = new Date();
      const rows = await db
        .select({ seq: viewerEvents.seq, payload: viewerEvents.payload })
        .from(viewerEvents)
        .where(
          and(eq(viewerEvents.meetingId, meetingId), gt(viewerEvents.seq, afterSeq), gt(viewerEvents.expiresAt, now)),
        )
        .orderBy(asc(viewerEvents.seq));
      return rows.map((row) => ({
        seq: row.seq,
        event:
          row.payload && typeof row.payload === 'object' && 'type' in row.payload && row.payload.type === 'segment'
            ? { ...row.payload, seq: row.seq }
            : row.payload,
      }));
    },

    async getViewerLifecycle(meetingId: string, afterRevision: number) {
      const rows = await db
        .select({
          revision: shareLifecycleEvents.revision,
          action: shareLifecycleEvents.action,
          at: shareLifecycleEvents.at,
          afterSeq: shareLifecycleEvents.afterSeq,
        })
        .from(shareLifecycleEvents)
        .where(and(eq(shareLifecycleEvents.meetingId, meetingId), gt(shareLifecycleEvents.revision, afterRevision)))
        .orderBy(asc(shareLifecycleEvents.revision));
      return rows.map((row) => ({
        revision: row.revision,
        action: row.action,
        at: row.at.getTime(),
        afterSeq: row.afterSeq,
      }));
    },
  };
}
