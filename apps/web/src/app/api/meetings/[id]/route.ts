import { and, eq, schema } from '@lst/db';
import { MeetingIdParamsSchema } from '@lst/protocol';
import { NextResponse } from 'next/server';
import { getUserPermissions, hasPermission } from '@/lib/auth/authorization';
import { getCurrentUser, getServerDb } from '@/lib/auth/server';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await getCurrentUser();
  if (!actor) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const parsed = MeetingIdParamsSchema.safeParse(await params);
  if (!parsed.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });

  const db = getServerDb();
  const permissions = await getUserPermissions(db, actor.id);
  const all = hasPermission(permissions, 'meetings.metadata.read.all');
  if (!all && !hasPermission(permissions, 'meetings.metadata.read.own')) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  const [meeting] = await db
    .select({
      id: schema.meetings.id,
      ownerId: schema.meetings.ownerId,
      title: schema.meetings.title,
      platform: schema.meetings.platform,
      status: schema.meetings.status,
      sourceLanguage: schema.meetings.sourceLanguage,
      startedAt: schema.meetings.startedAt,
      endedAt: schema.meetings.endedAt,
    })
    .from(schema.meetings)
    .where(
      all
        ? eq(schema.meetings.id, parsed.data.id)
        : and(eq(schema.meetings.id, parsed.data.id), eq(schema.meetings.ownerId, actor.id)),
    )
    .limit(1);
  if (!meeting) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  return NextResponse.json({ meeting }, { headers: { 'Cache-Control': 'no-store' } });
}
