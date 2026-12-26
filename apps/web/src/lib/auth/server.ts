import { createHash, randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { and, createDb, eq, gt, isNull, schema, type Database } from '@lst/db';
import { createGoogleUserValues } from './google-registration';

const { accounts, plans, roles, subscriptions, users, webSessions } = schema;
export const SESSION_COOKIE = 'lst_web_session';
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;

const dbGlobal = globalThis as typeof globalThis & { lstWebAuthDb?: Database };

function getDb() {
  dbGlobal.lstWebAuthDb ??= createDb(undefined, { max: 5 });
  return dbGlobal.lstWebAuthDb;
}

export function getServerDb() {
  return getDb();
}

function hashSession(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export type CurrentUser = Pick<typeof users.$inferSelect, 'id' | 'email' | 'name' | 'image' | 'role'>;

export async function getCurrentUser(): Promise<CurrentUser | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token || token.length > 128) return null;

  const [session] = await getDb()
    .select({ id: users.id, email: users.email, name: users.name, image: users.image, role: users.role })
    .from(webSessions)
    .innerJoin(users, eq(webSessions.userId, users.id))
    .where(
      and(
        eq(webSessions.tokenHash, hashSession(token)),
        gt(webSessions.expiresAt, new Date()),
        isNull(webSessions.revokedAt),
        eq(users.accountStatus, 'active'),
      ),
    )
    .limit(1);

  return session ?? null;
}

export async function createWebSession(userId: string) {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000);
  await getDb().transaction(async (tx) => {
    const [user] = await tx
      .select({ accountStatus: users.accountStatus })
      .from(users)
      .where(eq(users.id, userId))
      .for('update')
      .limit(1);
    if (!user || user.accountStatus !== 'active') throw new AccountUnavailableError();

    await tx.insert(webSessions).values({
      userId,
      tokenHash: hashSession(token),
      expiresAt,
      lastUsedAt: new Date(),
    });
  });
  return { token, expiresAt };
}

export async function revokeWebSession(token: string) {
  await getDb()
    .update(webSessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(webSessions.tokenHash, hashSession(token)), isNull(webSessions.revokedAt)));
}

export class AccountLinkRequiredError extends Error {
  constructor() {
    super('Account needs an explicit sign-in link.');
    this.name = 'AccountLinkRequiredError';
  }
}

export class AccountUnavailableError extends Error {
  constructor() {
    super('Account is unavailable.');
    this.name = 'AccountUnavailableError';
  }
}

export async function findOrCreateGoogleUser(profile: {
  sub: string;
  email: string;
  name: string | null;
  picture: string | null;
}) {
  return getDb().transaction(async (tx) => {
    const lockActiveUser = async (userId: string) => {
      const [user] = await tx
        .select({ accountStatus: users.accountStatus })
        .from(users)
        .where(eq(users.id, userId))
        .for('update')
        .limit(1);
      if (!user || user.accountStatus !== 'active') throw new AccountUnavailableError();
    };

    const [defaultRole] = await tx.select({ id: roles.id }).from(roles).where(eq(roles.key, 'user')).limit(1);
    if (!defaultRole) throw new Error('Default user role is not seeded.');

    const [linkedAccount] = await tx
      .select({ userId: accounts.userId })
      .from(accounts)
      .where(and(eq(accounts.provider, 'google'), eq(accounts.providerAccountId, profile.sub)))
      .limit(1);
    if (linkedAccount) {
      await lockActiveUser(linkedAccount.userId);
      return linkedAccount.userId;
    }

    const [matchingUser] = await tx
      .select({ id: users.id, passwordHash: users.passwordHash, accountStatus: users.accountStatus })
      .from(users)
      .where(eq(users.email, profile.email))
      .for('update')
      .limit(1);

    if (matchingUser && matchingUser.accountStatus !== 'active') throw new AccountUnavailableError();
    if (matchingUser?.passwordHash) throw new AccountLinkRequiredError();

    let userId = matchingUser?.id;
    if (!userId) {
      const [inserted] = await tx
        .insert(users)
        .values(createGoogleUserValues(profile, new Date(), defaultRole.id))
        .onConflictDoNothing({ target: users.email })
        .returning({ id: users.id });

      if (inserted) {
        userId = inserted.id;
        const [free] = await tx
          .select({ id: plans.id })
          .from(plans)
          .where(and(eq(plans.code, 'free'), isNull(plans.archivedAt)))
          .limit(1);
        if (!free) throw new Error('Free plan is not available.');
        await tx.insert(subscriptions).values({ userId, planId: free.id, status: 'active', source: 'default' });
      } else {
        const [concurrentUser] = await tx
          .select({ id: users.id, accountStatus: users.accountStatus })
          .from(users)
          .where(eq(users.email, profile.email))
          .for('update')
          .limit(1);
        if (concurrentUser && concurrentUser.accountStatus !== 'active') throw new AccountUnavailableError();
        userId = concurrentUser?.id;
      }
    }

    if (!userId) throw new Error('Could not resolve Google user.');

    // Preserve existing custom assignments; backfill a missing role_id from the legacy enum.
    const [resolvedUser] = await tx
      .select({ role: users.role, roleId: users.roleId })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!resolvedUser) throw new Error('Could not load Google user.');
    const [legacyRole] = await tx.select({ id: roles.id }).from(roles).where(eq(roles.key, resolvedUser.role)).limit(1);
    if (!legacyRole) throw new Error('Legacy role mapping is missing.');
    await tx
      .update(users)
      .set({ roleId: legacyRole.id })
      .where(and(eq(users.id, userId), isNull(users.roleId)));

    const [insertedAccount] = await tx
      .insert(accounts)
      .values({ userId, type: 'oauth', provider: 'google', providerAccountId: profile.sub })
      .onConflictDoNothing()
      .returning({ userId: accounts.userId });

    if (insertedAccount) return insertedAccount.userId;

    const [concurrentAccount] = await tx
      .select({ userId: accounts.userId })
      .from(accounts)
      .where(and(eq(accounts.provider, 'google'), eq(accounts.providerAccountId, profile.sub)))
      .limit(1);

    if (!concurrentAccount) throw new Error('Could not resolve Google account.');
    await lockActiveUser(concurrentAccount.userId);
    return concurrentAccount.userId;
  });
}
