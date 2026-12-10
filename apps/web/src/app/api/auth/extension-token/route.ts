import { NextResponse } from 'next/server';
import { getCurrentUser, getServerDb } from '@/lib/auth/server';
import { issueExtensionAccessToken } from '@/lib/auth/extension-token';

export async function POST() {
  const actor = await getCurrentUser();
  if (!actor) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const issued = await issueExtensionAccessToken(getServerDb(), actor.id);
  if (!issued) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const { token, expiresAt } = issued;
  return NextResponse.json({ token, expiresAt: expiresAt.toISOString() }, { headers: { 'Cache-Control': 'no-store' } });
}
