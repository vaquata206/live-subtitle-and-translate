import { afterEach, describe, expect, it, vi } from 'vitest';
import { isMeetingEnded, openSharedMeeting } from '../src/app/m/[slug]/_lib/viewer-api-client';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('viewer access client', () => {
  it('preserves the unavailable-link response and rechecks an ending race', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 410 }));
    vi.stubGlobal('fetch', fetch);

    await expect(openSharedMeeting('synthetic-slug', '123456')).rejects.toThrow(
      'Mã truy cập không hợp lệ hoặc liên kết đã hết hạn.',
    );
    await expect(openSharedMeeting('synthetic-slug', '123456')).resolves.toEqual({ kind: 'ended' });
  });

  it('surfaces status and malformed-content failures instead of treating them as live', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(new Response('', { status: 200 }));
    vi.stubGlobal('fetch', fetch);

    await expect(isMeetingEnded('synthetic-slug')).rejects.toThrow('Không thể kiểm tra trạng thái cuộc họp.');
    await expect(openSharedMeeting('synthetic-slug', '123456')).rejects.toThrow('Máy chủ trả về dữ liệu không hợp lệ.');
  });

  it('keeps rate-limit and access-denied messages for viewer requests', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(Response.json({ error: 'rate_limited' }, { status: 429 }))
        .mockResolvedValueOnce(Response.json({ error: 'forbidden' }, { status: 403 })),
    );

    await expect(openSharedMeeting('synthetic-slug', '123456')).rejects.toThrow('Bạn đã thử quá nhiều lần.');
    await expect(openSharedMeeting('synthetic-slug', '123456')).rejects.toThrow('Mã truy cập không hợp lệ');
  });
});
