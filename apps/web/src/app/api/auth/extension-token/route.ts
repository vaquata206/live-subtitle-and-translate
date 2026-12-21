import { NextResponse } from 'next/server';
import { getServerDb } from '@/lib/auth/server';
import { withWebAuth } from '@/lib/auth/api-middleware';
import { issueExtensionAccessToken } from '@/lib/auth/extension-token';

export const POST = withWebAuth(async (_request: Request, actor) => {
  const issued = await issueExtensionAccessToken(getServerDb(), actor.id);
  if (!issued) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const { token, expiresAt } = issued;
  return NextResponse.json({ token, expiresAt: expiresAt.toISOString() }, { headers: { 'Cache-Control': 'no-store' } });
});
