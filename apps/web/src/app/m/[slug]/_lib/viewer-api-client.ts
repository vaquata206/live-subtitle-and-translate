import type { SharedContent } from './viewer-types';

/** Checks only the public terminal state; unavailable links remain indistinguishable from live links. */
export async function isMeetingEnded(slug: string, signal?: AbortSignal) {
  const response = await fetch(`/api/public/meetings/${encodeURIComponent(slug)}/status`, {
    cache: 'no-store',
    signal,
  });
  if (response.status === 410) return true;
  if (response.status === 204) return false;
  throw new Error('Không thể kiểm tra trạng thái cuộc họp. Vui lòng thử lại.');
}

/** Requests PIN-protected content, rechecking terminal state if the meeting ended during entry. */
export async function openSharedMeeting(
  slug: string,
  pin: string,
): Promise<{ kind: 'ended' } | { kind: 'content'; content: SharedContent }> {
  const response = await fetch(`/api/public/meetings/${encodeURIComponent(slug)}/content`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin }),
  });
  if (response.status === 404 && (await isMeetingEnded(slug))) return { kind: 'ended' };
  if (!response.ok)
    throw new Error(
      response.status === 429
        ? 'Bạn đã thử quá nhiều lần. Hãy thử lại sau.'
        : response.status === 403 || response.status === 404
          ? 'Mã truy cập không hợp lệ hoặc liên kết đã hết hạn.'
          : 'Không thể tải cuộc họp. Vui lòng thử lại sau.',
    );
  try {
    return { kind: 'content', content: (await response.json()) as SharedContent };
  } catch {
    throw new Error('Máy chủ trả về dữ liệu không hợp lệ. Vui lòng thử lại sau.');
  }
}
