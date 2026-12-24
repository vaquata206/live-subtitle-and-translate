import { eq, schema } from '@lst/db';
import { EntitlementError, requireFeature } from '@lst/entitlements';
import { MeetingShareSlugParamsSchema } from '@lst/protocol/auth';
import { NextResponse } from 'next/server';
import { resolveEffectiveUserEntitlements } from '@/lib/auth/entitlements';
import { getServerDb } from '@/lib/auth/server';

/** Discloses only an authorized share's terminal state; no meeting content or viewer grant is returned. */
export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const parsed = MeetingShareSlugParamsSchema.safeParse(await params);
  if (!parsed.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });

  const db = getServerDb();
  const [share] = await db
    .select({
      ownerId: schema.meetings.ownerId,
      meetingStatus: schema.meetings.status,
      enabled: schema.meetingShares.enabled,
      pinHash: schema.meetingShares.pinHash,
      expiresAt: schema.meetingShares.expiresAt,
    })
    .from(schema.meetingShares)
    .innerJoin(schema.meetings, eq(schema.meetingShares.meetingId, schema.meetings.id))
    .where(eq(schema.meetingShares.slug, parsed.data.slug))
    .limit(1);
  const headers = { 'Cache-Control': 'no-store' };
  if (
    !share ||
    !share.enabled ||
    !share.pinHash ||
    (share.expiresAt && share.expiresAt <= new Date()) ||
    share.meetingStatus !== 'ended'
  ) {
    return new NextResponse(null, { status: 204, headers });
  }

  const entitlements = await resolveEffectiveUserEntitlements(db, share.ownerId);
  if (!entitlements) return new NextResponse(null, { status: 204, headers });
  try {
    requireFeature(entitlements, 'share.pin_link');
    requireFeature(entitlements, 'publish.live');
  } catch (error) {
    if (!(error instanceof EntitlementError)) throw error;
    return new NextResponse(null, { status: 204, headers });
  }
  return new NextResponse(null, { status: 410, headers });
}
