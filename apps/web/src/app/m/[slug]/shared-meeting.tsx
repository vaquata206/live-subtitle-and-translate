'use client';

import { formatClock } from '@lst/core/transcript/export';
import { speakerLabel } from '@lst/core/transcript/session';
import { ViewerEvent } from '@lst/protocol';
import { Badge, Button, Input, Label, ResponsiveSplit, TranscriptSegment } from '@lst/ui';
import {
  ArrowDown,
  AudioLines,
  CalendarCheck,
  Captions,
  CircleAlert,
  LoaderCircle,
  LockKeyhole,
  Radio,
  RefreshCw,
  ShieldCheck,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';

interface SharedContent {
  meeting: { id: string; title: string; status: 'live' | 'ended'; startedAt: string; endedAt: string | null };
  shareStatus?: 'active' | 'paused';
  hostName?: string | null;
  speakers?: Record<string, string>;
  segments: Array<{ id: string; seq?: number; speaker: number | null; startMs: number; text: string }>;
  translations: Array<{ segmentId: string; lang: string; text: string }>;
  summary: { liveText?: string | null; minutes?: { title: string; summary: string } | null } | null;
  grantToken: string;
  grantExpiresAt: string;
}

type LifecycleEvent = { action: 'paused' | 'resumed'; revision: number; at: number; afterSeq?: number };

async function isMeetingEnded(slug: string, signal?: AbortSignal) {
  const response = await fetch(`/api/public/meetings/${encodeURIComponent(slug)}/status`, {
    cache: 'no-store',
    signal,
  });
  if (response.status === 410) return true;
  if (response.status === 204) return false;
  throw new Error('Không thể kiểm tra trạng thái cuộc họp. Vui lòng thử lại.');
}

function buildTimeline(segments: SharedContent['segments'], lifecycle: LifecycleEvent[], meetingStart: string) {
  const startedAt = Date.parse(meetingStart);
  const sequenced = segments.filter((segment) => segment.seq !== undefined).sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  const unsequenced = segments.filter((segment) => segment.seq === undefined).sort((a, b) => a.startMs - b.startMs);
  const orderedSegments: SharedContent['segments'] = [];
  let sequencedIndex = 0;
  let unsequencedIndex = 0;
  // Keep durable ordering while placing legacy segments by their timestamps.
  while (sequencedIndex < sequenced.length || unsequencedIndex < unsequenced.length) {
    const known = sequenced[sequencedIndex];
    const legacy = unsequenced[unsequencedIndex];
    if (known && (!legacy || known.startMs <= legacy.startMs)) {
      orderedSegments.push(known);
      sequencedIndex++;
    } else if (legacy) {
      orderedSegments.push(legacy);
      unsequencedIndex++;
    }
  }
  const timeline = [
    ...orderedSegments.map((segment, index) => ({ type: 'segment' as const, order: index * 2 + 1, segment })),
    ...lifecycle.map((event) => {
      let boundary = -1;
      const afterSeq = event.afterSeq;
      if (afterSeq !== undefined) {
        boundary = orderedSegments.findIndex((segment) => segment.seq !== undefined && segment.seq > afterSeq);
        if (boundary < 0) {
          for (let index = orderedSegments.length - 1; index >= 0; index--) {
            const seq = orderedSegments[index]?.seq;
            if (seq !== undefined && seq <= afterSeq) {
              boundary = index + 1;
              while (
                boundary < orderedSegments.length &&
                orderedSegments[boundary]?.seq === undefined &&
                startedAt + (orderedSegments[boundary]?.startMs ?? 0) <= event.at
              ) {
                boundary++;
              }
              break;
            }
          }
        }
      }
      if (boundary < 0) {
        boundary = orderedSegments.findIndex((segment) => startedAt + segment.startMs > event.at);
        if (boundary < 0) boundary = orderedSegments.length;
      }
      return { type: 'lifecycle' as const, order: boundary * 2, event };
    }),
  ];
  return timeline.sort(
    (a, b) =>
      a.order - b.order || (a.type === 'lifecycle' && b.type === 'lifecycle' ? a.event.revision - b.event.revision : 0),
  );
}

export function SharedMeeting({ slug }: { slug: string }) {
  const [pin, setPin] = useState('');
  const [access, setAccess] = useState<'checking' | 'available' | 'ended' | 'error'>('checking');
  const [statusAttempt, setStatusAttempt] = useState(0);
  const [content, setContent] = useState<SharedContent | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [lifecycle, setLifecycle] = useState<LifecycleEvent[]>([]);
  const [viewers, setViewers] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [speakerFilter, setSpeakerFilter] = useState('all');
  const [viewMode, setViewMode] = useState<'bilingual' | 'original' | 'translation'>('bilingual');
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
  const segments = content?.segments;
  const meetingStart = content?.meeting.startedAt;
  const timeline = useMemo(
    () => (segments && meetingStart ? buildTimeline(segments, lifecycle, meetingStart) : []),
    [segments, lifecycle, meetingStart],
  );
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        setAccess('checking');
        const ended = await isMeetingEnded(slug, controller.signal);
        if (!controller.signal.aborted) setAccess(ended ? 'ended' : 'available');
      } catch {
        if (!controller.signal.aborted) setAccess('error');
      }
    })();
    return () => controller.abort();
  }, [slug, statusAttempt]);

  useEffect(() => {
    const transcript = transcriptRef.current;
    if (transcript && followingRef.current) transcript.scrollTop = transcript.scrollHeight;
  }, [content?.segments, content?.translations, lifecycle, search, speakerFilter, viewMode]);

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
              const segment = {
                ...payload.segment,
                seq: payload.seq,
                startMs: Math.round(payload.segment.start * 1000),
              };
              setContent((current) =>
                current
                  ? {
                      ...current,
                      segments: [
                        ...current.segments.filter((item) => item.id !== segment.id),
                        {
                          ...segment,
                          seq: segment.seq ?? current.segments.find((item) => item.id === segment.id)?.seq,
                        },
                      ].sort((a, b) => a.startMs - b.startMs),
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
              setLifecycle((items) =>
                items.some((item) => item.revision === payload.revision) ? items : [...items, payload],
              );
              active = payload.action === 'resumed' && !ended;
              if (!ended) setStreamStatus(payload.action === 'paused' ? 'paused' : 'live');
              if (payload.action === 'paused') clearSpeaking();
            } else if (payload.type === 'status') {
              ended = payload.status === 'ended';
              active = payload.status === 'live';
              setStreamStatus(payload.status === 'ended' ? 'ended' : payload.status === 'paused' ? 'paused' : 'live');
              if (payload.status !== 'live') clearSpeaking();
            } else if (payload.type === 'viewers') {
              setViewers(payload.count);
            }
          }
        }
        if (!controller.signal.aborted) {
          clearSpeaking();
          setViewers(null);
          setStreamStatus(ended ? 'ended' : 'disconnected');
        }
      } catch {
        if (!controller.signal.aborted) {
          clearSpeaking();
          setViewers(null);
          setStreamStatus(ended ? 'ended' : 'disconnected');
          if (!ended) setError('Không thể kết nối luồng cuộc họp. Hãy thử kết nối lại.');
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
      if (response.status === 404 && (await isMeetingEnded(slug))) {
        setAccess('ended');
        return;
      }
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

  if (access !== 'available') {
    const StatusIcon = access === 'checking' ? LoaderCircle : access === 'ended' ? CalendarCheck : CircleAlert;
    return (
      <main className="flex min-h-screen flex-col bg-background">
        <header className="mx-auto w-full max-w-6xl px-5 py-6 sm:px-8">
          <Link
            href="/"
            className="inline-flex items-center gap-3 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
          >
            <span className="flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground">
              <AudioLines aria-hidden="true" />
            </span>
            <span className="text-sm font-semibold">Live Subtitles</span>
          </Link>
        </header>

        <section className="mx-auto grid w-full max-w-6xl flex-1 items-center gap-10 px-5 pb-16 sm:px-8 lg:grid-cols-2 lg:gap-16">
          <div className="max-w-xl py-4">
            <Badge variant="secondary">Liên kết xem cuộc họp</Badge>
            <div role={access === 'checking' ? 'status' : undefined}>
              <h1 className="mt-5 text-3xl font-semibold leading-tight sm:text-4xl">
                {access === 'checking'
                  ? 'Đang kiểm tra cuộc họp…'
                  : access === 'ended'
                    ? 'Cuộc họp đã kết thúc'
                    : 'Không thể kiểm tra cuộc họp'}
              </h1>
              <p
                role={access === 'error' ? 'alert' : undefined}
                className="mt-4 max-w-md text-base leading-relaxed text-muted-foreground"
              >
                {access === 'checking'
                  ? 'Vui lòng đợi trong giây lát. Chúng tôi đang kiểm tra liên kết của bạn.'
                  : access === 'ended'
                    ? 'Phiên chia sẻ trực tiếp đã khép lại, nên nội dung không còn khả dụng qua liên kết này.'
                    : 'Không thể kiểm tra liên kết lúc này. Hãy thử lại sau ít phút.'}
              </p>
            </div>
            {access === 'ended' ? (
              <>
                <Button asChild size="lg" className="mt-7">
                  <Link href="/">Về trang chủ</Link>
                </Button>
                <p className="mt-8 max-w-md border-t pt-5 text-sm leading-relaxed text-muted-foreground">
                  Cần trợ giúp? Hãy liên hệ người tổ chức cuộc họp.
                </p>
              </>
            ) : access === 'error' ? (
              <Button size="lg" className="mt-7" onClick={() => setStatusAttempt((attempt) => attempt + 1)}>
                <RefreshCw data-icon="inline-start" /> Thử lại
              </Button>
            ) : null}
          </div>

          <div
            aria-hidden="true"
            className="relative flex min-h-64 items-center justify-center overflow-hidden rounded-3xl bg-secondary p-8 sm:min-h-80 sm:p-12"
          >
            <svg viewBox="0 0 360 240" fill="none" className="w-full max-w-sm">
              <rect x="22" y="24" width="298" height="186" rx="20" fill="var(--card)" />
              <path d="M22 76h298" stroke="var(--border)" strokeWidth="2" />
              <circle cx="51" cy="50" r="13" fill="var(--secondary)" />
              <path d="M46 50h10m-5-5v10" stroke="var(--primary)" strokeWidth="2" strokeLinecap="round" />
              <path d="M78 45h86m-86 10h52" stroke="var(--border)" strokeWidth="6" strokeLinecap="round" />
              <circle cx="57" cy="110" r="12" fill="var(--secondary)" />
              <path
                d="M81 105h161m-161 15h117"
                stroke="var(--foreground)"
                strokeOpacity=".2"
                strokeWidth="7"
                strokeLinecap="round"
              />
              <path
                d="M81 142h139m-139 15h90"
                stroke="var(--primary)"
                strokeOpacity=".45"
                strokeWidth="7"
                strokeLinecap="round"
              />
              <path d="M49 182h161" stroke="var(--border)" strokeWidth="5" strokeLinecap="round" />
            </svg>
            <span className="absolute bottom-8 right-8 flex size-16 items-center justify-center rounded-2xl border-4 border-secondary bg-primary text-primary-foreground sm:bottom-12 sm:right-12">
              <StatusIcon className={access === 'checking' ? 'motion-safe:animate-spin' : undefined} />
            </span>
          </div>
        </section>
      </main>
    );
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
  const speakerIndexes = Array.from(
    new Set([
      ...content.segments.flatMap((segment) => (segment.speaker === null ? [] : [segment.speaker])),
      ...(speakingSpeaker === null ? [] : [speakingSpeaker]),
      ...Object.keys(content.speakers ?? {})
        .map(Number)
        .filter((index) => Number.isInteger(index) && index >= 0 && index <= 99),
    ]),
  ).sort((a, b) => a - b);
  const query = search.trim().toLocaleLowerCase('vi');
  const filteredSegments = content.segments.filter((segment) => {
    if (speakerFilter !== 'all' && String(segment.speaker) !== speakerFilter) return false;
    const translation = translations.get(segment.id);
    return !query || `${segment.text} ${translation?.text ?? ''}`.toLocaleLowerCase('vi').includes(query);
  });
  const visibleSegmentIds = new Set(filteredSegments.map((segment) => segment.id));
  const visibleTimeline = timeline.filter(
    (item) => item.type === 'lifecycle' || visibleSegmentIds.has(item.segment.id),
  );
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
      <div className="mx-auto w-full max-w-7xl flex-1 px-5 py-5 sm:px-8">
        <ResponsiveSplit
          handleLabel="Điều chỉnh kích thước hai phần"
          primary={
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
              <div className="grid gap-3 border-b px-5 py-4 sm:grid-cols-2 xl:grid-cols-3">
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Label htmlFor="viewer-search">Tìm nội dung</Label>
                  <Input
                    id="viewer-search"
                    type="search"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Tìm trong phụ đề"
                  />
                </div>
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Label htmlFor="viewer-speaker">Người nói</Label>
                  <select
                    id="viewer-speaker"
                    value={speakerFilter}
                    onChange={(event) => setSpeakerFilter(event.target.value)}
                    className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  >
                    <option value="all">Tất cả người nói</option>
                    {speakerIndexes.map((speaker) => (
                      <option value={speaker} key={speaker}>
                        {nameFor(speaker)}
                      </option>
                    ))}
                    {content.segments.some((segment) => segment.speaker === null) ? (
                      <option value="null">Người nói chưa xác định</option>
                    ) : null}
                  </select>
                </div>
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Label htmlFor="viewer-mode">Chế độ xem</Label>
                  <select
                    id="viewer-mode"
                    value={viewMode}
                    onChange={(event) => {
                      const value = event.target.value;
                      if (value === 'bilingual' || value === 'original' || value === 'translation') setViewMode(value);
                    }}
                    className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  >
                    <option value="bilingual">Song ngữ</option>
                    <option value="original">Bản gốc</option>
                    <option value="translation">Bản dịch</option>
                  </select>
                </div>
              </div>
              {viewMode === 'translation' ? (
                <p className="px-5 pt-2 text-xs text-muted-foreground">Hiển thị bản gốc nếu chưa có bản dịch.</p>
              ) : null}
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
                {visibleTimeline.length ? (
                  <ol className="flex flex-col">
                    {visibleTimeline.map((item) => {
                      if (item.type === 'lifecycle') {
                        return (
                          <li
                            key={`lifecycle-${item.event.revision}`}
                            className="flex items-center gap-2 py-4 text-xs text-muted-foreground"
                          >
                            <time dateTime={new Date(item.event.at).toISOString()}>
                              {new Date(item.event.at).toLocaleTimeString('vi-VN', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </time>
                            <span>
                              {item.event.action === 'paused' ? 'Chia sẻ đã tạm dừng' : 'Chia sẻ đã tiếp tục'}
                            </span>
                          </li>
                        );
                      }
                      const segment = item.segment;
                      const translation = translations.get(segment.id);
                      return (
                        <li key={segment.id} className="border-b py-2 last:border-b-0">
                          <TranscriptSegment
                            speaker={nameFor(segment.speaker)}
                            speakerIndex={segment.speaker}
                            time={formatClock(segment.startMs / 1000)}
                            text={segment.text}
                            translation={translation?.text === segment.text ? undefined : translation?.text}
                            translationLang={translation?.lang}
                            mode={viewMode}
                          />
                        </li>
                      );
                    })}
                  </ol>
                ) : null}
                {!filteredSegments.length ? (
                  <div className="px-6 py-12 text-center">
                    <Captions aria-hidden="true" className="mx-auto size-8 text-muted-foreground" />
                    <p className="mt-4 font-medium">
                      {content.segments.length ? 'Không tìm thấy nội dung phù hợp' : 'Chưa có nội dung để hiển thị'}
                    </p>
                    <p className="mt-2 text-sm text-muted-foreground">
                      {content.segments.length
                        ? 'Hãy thử thay đổi bộ lọc hoặc từ khóa.'
                        : 'Phụ đề sẽ xuất hiện khi người tổ chức chia sẻ nội dung.'}
                    </p>
                  </div>
                ) : null}
              </div>
            </section>
          }
          secondary={
            <aside aria-label="Thông tin cuộc họp" className="flex min-w-0 flex-col gap-4">
              <section aria-labelledby="meeting-info-title" className="rounded-2xl border bg-card p-5">
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Users aria-hidden="true" className="size-4" />
                  <h2 id="meeting-info-title" className="text-sm font-semibold">
                    Thông tin cuộc họp
                  </h2>
                </div>
                <dl className="mt-4 flex flex-col gap-2 text-sm">
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">Chủ cuộc họp</dt>
                    <dd className="text-right font-medium">{content.hostName?.trim() || 'Chưa có tên'}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">Đang xem</dt>
                    <dd className="font-medium">{viewers === null ? 'Chưa có dữ liệu' : `${viewers} kết nối`}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">Người nói</dt>
                    <dd className="font-medium">{speakerIndexes.length}</dd>
                  </div>
                </dl>
                {speakerIndexes.length ? (
                  <ul aria-label="Danh sách người nói" className="mt-4 flex flex-wrap gap-2 border-t pt-4 text-sm">
                    {speakerIndexes.map((speaker) => (
                      <li key={speaker} className="max-w-full">
                        <Badge variant={speaker === speakingSpeaker ? 'live' : 'secondary'} className="max-w-full">
                          <span className="truncate">{nameFor(speaker)}</span>
                          {speaker === speakingSpeaker ? <span className="shrink-0">· Đang nói</span> : null}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-4 text-sm text-muted-foreground">Chưa xác định người nói.</p>
                )}
              </section>
              <section aria-labelledby="summary-title" className="rounded-2xl border bg-card p-5">
                <h2 id="summary-title" className="font-semibold">
                  Tóm tắt &amp; Biên bản
                </h2>
                {content.summary?.minutes?.title ? (
                  <p className="mt-3 text-sm font-medium">{content.summary.minutes.title}</p>
                ) : null}
                <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                  {summaryText || 'Tóm tắt và biên bản sẽ xuất hiện tại đây khi có nội dung.'}
                </p>
                <p className="mt-3 text-xs text-muted-foreground">
                  Các công cụ tóm tắt và tạo biên bản sẽ được bổ sung sau.
                </p>
              </section>
            </aside>
          }
        />
      </div>
    </main>
  );
}
