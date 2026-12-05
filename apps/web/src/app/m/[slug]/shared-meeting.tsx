'use client';

import { useState, type FormEvent } from 'react';

interface SharedContent {
  meeting: { title: string; status: 'live' | 'ended'; startedAt: string; endedAt: string | null };
  segments: Array<{ id: string; speaker: number | null; startMs: number; text: string }>;
  translations: Array<{ segmentId: string; lang: string; text: string }>;
  summary: { minutes?: { title: string; summary: string } | null } | null;
}

export function SharedMeeting({ slug }: { slug: string }) {
  const [pin, setPin] = useState('');
  const [content, setContent] = useState<SharedContent | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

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
      const data = (await response.json()) as SharedContent | { error?: string };
      if (!response.ok)
        throw new Error(
          response.status === 429
            ? 'Bạn đã thử quá nhiều lần. Hãy thử lại sau.'
            : 'Mã truy cập không hợp lệ hoặc liên kết đã hết hạn.',
        );
      setContent(data as SharedContent);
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
