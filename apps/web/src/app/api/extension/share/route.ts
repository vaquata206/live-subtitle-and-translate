import { and, count, eq, schema } from '@lst/db';
import { EntitlementError, requireFeature, requireQuota } from '@lst/entitlements';
import { ExtensionShareRequestSchema } from '@lst/protocol/auth';
import { NextResponse, type NextRequest } from 'next/server';
import { withExtensionAuth } from '@/lib/auth/api-middleware';
import { resolveEffectiveUserEntitlements } from '@/lib/auth/entitlements';
import { getOrCreateShare, ShareConflict } from '@/lib/shares/create-share';

// Authentication is handled by the wrapper; sharing permissions remain a handler responsibility.
export const POST = withExtensionAuth(async (request: NextRequest, { actor, db }) => {
  const body = ExtensionShareRequestSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });
  const entitlements = await resolveEffectiveUserEntitlements(db, actor.userId);
  if (!entitlements) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  try {
    requireFeature(entitlements, 'publish.live');
    requireFeature(entitlements, 'share.pin_link');
  } catch (error) {
    if (!(error instanceof EntitlementError)) throw error;
    return NextResponse.json({ error: 'forbidden', feature: error.feature }, { status: 403 });
  }
  try {
    const result = await db.transaction(async (tx) => {
      // Serialize this owner's share requests so retries and quota checks cannot race each other.
      await tx
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.id, actor.userId))
        .for('update')
        .limit(1);
      let [meeting] = await tx
        .select({
          id: schema.meetings.id,
          status: schema.meetings.status,
        })
        .from(schema.meetings)
        .where(
          and(
            eq(schema.meetings.ownerId, actor.userId),
            eq(schema.meetings.clientMeetingId, body.data.clientMeetingId),
          ),
        )
        .for('update')
        .limit(1);
      // A retry must reuse the live meeting, never resurrect an ended one.
      if (meeting && meeting.status !== 'live') throw new ShareConflict('meeting_ended');
      if (!meeting) {
        const [active] = await tx
          .select({ value: count() })
          .from(schema.meetings)
          .where(and(eq(schema.meetings.ownerId, actor.userId), eq(schema.meetings.status, 'live')));
        entitlements.usage['meetings.live_concurrent'] = active?.value ?? 0;
        requireQuota(entitlements, 'meetings.live_concurrent', 1);
        [meeting] = await tx
          .insert(schema.meetings)
          .values({
            ownerId: actor.userId,
            clientMeetingId: body.data.clientMeetingId,
            title: body.data.title,
            sourceLanguage: body.data.sourceLanguage,
            startedAt: new Date(body.data.startedAt),
          })
          .returning({ id: schema.meetings.id, status: schema.meetings.status });
      }
      if (!meeting) throw new Error('meeting_creation_failed');
      return getOrCreateShare(tx, meeting.id);
    });
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof EntitlementError) {
      return NextResponse.json({ error: 'forbidden', feature: error.feature }, { status: 403 });
    }
    if (error instanceof ShareConflict) {
      return NextResponse.json({ error: error.code }, { status: 409 });
    }
    // Database exceptions may include bound values: report failure without logging their payload.
    console.error('Extension share request failed');
    return NextResponse.json({ error: 'request_failed' }, { status: 500 });
  }
});

export const GET = withExtensionAuth(async (request: NextRequest, { actor, db }) => {
  const clientMeetingId = request.nextUrl.searchParams.get('clientMeetingId');
  if (!clientMeetingId || clientMeetingId.length > 128) {
    return NextResponse.json({ error: 'invalid_input' }, { status: 400 });
  }

  const [meeting] = await db
    .select({ id: schema.meetings.id, status: schema.meetings.status })
    .from(schema.meetings)
    .where(and(eq(schema.meetings.ownerId, actor.userId), eq(schema.meetings.clientMeetingId, clientMeetingId)))
    .limit(1);
  if (!meeting) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  const [share] = await db
    .select({
      slug: schema.meetingShares.slug,
      pinPlain: schema.meetingShares.pinPlain,
      enabled: schema.meetingShares.enabled,
      status: schema.meetingShares.status,
      revision: schema.meetingShares.revision,
      expiresAt: schema.meetingShares.expiresAt,
    })
    .from(schema.meetingShares)
    .where(eq(schema.meetingShares.meetingId, meeting.id))
    .limit(1);
  if (!share || !share.pinPlain || !share.enabled || (share.expiresAt && share.expiresAt <= new Date()))
    return NextResponse.json({ error: 'share_unavailable' }, { status: 409 });

  return NextResponse.json(
    {
      meetingId: meeting.id,
      slug: share.slug,
      pin: share.pinPlain,
      status: share.status,
      meetingStatus: meeting.status,
      revision: share.revision,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
});
