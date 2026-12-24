import { notFound } from 'next/navigation';
import { MeetingShareSlugParamsSchema } from '@lst/protocol/auth';
import { SharedMeeting } from './_components/shared-meeting';

export const metadata = { robots: { index: false, follow: false } };

export default async function SharedMeetingPage({ params }: { params: Promise<{ slug: string }> }) {
  const parsed = MeetingShareSlugParamsSchema.safeParse(await params);
  if (!parsed.success) notFound();
  return <SharedMeeting slug={parsed.data.slug} />;
}
