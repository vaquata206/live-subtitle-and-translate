import type { Metadata } from 'next';
import { eq, schema } from '@lst/db';
import { redirect } from 'next/navigation';
import { getCurrentUser, getServerDb } from '@/lib/auth/server';
import { MeetingsList } from './_components/meetings-list';

export const metadata: Metadata = {
  title: 'Cuộc họp',
  robots: { index: false, follow: false },
};

export default async function MeetingsPage() {
  const user = await getCurrentUser();
  if (!user) redirect('/login?returnTo=%2Fapp%2Fmeetings');

  const [account] = await getServerDb()
    .select({ timezone: schema.users.timezone })
    .from(schema.users)
    .where(eq(schema.users.id, user.id))
    .limit(1);
  if (!account) throw new Error('Could not resolve meetings account timezone.');

  return (
    <main>
      <MeetingsList timezone={account.timezone} />
    </main>
  );
}
