'use client';

import { VIEWER_STREAM_PROTOCOL_VERSION, ViewerEvent } from '@lst/protocol';
import { useEffect, useState } from 'react';
import type { LifecycleEvent, SharedContent, ViewerStreamStatus } from '../_lib/viewer-types';

/**
 * Maintains viewer state from the authorized SSE stream and its reconnect snapshots.
 * Inputs: `initialContent` provides the initial meeting data and short-lived viewer grant.
 * Output: Current content, lifecycle events, viewer count, connection status, error and reconnect action.
 * Errors: Converts fetch, stream and payload failures into disconnected state and retries when the meeting is live.
 * Side effects: Opens an SSE fetch, schedules retry timers and updates React state; cleanup aborts the stream.
 * Constraints: Uses viewer protocol 3 and never places the grant in the request URL.
 */
export function useViewerStream(initialContent: SharedContent) {
  const [content, setContent] = useState(initialContent);
  const [lifecycle, setLifecycle] = useState<LifecycleEvent[]>([]);
  const [viewers, setViewers] = useState<number | null>(null);
  const [streamStatus, setStreamStatus] = useState<ViewerStreamStatus>('connecting');
  const [streamAttempt, setStreamAttempt] = useState(0);
  const [error, setError] = useState('');
  const grantToken = content.grantToken;
  const meetingId = content.meeting.id;

  useEffect(() => {
    if (!grantToken || !meetingId) return;
    const controller = new AbortController();
    const configured = process.env.NEXT_PUBLIC_REALTIME_URL ?? 'ws://localhost:4000';
    const base = configured.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:').replace(/\/$/, '');
    const url = `${base}/v1/viewer/${encodeURIComponent(meetingId)}/stream?protocol=${VIEWER_STREAM_PROTOCOL_VERSION}`;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let retries = 0;
    let connectedAt = 0;
    let ended = false;
    const retry = () => {
      if (controller.signal.aborted || ended) return;
      if (connectedAt && Date.now() - connectedAt >= 30_000) retries = 0;
      const delay = Math.min(1_000 * 2 ** retries, 30_000) * (0.8 + Math.random() * 0.4);
      retries = Math.min(retries + 1, 5);
      retryTimer = setTimeout(() => void connect(), delay);
    };

    /**
     * Opens one authorized stream, applies its events and retries after transient failures.
     * Inputs: None; the request uses the enclosing meeting id, grant and abort signal.
     * Output: Resolves after the stream ends or a handled failure occurs.
     * Errors: Handles fetch and parsing failures as disconnects; terminal authorization failures stop retrying.
     * Side effects: Fetches SSE data, updates viewer state and may schedule another connection.
     * Constraints: Stops when the effect is aborted or the meeting has ended.
     */
    async function connect() {
      setStreamStatus('connecting');
      try {
        const response = await fetch(url, {
          headers: {
            Authorization: `Bearer ${grantToken}`,
            Accept: 'text/event-stream',
          },
          signal: controller.signal,
        });
        if (response.status === 401 || response.status === 403) {
          setStreamStatus('disconnected');
          setError('Quyền xem không còn hiệu lực. Vui lòng mở lại liên kết cuộc họp.');
          return;
        }
        if (!response.ok || !response.body) throw new Error('Không thể kết nối luồng cuộc họp.');
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split('\n\n');
          buffer = blocks.pop() ?? '';
          for (const block of blocks) {
            const lines = block.split('\n');
            let data = '';
            for (const line of lines) {
              if (line.startsWith('data:')) data += line.slice(5).trim();
            }
            if (!data) continue;
            const payload = ViewerEvent.parse(JSON.parse(data));
            if (payload.type === 'snapshot') {
              connectedAt = Date.now();
              setError('');
              // Replace persisted viewer state as one unit while retaining the local grant and host metadata.
              setContent((current) => ({
                ...current,
                meeting: payload.meeting,
                shareStatus: payload.shareStatus ?? current.shareStatus,
                speakers: payload.speakers ?? current.speakers,
                segments: payload.segments,
                translations: payload.translations,
                summary: payload.summary === undefined ? current.summary : payload.summary,
              }));
              ended = payload.meeting.status === 'ended';
              const active = !ended && payload.shareStatus !== 'paused';
              setStreamStatus(ended ? 'ended' : active ? 'live' : 'paused');
            } else if (payload.type === 'segment') {
              const segment = {
                ...payload.segment,
                seq: payload.seq,
                startMs: Math.round(payload.segment.start * 1000),
              };
              setContent((current) => ({
                ...current,
                segments: [
                  ...current.segments.filter((item) => item.id !== segment.id),
                  {
                    ...segment,
                    seq: segment.seq ?? current.segments.find((item) => item.id === segment.id)?.seq,
                  },
                ].sort((a, b) => a.startMs - b.startMs),
              }));
            } else if (payload.type === 'translation') {
              setContent((current) => ({
                ...current,
                translations: [
                  ...current.translations.filter((item) => item.segmentId !== payload.id || item.lang !== payload.lang),
                  { segmentId: payload.id, lang: payload.lang, text: payload.text },
                ],
              }));
            } else if (payload.type === 'summary') {
              setContent((current) => ({
                ...current,
                summary: { ...current.summary, liveText: payload.text },
              }));
            } else if (payload.type === 'speakers') {
              setContent((current) => ({
                ...current,
                speakers: { ...current.speakers, ...payload.names },
              }));
            } else if (payload.type === 'share.lifecycle') {
              setLifecycle((items) =>
                items.some((item) => item.revision === payload.revision) ? items : [...items, payload],
              );
              if (!ended) setStreamStatus(payload.action === 'paused' ? 'paused' : 'live');
            } else if (payload.type === 'status') {
              ended = payload.status === 'ended';
              setStreamStatus(payload.status === 'ended' ? 'ended' : payload.status === 'paused' ? 'paused' : 'live');
            } else if (payload.type === 'viewers') {
              setViewers(payload.count);
            }
          }
        }
        if (!controller.signal.aborted) {
          setViewers(null);
          setStreamStatus(ended ? 'ended' : 'disconnected');
          retry();
        }
      } catch {
        if (!controller.signal.aborted) {
          setViewers(null);
          setStreamStatus(ended ? 'ended' : 'disconnected');
          if (!ended) {
            setError('Kết nối bị gián đoạn. Đang thử kết nối lại.');
            retry();
          }
        }
      }
    }

    void connect();
    return () => {
      controller.abort();
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [grantToken, meetingId, streamAttempt]);

  function reconnect() {
    setError('');
    setStreamAttempt((value) => value + 1);
  }

  return { content, lifecycle, viewers, streamStatus, error, reconnect };
}
