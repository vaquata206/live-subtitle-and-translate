import { and, eq, schema } from '@lst/db';
import { ExtensionShareControlSchema } from '@lst/protocol/auth';
import { NextResponse, type NextRequest } from 'next/server';
import { withExtensionAuth } from '@/lib/auth/api-middleware';

const ResumeShareSchema = ExtensionShareControlSchema.refine((body) => body.action === 'resume');

export const POST = withExtensionAuth(
  { body: ResumeShareSchema, features: ['publish.live', 'share.pin_link'] },
  async (_request: NextRequest, { actor, db, body }) => {
    try {
      const result = await db.transaction(async (tx) => {
        const [meeting] = await tx
          .select({ id: schema.meetings.id, status: schema.meetings.status, lastSeq: schema.meetings.lastSeq })
          .from(schema.meetings)
          .where(
            and(eq(schema.meetings.ownerId, actor.userId), eq(schema.meetings.clientMeetingId, body.clientMeetingId)),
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

        if (body.revision !== share.revision) {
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
        // The meeting lock makes afterSeq a durable boundary relative to publisher commits.
        await tx.insert(schema.shareLifecycleEvents).values({
          meetingId: meeting.id,
          revision,
          action: 'resumed',
          afterSeq: meeting.lastSeq,
        });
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
    } catch {
      console.error('Extension share resume request failed');
      return NextResponse.json({ error: 'request_failed' }, { status: 500 });
    }
  },
);
