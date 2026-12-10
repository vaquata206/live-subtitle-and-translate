import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { schema, type Database } from '@lst/db';
import { createExtensionSession } from '../src/lib/auth/extension-session';

describe('extension account session', () => {
  it('creates a 30-day account-only credential without resolving publishing entitlements', async () => {
    const deviceValues = vi.fn(() => ({ returning: async () => [{ id: 'device-id' }] }));
    const tokenValues = vi.fn(async () => undefined);
    const tx = {
      insert: vi.fn((table: unknown) => {
        if (table === schema.deviceTokens) return { values: deviceValues };
        if (table === schema.deviceRefreshTokens) return { values: tokenValues };
        throw new Error('unexpected table');
      }),
    };
    const db = { transaction: (fn: (value: typeof tx) => Promise<void>) => fn(tx) };
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const issued = await createExtensionSession(db as unknown as Database, 'user-id');
    vi.useRealTimers();
    const hash = createHash('sha256').update(issued.token).digest('hex');
    expect(issued.expiresAt.toISOString()).toBe('2026-01-31T00:00:00.000Z');
    expect(deviceValues).toHaveBeenCalledWith({ userId: 'user-id', deviceName: 'Chrome extension', refreshHash: hash });
    expect(tokenValues).toHaveBeenCalledWith({
      deviceTokenId: 'device-id',
      tokenHash: hash,
      expiresAt: issued.expiresAt,
    });
    expect(tx.insert).not.toHaveBeenCalledWith(schema.extensionAccessTokens);
  });
});
