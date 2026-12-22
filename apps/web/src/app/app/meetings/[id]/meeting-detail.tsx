'use client';

import type { MeetingMinutes } from '@lst/core/types';
import { ExtensionShareResponseSchema } from '@lst/protocol/auth';
import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import styles from './meeting-detail.module.css';

type Meeting = {
  id: string;
  ownerId: string;
  title: string;
  platform: string | null;
  status: 'live' | 'ended';
  sourceLanguage: string;
  startedAt: string;
  endedAt: string | null;
};

type Content = {
  segments: Array<{
    id: string;
    seq: number;
    speakerIdx: number | null;
    startMs: number;
    text: string;
    lang: string | null;
  }>;
  translations: Array<{ segmentId: string; lang: string; text: string }>;
  summary: { liveText: string | null; minutes: MeetingMinutes | null } | null;
};

type Result = {
  key: string;
  meeting?: Meeting;
  content?: Content;
  contentPending?: boolean;
  error?: string;
  contentError?: string;
};

export function MeetingDetail({
  id,
  actorId,
  timezone,
  canShare,
}: {
  id: string;
  actorId: string;
  timezone: string;
  canShare: boolean;
}) {
  const [result, setResult] = useState<Result | null>(null);
  const [retry, setRetry] = useState(0);
  const requestKey = `${id}:${retry}`;
  const current = result?.key === requestKey ? result : null;

  useEffect(() => {
    const controller = new AbortController();
    const endpoint = `/api/meetings/${encodeURIComponent(id)}`;

    async function load() {
      try {
        const response = await fetch(endpoint, { signal: controller.signal });
        if (!response.ok) {
          setResult({
            key: requestKey,
            error: response.status === 404 ? 'Không tìm thấy cuộc họp.' : 'Không thể xem thông tin cuộc họp.',
          });
          return;
        }
        const { meeting } = (await response.json()) as { meeting: Meeting };
        if (meeting.ownerId !== actorId) {
          setResult({ key: requestKey, meeting, contentError: 'Bạn chỉ có thể xem thông tin của cuộc họp này.' });
          return;
        }
        setResult({ key: requestKey, meeting, contentPending: true });
        try {
          const contentResponse = await fetch(`${endpoint}/content`, { signal: controller.signal });
          if (!contentResponse.ok) {
            const body = (await contentResponse.json()) as { error?: string };
            const contentError =
              body.error === 'retention_expired'
                ? 'Nội dung đã hết thời hạn lưu trữ của gói hoặc thiếu thời điểm kết thúc.'
                : contentResponse.status === 403
                  ? 'Tài khoản chưa được cấp quyền xem nội dung cuộc họp.'
                  : 'Không tải được nội dung cuộc họp. Hãy thử lại.';
            setResult({ key: requestKey, meeting, contentError });
            return;
          }
          const content = (await contentResponse.json()) as Content;
          setResult({ key: requestKey, meeting, content });
        } catch {
          if (controller.signal.aborted) return;
          setResult({ key: requestKey, meeting, contentError: 'Không thể kết nối để tải nội dung. Hãy thử lại.' });
        }
      } catch {
        if (controller.signal.aborted) return;
        setResult({ key: requestKey, error: 'Không thể kết nối để tải thông tin cuộc họp. Hãy thử lại.' });
      }
    }

    void load();
    return () => controller.abort();
  }, [id, actorId, requestKey]);

  const formatter = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short', timeZone: timezone });
  const meeting = current?.meeting;
  const translations = new Map<string, Content['translations']>();
  for (const translation of current?.content?.translations ?? []) {
    const items = translations.get(translation.segmentId) ?? [];
    items.push(translation);
    translations.set(translation.segmentId, items);
  }

  return (
    <div className={styles.page}>
      <Link href="/app/meetings" className={styles.back}>
        Quay lại cuộc họp
      </Link>
      {!current ? (
        <p role="status">Đang tải thông tin cuộc họp…</p>
      ) : current.error ? (
        <div className={styles.notice} role="alert">
          <p>{current.error}</p>
          <button type="button" onClick={() => setRetry((value) => value + 1)}>
            Thử lại
          </button>
        </div>
      ) : meeting ? (
        <>
          <header className={styles.header}>
            <p className={styles.status}>{meeting.status === 'live' ? 'Đang diễn ra' : 'Đã kết thúc'}</p>
            <h1>{meeting.title}</h1>
          </header>
          <section aria-labelledby="meeting-info">
            <h2 id="meeting-info">Thông tin cuộc họp</h2>
            <dl className={styles.metadata}>
              <div>
                <dt>Nền tảng</dt>
                <dd>{meeting.platform || 'Không rõ'}</dd>
              </div>
              <div>
                <dt>Ngôn ngữ nguồn</dt>
                <dd>{meeting.sourceLanguage}</dd>
              </div>
              <div>
                <dt>Bắt đầu</dt>
                <dd>{formatter.format(new Date(meeting.startedAt))}</dd>
              </div>
              <div>
                <dt>Kết thúc</dt>
                <dd>{meeting.endedAt ? formatter.format(new Date(meeting.endedAt)) : 'Chưa có'}</dd>
              </div>
            </dl>
          </section>
          {current.contentPending ? (
            <p role="status">Đang tải nội dung cuộc họp…</p>
          ) : current.contentError ? (
            <div className={styles.notice} role="status">
              <p>{current.contentError}</p>
              {meeting.ownerId === actorId && (
                <button type="button" onClick={() => setRetry((value) => value + 1)}>
                  Thử lại
                </button>
              )}
            </div>
          ) : current.content ? (
            <>
              <section aria-labelledby="meeting-transcript">
                <h2 id="meeting-transcript">Phụ đề và bản dịch</h2>
                {current.content.segments.length ? (
                  <ol className={styles.transcript}>
                    {current.content.segments.map((segment) => (
                      <li key={segment.id}>
                        <p className={styles.speaker}>
                          {segment.speakerIdx === null ? 'Người nói' : `Người nói ${segment.speakerIdx + 1}`}
                          {' · '}
                          {formatTime(segment.startMs)}
                        </p>
                        <p>{segment.text}</p>
                        {translations.get(segment.id)?.map((translation) => (
                          <p key={translation.lang} className={styles.translation}>
                            <span>{translation.lang}: </span>
                            {translation.text}
                          </p>
                        ))}
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className={styles.empty}>Chưa có phụ đề cho cuộc họp này.</p>
                )}
              </section>
              <Minutes
                minutes={current.content.summary?.minutes ?? null}
                liveText={current.content.summary?.liveText ?? null}
              />
            </>
          ) : null}
          {meeting.ownerId === actorId && meeting.status === 'live' && <ShareMeeting id={id} canShare={canShare} />}
        </>
      ) : null}
    </div>
  );
}

function formatTime(milliseconds: number) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function Minutes({ minutes, liveText }: { minutes: MeetingMinutes | null; liveText: string | null }) {
  return (
    <section className={styles.minutes} aria-labelledby="meeting-minutes">
      <h2 id="meeting-minutes">Biên bản</h2>
      {minutes ? (
        <>
          <h3>{minutes.title}</h3>
          <p>{minutes.summary}</p>
          {minutes.participants.length > 0 && (
            <p>
              <strong>Người tham gia:</strong> {minutes.participants.join(', ')}
            </p>
          )}
          {minutes.topics.map((topic, index) => (
            <div key={`${topic.title}-${index}`}>
              <h4>{topic.title}</h4>
              <ul>
                {topic.points.map((point, i) => (
                  <li key={i}>{point}</li>
                ))}
              </ul>
            </div>
          ))}
          {minutes.decisions.length > 0 && (
            <div>
              <h4>Quyết định</h4>
              <ul>
                {minutes.decisions.map((item, i) => (
                  <li key={i}>{item.text}</li>
                ))}
              </ul>
            </div>
          )}
          {minutes.actionItems.length > 0 && (
            <div>
              <h4>Công việc cần thực hiện</h4>
              <ul>
                {minutes.actionItems.map((item, i) => (
                  <li key={i}>
                    {item.task}
                    {item.owner && ` — ${item.owner}`}
                    {item.due && ` (${item.due})`}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {minutes.openQuestions.length > 0 && (
            <div>
              <h4>Câu hỏi còn mở</h4>
              <ul>
                {minutes.openQuestions.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            </div>
          )}
          {minutes.nextSteps.length > 0 && (
            <div>
              <h4>Bước tiếp theo</h4>
              <ul>
                {minutes.nextSteps.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            </div>
          )}
        </>
      ) : liveText ? (
        <p>{liveText}</p>
      ) : (
        <p className={styles.empty}>Chưa có biên bản cho cuộc họp này.</p>
      )}
    </section>
  );
}

function ShareMeeting({ id, canShare }: { id: string; canShare: boolean }) {
  const [pin, setPin] = useState('');
  const [legacyPin, setLegacyPin] = useState('');
  const [slug, setSlug] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setSlug('');
    setPin('');
    try {
      const response = await fetch(`/api/meetings/${encodeURIComponent(id)}/share`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(legacyPin ? { legacyPin } : {}),
      });
      if (!response.ok) {
        if (response.status === 409) {
          const body: unknown = await response.json();
          const code = body && typeof body === 'object' && 'error' in body ? body.error : '';
          setError(
            code === 'legacy_pin_required'
              ? 'Chia sẻ cũ cần PIN gốc. Hãy nhập PIN cũ rồi thử lại.'
              : code === 'invalid_pin'
                ? 'PIN cũ không đúng.'
                : 'Chia sẻ đã kết thúc, bị thu hồi hoặc hết hạn; không thể kích hoạt lại.',
          );
          return;
        }
        setError(
          response.status === 403
            ? 'Gói hiện tại không cho phép chia sẻ cuộc họp.'
            : 'Không tạo được liên kết. Hãy thử lại.',
        );
        return;
      }
      const result = ExtensionShareResponseSchema.safeParse(await response.json());
      if (!result.success) {
        setError('Máy chủ trả kết quả chia sẻ không hợp lệ.');
        return;
      }
      // Display only the canonical server PIN; recovery input never selects a new PIN.
      setSlug(result.data.slug);
      setPin(result.data.pin);
      setLegacyPin('');
    } catch {
      setError('Không thể kết nối để tạo liên kết. Hãy thử lại.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.share} aria-labelledby="meeting-share">
      <h2 id="meeting-share">Chia sẻ cuộc họp</h2>
      {canShare ? (
        <>
          <p>Máy chủ tạo mã PIN. Gửi mã cùng liên kết cho người xem; không thể đổi mã PIN.</p>
          <form onSubmit={(event) => void submit(event)}>
            <label htmlFor="meeting-share-pin">PIN cũ (chỉ nhập khi khôi phục chia sẻ cũ)</label>
            <input
              id="meeting-share-pin"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              pattern="[0-9]{6,12}"
              minLength={6}
              maxLength={12}
              value={legacyPin}
              onChange={(event) => setLegacyPin(event.target.value)}
            />
            <button type="submit" disabled={busy}>
              {busy ? 'Đang tạo…' : 'Tạo hoặc lấy lại chia sẻ'}
            </button>
          </form>
          {error && <p role="alert">{error}</p>}
          {slug && (
            <p role="status">
              Liên kết chia sẻ: <Link href={`/m/${encodeURIComponent(slug)}`}>{`/m/${slug}`}</Link>
              <br />
              Mã PIN: <strong>{pin}</strong>
            </p>
          )}
        </>
      ) : (
        <p>
          🔒 Gói hiện tại chưa hỗ trợ chia sẻ. <Link href="/#goi-cuoc">Nâng cấp</Link>
        </p>
      )}
    </section>
  );
}
