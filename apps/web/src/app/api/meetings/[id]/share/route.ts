import { and, eq, schema } from '@lst/db';
import { EntitlementError, requireFeature } from '@lst/entitlements';
import { MeetingIdParamsSchema, MeetingShareUpdateSchema } from '@lst/protocol/auth';
import { NextResponse, type NextRequest } from 'next/server';
import { getServerDb, type CurrentUser } from '@/lib/auth/server';
import { withWebAuth } from '@/lib/auth/api-middleware';
import { resolveEffectiveUserEntitlements } from '@/lib/auth/entitlements';
import { getOrCreateShare, ShareConflict } from '@/lib/shares/create-share';

export const PUT = withWebAuth(
  async (request: NextRequest, actor: CurrentUser, { params }: { params: Promise<{ id: string }> }) => {
    const parsedParams = MeetingIdParamsSchema.safeParse(await params);
    const body = MeetingShareUpdateSchema.safeParse(await request.json().catch(() => null));
    if (!parsedParams.success || !body.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });

    const db = getServerDb();
    const [meeting] = await db
      .select({ id: schema.meetings.id, ownerId: schema.meetings.ownerId })
      .from(schema.meetings)
      .where(and(eq(schema.meetings.id, parsedParams.data.id), eq(schema.meetings.ownerId, actor.id)))
      .limit(1);
    if (!meeting) return NextResponse.json({ error: 'not_found' }, { status: 404 });
    const entitlements = await resolveEffectiveUserEntitlements(db, actor.id);
    if (!entitlements) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    try {
      requireFeature(entitlements, 'share.pin_link');
      requireFeature(entitlements, 'publish.live');
    } catch (error) {
      if (!(error instanceof EntitlementError)) throw error;
      return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    }

    try {
      const share = await db.transaction(async (tx) => {
        // Use the extension endpoint's lock order so concurrent web/extension requests share one PIN.
        await tx
          .select({ id: schema.users.id })
          .from(schema.users)
          .where(eq(schema.users.id, actor.id))
          .for('update')
          .limit(1);
        const [current] = await tx
          .select({ status: schema.meetings.status })
          .from(schema.meetings)
          .where(and(eq(schema.meetings.id, meeting.id), eq(schema.meetings.ownerId, actor.id)))
          .for('update')
          .limit(1);
        if (!current || current.status !== 'live') throw new ShareConflict('meeting_ended');
        return getOrCreateShare(tx, meeting.id, body.data.legacyPin, {
          expiresAt: body.data.expiresAt ? new Date(body.data.expiresAt) : null,
          allowDownload: body.data.allowDownload,
        });
      });
      return NextResponse.json(share, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      if (error instanceof ShareConflict) return NextResponse.json({ error: error.code }, { status: 409 });
      console.error('Meeting share request failed');
      return NextResponse.json({ error: 'request_failed' }, { status: 500 });
    }
  },
);
