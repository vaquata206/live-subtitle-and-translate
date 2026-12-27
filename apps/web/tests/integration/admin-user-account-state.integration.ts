import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { and, createDb, eq, schema, type Database } from '@lst/db';
import {
  createTemporaryDatabase,
  migrateTemporaryDatabase,
} from '../../../../packages/db/tests/helpers/temporary-database';

/**
 * Purpose: hold the temporary PostgreSQL connection and current synthetic operator ID for route mocks.
 * Inputs: none.
 * Output: mutable integration-test state.
 * Errors: none.
 * Side effects: allocates in-memory test state only.
 * Constraints: reset the database reference after the temporary database is closed.
 */
const state = vi.hoisted(() => ({ db: undefined as Database | undefined, actorId: '' }));

/**
 * Purpose: make web authentication resolve to the synthetic operator selected by each test.
 * Inputs: none.
 * Output: a minimal authenticated user object from the current fixture state.
 * Errors: none expected.
 * Side effects: registers a Vitest module mock.
 * Constraints: tests must create the operator before sending a request.
 */
vi.mock('../../src/lib/auth/server', () => ({
  /**
   * Purpose: return the synthetic authenticated operator selected by the current test.
   * Inputs: none.
   * Output: a minimal CurrentUser-compatible object.
   * Errors: none expected.
   * Side effects: reads shared in-memory test state only.
   * Constraints: tests must set actorId before invoking an API route.
   */
  getCurrentUser: () => ({
    id: state.actorId,
    email: 'operator@example.test',
    name: 'Synthetic operator',
    image: null,
    role: 'user',
  }),
}));
/**
 * Purpose: authorize test requests with the exact database and management permissions under test.
 * Inputs: authenticated actor supplied by the web middleware.
 * Output: admin API context containing the temporary DB and synthetic permissions.
 * Errors: throws if setup failed to initialize the PostgreSQL database.
 * Side effects: registers a Vitest module mock.
 * Constraints: the test database is local/isolated and contains synthetic records only.
 */
vi.mock('../../src/lib/auth/admin-api', () => ({
  /**
   * Purpose: provide a test permission context bound to the isolated database.
   * Inputs: the actor resolved by the mocked web-auth middleware.
   * Output: actor, database, and the synthetic permission set used by route handlers.
   * Errors: throws if the test database has not been initialized.
   * Side effects: reads shared in-memory test state only.
   * Constraints: permission enforcement paths are separately exercised by unit tests.
   */
  requireAdminApiPermission: async (actor: { id: string }) => {
    if (!state.db) throw new Error('Integration database is not initialized.');
    return {
      actor,
      db: state.db,
      permissions: new Set(['user.manage', 'users.assign_role', 'users.read', 'roles.manage']),
    };
  },
}));

import { PATCH as changeAccountState } from '../../src/app/api/admin/users/[id]/route';
import { PATCH as assignRole } from '../../src/app/api/admin/users/[id]/role/route';

/**
 * Purpose: exercise account-state and role mutations against real PostgreSQL transactions.
 * Inputs: Vitest hooks and test callbacks.
 * Output: registers database-backed API tests.
 * Errors: PostgreSQL/setup or assertion failures fail the suite.
 * Side effects: creates a temporary migrated database and synthetic user/session/audit records.
 * Constraints: requires DB_TEST_ADMIN_URL pointing to an allowed local PostgreSQL test database.
 */
