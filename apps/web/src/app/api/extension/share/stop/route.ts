import { and, eq, schema } from '@lst/db';
import { ExtensionShareStopSchema } from '@lst/protocol/auth';
import { NextResponse, type NextRequest } from 'next/server';
import { withExtensionAuth } from '@/lib/auth/api-middleware';

export const POST = withExtensionAuth(async (request: NextRequest, { actor, db }) => {
  const body = ExtensionShareStopSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });
  await db
    .update(schema.meetings)
    .set({ status: 'ended', endedAt: new Date() })
    .where(
      and(
        eq(schema.meetings.ownerId, actor.userId),
        eq(schema.meetings.clientMeetingId, body.data.clientMeetingId),
        eq(schema.meetings.status, 'live'),
      ),
    );
  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
});
