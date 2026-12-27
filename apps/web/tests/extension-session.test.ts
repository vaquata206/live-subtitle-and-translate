import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { schema, type Database } from '@lst/db';
import { createExtensionSession, getExtensionSession } from '../src/lib/auth/extension-session';

function render(expression: unknown) {
  const sql = expression as { toQuery: (config: unknown) => { sql: string; params: unknown[] } };
  return sql.toQuery({
    casing: { getColumnCasing: (column: { name: string }) => column.name },
    escapeName: (name: string) => `"${name}"`,
    escapeParam: (index: number) => `$${index + 1}`,
    escapeString: (value: string) => `'${value}'`,
  });
}

describe('extension account session', () => {
  it('creates a 30-day account-only credential without resolving publishing entitlements', async () => {
    const deviceValues = vi.fn(() => ({ returning: async () => [{ id: 'device-id' }] }));
    const tokenValues = vi.fn(async () => undefined);
    const userQuery = {
      from: () => userQuery,
      where: () => userQuery,
      for: vi.fn(() => userQuery),
      limit: async () => [{ accountStatus: 'active' }],
    };
    const tx = {
      select: vi.fn(() => userQuery),
      insert: vi.fn((table: unknown) => {
        if (table === schema.deviceTokens) return { values: deviceValues };
        if (table === schema.deviceRefreshTokens) return { values: tokenValues };
        throw new Error('unexpected table');
      }),
    };
    const db = {
      transaction: (fn: (value: typeof tx) => Promise<void>) => fn(tx),
    };
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const issued = await createExtensionSession(db as unknown as Database, 'user-id');
    vi.useRealTimers();
    const hash = createHash('sha256').update(issued.token).digest('hex');
    expect(issued.expiresAt.toISOString()).toBe('2026-01-31T00:00:00.000Z');
    expect(userQuery.for).toHaveBeenCalledWith('update');
    expect(deviceValues).toHaveBeenCalledWith({ userId: 'user-id', deviceName: 'Chrome extension', refreshHash: hash });
    expect(tokenValues).toHaveBeenCalledWith({
      deviceTokenId: 'device-id',
      tokenHash: hash,
      expiresAt: issued.expiresAt,
    });
    expect(tx.insert).not.toHaveBeenCalledWith(schema.extensionAccessTokens);
  });

  it.each(['locked', 'deleted'] as const)('does not issue an extension session for a %s account', async (status) => {
    const insert = vi.fn();
    const query = {
      from: () => query,
      where: () => query,
      for: () => query,
      limit: async () => [{ accountStatus: status }],
    };
    const db = {
      transaction: (run: (tx: { select: () => typeof query; insert: typeof insert }) => Promise<unknown>) =>
        run({ select: () => query, insert }),
    };
    await expect(createExtensionSession(db as unknown as Database, 'user-id')).rejects.toThrow(
      'Account is unavailable.',
    );
    expect(insert).not.toHaveBeenCalled();
  });

  it.each(['locked', 'deleted'] as const)('rejects an old extension session for a %s account', async () => {
    let condition: unknown;
    const query = {
      from: () => query,
      innerJoin: () => query,
      where: (value: unknown) => {
        condition = value;
        return query;
      },
      limit: async () => {
        const rendered = render(condition);
        const checksActiveStatus = rendered.sql.includes('"account_status" =') && rendered.params.includes('active');
        return checksActiveStatus
          ? []
          : [
              {
                deviceId: 'device-id',
                userId: 'user-id',
                email: 'synthetic@example.test',
                name: 'Synthetic',
                expiresAt: new Date(),
              },
            ];
      },
    };
    const db = { select: () => query };
    await expect(getExtensionSession(db as unknown as Database, 'synthetic-token')).resolves.toBeNull();
  });

  it('does not restore a revoked extension session after the account becomes active again', async () => {
    let condition: unknown;
    const query = {
      from: () => query,
      innerJoin: () => query,
      where: (value: unknown) => {
        condition = value;
        return query;
      },
      limit: async () => {
        const rendered = render(condition);
        const checksRevocation =
          rendered.sql.includes('"device_refresh_tokens"."revoked_at" is null') &&
          rendered.sql.includes('"device_tokens"."revoked_at" is null');
        return checksRevocation
          ? []
          : [
              {
                deviceId: 'device-id',
                userId: 'user-id',
                email: 'synthetic@example.test',
                name: 'Synthetic',
                expiresAt: new Date(),
              },
            ];
      },
    };
    const db = { select: () => query };
    await expect(getExtensionSession(db as unknown as Database, 'synthetic-token')).resolves.toBeNull();
  });
});
