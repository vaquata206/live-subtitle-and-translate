import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDb, eq, schema, type Database } from '@lst/db';
import { NextRequest } from 'next/server';
import {
  createTemporaryDatabase,
  migrateTemporaryDatabase,
} from '../../../../packages/db/tests/helpers/temporary-database';

const state = vi.hoisted(() => ({
  db: undefined as Database | undefined,
  actorId: '',
  webCookie: '',
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (name === 'lst_web_session' && state.webCookie ? { value: state.webCookie } : undefined),
  }),
}));

vi.mock('../../src/lib/auth/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/lib/auth/server')>();
  return {
    ...actual,
    getCurrentUser: async () => ({
      id: state.actorId,
      email: 'synthetic-operator@example.test',
      name: 'Synthetic operator',
      image: null,
      role: 'admin',
    }),
    getServerDb: () => {
      if (!state.db) throw new Error('Integration database is not initialized.');
      return state.db;
    },
  };
});

vi.mock('../../src/lib/auth/admin-api', () => ({
  requireAdminApiPermission: async (actor: { id: string }) => {
    if (!state.db) throw new Error('Integration database is not initialized.');
    return {
      actor,
      db: state.db,
      permissions: new Set(['user.manage', 'users.read', 'users.assign_role', 'roles.manage']),
    };
  },
}));

import { GET as getAdminUsers } from '../../src/app/api/admin/users/route';
import { GET as getExtensionAccount } from '../../src/app/api/auth/extension/account/route';
import { PATCH as changeAccountState } from '../../src/app/api/admin/users/[id]/route';
import { createExtensionSession } from '../../src/lib/auth/extension-session';
import { createWebSession } from '../../src/lib/auth/server';

describe('account authentication acceptance (guarded PostgreSQL)', () => {
  let temporary: Awaited<ReturnType<typeof createTemporaryDatabase>> | undefined;
  let previousDatabaseUrl: string | undefined;
  let db: Database;
  let adminRoleId: string;
  let userRoleId: string;

  beforeAll(async () => {
    temporary = await createTemporaryDatabase();
    await migrateTemporaryDatabase(temporary.url);
    previousDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = temporary.url;
    state.db = createDb(temporary.url);
    db = state.db;

    const roles = await db.select({ id: schema.roles.id, key: schema.roles.key }).from(schema.roles);
    const adminRole = roles.find((role) => role.key === 'admin');
    const userRole = roles.find((role) => role.key === 'user');
    if (!adminRole || !userRole) throw new Error('System roles are not seeded in the test database.');
    adminRoleId = adminRole.id;
    userRoleId = userRole.id;
  });

  afterAll(async () => {
    const dbGlobal = globalThis as typeof globalThis & { lstWebAuthDb?: Database };
    try {
      await state.db?.$client.end({ timeout: 5 });
      await dbGlobal.lstWebAuthDb?.$client.end({ timeout: 5 });
    } finally {
      state.db = undefined;
      state.actorId = '';
      state.webCookie = '';
      delete dbGlobal.lstWebAuthDb;
      if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previousDatabaseUrl;
      await temporary?.cleanup();
    }
  });

  async function createAccount(role: 'admin' | 'user') {
    const id = randomUUID();
    await db.insert(schema.users).values({
      id,
      email: `${id}@example.test`,
      name: 'Synthetic account',
      role,
      roleId: role === 'admin' ? adminRoleId : userRoleId,
    });
    return id;
  }

  async function updateAccount(id: string, action: 'lock' | 'unlock' | 'soft_delete') {
    return changeAccountState(
      new Request(`http://localhost/api/admin/users/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      }),
      { params: Promise.resolve({ id }) },
    );
  }

  async function extensionAccount(token: string) {
    return getExtensionAccount(
      new NextRequest('http://localhost/api/auth/extension/account', {
        headers: { authorization: `Bearer ${token}` },
      }),
    );
  }

  it('denies revoked web and extension sessions, then permits only newly issued sessions after unlock', async () => {
    vi.stubEnv('AUTH_ROLE_ID_READ_ENABLED', 'true');
    const operatorId = await createAccount('admin');
    state.actorId = operatorId;
    const targetId = await createAccount('user');
    const meetingId = randomUUID();
    await db.insert(schema.meetings).values({
      id: meetingId,
      ownerId: targetId,
      title: 'Synthetic retained meeting',
      startedAt: new Date('2026-01-01T00:00:00.000Z'),
    });

    const oldWebSession = await createWebSession(targetId);
    state.webCookie = oldWebSession.token;
    const oldExtensionSession = await createExtensionSession(db, targetId);
    const realAuth = await vi.importActual<typeof import('../../src/lib/auth/server')>('../../src/lib/auth/server');
    expect(await realAuth.getCurrentUser()).toMatchObject({ id: targetId });
    expect((await extensionAccount(oldExtensionSession.token)).status).toBe(200);

    const locked = await updateAccount(targetId, 'lock');
    expect(locked.status).toBe(200);
    expect(await realAuth.getCurrentUser()).toBeNull();
    expect((await extensionAccount(oldExtensionSession.token)).status).toBe(401);
    await expect(createWebSession(targetId)).rejects.toThrow('Account is unavailable.');
    await expect(createExtensionSession(db, targetId)).rejects.toThrow('Account is unavailable.');

    const unlocked = await updateAccount(targetId, 'unlock');
    expect(unlocked.status).toBe(200);
    expect(await realAuth.getCurrentUser()).toBeNull();
    expect((await extensionAccount(oldExtensionSession.token)).status).toBe(401);

    const newWebSession = await createWebSession(targetId);
    state.webCookie = newWebSession.token;
    expect(await realAuth.getCurrentUser()).toMatchObject({ id: targetId });
    const newExtensionSession = await createExtensionSession(db, targetId);
    expect((await extensionAccount(newExtensionSession.token)).status).toBe(200);

    const deleted = await updateAccount(targetId, 'soft_delete');
    expect(deleted.status).toBe(200);
    expect(await realAuth.getCurrentUser()).toBeNull();
    expect((await extensionAccount(newExtensionSession.token)).status).toBe(401);

    const usersResponse = await getAdminUsers(new Request('http://localhost/api/admin/users'));
    expect(usersResponse.status).toBe(200);
    const listedUsers = await usersResponse.json();
    expect(listedUsers.users).not.toContainEqual(expect.objectContaining({ id: targetId }));
    const [retainedMeeting] = await db
      .select({ id: schema.meetings.id, title: schema.meetings.title })
      .from(schema.meetings)
      .where(eq(schema.meetings.id, meetingId));
    expect(retainedMeeting).toEqual({ id: meetingId, title: 'Synthetic retained meeting' });
  });
});
