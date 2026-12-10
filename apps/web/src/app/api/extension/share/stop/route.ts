import { and, eq, schema } from '@lst/db';
import { ExtensionShareStopSchema } from '@lst/protocol/auth';
import { NextResponse, type NextRequest } from 'next/server';
import { getServerDb } from '@/lib/auth/server';
import { getExtensionSession } from '@/lib/auth/extension-session';

export async function POST(request: NextRequest) {
  const match = /^Bearer ([A-Za-z0-9_-]{32,256})$/.exec(request.headers.get('authorization') ?? '');
  if (!match) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const db = getServerDb();
  const actor = await getExtensionSession(db, match[1]);
  if (!actor) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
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
}
