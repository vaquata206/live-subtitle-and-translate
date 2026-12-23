import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWebApi } from '../src/lib/web-api';

const api = createWebApi(() => 'https://web.example.test');

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('extension web API client', () => {
  it('sends authenticated GET requests without cookies or cache', async () => {
    const response = new Response(null, { status: 200 });
    const fetchMock = vi.fn().mockResolvedValue(response);
    vi.stubGlobal('fetch', fetchMock);

    expect(await api.get('/api/extension/share?clientMeetingId=synthetic', 'test-token')).toBe(response);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      new URL('https://web.example.test/api/extension/share?clientMeetingId=synthetic'),
      {
        headers: { Authorization: 'Bearer test-token' },
        credentials: 'omit',
        cache: 'no-store',
      },
    );
  });

  it('sends JSON and returns an HTTP error response without retrying', async () => {
    const response = new Response(null, { status: 409 });
    const fetchMock = vi.fn().mockResolvedValue(response);
    vi.stubGlobal('fetch', fetchMock);

    expect(await api.post('/api/extension/share/pause', { revision: 3 }, 'test-token')).toBe(response);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(new URL('https://web.example.test/api/extension/share/pause'), {
      method: 'POST',
      headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ revision: 3 }),
      credentials: 'omit',
      cache: 'no-store',
    });
  });

  it('allows sign-out to send its token in the body without a bearer header', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    await api.post('/api/auth/extension/signout', { token: 'test-token' });
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(new URL('https://web.example.test/api/auth/extension/signout'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'test-token' }),
      credentials: 'omit',
      cache: 'no-store',
    });
  });

  it('passes a caller-provided abort signal to fetch', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const controller = new AbortController();
    await api.post('/api/extension/share/stop', { clientMeetingId: 'synthetic' }, 'test-token', controller.signal);
    expect(fetchMock.mock.calls[0][1].signal).toBe(controller.signal);
  });

  it('rejects other origins and propagates network errors', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', fetchMock);

    expect(() => api.get('https://other.example.test/api', 'test-token')).toThrow('configured web origin');
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(api.get('/api/extension/share', 'test-token')).rejects.toThrow('offline');
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
