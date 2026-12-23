import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  update: vi.fn(),
}));

vi.mock('../src/lib/auth/server', () => ({
  getServerDb: () => ({ update: mocks.update }),
}));
vi.mock('../src/lib/auth/extension-session', () => ({
  getExtensionSession: mocks.session,
}));

import { NextRequest } from 'next/server';
import { POST } from '../src/app/api/extension/share/stop/route';

function request() {
  return new NextRequest('http://localhost:3000/api/extension/share/stop', {
    method: 'POST',
    headers: { authorization: `Bearer ${'T'.repeat(43)}`, 'content-type': 'application/json' },
    body: JSON.stringify({ clientMeetingId: 'local-123' }),
  });
}

describe('extension share stop', () => {
  beforeEach(() => {
    mocks.session.mockReset();
    mocks.update.mockReset();
  });

  it('does not update a meeting for a revoked account session', async () => {
    mocks.session.mockResolvedValue(null);
    expect((await POST(request())).status).toBe(401);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('ends a meeting only through an authenticated owner-scoped update', async () => {
    mocks.session.mockResolvedValue({ userId: 'owner-id' });
    const where = vi.fn(async () => undefined);
    const set = vi.fn(() => ({ where }));
    mocks.update.mockReturnValue({ set });
    expect((await POST(request())).status).toBe(200);
    expect(set).toHaveBeenCalledWith({ status: 'ended', endedAt: expect.any(Date) });
    expect(where).toHaveBeenCalledOnce();
  });

  it('returns a sanitized failure when the database update fails', async () => {
    mocks.session.mockResolvedValue({ userId: 'owner-id' });
    mocks.update.mockReturnValue({
      set: () => ({
        where: async () => {
          throw new Error('private database details');
        },
      }),
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const response = await POST(request());
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: 'request_failed' });
      expect(log).toHaveBeenCalledExactlyOnceWith('Extension share stop request failed');
    } finally {
      log.mockRestore();
    }
  });
});
