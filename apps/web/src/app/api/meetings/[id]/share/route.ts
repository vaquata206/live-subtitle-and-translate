import { randomBytes } from 'node:crypto';
import { and, eq, schema, sql } from '@lst/db';
import { EntitlementError, requireFeature } from '@lst/entitlements';
import { MeetingIdParamsSchema, MeetingShareUpdateSchema } from '@lst/protocol/auth';
import { NextResponse, type NextRequest } from 'next/server';
import { getCurrentUser, getServerDb } from '@/lib/auth/server';
import { resolveEffectiveUserEntitlements } from '@/lib/auth/entitlements';
import { hashSharePin } from '@/lib/shares/pin';

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const actor = await getCurrentUser();
  if (!actor) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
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

  const pinHash = await hashSharePin(body.data.pin);
  const [share] = await db
    .insert(schema.meetingShares)
    .values({
      meetingId: meeting.id,
      slug: randomBytes(18).toString('base64url'),
      pinHash,
      enabled: true,
      expiresAt: body.data.expiresAt ? new Date(body.data.expiresAt) : null,
      allowTranscriptAfter: body.data.allowTranscriptAfter,
      allowDownload: body.data.allowDownload,
    })
    .onConflictDoUpdate({
      target: schema.meetingShares.meetingId,
      set: {
        pinHash,
        enabled: true,
        expiresAt: body.data.expiresAt ? new Date(body.data.expiresAt) : null,
        allowTranscriptAfter: body.data.allowTranscriptAfter,
        allowDownload: body.data.allowDownload,
        version: sql`${schema.meetingShares.version} + 1`,
        updatedAt: new Date(),
      },
    })
    .returning({ slug: schema.meetingShares.slug });
  if (!share) return NextResponse.json({ error: 'request_failed' }, { status: 500 });
  return NextResponse.json({ slug: share.slug });
}
