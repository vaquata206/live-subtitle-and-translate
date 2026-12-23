import { and, count, eq, schema } from '@lst/db';
import { EntitlementError, requireQuota } from '@lst/entitlements';
import { ExtensionShareRequestSchema, ExtensionShareStopSchema } from '@lst/protocol/auth';
import { NextResponse, type NextRequest } from 'next/server';
import { withExtensionAuth } from '@/lib/auth/api-middleware';
import { getOrCreateShare, ShareConflict } from '@/lib/shares/create-share';

export const POST = withExtensionAuth(
  { body: ExtensionShareRequestSchema, features: ['publish.live', 'share.pin_link'] },
  async (_request: NextRequest, { actor, db, body, entitlements }) => {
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
            and(eq(schema.meetings.ownerId, actor.userId), eq(schema.meetings.clientMeetingId, body.clientMeetingId)),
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
              clientMeetingId: body.clientMeetingId,
              title: body.title,
              sourceLanguage: body.sourceLanguage,
              startedAt: new Date(body.startedAt),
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
  },
);

export const GET = withExtensionAuth(async (request: NextRequest, { actor, db }) => {
  const query = ExtensionShareStopSchema.safeParse({
    clientMeetingId: request.nextUrl.searchParams.get('clientMeetingId'),
  });
  if (!query.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });

  try {
    // Read meeting and share in one snapshot so a concurrent stop cannot produce mixed state.
    const [result] = await db
      .select({
        meetingId: schema.meetings.id,
        meetingStatus: schema.meetings.status,
        share: {
          slug: schema.meetingShares.slug,
          pinPlain: schema.meetingShares.pinPlain,
          enabled: schema.meetingShares.enabled,
          status: schema.meetingShares.status,
          revision: schema.meetingShares.revision,
          expiresAt: schema.meetingShares.expiresAt,
        },
      })
      .from(schema.meetings)
      .leftJoin(schema.meetingShares, eq(schema.meetingShares.meetingId, schema.meetings.id))
      .where(
        and(eq(schema.meetings.ownerId, actor.userId), eq(schema.meetings.clientMeetingId, query.data.clientMeetingId)),
      )
      .limit(1);
    if (!result) return NextResponse.json({ error: 'not_found' }, { status: 404 });
    const { share } = result;
    if (!share || !share.pinPlain || !share.enabled || (share.expiresAt && share.expiresAt <= new Date()))
      return NextResponse.json({ error: 'share_unavailable' }, { status: 409 });

    return NextResponse.json(
      {
        meetingId: result.meetingId,
        slug: share.slug,
        pin: share.pinPlain,
        status: share.status,
        meetingStatus: result.meetingStatus,
        revision: share.revision,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch {
    console.error('Extension share status request failed');
    return NextResponse.json({ error: 'request_failed' }, { status: 500 });
  }
});
