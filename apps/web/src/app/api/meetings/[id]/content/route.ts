import { asc, eq, schema } from '@lst/db';
import { MeetingIdParamsSchema, MinutesUpdateEvent } from '@lst/protocol';
import { NextResponse } from 'next/server';
import { getCurrentUser, getServerDb } from '@/lib/auth/server';
import { getUserPermissions, hasPermission } from '@/lib/auth/authorization';
import { resolveEffectiveUserEntitlements } from '@/lib/auth/entitlements';
import { canReadRetainedContent } from '@/lib/meetings/retention';

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: RouteContext) {
  const actor = await getCurrentUser();
  if (!actor) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const params = MeetingIdParamsSchema.safeParse(await context.params);
  if (!params.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });

  const db = getServerDb();
  const permissions = await getUserPermissions(db, actor.id);
  if (!hasPermission(permissions, 'meetings.content.read.own')) {
    try {
      await db.insert(schema.auditLogs).values({
        actorId: actor.id,
        action: 'meeting.content.read_denied',
        targetType: 'meeting',
        targetId: params.data.id,
        data: { reasonCode: 'missing_permission' },
      });
    } catch {
      return NextResponse.json({ error: 'request_failed' }, { status: 500 });
    }
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  const [meeting] = await db
    .select({
      id: schema.meetings.id,
      ownerId: schema.meetings.ownerId,
      status: schema.meetings.status,
      endedAt: schema.meetings.endedAt,
    })
    .from(schema.meetings)
    .where(eq(schema.meetings.id, params.data.id))
    .limit(1);
  if (!meeting) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  if (meeting.ownerId !== actor.id) {
    try {
      await db.insert(schema.auditLogs).values({
        actorId: actor.id,
        action: 'meeting.content.read_denied',
        targetType: 'meeting',
        targetId: meeting.id,
        data: { reasonCode: 'cross_owner' },
      });
    } catch {
      return NextResponse.json({ error: 'request_failed' }, { status: 500 });
    }
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }

  const entitlements = await resolveEffectiveUserEntitlements(db, actor.id);
  if (!entitlements) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  if (!canReadRetainedContent(entitlements, meeting)) {
    await db.insert(schema.auditLogs).values({
      actorId: actor.id,
      action: 'meeting.content.read_denied',
      targetType: 'meeting',
      targetId: meeting.id,
      data: { reasonCode: 'retention' },
    });
    return NextResponse.json({ error: 'retention_expired' }, { status: 403 });
  }

  const [segmentRows, translationRows, [summary]] = await Promise.all([
    db
      .select({
        id: schema.segments.id,
        seq: schema.segments.seq,
        speakerIdx: schema.segments.speakerIdx,
        startMs: schema.segments.startMs,
        endMs: schema.segments.endMs,
        text: schema.segments.text,
        lang: schema.segments.lang,
      })
      .from(schema.segments)
      .where(eq(schema.segments.meetingId, meeting.id))
      .orderBy(asc(schema.segments.seq)),
    db
      .select({
        segmentId: schema.segmentTranslations.segmentId,
        lang: schema.segmentTranslations.lang,
        text: schema.segmentTranslations.text,
      })
      .from(schema.segmentTranslations)
      .where(eq(schema.segmentTranslations.meetingId, meeting.id)),
    db
      .select({
        liveText: schema.summaries.liveText,
        liveLang: schema.summaries.liveLang,
        minutes: schema.summaries.minutes,
      })
      .from(schema.summaries)
      .where(eq(schema.summaries.meetingId, meeting.id))
      .limit(1),
  ]);

  const minutes = summary?.minutes == null ? null : MinutesUpdateEvent.shape.minutes.safeParse(summary.minutes);
  if (minutes && !minutes.success) return NextResponse.json({ error: 'invalid_content' }, { status: 500 });

  try {
    await db.insert(schema.auditLogs).values({
      actorId: actor.id,
      action: 'meeting.content.read',
      targetType: 'meeting',
      targetId: meeting.id,
      data: { reasonCode: 'owner_read' },
    });
  } catch {
    return NextResponse.json({ error: 'request_failed' }, { status: 500 });
  }

  return NextResponse.json(
    {
      segments: segmentRows,
      translations: translationRows,
      summary: summary ? { ...summary, minutes: minutes?.data ?? null } : null,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