describe('admin account state API (PostgreSQL)', () => {
  let temporary: Awaited<ReturnType<typeof createTemporaryDatabase>> | undefined;
  let roles!: { admin: string; user: string };
  const createdAccountIds = new Set<string>();

  /**
   * Purpose: provision and migrate the isolated PostgreSQL database and resolve built-in roles.
   * Inputs: none.
   * Output: resolves after the database and role IDs are ready.
   * Errors: propagates database provisioning, migration, or missing-role errors.
   * Side effects: creates a temporary database and stores its connection in shared test state.
   * Constraints: the database helper restricts the target to an allowed test database.
   */
  beforeAll(async () => {
    temporary = await createTemporaryDatabase();
    await migrateTemporaryDatabase(temporary.url);
    state.db = createDb(temporary.url);

    const roleRows = await state.db.select({ id: schema.roles.id, key: schema.roles.key }).from(schema.roles);
    const adminRole = roleRows.find((role) => role.key === 'admin');
    const userRole = roleRows.find((role) => role.key === 'user');
    if (!adminRole || !userRole) throw new Error('System roles are not seeded in the test database.');
    roles = { admin: adminRole.id, user: userRole.id };
  });

  /**
   * Purpose: close the test connection and release the temporary PostgreSQL database.
   * Inputs: none.
   * Output: resolves after cleanup has completed.
   * Errors: cleanup failures propagate after attempting both connection close and database cleanup.
   * Side effects: closes the DB client, clears shared state, and removes/releases the temporary database.
   * Constraints: cleanup runs even if closing the client fails.
   */
  afterAll(async () => {
    try {
      await state.db?.$client.end({ timeout: 5 });
    } finally {
      state.db = undefined;
      await temporary?.cleanup();
    }
  });
  /**
   * Purpose: restore flags and isolate final-admin scenarios between integration cases.
   * Inputs: none.
   * Output: none.
   * Errors: database cleanup failures fail the test.
   * Side effects: removes test overrides and marks this case's synthetic accounts deleted.
   * Constraints: preserves fixture rows while preventing active admin counts from leaking across cases.
   */
  afterEach(async () => {
    vi.unstubAllEnvs();
    for (const id of createdAccountIds) {
      await state.db!.update(schema.users).set({ accountStatus: 'deleted' }).where(eq(schema.users.id, id));
    }
    createdAccountIds.clear();
    state.actorId = '';
  });

  /**
   * Purpose: insert one synthetic user with a selected persisted role and account state.
   * Inputs: role ID, optional legacy role key, and optional active/locked/deleted state.
   * Output: the generated user ID.
   * Errors: database insertion errors propagate to the test.
   * Side effects: inserts one user row into the temporary database.
   * Constraints: caller must supply a role ID present in the temporary database.
   */
  async function createAccount(roleId: string, role: 'user' | 'admin' = 'user', accountStatus = 'active') {
    const id = randomUUID();
    await state.db!.insert(schema.users).values({
      id,
      email: `${id}@example.test`,
      name: 'Synthetic account',
      role,
      roleId,
      accountStatus: accountStatus as 'active' | 'locked' | 'deleted',
    });
    createdAccountIds.add(id);
    return id;
  }

  /**
   * Purpose: create a synthetic non-admin operator accepted by the mocked permission guard.
   * Inputs: none.
   * Output: the generated operator user ID.
   * Errors: role/user insertion errors propagate to the test.
   * Side effects: inserts a custom role and user, then updates shared actor state.
   * Constraints: the role has no DB grants because route permissions are explicitly mocked.
   */
  async function addOperator() {
    const roleId = randomUUID();
    await state.db!.insert(schema.roles).values({ id: roleId, key: `operator_${roleId}`, name: 'Synthetic operator' });
    const actorId = await createAccount(roleId);
    state.actorId = actorId;
    return actorId;
  }

  /**
   * Purpose: invoke the account-state PATCH route with a target and action.
   * Inputs: target user ID and lock/unlock/soft_delete action string.
   * Output: the route's HTTP Response.
   * Errors: request/route/DB errors propagate to the test.
   * Side effects: may mutate the temporary database through the actual route transaction.
   * Constraints: caller must first set up an authenticated synthetic operator.
   */
  async function accountRequest(id: string, action: string) {
    return changeAccountState(
      new Request(`http://localhost/api/admin/users/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      }),
      { params: Promise.resolve({ id }) },
    );
  }

  /**
   * Purpose: verify transition idempotency, session revocation, audit safety, and soft-delete retention.
   * Inputs: none; creates synthetic user, meeting, and session rows.
   * Output: resolves after every expected status, audit, and retained-data assertion passes.
   * Errors: assertion or PostgreSQL errors fail the test and propagate.
   * Side effects: inserts test data and exercises lock, unlock, soft-delete, and denied transitions.
   * Constraints: runs with legacy role reads; all fixture values are synthetic.
   */
  it('locks, revokes sessions, keeps unlock from restoring them, and rejects deleted-account transitions', async () => {
    vi.stubEnv('AUTH_ROLE_ID_READ_ENABLED', 'false');
    const operatorId = await addOperator();
    const targetId = await createAccount(roles.user);
    const meetingId = randomUUID();
    const deviceId = randomUUID();
    const webSessionId = randomUUID();
    const refreshId = randomUUID();
    await state.db!.insert(schema.webSessions).values({
      id: webSessionId,
      userId: targetId,
      tokenHash: randomUUID().replaceAll('-', '').padEnd(64, 'a'),
      expiresAt: new Date(Date.now() + 60_000),
    });
    await state.db!.insert(schema.meetings).values({
      id: meetingId,
      ownerId: targetId,
      title: 'Synthetic retained meeting',
      startedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    await state.db!.insert(schema.deviceTokens).values({
      id: deviceId,
      userId: targetId,
      deviceName: 'Synthetic device',
      refreshHash: randomUUID().replaceAll('-', '').padEnd(64, 'b'),
    });
    await state.db!.insert(schema.deviceRefreshTokens).values({
      id: refreshId,
      deviceTokenId: deviceId,
      tokenHash: randomUUID().replaceAll('-', '').padEnd(64, 'c'),
      expiresAt: new Date(Date.now() + 60_000),
    });

    const locked = await accountRequest(targetId, 'lock');
    expect(locked.status).toBe(200);
    expect(await locked.json()).toEqual({ ok: true, changed: true });

    const [lockedAccount] = await state
      .db!.select({ accountStatus: schema.users.accountStatus })
      .from(schema.users)
      .where(eq(schema.users.id, targetId));
    const [webSession] = await state
      .db!.select({ revokedAt: schema.webSessions.revokedAt })
      .from(schema.webSessions)
      .where(eq(schema.webSessions.id, webSessionId));
    const [device] = await state
      .db!.select({ revokedAt: schema.deviceTokens.revokedAt })
      .from(schema.deviceTokens)
      .where(eq(schema.deviceTokens.id, deviceId));
    const [refresh] = await state
      .db!.select({ revokedAt: schema.deviceRefreshTokens.revokedAt })
      .from(schema.deviceRefreshTokens)
      .where(eq(schema.deviceRefreshTokens.id, refreshId));
    expect(lockedAccount.accountStatus).toBe('locked');
    expect(webSession.revokedAt).toBeInstanceOf(Date);
    expect(device.revokedAt).toBeInstanceOf(Date);
    expect(refresh.revokedAt).toBeInstanceOf(Date);
    const [lockAudit] = await state
      .db!.select({
        actorId: schema.auditLogs.actorId,
        action: schema.auditLogs.action,
        targetId: schema.auditLogs.targetId,
        data: schema.auditLogs.data,
      })
      .from(schema.auditLogs)
      .where(and(eq(schema.auditLogs.actorId, operatorId), eq(schema.auditLogs.targetId, targetId)));
    expect(lockAudit).toEqual({
      actorId: operatorId,
      action: 'user.account_locked',
      targetId,
      data: { previousStatus: 'active', status: 'locked' },
    });

    const auditBeforeNoOp = await state
      .db!.select({ action: schema.auditLogs.action })
      .from(schema.auditLogs)
      .where(eq(schema.auditLogs.targetId, targetId));
    const repeatedLock = await accountRequest(targetId, 'lock');
    expect(await repeatedLock.json()).toEqual({ ok: true, changed: false });
    const auditAfterNoOp = await state
      .db!.select({ action: schema.auditLogs.action })
      .from(schema.auditLogs)
      .where(eq(schema.auditLogs.targetId, targetId));
    expect(auditAfterNoOp).toEqual(auditBeforeNoOp);

    const unlocked = await accountRequest(targetId, 'unlock');
    expect(await unlocked.json()).toEqual({ ok: true, changed: true });
    const [stillRevoked] = await state
      .db!.select({ revokedAt: schema.webSessions.revokedAt })
      .from(schema.webSessions)
      .where(eq(schema.webSessions.id, webSessionId));
    expect(stillRevoked.revokedAt).toBeInstanceOf(Date);

    const deleted = await accountRequest(targetId, 'soft_delete');
    expect(await deleted.json()).toEqual({ ok: true, changed: true });
    const deletedAgain = await accountRequest(targetId, 'unlock');
    expect(deletedAgain.status).toBe(409);
    expect(await deletedAgain.json()).toEqual({ error: 'account_deleted' });
    const roleChangeAfterDelete = await assignRole(
      new Request(`http://localhost/api/admin/users/${targetId}/role`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roleId: roles.user }),
      }),
      { params: Promise.resolve({ id: targetId }) },
    );
    expect(roleChangeAfterDelete.status).toBe(409);
    expect(await roleChangeAfterDelete.json()).toEqual({ error: 'account_deleted' });
    const [retainedAccount] = await state
      .db!.select({ id: schema.users.id, accountStatus: schema.users.accountStatus })
      .from(schema.users)
      .where(eq(schema.users.id, targetId));
    expect(retainedAccount).toEqual({ id: targetId, accountStatus: 'deleted' });
    const [retainedMeeting] = await state
      .db!.select({ id: schema.meetings.id, title: schema.meetings.title })
      .from(schema.meetings)
      .where(eq(schema.meetings.id, meetingId));
    expect(retainedMeeting).toEqual({ id: meetingId, title: 'Synthetic retained meeting' });
  });

  /**
   * Purpose: verify that locking the sole active system admin is denied in both role-read modes.
   * Inputs: parameterized role-ID-read flag.
   * Output: resolves after checking the 409 response and absence of partial status/audit changes.
   * Errors: assertion or PostgreSQL errors fail the case.
   * Side effects: creates an operator and one admin in the temporary database.
   * Constraints: AUTH_ROLE_ID_READ_ENABLED must match the parameter for the entire request.
   */
  it.each([false, true])(
    'rejects locking the final active system admin without partial audit or session changes (role_id reads: %s)',
    async (roleIdReadsEnabled) => {
      vi.stubEnv('AUTH_ROLE_ID_READ_ENABLED', String(roleIdReadsEnabled));
      await addOperator();
      const adminId = await createAccount(roles.admin, 'admin');
      const response = await accountRequest(adminId, 'lock');

      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: 'last_admin_required' });
      const [admin] = await state
        .db!.select({ accountStatus: schema.users.accountStatus })
        .from(schema.users)
        .where(eq(schema.users.id, adminId));
      const audits = await state
        .db!.select({ id: schema.auditLogs.id })
        .from(schema.auditLogs)
        .where(eq(schema.auditLogs.targetId, adminId));
      expect(admin.accountStatus).toBe('active');
      expect(audits).toHaveLength(0);
    },
  );

  /**
   * Purpose: verify a missing target returns not_found without writing audit data.
   * Inputs: none; generates a UUID that is not inserted into the database.
   * Output: resolves after checking HTTP 404 and the absence of matching audit rows.
   * Errors: assertion or PostgreSQL errors fail the test.
   * Side effects: creates only the synthetic operator; invokes one denied mutation.
   * Constraints: uses legacy role reads and a fresh random target ID.
   */
  it('returns not_found for a missing account without creating an audit entry', async () => {
    vi.stubEnv('AUTH_ROLE_ID_READ_ENABLED', 'false');
    await addOperator();
    const missingId = randomUUID();

    const response = await accountRequest(missingId, 'lock');

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'not_found' });
    const audits = await state
      .db!.select({ id: schema.auditLogs.id })
      .from(schema.auditLogs)
      .where(eq(schema.auditLogs.targetId, missingId));
    expect(audits).toHaveLength(0);
  });

  /**
   * Purpose: prove lock and role demotion serialize without removing the last active system admin.
   * Inputs: parameterized role-ID-read flag.
   * Output: resolves after asserting one operation succeeds, the other is denied, and one admin remains.
   * Errors: assertion or PostgreSQL errors fail the case.
   * Side effects: concurrently locks one admin and demotes another in the temporary database.
   * Constraints: both requests use one synthetic authorized operator and the same configured role source.
   */
  it.each([false, true])('serializes lock and role demotion with role_id reads %s', async (roleIdReadsEnabled) => {
    vi.stubEnv('AUTH_ROLE_ID_READ_ENABLED', String(roleIdReadsEnabled));
    const operatorId = await addOperator();
    const adminOneId = await createAccount(roles.admin, 'admin');
    const adminTwoId = await createAccount(roles.admin, 'admin');
    const customRoleId = randomUUID();
    await state.db!.insert(schema.roles).values({
      id: customRoleId,
      key: `demoted_${customRoleId}`,
      name: 'Synthetic non-admin',
    });

    const lockRequest = accountRequest(adminOneId, 'lock');
    const demotionRequest = assignRole(
      new Request(`http://localhost/api/admin/users/${adminTwoId}/role`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roleId: customRoleId }),
      }),
      { params: Promise.resolve({ id: adminTwoId }) },
    );
    state.actorId = operatorId;

    const responses = await Promise.all([lockRequest, demotionRequest]);
    // Compare status codes only; either serialized mutation may win, but the other must preserve one active admin.
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);

    const activeAdmins = await state
      .db!.select({ id: schema.users.id })
      .from(schema.users)
      .where(and(eq(schema.users.role, 'admin'), eq(schema.users.accountStatus, 'active')));
    expect(activeAdmins).toHaveLength(1);
  });
});
