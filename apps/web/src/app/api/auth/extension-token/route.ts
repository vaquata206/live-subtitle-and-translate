import { createHash, randomBytes } from 'node:crypto';
import { schema } from '@lst/db';
import { requireFeature } from '@lst/entitlements';
import { NextResponse } from 'next/server';
import { getCurrentUser, getServerDb } from '@/lib/auth/server';
import { resolveUserEntitlements } from '@/lib/auth/entitlements';

const TOKEN_TTL_MS = 60 * 60 * 1000;

export async function POST() {
  const actor = await getCurrentUser();
  if (!actor) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const db = getServerDb();
  const entitlements = await resolveUserEntitlements(db, actor.id);
  if (!entitlements) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  try {
    requireFeature(entitlements, 'publish.live');
  } catch {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }

  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + TOKEN_TTL_MS);
  await db.insert(schema.extensionAccessTokens).values({
    userId: actor.id,
    tokenHash: createHash('sha256').update(token).digest('hex'),
    expiresAt,
  });
  return NextResponse.json({ token, expiresAt: expiresAt.toISOString() }, { headers: { 'Cache-Control': 'no-store' } });
}
