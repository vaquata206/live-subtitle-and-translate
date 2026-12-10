import { createHash } from 'node:crypto';
import { and, count, createDb, eq, gt, isNull, schema, sql } from '@lst/db';
import { FEATURES, requireFeature, requireQuota, resolveEntitlements, UNLIMITED } from '@lst/entitlements';
import type { HelloMessage, PublisherEvent } from '@lst/protocol';
import type { Principal, PublishSession, RealtimeDeps } from './server';

const {
  extensionAccessTokens,
  meetings,
  planFeatures,
  segmentTranslations,
  segments,
  speakers,
  subscriptions,
  summaries,
  userFeatureOverrides,
  users,
} = schema;

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

async function resolvePublishFeature(db: ReturnType<typeof createDb>, userId: string) {
  const [user] = await db.select({ role: users.role }).from(users).where(eq(users.id, userId)).limit(1);
  if (!user) throw new Error('Publisher account not found');

  let plan = { code: 'default', features: {} as Record<string, unknown> };
  if (user.role === 'admin') {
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

  const overrides = await db
    .select({
      feature: userFeatureOverrides.featureKey,
      value: userFeatureOverrides.value,
      expiresAt: userFeatureOverrides.expiresAt,
    })
    .from(userFeatureOverrides)
    .where(eq(userFeatureOverrides.userId, userId));
  const entitlement = resolveEntitlements(
    plan,
    overrides.map((row) => ({ feature: row.feature, value: row.value, expiresAt: row.expiresAt?.getTime() })),
  );
  requireFeature(entitlement, 'publish.live');
  return entitlement;
}

export function createRealtimeDeps(db = createDb()): RealtimeDeps {
  return {
    async authenticate(token): Promise<Principal | null> {
      if (token.length > 256) return null;
      const [row] = await db
        .select({ userId: extensionAccessTokens.userId })
        .from(extensionAccessTokens)
        .where(
          and(
            eq(extensionAccessTokens.tokenHash, hashToken(token)),
            gt(extensionAccessTokens.expiresAt, new Date()),
            isNull(extensionAccessTokens.revokedAt),
          ),
        )
        .limit(1);
      return row ? { userId: row.userId } : null;
    },

    async openSession(principal, hello: HelloMessage): Promise<PublishSession> {
      const entitlement = await resolvePublishFeature(db, principal.userId);
      if (hello.meetingId) {
        const [meeting] = await db
          .select({ id: meetings.id, ownerId: meetings.ownerId, lastSeq: meetings.lastSeq, status: meetings.status })
          .from(meetings)
          .where(eq(meetings.id, hello.meetingId))
          .limit(1);
        if (!meeting || meeting.ownerId !== principal.userId || meeting.status !== 'live') {
          throw new Error('Meeting cannot be resumed');
        }
        return { meetingId: meeting.id, ackedSeq: meeting.lastSeq };
      }
      if (!hello.meeting) throw new Error('Meeting metadata is required for a new session');
      const metadata = hello.meeting;
      if (hello.clientMeetingId) {
        const [existing] = await db
          .select({ id: meetings.id, lastSeq: meetings.lastSeq, status: meetings.status })
          .from(meetings)
          .where(and(eq(meetings.ownerId, principal.userId), eq(meetings.clientMeetingId, hello.clientMeetingId)))
          .limit(1);
        if (existing) {
          if (existing.status !== 'live') throw new Error('Meeting is not live');
          return { meetingId: existing.id, ackedSeq: existing.lastSeq };
        }
      }
      const meeting = await db.transaction(async (tx) => {
        await tx.select({ id: users.id }).from(users).where(eq(users.id, principal.userId)).for('update').limit(1);
        if (hello.clientMeetingId) {
          const [existing] = await tx
            .select({ id: meetings.id, lastSeq: meetings.lastSeq, status: meetings.status })
            .from(meetings)
            .where(and(eq(meetings.ownerId, principal.userId), eq(meetings.clientMeetingId, hello.clientMeetingId)))
            .limit(1);
          if (existing) {
            if (existing.status !== 'live') throw new Error('Meeting is not live');
            return existing;
          }
        }
        const [activeMeetings] = await tx
          .select({ value: count() })
          .from(meetings)
          .where(and(eq(meetings.ownerId, principal.userId), eq(meetings.status, 'live')));
        entitlement.usage['meetings.live_concurrent'] = activeMeetings?.value ?? 0;
        requireQuota(entitlement, 'meetings.live_concurrent', 1);
        const values = {
          ownerId: principal.userId,
          clientMeetingId: hello.clientMeetingId,
          title: metadata.title,
          sourceUrl: metadata.sourceUrl,
          sourceLanguage: metadata.sourceLanguage,
          startedAt: new Date(metadata.startedAt),
        };
        const [inserted] = await tx
          .insert(meetings)
          .values(values)
          .onConflictDoNothing({ target: [meetings.ownerId, meetings.clientMeetingId] })
          .returning({ id: meetings.id, lastSeq: meetings.lastSeq });
        if (inserted) return inserted;
        const [conflict] = await tx
          .select({ id: meetings.id, lastSeq: meetings.lastSeq })
          .from(meetings)
          .where(and(eq(meetings.ownerId, principal.userId), eq(meetings.clientMeetingId, hello.clientMeetingId ?? '')))
          .limit(1);
        return conflict;
      });
      if (!meeting) throw new Error('Could not create meeting');
      return { meetingId: meeting.id, ackedSeq: meeting.lastSeq };
    },

    async handleEvents(session: PublishSession, events: PublisherEvent[]): Promise<void> {
      let committedSeq = session.ackedSeq;
      await db.transaction(async (tx) => {
        for (const event of events) {
          if (event.type === 'segment.interim') continue;
          const [meeting] = await tx
            .select({ lastSeq: meetings.lastSeq, status: meetings.status })
            .from(meetings)
            .where(eq(meetings.id, session.meetingId))
            .for('update')
            .limit(1);
          if (
            !meeting ||
            (meeting.status !== 'live' && event.type !== 'minutes.update' && event.type !== 'meeting.end')
          ) {
            throw new Error('Meeting is not live');
          }
          if (event.seq <= meeting.lastSeq) continue;
          if (event.seq !== meeting.lastSeq + 1) throw new Error('Event sequence gap');

          switch (event.type) {
            case 'segment.final':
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
              await tx
                .update(meetings)
                .set({ status: 'ended', endedAt: new Date(event.endedAt) })
                .where(eq(meetings.id, session.meetingId));
              break;
          }
          await tx.update(meetings).set({ lastSeq: event.seq }).where(eq(meetings.id, session.meetingId));
          committedSeq = event.seq;
        }
      });
      session.ackedSeq = committedSeq;
    },
  };
}
