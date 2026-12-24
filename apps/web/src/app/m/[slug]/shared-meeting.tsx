'use client';

import { useEffect, useState, type FormEvent } from 'react';

interface SharedContent {
  meeting: { id: string; title: string; status: 'live' | 'ended'; startedAt: string; endedAt: string | null };
  shareStatus?: 'active' | 'paused';
  segments: Array<{ id: string; speaker: number | null; startMs: number; text: string }>;
  translations: Array<{ segmentId: string; lang: string; text: string }>;
  summary: { minutes?: { title: string; summary: string } | null } | null;
  grantToken: string;
  grantExpiresAt: string;
}

export function SharedMeeting({ slug }: { slug: string }) {
  const [pin, setPin] = useState('');
  const [content, setContent] = useState<SharedContent | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [lifecycle, setLifecycle] = useState<string[]>([]);
  const [streamStatus, setStreamStatus] = useState<'connecting' | 'live' | 'paused' | 'ended' | 'reconnecting'>(
    'connecting',
  );
  const grantToken = content?.grantToken;
  const meetingId = content?.meeting.id;
  const initialStatus =
    content?.meeting.status === 'ended' ? 'ended' : content?.shareStatus === 'paused' ? 'paused' : 'live';

  useEffect(() => {
    if (!grantToken || !meetingId) return;
    const controller = new AbortController();
    const configured = process.env.NEXT_PUBLIC_REALTIME_URL ?? 'ws://localhost:4000';
    const base = configured.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:').replace(/\/$/, '');
    const url = `${base}/v1/viewer/${encodeURIComponent(meetingId)}/stream`;

    async function connect() {
      setStreamStatus(initialStatus);
      try {
        const response = await fetch(url, {
          headers: {
            Authorization: `Bearer ${grantToken}`,
            Accept: 'text/event-stream',
          },
          signal: controller.signal,
        });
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
            let eventName = 'message';
            let data = '';
            for (const line of lines) {
              if (line.startsWith('event:')) eventName = line.slice(6).trim();
              if (line.startsWith('data:')) data += line.slice(5).trim();
            }
            if (!data) continue;
            try {
              const payload = JSON.parse(data) as Record<string, unknown>;
              if (eventName === 'snapshot' || payload.type === 'snapshot') {
                setContent((current) =>
                  current
                    ? {
                        ...current,
                        meeting: payload.meeting as SharedContent['meeting'],
                        shareStatus: (payload.shareStatus as 'active' | 'paused') ?? current.shareStatus,
                        segments: (payload.segments as SharedContent['segments']) ?? [],
                        translations: (payload.translations as SharedContent['translations']) ?? [],
                      }
                    : current,
                );
                setStreamStatus(payload.shareStatus === 'paused' ? 'paused' : 'live');
              } else if (payload.type === 'segment') {
                const segment = payload.segment as SharedContent['segments'][number];
                setContent((current) =>
                  current
                    ? { ...current, segments: [...current.segments.filter((item) => item.id !== segment.id), segment] }
                    : current,
                );
              } else if (payload.type === 'translation') {
                setContent((current) =>
                  current
                    ? {
                        ...current,
                        translations: [
                          ...current.translations.filter(
                            (item) => item.segmentId !== payload.id || item.lang !== payload.lang,
                          ),
                          { segmentId: String(payload.id), lang: String(payload.lang), text: String(payload.text) },
                        ],
                      }
                    : current,
                );
              } else if (payload.type === 'summary') {
                setContent((current) =>
                  current
                    ? {
                        ...current,
                        summary: {
                          minutes: { title: current.summary?.minutes?.title ?? '', summary: String(payload.text) },
                        },
                      }
                    : current,
                );
              } else if (payload.type === 'share.lifecycle') {
                const action = payload.action === 'paused' ? 'Chia sẻ đã tạm dừng' : 'Chia sẻ đã tiếp tục';
                setLifecycle((items) => [...items, action]);
                setStreamStatus(payload.action === 'paused' ? 'paused' : 'live');
              } else if (payload.type === 'status') {
                setStreamStatus(payload.status === 'ended' ? 'ended' : payload.status === 'paused' ? 'paused' : 'live');
                if (payload.status === 'ended') setLifecycle((items) => [...items, 'Cuộc họp đã kết thúc']);
              }
            } catch {
              setError('Không thể đọc dữ liệu luồng cuộc họp.');
            }
          }
        }
        if (!controller.signal.aborted) setStreamStatus('reconnecting');
      } catch (cause) {
        if (!controller.signal.aborted)
          setError(cause instanceof Error ? cause.message : 'Không thể kết nối luồng cuộc họp.');
      }
    }

    void connect();
    return () => controller.abort();
  }, [grantToken, meetingId, initialStatus]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`/api/public/meetings/${encodeURIComponent(slug)}/content`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin }),
      });
      if (!response.ok)
        throw new Error(
          response.status === 429
            ? 'Bạn đã thử quá nhiều lần. Hãy thử lại sau.'
            : response.status === 403 || response.status === 404
              ? 'Mã truy cập không hợp lệ hoặc liên kết đã hết hạn.'
              : 'Không thể tải cuộc họp. Vui lòng thử lại sau.',
        );
      let data: SharedContent;
      try {
        data = (await response.json()) as SharedContent;
      } catch {
        throw new Error('Máy chủ trả về dữ liệu không hợp lệ. Vui lòng thử lại sau.');
      }
      setContent(data);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Không thể tải cuộc họp.');
    } finally {
      setBusy(false);
    }
  }

  if (!content) {
    return (
      <main className="mx-auto max-w-xl p-6">
        <h1 className="text-2xl font-semibold">Mở cuộc họp được chia sẻ</h1>
        <form className="mt-6 grid gap-3" onSubmit={(event) => void submit(event)}>
          <label htmlFor="share-pin">Mã truy cập riêng</label>
          <input
            id="share-pin"
            value={pin}
            onChange={(event) => setPin(event.target.value)}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6,12}"
            required
            minLength={6}
            maxLength={12}
          />
          <button type="submit" disabled={busy}>
            {busy ? 'Đang kiểm tra…' : 'Mở cuộc họp'}
          </button>
          <p role="status" aria-live="polite">
            {error}
          </p>
        </form>
      </main>
    );
  }

  const translations = new Map(content.translations.map((item) => [item.segmentId, item.text]));
  return (
    <main className="mx-auto max-w-3xl p-6">
      <h1 className="text-2xl font-semibold">{content.meeting.title}</h1>
      <p>{content.meeting.status === 'live' ? 'Đang diễn ra' : 'Đã kết thúc'}</p>
      <p role="status" aria-live="polite">
        {streamStatus === 'paused'
          ? 'Chia sẻ đã tạm dừng'
          : streamStatus === 'ended'
            ? 'Cuộc họp đã kết thúc'
            : streamStatus === 'reconnecting'
              ? 'Đang kết nối lại…'
              : 'Đang nhận nội dung trực tiếp'}
      </p>
      {lifecycle.length > 0 ? (
        <ul className="mt-3 text-sm text-muted-foreground" aria-label="Lịch sử chia sẻ">
          {lifecycle.map((item, index) => (
            <li key={`${item}-${index}`}>{item}</li>
          ))}
        </ul>
      ) : null}
      {content.summary?.minutes ? (
        <section className="my-6">
          <h2>{content.summary.minutes.title}</h2>
          <p>{content.summary.minutes.summary}</p>
        </section>
      ) : null}
      <ol className="mt-6 grid gap-4">
        {content.segments.map((segment) => (
          <li key={segment.id} className="rounded-lg border p-4">
            <p>{segment.text}</p>
            {translations.has(segment.id) ? (
              <p className="mt-2 text-muted-foreground">{translations.get(segment.id)}</p>
            ) : null}
          </li>
        ))}
      </ol>
    </main>
  );
}
