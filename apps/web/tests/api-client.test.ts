import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, requestJson } from '../src/lib/api-client';
import { createAdminRole, getAdminUsers } from '../src/app/app/admin/roles/_lib/admin-roles-api';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('shared JSON API client', () => {
  it('sends JSON while preserving caller headers and request options', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ ok: true }));
    vi.stubGlobal('fetch', fetch);
    const signal = new AbortController().signal;

    await expect(
      requestJson('/api/example', {
        method: 'POST',
        json: { value: 'synthetic' },
        headers: new Headers({ 'X-Test': 'value' }),
        cache: 'no-store',
        signal,
      }),
    ).resolves.toEqual({ ok: true });

    const [url, options] = fetch.mock.calls[0];
    expect(url).toBe('/api/example');
    expect(options).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ value: 'synthetic' }),
      cache: 'no-store',
      signal,
    });
    expect(options.headers.get('Content-Type')).toBe('application/json');
    expect(options.headers.get('X-Test')).toBe('value');
  });

  it('preserves an explicitly supplied content type', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ ok: true }));
    vi.stubGlobal('fetch', fetch);
    await requestJson('/api/example', {
      method: 'POST',
      json: null,
      headers: [['Content-Type', 'application/custom']],
    });
    expect(fetch.mock.calls[0][1].headers.get('Content-Type')).toBe('application/custom');
  });

  it('exposes HTTP status and code without retaining the response body', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ error: 'forbidden' }, { status: 403 })));

    const error = await requestJson('/api/example').catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 403, code: 'forbidden', message: 'forbidden' });
  });

  it('reports the HTTP status when the error response is not JSON', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('unavailable', { status: 503 })));
    await expect(requestJson('/api/example')).rejects.toMatchObject({
      status: 503,
      code: 'request_failed',
    });
  });

  it('propagates abort, network, and invalid success JSON errors', async () => {
    const abort = new DOMException('Aborted', 'AbortError');
    const network = new TypeError('Network unavailable');
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockRejectedValueOnce(abort)
        .mockRejectedValueOnce(network)
        .mockResolvedValueOnce(new Response('not json')),
    );
    await expect(requestJson('/api/example')).rejects.toBe(abort);
    await expect(requestJson('/api/example')).rejects.toBe(network);
    await expect(requestJson('/api/example')).rejects.toBeInstanceOf(SyntaxError);
  });

  it('keeps admin request bodies and response validation intact', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ id: 'synthetic-role' }))
      .mockResolvedValueOnce(Response.json({ users: [], totalCount: 0, canAssignRole: false }))
      .mockResolvedValueOnce(Response.json({ users: [], totalCount: 'invalid', canAssignRole: false }));
    vi.stubGlobal('fetch', fetch);

    await expect(createAdminRole({ name: 'Synthetic', permissions: [] })).resolves.toEqual({ id: 'synthetic-role' });
    await expect(getAdminUsers(25, 'synthetic')).resolves.toEqual({ users: [], totalCount: 0, canAssignRole: false });
    expect(fetch.mock.calls[0][1].body).toBe(JSON.stringify({ name: 'Synthetic', permissions: [] }));
    expect(fetch.mock.calls[1][1].body).toBe(JSON.stringify({ limit: 25, offset: 25, search: 'synthetic' }));
    await expect(getAdminUsers(0, '')).rejects.toThrow();
  });
});
