import { beforeEach, describe, expect, it, vi } from 'vitest';
import { schema } from '@lst/db';

const state = vi.hoisted(() => ({
  accountStatus: 'active' as 'active' | 'locked' | 'deleted',
  webSessionRevoked: false,
  events: [] as string[],
}));
const mocks = vi.hoisted(() => ({
  insert: vi.fn(() => ({ values: vi.fn(async () => undefined) })),
  select: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => ({ value: 'synthetic-session-token' }) }),
}));

vi.mock('@lst/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@lst/db')>()),
  createDb: () => ({ insert: mocks.insert, select: mocks.select, transaction: mocks.transaction }),
}));

import { createWebSession, getCurrentUser } from '../src/lib/auth/server';

let userRowLock = Promise.resolve();

async function acquireUserRowLock() {
  let release!: () => void;
  const previous = userRowLock;
  userRowLock = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  return release;
}

function render(expression: unknown) {
  const sql = expression as { toQuery: (config: unknown) => { sql: string; params: unknown[] } };
  return sql.toQuery({
    casing: { getColumnCasing: (column: { name: string }) => column.name },
    escapeName: (name: string) => `"${name}"`,
    escapeParam: (index: number) => `$${index + 1}`,
    escapeString: (value: string) => `'${value}'`,
  });
}

function queryBuilder(onLock: (release: () => void) => void = () => undefined) {
  let table: unknown;
  let condition: unknown;
  let lock: Promise<void> | undefined;
  const query = {
    from: (value: unknown) => {
      table = value;
      return query;
    },
    innerJoin: () => query,
    where: (value: unknown) => {
      condition = value;
      return query;
    },
    for: () => {
      state.events.push('lock');
      lock = acquireUserRowLock().then(onLock);
      return query;
    },
    limit: async () => {
      if (table === schema.users) {
        await lock;
        return [{ accountStatus: state.accountStatus }];
      }
      if (table === schema.webSessions) {
        const rendered = render(condition);
        const checksActiveStatus = rendered.sql.includes('"account_status" =') && rendered.params.includes('active');
        const checksUnrevokedSession = rendered.sql.includes('"revoked_at" is null');
        if (
          (checksActiveStatus && state.accountStatus !== 'active') ||
          (checksUnrevokedSession && state.webSessionRevoked)
        ) {
          return [];
        }
        return [{ id: 'user-id', email: 'synthetic@example.test', name: 'Synthetic', image: null, role: 'user' }];
      }
      throw new Error('unexpected table');
    },
  };
  return query;
}

describe('web account sessions', () => {
  beforeEach(() => {
    state.accountStatus = 'active';
    state.webSessionRevoked = false;
    state.events.length = 0;
    userRowLock = Promise.resolve();
    mocks.insert.mockClear();
    mocks.select.mockImplementation(() => queryBuilder());
    mocks.transaction.mockImplementation(
      async (
        run: (value: {
          insert: typeof mocks.insert;
          select: () => ReturnType<typeof queryBuilder>;
        }) => Promise<unknown>,
      ) => {
        const releases: Array<() => void> = [];
        const tx = {
          insert: mocks.insert,
          select: () => queryBuilder((release) => releases.push(release)),
        };
        try {
          return await run(tx);
        } finally {
          releases.reverse().forEach((release) => release());
        }
      },
    );
  });

  it.each(['locked', 'deleted'] as const)(
    'rejects web session issuance for %s accounts under a user-row lock',
    async (status) => {
      state.accountStatus = status;
      await expect(createWebSession('user-id')).rejects.toThrow('Account is unavailable.');
      expect(state.events).toEqual(['lock']);
      expect(mocks.insert).not.toHaveBeenCalled();
    },
  );

  it('creates a web session only after locking and confirming an active account', async () => {
    await createWebSession('user-id');
    expect(state.events).toEqual(['lock']);
    expect(mocks.insert).toHaveBeenCalledWith(schema.webSessions);
  });

  it.each(['locked', 'deleted'] as const)(
    'does not issue a late session when %s wins the account-row race',
    async (status) => {
      let signalLockHeld!: () => void;
      const lockHeld = new Promise<void>((resolve) => {
        signalLockHeld = resolve;
      });
      let finishMutation!: () => void;
      const finish = new Promise<void>((resolve) => {
        finishMutation = resolve;
      });

      const mutation = (async () => {
        const release = await acquireUserRowLock();
        signalLockHeld();
        await finish;
        state.accountStatus = status;
        release();
      })();

      await lockHeld;
      const issuance = createWebSession('user-id');
      await vi.waitFor(() => expect(state.events).toContain('lock'));
      finishMutation();
      await mutation;

      await expect(issuance).rejects.toThrow('Account is unavailable.');
      expect(mocks.insert).not.toHaveBeenCalled();
    },
  );

  it.each(['locked', 'deleted'] as const)('rejects an existing web session for %s accounts', async (status) => {
    state.accountStatus = status;
    await expect(getCurrentUser()).resolves.toBeNull();
  });

  it('accepts an existing web session for an active account', async () => {
    await expect(getCurrentUser()).resolves.toMatchObject({ id: 'user-id' });
  });

  it('does not restore a revoked web session after the account becomes active again', async () => {
    state.webSessionRevoked = true;
    await expect(getCurrentUser()).resolves.toBeNull();
  });
});
