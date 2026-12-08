import { eq, schema } from '@lst/db';
import { hasFeature } from '@lst/entitlements';
import { MeetingIdParamsSchema } from '@lst/protocol';
import { notFound, redirect } from 'next/navigation';
import { resolveEffectiveUserEntitlements } from '@/lib/auth/entitlements';
import { getCurrentUser, getServerDb } from '@/lib/auth/server';
import { MeetingDetail } from './meeting-detail';

export const metadata = { title: 'Chi tiết cuộc họp', robots: { index: false, follow: false } };

export default async function MeetingDetailPage({ params }: { params: Promise<{ id: string }> }) {
  if (process.env.APP_MEETINGS_V1_ENABLED === 'false') notFound();
  const parsed = MeetingIdParamsSchema.safeParse(await params);
  if (!parsed.success) notFound();
  const user = await getCurrentUser();
  if (!user) redirect('/login?returnTo=%2Fapp%2Fmeetings');

  const db = getServerDb();
  const [[account], entitlements] = await Promise.all([
    db.select({ timezone: schema.users.timezone }).from(schema.users).where(eq(schema.users.id, user.id)).limit(1),
    resolveEffectiveUserEntitlements(db, user.id),
  ]);
  if (!account || !entitlements) throw new Error('Could not resolve meeting account settings.');

  return (
    <main>
      <MeetingDetail
        id={parsed.data.id}
        actorId={user.id}
        timezone={account.timezone}
        canShare={hasFeature(entitlements, 'share.pin_link') && hasFeature(entitlements, 'publish.live')}
      />
    </main>
  );
}
