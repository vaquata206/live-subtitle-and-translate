import { createHash, randomBytes } from 'node:crypto';
import { and, count, eq, schema } from '@lst/db';
import { EntitlementError, requireFeature, requireQuota } from '@lst/entitlements';
import { ExtensionShareRequestSchema } from '@lst/protocol/auth';
import { NextResponse, type NextRequest } from 'next/server';
import { getServerDb } from '@/lib/auth/server';
import { getExtensionSession } from '@/lib/auth/extension-session';
import { resolveEffectiveUserEntitlements } from '@/lib/auth/entitlements';
import { hashSharePin, verifySharePin } from '@/lib/shares/pin';

export async function POST(request: NextRequest) {
  const match = /^Bearer ([A-Za-z0-9_-]{32,256})$/.exec(request.headers.get('authorization') ?? '');
  if (!match) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const db = getServerDb();
  const actor = await getExtensionSession(db, match[1]);
  if (!actor) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const body = ExtensionShareRequestSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });
  const entitlements = await resolveEffectiveUserEntitlements(db, actor.userId);
  if (!entitlements) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  try {
    requireFeature(entitlements, 'publish.live');
    requireFeature(entitlements, 'share.pin_link');
  } catch (error) {
    if (!(error instanceof EntitlementError)) throw error;
    return NextResponse.json({ error: 'forbidden', feature: error.feature }, { status: 403 });
  }
  const pinHash = await hashSharePin(body.data.pin);
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
  try {
    const result = await db.transaction(async (tx) => {
      await tx
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.id, actor.userId))
        .for('update')
        .limit(1);
      let [meeting] = await tx
        .select({
          id: schema.meetings.id,
          status: schema.meetings.status,
        })
        .from(schema.meetings)
        .where(
          and(
            eq(schema.meetings.ownerId, actor.userId),
            eq(schema.meetings.clientMeetingId, body.data.clientMeetingId),
          ),
        )
        .limit(1);
      if (meeting && meeting.status !== 'live') throw new Error('meeting_ended');
      if (!meeting) {
        const [active] = await tx
          .select({ value: count() })
          .from(schema.meetings)
          .where(and(eq(schema.meetings.ownerId, actor.userId), eq(schema.meetings.status, 'live')));
        entitlements.usage['meetings.live_concurrent'] = active?.value ?? 0;
        requireQuota(entitlements, 'meetings.live_concurrent', 1);
        [meeting] = await tx
          .insert(schema.meetings)
          .values({
            ownerId: actor.userId,
            clientMeetingId: body.data.clientMeetingId,
            title: body.data.title,
            sourceLanguage: body.data.sourceLanguage,
            startedAt: new Date(body.data.startedAt),
          })
          .returning({ id: schema.meetings.id, status: schema.meetings.status });
      }
      if (!meeting) throw new Error('meeting_creation_failed');
      let [share] = await tx
        .select({
          slug: schema.meetingShares.slug,
          pinHash: schema.meetingShares.pinHash,
          enabled: schema.meetingShares.enabled,
        })
        .from(schema.meetingShares)
        .where(eq(schema.meetingShares.meetingId, meeting.id))
        .limit(1);
      if (share) {
        if (!share.enabled || !share.pinHash || !(await verifySharePin(body.data.pin, share.pinHash))) {
          throw new Error('share_conflict');
        }
      } else {
        [share] = await tx
          .insert(schema.meetingShares)
          .values({
            meetingId: meeting.id,
            slug: randomBytes(18).toString('base64url'),
            pinHash,
            enabled: true,
            allowTranscriptAfter: false,
          })
          .returning({
            slug: schema.meetingShares.slug,
            pinHash: schema.meetingShares.pinHash,
            enabled: schema.meetingShares.enabled,
          });
      }
      if (!share) throw new Error('share_creation_failed');
      await tx.insert(schema.extensionAccessTokens).values({
        userId: actor.userId,
        tokenHash: createHash('sha256').update(token).digest('hex'),
        expiresAt,
      });
      return { meetingId: meeting.id, slug: share.slug, token, expiresAt: expiresAt.toISOString() };
    });
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof EntitlementError) {
      return NextResponse.json({ error: 'forbidden', feature: error.feature }, { status: 403 });
    }
    if (error instanceof Error && ['meeting_ended', 'share_conflict'].includes(error.message)) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}
