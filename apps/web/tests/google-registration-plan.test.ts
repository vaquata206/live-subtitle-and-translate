import { beforeEach, describe, expect, it, vi } from 'vitest';
import { schema } from '@lst/db';

const mocks = vi.hoisted(() => ({ transaction: vi.fn() }));
vi.mock('@lst/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@lst/db')>()),
  createDb: () => ({ transaction: mocks.transaction }),
}));

import { findOrCreateGoogleUser } from '../src/lib/auth/server';

const profile = { sub: 'synthetic-subject', email: 'account@example.test', name: 'Synthetic User', picture: null };

function transaction(rows: unknown[][], insertUser: boolean) {
  const inserted: { table: unknown; values: unknown }[] = [];
  const tx = {
    select: () => {
      const query = { from: () => query, where: () => query, limit: async () => rows.shift() ?? [] };
      return query;
    },
    insert: (table: unknown) => ({
      values: (values: unknown) => {
        inserted.push({ table, values });
        if (table === schema.subscriptions) return Promise.resolve();
        return {
          onConflictDoNothing: () => ({
            returning: async () =>
              table === schema.users ? (insertUser ? [{ id: 'user-id' }] : []) : [{ userId: 'user-id' }],
          }),
        };
      },
    }),
    update: () => ({ set: () => ({ where: async () => undefined }) }),
  };
  mocks.transaction.mockImplementation((fn: (value: typeof tx) => Promise<unknown>) => fn(tx));
  return inserted;
}

describe('Google registration default plan', () => {
  beforeEach(() => {
    mocks.transaction.mockReset();
  });

  it('creates an active Free subscription in the user creation transaction', async () => {
    const inserted = transaction(
      [[{ id: 'role-id' }], [], [], [{ id: 'free-id' }], [{ role: 'user', roleId: 'role-id' }], [{ id: 'role-id' }]],
      true,
    );
    expect(await findOrCreateGoogleUser(profile)).toBe('user-id');
    expect(inserted).toContainEqual({
      table: schema.subscriptions,
      values: { userId: 'user-id', planId: 'free-id', status: 'active', source: 'default' },
    });
  });

  it('does not replace or add subscriptions when linking an existing user', async () => {
    const inserted = transaction(
      [
        [{ id: 'role-id' }],
        [],
        [{ id: 'user-id', passwordHash: null }],
        [{ role: 'user', roleId: 'role-id' }],
        [{ id: 'role-id' }],
      ],
      false,
    );
    expect(await findOrCreateGoogleUser(profile)).toBe('user-id');
    expect(inserted.some(({ table }) => table === schema.subscriptions)).toBe(false);
  });

  it('fails registration when an available Free plan cannot be found', async () => {
    const inserted = transaction([[{ id: 'role-id' }], [], [], []], true);
    await expect(findOrCreateGoogleUser(profile)).rejects.toThrow('Free plan is not available.');
    expect(inserted.some(({ table }) => table === schema.subscriptions)).toBe(false);
  });
});
