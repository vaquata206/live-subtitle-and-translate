import { and, asc, eq, schema } from '@lst/db';
import { MeetingMetadataQuerySchema } from '@lst/protocol';
import { NextResponse } from 'next/server';
import { getServerDb } from '@/lib/auth/server';
import { withWebAuth } from '@/lib/auth/api-middleware';
import { getUserPermissions, hasPermission } from '@/lib/auth/authorization';

export const GET = withWebAuth({ query: MeetingMetadataQuerySchema }, async (_request, actor, { query }) => {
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
    ? query.status
      ? eq(schema.meetings.status, query.status)
      : undefined
    : and(eq(schema.meetings.ownerId, actor.id), ...(query.status ? [eq(schema.meetings.status, query.status)] : []));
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
    .limit(query.limit)
    .offset(query.offset);

  return NextResponse.json({ meetings: rows });
});
