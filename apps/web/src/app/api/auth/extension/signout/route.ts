import { ExtensionTokenRevokeSchema } from '@lst/protocol/auth';
import { NextResponse, type NextRequest } from 'next/server';
import { getServerDb } from '@/lib/auth/server';
import { revokeExtensionSession } from '@/lib/auth/extension-session';

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
  }
  const parsed = ExtensionTokenRevokeSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'invalid_request' }, { status: 400 });

  await revokeExtensionSession(getServerDb(), parsed.data.token);

  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
}
