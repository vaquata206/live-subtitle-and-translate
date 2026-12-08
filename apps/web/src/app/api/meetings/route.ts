import { and, asc, eq, schema } from '@lst/db';
import { MeetingMetadataQuerySchema } from '@lst/protocol';
import { NextResponse, type NextRequest } from 'next/server';
import { getCurrentUser, getServerDb } from '@/lib/auth/server';
import { getUserPermissions, hasPermission } from '@/lib/auth/authorization';

export async function GET(request: NextRequest) {
  const actor = await getCurrentUser();
  if (!actor) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const parsed = MeetingMetadataQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });

  const permissions = await getUserPermissions(getServerDb(), actor.id);
  const listAll = hasPermission(permissions, 'meetings.list.all');
  const metadataAll = hasPermission(permissions, 'meetings.metadata.read.all');
  const all = listAll && metadataAll;
  const own =
    (listAll || hasPermission(permissions, 'meetings.list.own')) &&
    (metadataAll || hasPermission(permissions, 'meetings.metadata.read.own'));
  if (!all && !own) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }

  const where = all
    ? parsed.data.status
      ? eq(schema.meetings.status, parsed.data.status)
      : undefined
    : and(
        eq(schema.meetings.ownerId, actor.id),
        ...(parsed.data.status ? [eq(schema.meetings.status, parsed.data.status)] : []),
      );
  const rows = await getServerDb()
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
    .where(where)
    .orderBy(asc(schema.meetings.startedAt), asc(schema.meetings.id))
    .limit(parsed.data.limit)
    .offset(parsed.data.offset);

  return NextResponse.json({ meetings: rows });
}
