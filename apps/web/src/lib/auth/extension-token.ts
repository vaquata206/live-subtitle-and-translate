import { createHash, randomBytes } from 'node:crypto';
import { schema, type Database } from '@lst/db';
import { EntitlementError, requireFeature } from '@lst/entitlements';
import { resolveUserEntitlements } from './entitlements';

const TOKEN_TTL_MS = 60 * 60 * 1000;

export async function issueExtensionAccessToken(db: Database, userId: string) {
  const entitlements = await resolveUserEntitlements(db, userId);
  if (!entitlements) return null;

  try {
    requireFeature(entitlements, 'publish.live');
  } catch (error) {
    if (error instanceof EntitlementError) return null;
    throw error;
  }

  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + TOKEN_TTL_MS);
  await db.insert(schema.extensionAccessTokens).values({
    userId,
    tokenHash: createHash('sha256').update(token).digest('hex'),
    expiresAt,
  });
  return { token, expiresAt };
}
