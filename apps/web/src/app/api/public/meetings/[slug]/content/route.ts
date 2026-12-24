import { and, asc, count, eq, gt, schema } from '@lst/db';
import { EntitlementError, requireFeature } from '@lst/entitlements';
import { MeetingShareSlugParamsSchema, PublicMeetingContentRequestSchema } from '@lst/protocol/auth';
import { NextResponse, type NextRequest } from 'next/server';
import { createHash, randomBytes } from 'node:crypto';
import { getServerDb } from '@/lib/auth/server';
import { resolveEffectiveUserEntitlements } from '@/lib/auth/entitlements';
import { canReadRetainedContent } from '@/lib/meetings/retention';
import { verifySharePin } from '@/lib/shares/pin';

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const parsedParams = MeetingShareSlugParamsSchema.safeParse(await params);
  const body = PublicMeetingContentRequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsedParams.success || !body.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });

  const db = getServerDb();
  const [share] = await db
    .select({
      meetingId: schema.meetings.id,
      ownerId: schema.meetings.ownerId,
      hostName: schema.users.name,
      title: schema.meetings.title,
      status: schema.meetings.status,
      startedAt: schema.meetings.startedAt,
      endedAt: schema.meetings.endedAt,
      sourceLanguage: schema.meetings.sourceLanguage,
      pinHash: schema.meetingShares.pinHash,
      enabled: schema.meetingShares.enabled,
      expiresAt: schema.meetingShares.expiresAt,
      shareVersion: schema.meetingShares.version,
      shareStatus: schema.meetingShares.status,
      allowTranscriptAfter: schema.meetingShares.allowTranscriptAfter,
    })
    .from(schema.meetingShares)
    .innerJoin(schema.meetings, eq(schema.meetingShares.meetingId, schema.meetings.id))
    .innerJoin(schema.users, eq(schema.users.id, schema.meetings.ownerId))
    .where(eq(schema.meetingShares.slug, parsedParams.data.slug))
    .limit(1);

  if (
    !share ||
    !share.enabled ||
    (share.expiresAt && share.expiresAt <= new Date()) ||
    !share.pinHash ||
    share.status !== 'live'
  ) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  const recentFailures = await db
    .select({ attempts: count() })
    .from(schema.shareAccessLogs)
    .where(
      and(
        eq(schema.shareAccessLogs.meetingId, share.meetingId),
        eq(schema.shareAccessLogs.success, false),
        gt(schema.shareAccessLogs.at, new Date(Date.now() - 15 * 60 * 1000)),
      ),
    );
  if ((recentFailures[0]?.attempts ?? 0) >= 10) return NextResponse.json({ error: 'rate_limited' }, { status: 429 });

  const pinValid = await verifySharePin(body.data.pin, share.pinHash);
  await db.insert(schema.shareAccessLogs).values({ meetingId: share.meetingId, success: pinValid });
  if (!pinValid) return NextResponse.json({ error: 'invalid_pin' }, { status: 403 });

  const entitlements = await resolveEffectiveUserEntitlements(db, share.ownerId);
  if (!entitlements) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  try {
    requireFeature(entitlements, 'share.pin_link');
    requireFeature(entitlements, 'publish.live');
  } catch (error) {
    if (!(error instanceof EntitlementError)) throw error;
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }
  if (!canReadRetainedContent(entitlements, share)) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  const grantToken = randomBytes(32).toString('base64url');
  const grantExpiresAt = new Date(Date.now() + 15 * 60 * 1000);
  await db.insert(schema.viewerGrants).values({
    meetingId: share.meetingId,
    tokenHash: createHash('sha256').update(grantToken).digest('hex'),
    shareVersion: share.shareVersion,
    expiresAt: grantExpiresAt,
  });

  const metadata = {
    id: share.meetingId,
    title: share.title,
    status: share.status,
    startedAt: share.startedAt,
    endedAt: share.endedAt,
    sourceLanguage: share.sourceLanguage,
  };
  const [segments, translations, [summary], speakers] = await Promise.all([
    db
      .select({
        id: schema.segments.id,
        seq: schema.segments.seq,
        speaker: schema.segments.speakerIdx,
        startMs: schema.segments.startMs,
        endMs: schema.segments.endMs,
        text: schema.segments.text,
        lang: schema.segments.lang,
      })
      .from(schema.segments)
      .where(eq(schema.segments.meetingId, share.meetingId))
      .orderBy(asc(schema.segments.seq)),
    db
      .select({
        segmentId: schema.segmentTranslations.segmentId,
        lang: schema.segmentTranslations.lang,
        text: schema.segmentTranslations.text,
      })
      .from(schema.segmentTranslations)
      .where(eq(schema.segmentTranslations.meetingId, share.meetingId)),
    db
      .select({
        liveText: schema.summaries.liveText,
        liveLang: schema.summaries.liveLang,
        minutes: schema.summaries.minutes,
        minutesMeta: schema.summaries.minutesMeta,
      })
      .from(schema.summaries)
      .where(eq(schema.summaries.meetingId, share.meetingId))
      .limit(1),
    db
      .select({ index: schema.speakers.idx, name: schema.speakers.displayName })
      .from(schema.speakers)
      .where(eq(schema.speakers.meetingId, share.meetingId)),
  ]);
  return NextResponse.json(
    {
      meeting: metadata,
      hostName: share.hostName,
      segments,
      translations,
      summary: summary ?? null,
      shareStatus: share.shareStatus,
      speakers: Object.fromEntries(speakers.map((speaker) => [speaker.index, speaker.name])),
      grantToken,
      grantExpiresAt: grantExpiresAt.toISOString(),
    },
    {
      headers: { 'Cache-Control': 'no-store' },
    },
  );
}
