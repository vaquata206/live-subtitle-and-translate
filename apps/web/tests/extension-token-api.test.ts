import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getCurrentUser: vi.fn(), getServerDb: vi.fn() }));
vi.mock('../src/lib/auth/server', () => mocks);

import { POST } from '../src/app/api/auth/extension-token/route';

describe('retired publisher token API', () => {
  beforeEach(() => {
    mocks.getCurrentUser.mockReset().mockResolvedValue({ id: '00000000-0000-4000-8000-000000000001' });
    mocks.getServerDb.mockReset();
  });

  it('requires extension login instead of issuing another publisher credential', async () => {
    const response = await POST(new Request('http://localhost/api/auth/extension-token', { method: 'POST' }));
    expect(response.status).toBe(410);
    expect(await response.json()).toEqual({ error: 'extension_sign_in_required' });
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(mocks.getServerDb).not.toHaveBeenCalled();
  });

  it('keeps the web-session authentication boundary for unauthenticated callers', async () => {
    mocks.getCurrentUser.mockResolvedValueOnce(null);
    expect((await POST(new Request('http://localhost/api/auth/extension-token', { method: 'POST' }))).status).toBe(401);
    expect(mocks.getServerDb).not.toHaveBeenCalled();
  });
});
