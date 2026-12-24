'use client';

import { formatClock } from '@lst/core/transcript/export';
import { speakerLabel } from '@lst/core/transcript/session';
import { ViewerEvent } from '@lst/protocol';
import { Badge, Button, Input, Label, TranscriptSegment } from '@lst/ui';
import { ArrowDown, AudioLines, Captions, Clock3, LockKeyhole, Radio, RefreshCw, ShieldCheck } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';

interface SharedContent {
  meeting: { id: string; title: string; status: 'live' | 'ended'; startedAt: string; endedAt: string | null };
  shareStatus?: 'active' | 'paused';
  speakers?: Record<string, string>;
  segments: Array<{ id: string; speaker: number | null; startMs: number; text: string }>;
  translations: Array<{ segmentId: string; lang: string; text: string }>;
  summary: { liveText?: string | null; minutes?: { title: string; summary: string } | null } | null;
  grantToken: string;
  grantExpiresAt: string;
}

export function SharedMeeting({ slug }: { slug: string }) {
  const [pin, setPin] = useState('');
  const [content, setContent] = useState<SharedContent | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [lifecycle, setLifecycle] = useState<string[]>([]);
  const [streamStatus, setStreamStatus] = useState<'connecting' | 'live' | 'paused' | 'ended' | 'disconnected'>(
    'connecting',
  );
  const [speakingSpeaker, setSpeakingSpeaker] = useState<number | null>(null);
  const [streamAttempt, setStreamAttempt] = useState(0);
  const [following, setFollowing] = useState(true);
  const followingRef = useRef(true);
  const transcriptRef = useRef<HTMLDivElement>(null);
  const grantToken = content?.grantToken;
  const meetingId = content?.meeting.id;
  useEffect(() => {
    const transcript = transcriptRef.current;
    if (transcript && followingRef.current) transcript.scrollTop = transcript.scrollHeight;
  }, [content?.segments, content?.translations]);

  useEffect(() => {
    if (!grantToken || !meetingId) return;
    const controller = new AbortController();
    const configured = process.env.NEXT_PUBLIC_REALTIME_URL ?? 'ws://localhost:4000';
    const base = configured.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:').replace(/\/$/, '');
    const url = `${base}/v1/viewer/${encodeURIComponent(meetingId)}/stream`;
    let speakingTimer: ReturnType<typeof setTimeout> | undefined;
    let active = false;
    let ended = false;
    const clearSpeaking = () => {
      if (speakingTimer) clearTimeout(speakingTimer);
      setSpeakingSpeaker(null);
    };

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
              setContent((current) =>
                current
                  ? {
                      ...current,
                      meeting: payload.meeting,
                      shareStatus: payload.shareStatus ?? current.shareStatus,
                      speakers: payload.speakers ?? current.speakers,
                      segments: payload.segments,
                      translations: payload.translations,
                    }
                  : current,
              );
              ended = payload.meeting.status === 'ended';
              active = !ended && payload.shareStatus !== 'paused';
              setStreamStatus(ended ? 'ended' : active ? 'live' : 'paused');
              if (!active) clearSpeaking();
            } else if (payload.type === 'segment') {
              const segment = { ...payload.segment, startMs: Math.round(payload.segment.start * 1000) };
              setContent((current) =>
                current
                  ? {
                      ...current,
                      segments: [...current.segments.filter((item) => item.id !== segment.id), segment].sort(
                        (a, b) => a.startMs - b.startMs,
                      ),
                    }
                  : current,
              );
              clearSpeaking();
            } else if (payload.type === 'translation') {
              setContent((current) =>
                current
                  ? {
                      ...current,
                      translations: [
                        ...current.translations.filter(
                          (item) => item.segmentId !== payload.id || item.lang !== payload.lang,
                        ),
                        { segmentId: payload.id, lang: payload.lang, text: payload.text },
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
                        ...current.summary,
                        liveText: payload.text,
                      },
                    }
                  : current,
              );
            } else if (payload.type === 'speakers') {
              setContent((current) =>
                current ? { ...current, speakers: { ...current.speakers, ...payload.names } } : current,
              );
            } else if (payload.type === 'interim') {
              clearSpeaking();
              if (active && payload.speaker !== null) {
                setSpeakingSpeaker(payload.speaker);
                speakingTimer = setTimeout(clearSpeaking, 3_000);
              }
            } else if (payload.type === 'share.lifecycle') {
              const action = payload.action === 'paused' ? 'Chia sẻ đã tạm dừng' : 'Chia sẻ đã tiếp tục';
              setLifecycle((items) => [...items, action]);
              active = payload.action === 'resumed' && !ended;
              setStreamStatus(payload.action === 'paused' ? 'paused' : 'live');
              if (payload.action === 'paused') clearSpeaking();
            } else if (payload.type === 'status') {
              ended = payload.status === 'ended';
              active = payload.status === 'live';
              setStreamStatus(payload.status === 'ended' ? 'ended' : payload.status === 'paused' ? 'paused' : 'live');
              if (payload.status !== 'live') clearSpeaking();
              if (payload.status === 'ended') setLifecycle((items) => [...items, 'Cuộc họp đã kết thúc']);
            }
          }
        }
        if (!controller.signal.aborted) {
          clearSpeaking();
          setStreamStatus(ended ? 'ended' : 'disconnected');
        }
      } catch {
        if (!controller.signal.aborted) {
          clearSpeaking();
          setStreamStatus('disconnected');
          setError('Không thể kết nối luồng cuộc họp. Hãy thử kết nối lại.');
        }
      }
    }

    void connect();
    return () => {
      controller.abort();
      if (speakingTimer) clearTimeout(speakingTimer);
    };
  }, [grantToken, meetingId, streamAttempt]);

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
      <main className="flex min-h-screen flex-col bg-background">
        <header className="mx-auto flex w-full max-w-6xl items-center gap-3 px-5 py-6 sm:px-8">
          <span className="flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <AudioLines aria-hidden="true" />
          </span>
          <span className="text-sm font-semibold">Live Subtitles</span>
        </header>
        <div className="flex flex-1 items-center justify-center px-5 pb-20">
          <section className="w-full max-w-md rounded-3xl border bg-card p-7 shadow-sm sm:p-10">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-secondary text-secondary-foreground">
              <LockKeyhole aria-hidden="true" />
            </span>
            <p className="mt-6 text-xs font-semibold tracking-widest text-muted-foreground uppercase">
              Cuộc họp được chia sẻ
            </p>
            <h1 className="mt-2 text-3xl font-semibold tracking-tight">Cùng theo dõi cuộc trò chuyện</h1>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
              Nhập mã truy cập do người tổ chức cung cấp để xem phụ đề và bản dịch.
            </p>
            <form className="mt-8 flex flex-col gap-3" onSubmit={(event) => void submit(event)}>
              <Label htmlFor="share-pin">Mã truy cập riêng</Label>
              <Input
                id="share-pin"
                value={pin}
                onChange={(event) => setPin(event.target.value)}
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6,12}"
                required
                minLength={6}
                maxLength={12}
                aria-describedby={error ? 'pin-error' : undefined}
                aria-invalid={Boolean(error)}
              />
              <Button type="submit" disabled={busy}>
                {busy ? 'Đang kiểm tra…' : 'Mở cuộc họp'}
              </Button>
              <p id="pin-error" role="status" aria-live="polite" className="text-sm text-destructive">
                {error}
              </p>
            </form>
            <p className="mt-4 flex items-center gap-2 text-xs text-muted-foreground">
              <ShieldCheck aria-hidden="true" className="size-4" /> Chỉ người có mã mới có thể truy cập.
            </p>
          </section>
        </div>
      </main>
    );
  }

  const translations = new Map(content.translations.map((item) => [item.segmentId, item]));
  const nameFor = (speaker: number | null) =>
    speaker === null
      ? 'Người nói chưa xác định'
      : content.speakers?.[speaker]?.trim() || speakerLabel({ speakerNames: {} }, speaker);
  const statusText = {
    connecting: 'Đang kết nối…',
    live: 'Đang nhận nội dung trực tiếp',
    paused: 'Chia sẻ đã tạm dừng',
    ended: 'Cuộc họp đã kết thúc',
    disconnected: 'Đã mất kết nối',
  }[streamStatus];
  const summaryText = content.summary?.liveText || content.summary?.minutes?.summary;
  return (
    <main className="flex min-h-screen flex-col bg-background">
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-5 py-3 sm:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex size-9 items-center justify-center rounded-xl bg-primary text-primary-foreground">
              <AudioLines aria-hidden="true" className="size-5" />
            </span>
            <h1 className="truncate text-base font-semibold">{content.meeting.title}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={streamStatus === 'live' ? 'live' : 'secondary'}>
              <Radio aria-hidden="true" className="size-3" /> {streamStatus === 'live' ? 'Trực tiếp' : 'Chia sẻ'}
            </Badge>
            <p role="status" aria-live="polite" className="flex items-center gap-2 text-sm text-muted-foreground">
              {statusText}
            </p>
            {streamStatus === 'disconnected' ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setError('');
                  setStreamAttempt((value) => value + 1);
                }}
              >
                <RefreshCw data-icon="inline-start" /> Kết nối lại
              </Button>
            ) : null}
          </div>
        </div>
      </header>

      {error ? (
        <p role="alert" className="mx-auto w-full max-w-7xl px-5 pt-4 text-sm text-destructive sm:px-8">
          {error}
        </p>
      ) : null}
      <div className="mx-auto grid w-full max-w-7xl flex-1 items-start gap-5 px-5 py-5 sm:px-8 lg:grid-cols-[minmax(0,2fr)_minmax(17rem,1fr)]">
        <section
          aria-labelledby="transcript-title"
          className="flex min-w-0 flex-col overflow-hidden rounded-2xl border bg-card"
        >
          <div className="flex items-center gap-3 border-b px-5 py-4">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
              <Captions aria-hidden="true" className="size-5" />
            </span>
            <div>
              <h2 id="transcript-title" className="font-semibold">
                Nội dung cuộc trò chuyện
              </h2>
              <p className="text-xs text-muted-foreground">Phụ đề và bản dịch đã xác nhận</p>
            </div>
          </div>
          <div
            ref={transcriptRef}
            role="region"
            aria-label="Nội dung phụ đề"
            className="min-h-72 max-h-[65vh] overflow-y-auto px-5 py-3 focus-visible:outline-2 focus-visible:outline-ring"
            onScroll={(event) => {
              const element = event.currentTarget;
              const isFollowing = element.scrollHeight - element.scrollTop - element.clientHeight <= 48;
              followingRef.current = isFollowing;
              setFollowing(isFollowing);
            }}
          >
            <div className="sticky top-0 flex justify-end">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  followingRef.current = true;
                  setFollowing(true);
                  if (transcriptRef.current) transcriptRef.current.scrollTop = transcriptRef.current.scrollHeight;
                }}
              >
                <ArrowDown data-icon="inline-start" /> {following ? 'Đang theo dõi' : 'Đến mới nhất'}
              </Button>
            </div>
            {content.segments.length ? (
              <ol className="flex flex-col">
                {content.segments.map((segment) => {
                  const translation = translations.get(segment.id);
                  return (
                    <li key={segment.id} className="border-b py-2 last:border-b-0">
                      <TranscriptSegment
                        speaker={nameFor(segment.speaker)}
                        speakerIndex={segment.speaker}
                        time={formatClock(segment.startMs / 1000)}
                        text={segment.text}
                        translation={translation?.text}
                        translationLang={translation?.lang}
                      />
                    </li>
                  );
                })}
              </ol>
            ) : (
              <div className="px-6 py-12 text-center">
                <Captions aria-hidden="true" className="mx-auto size-8 text-muted-foreground" />
                <p className="mt-4 font-medium">Chưa có nội dung để hiển thị</p>
                <p className="mt-2 text-sm text-muted-foreground">
                  Phụ đề sẽ xuất hiện khi người tổ chức chia sẻ nội dung.
                </p>
              </div>
            )}
          </div>
        </section>

        <aside aria-label="Thông tin cuộc trò chuyện" className="flex min-w-0 flex-col gap-4">
          <section aria-labelledby="speaker-title" className="rounded-2xl border bg-card p-5">
            <div className="flex items-center gap-2 text-muted-foreground">
              <AudioLines aria-hidden="true" className="size-4" />
              <h2 id="speaker-title" className="text-sm font-semibold">
                Người đang nói
              </h2>
            </div>
            <p className="mt-4 font-semibold" aria-live="polite">
              {speakingSpeaker === null ? 'Chưa xác định' : nameFor(speakingSpeaker)}
            </p>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
              {speakingSpeaker === null ? 'Thông tin xuất hiện khi có giọng nói.' : 'Đang phát biểu'}
            </p>
          </section>
          <section aria-labelledby="summary-title" className="rounded-2xl border bg-card p-5">
            <h2 id="summary-title" className="font-semibold">
              {content.summary?.minutes?.title || 'Tóm tắt'}
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
              {summaryText || 'Tóm tắt sẽ xuất hiện tại đây khi có nội dung.'}
            </p>
          </section>
          {lifecycle.length ? (
            <section className="rounded-2xl border bg-card p-5">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <Clock3 aria-hidden="true" className="size-4" /> Hoạt động chia sẻ
              </h2>
              <ul className="mt-3 flex flex-col gap-2 text-sm text-muted-foreground" aria-label="Lịch sử chia sẻ">
                {lifecycle.map((item, index) => (
                  <li key={`${item}-${index}`}>{item}</li>
                ))}
              </ul>
            </section>
          ) : null}
        </aside>
      </div>
    </main>
  );
}
