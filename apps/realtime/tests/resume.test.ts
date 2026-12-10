import { describe, expect, it, vi } from 'vitest';
import type { createDb } from '@lst/db';
import type { HelloMessage } from '@lst/protocol';
import { createRealtimeDeps } from '../src/persistence';

describe('resuming publisher sessions', () => {
  it('rejects a previously ended meeting even when the owner has publish entitlement', async () => {
    const rows = [[{ role: 'admin' }], [], [{ id: 'meeting-id', ownerId: 'owner-id', lastSeq: 0, status: 'ended' }]];
    const db = {
      select: vi.fn(() => {
        const row = rows.shift() ?? [];
        const query = {
          from: () => query,
          where: () => query,
          limit: () => Promise.resolve(row),
          then: (resolve: (value: unknown[]) => unknown) => Promise.resolve(resolve(row)),
        };
        return query;
      }),
    };
    const deps = createRealtimeDeps(db as unknown as ReturnType<typeof createDb>);
    const hello: HelloMessage = {
      type: 'hello',
      protocol: 1,
      clientVersion: '1.0',
      token: 'synthetic-token',
      meetingId: '00000000-0000-4000-8000-000000000001',
    };
    await expect(deps.openSession({ userId: 'owner-id' }, hello)).rejects.toThrow('Meeting cannot be resumed');
  });
});
