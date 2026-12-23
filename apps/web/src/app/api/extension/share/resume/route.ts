import { and, eq, schema } from '@lst/db';
import { EntitlementError, requireFeature } from '@lst/entitlements';
import { ExtensionShareControlSchema } from '@lst/protocol/auth';
import { NextResponse, type NextRequest } from 'next/server';
import { withExtensionAuth } from '@/lib/auth/api-middleware';
import { resolveEffectiveUserEntitlements } from '@/lib/auth/entitlements';

export const POST = withExtensionAuth(async (request: NextRequest, { actor, db }) => {
  const body = ExtensionShareControlSchema.safeParse(await request.json().catch(() => null));
  if (!body.success || body.data.action !== 'resume') {
    return NextResponse.json({ error: 'invalid_input' }, { status: 400 });
  }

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
      const [meeting] = await tx
        .select({ id: schema.meetings.id, status: schema.meetings.status })
        .from(schema.meetings)
        .where(
          and(
            eq(schema.meetings.ownerId, actor.userId),
            eq(schema.meetings.clientMeetingId, body.data.clientMeetingId),
          ),
        )
        .for('update')
        .limit(1);
      if (!meeting || meeting.status !== 'live') return { code: 'meeting_not_live' as const };

      const [share] = await tx
        .select({
          status: schema.meetingShares.status,
          revision: schema.meetingShares.revision,
          enabled: schema.meetingShares.enabled,
          expiresAt: schema.meetingShares.expiresAt,
        })
        .from(schema.meetingShares)
        .where(eq(schema.meetingShares.meetingId, meeting.id))
        .for('update')
        .limit(1);
      if (!share || !share.enabled || (share.expiresAt && share.expiresAt <= new Date()))
        return { code: 'share_unavailable' as const };

      if (body.data.revision !== share.revision) {
        return { code: 'stale_revision' as const, revision: share.revision };
      }
      if (share.status === 'active') {
        return { code: 'ok' as const, revision: share.revision };
      }

      const revision = share.revision + 1;
      await tx
        .update(schema.meetingShares)
        .set({ status: 'active', revision, pausedAt: null })
        .where(eq(schema.meetingShares.meetingId, meeting.id));
      return { code: 'ok' as const, revision };
    });

    if (result.code === 'meeting_not_live') {
      return NextResponse.json({ error: 'meeting_not_live' }, { status: 409 });
    }
    if (result.code === 'share_unavailable') {
      return NextResponse.json({ error: 'share_unavailable' }, { status: 409 });
    }
    if (result.code === 'stale_revision') {
      return NextResponse.json({ error: 'stale_revision', revision: result.revision }, { status: 409 });
    }
    return NextResponse.json(
      { status: 'active', revision: result.revision },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    if (error instanceof EntitlementError) {
      return NextResponse.json({ error: 'forbidden', feature: error.feature }, { status: 403 });
    }
    console.error('Extension share resume request failed');
    return NextResponse.json({ error: 'request_failed' }, { status: 500 });
  }
});
