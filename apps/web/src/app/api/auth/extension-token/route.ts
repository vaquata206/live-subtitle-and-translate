import { NextResponse } from 'next/server';
import { withWebAuth } from '@/lib/auth/api-middleware';

export const POST = withWebAuth(async () => {
  // Publisher-only tokens are retired; sign in inside the extension to obtain a device session.
  return NextResponse.json(
    { error: 'extension_sign_in_required' },
    { status: 410, headers: { 'Cache-Control': 'no-store' } },
  );
});
