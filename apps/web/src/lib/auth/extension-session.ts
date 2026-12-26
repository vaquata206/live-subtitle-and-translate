import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, isNull, schema, type Database } from '@lst/db';

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export async function createExtensionSession(db: Database, userId: string) {
  const token = randomBytes(32).toString('base64url');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await db.transaction(async (tx) => {
    const [user] = await tx
      .select({ accountStatus: schema.users.accountStatus })
      .from(schema.users)
      .where(eq(schema.users.id, userId))
      .for('update')
      .limit(1);
    if (!user || user.accountStatus !== 'active') throw new Error('Account is unavailable.');

    const [device] = await tx
      .insert(schema.deviceTokens)
      .values({
        userId,
        deviceName: 'Chrome extension',
        refreshHash: tokenHash,
      })
      .returning({ id: schema.deviceTokens.id });
    if (!device) throw new Error('Could not create extension session');
    await tx.insert(schema.deviceRefreshTokens).values({ deviceTokenId: device.id, tokenHash, expiresAt });
  });
  return { token, expiresAt };
}

export async function getExtensionSession(db: Database, token: string) {
  const hash = createHash('sha256').update(token).digest('hex');
  const [session] = await db
    .select({
      deviceId: schema.deviceTokens.id,
      userId: schema.users.id,
      email: schema.users.email,
      name: schema.users.name,
      expiresAt: schema.deviceRefreshTokens.expiresAt,
    })
    .from(schema.deviceRefreshTokens)
    .innerJoin(schema.deviceTokens, eq(schema.deviceRefreshTokens.deviceTokenId, schema.deviceTokens.id))
    .innerJoin(schema.users, eq(schema.deviceTokens.userId, schema.users.id))
    .where(
      and(
        eq(schema.deviceRefreshTokens.tokenHash, hash),
        gt(schema.deviceRefreshTokens.expiresAt, new Date()),
        isNull(schema.deviceRefreshTokens.consumedAt),
        isNull(schema.deviceRefreshTokens.revokedAt),
        isNull(schema.deviceTokens.revokedAt),
        eq(schema.users.accountStatus, 'active'),
      ),
    )
    .limit(1);
  return session ?? null;
}

export async function revokeExtensionSession(db: Database, token: string) {
  const hash = createHash('sha256').update(token).digest('hex');
  await db
    .update(schema.deviceRefreshTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(schema.deviceRefreshTokens.tokenHash, hash), isNull(schema.deviceRefreshTokens.revokedAt)));
}
