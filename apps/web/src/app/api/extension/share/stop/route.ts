import { and, eq, schema } from '@lst/db';
import { ExtensionShareStopSchema } from '@lst/protocol/auth';
import { NextResponse, type NextRequest } from 'next/server';
import { withExtensionAuth } from '@/lib/auth/api-middleware';

export const POST = withExtensionAuth(
  { body: ExtensionShareStopSchema },
  async (_request: NextRequest, { actor, db, body }) => {
    try {
      await db
        .update(schema.meetings)
        .set({ status: 'ended', endedAt: new Date() })
        .where(
          and(
            eq(schema.meetings.ownerId, actor.userId),
            eq(schema.meetings.clientMeetingId, body.clientMeetingId),
            eq(schema.meetings.status, 'live'),
          ),
        );
      return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
    } catch {
      console.error('Extension share stop request failed');
      return NextResponse.json({ error: 'request_failed' }, { status: 500 });
    }
  },
);
