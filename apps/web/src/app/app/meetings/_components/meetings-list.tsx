'use client';

import { AlertCircle, CalendarClock, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { MeetingsResultsSkeleton } from './meetings-loading';
import styles from './meetings-list.module.css';

const PAGE_SIZE = 20;
const MAX_OFFSET = 10_000;
type MeetingStatus = 'live' | 'ended';

type Meeting = {
  id: string;
  title: string;
  platform: string | null;
  status: MeetingStatus;
  startedAt: string;
  endedAt: string | null;
};

function errorText(status: number) {
  if (status === 401) return 'Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.';
  if (status === 403) return 'Tài khoản chưa được cấp quyền xem danh sách cuộc họp.';
  return 'Không tải được danh sách cuộc họp. Hãy thử lại.';
}

export function MeetingsList({ timezone }: { timezone: string }) {
  const [status, setStatus] = useState<MeetingStatus>('live');
  const [offset, setOffset] = useState(0);
  const [requestResult, setRequestResult] = useState<{
    key: string;
    status: MeetingStatus;
    offset: number;
    meetings?: Meeting[];
    error?: string;
  } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const tabRefs = useRef<Record<MeetingStatus, HTMLButtonElement | null>>({ live: null, ended: null });
  const requestKey = `${status}:${offset}:${reloadKey}`;
  const currentResult = requestResult?.key === requestKey ? requestResult : null;
  const loading = currentResult === null;
  const displayedResult = currentResult ?? (loading && requestResult?.meetings ? requestResult : null);
  const results = displayedResult?.meetings ?? null;
  const meetings = results?.slice(0, PAGE_SIZE) ?? null;
  const displayedOffset = displayedResult?.offset ?? offset;
  const hasNext = (results?.length ?? 0) > PAGE_SIZE && displayedOffset < MAX_OFFSET;
  const error = currentResult?.error ?? '';
  const dateFormatter = new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: timezone,
  });

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ status, limit: String(PAGE_SIZE + 1), offset: String(offset) });

    fetch(`/api/meetings?${params}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          if (!controller.signal.aborted) {
            setRequestResult({ key: requestKey, status, offset, error: errorText(response.status) });
          }
          return;
        }
        const result = (await response.json()) as { meetings: Meeting[] };
        if (!controller.signal.aborted)
          setRequestResult({ key: requestKey, status, offset, meetings: result.meetings });
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted || (cause instanceof DOMException && cause.name === 'AbortError')) return;
        setRequestResult({
          key: requestKey,
          status,
          offset,
          error: 'Không thể kết nối để tải danh sách cuộc họp. Hãy thử lại.',
        });
      });

    return () => controller.abort();
  }, [status, offset, requestKey]);

  function selectStatus(next: MeetingStatus) {
    setStatus(next);
    setOffset(0);
  }

  function handleTabKey(event: KeyboardEvent<HTMLButtonElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 'live' : event.key === 'End' ? 'ended' : status === 'live' ? 'ended' : 'live';
    selectStatus(next);
    tabRefs.current[next]?.focus();
  }

  return (
    <section className={styles.page} aria-labelledby="meetings-title">
      <header className={styles.header}>
        <div>
          <p className={styles.intro}>Không gian làm việc</p>
          <h1 id="meetings-title">Cuộc họp</h1>
          <p className={styles.subtitle}>Danh sách chỉ gồm thông tin cuộc họp; nội dung được bảo vệ riêng.</p>
        </div>
        <CalendarClock size={30} aria-hidden="true" />
      </header>

      <div className={styles.tabs} role="tablist" aria-label="Trạng thái cuộc họp">
        {(['live', 'ended'] as const).map((value) => (
          <button
            key={value}
            ref={(element) => {
              tabRefs.current[value] = element;
            }}
            type="button"
            role="tab"
            id={`meetings-tab-${value}`}
            aria-controls="meetings-panel"
            aria-selected={status === value}
            tabIndex={status === value ? 0 : -1}
            onClick={() => selectStatus(value)}
            onKeyDown={handleTabKey}
          >
            {value === 'live' ? 'Đang diễn ra' : 'Đã kết thúc'}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="meetings-panel" aria-labelledby={`meetings-tab-${status}`} tabIndex={0}>
        {loading && (
          <p className={styles.loadingLabel} role="status">
            {meetings ? 'Đang cập nhật, tạm hiển thị kết quả trước đó…' : 'Đang tải cuộc họp…'}
          </p>
        )}
        {loading && !meetings ? (
          <MeetingsResultsSkeleton />
        ) : error ? (
          <div className={styles.errorState} role="alert">
            <AlertCircle size={20} aria-hidden="true" />
            <p>{error}</p>
            <button type="button" onClick={() => setReloadKey((value) => value + 1)}>
              <RefreshCw size={16} aria-hidden="true" />
              Thử lại
            </button>
          </div>
        ) : meetings?.length ? (
          <ul className={styles.meetingList} aria-busy={loading}>
            {meetings.map((meeting) => (
              <li className={styles.meeting} key={meeting.id}>
                <div className={styles.meetingMark} aria-hidden="true">
                  <span className={meeting.status === 'live' ? styles.liveDot : styles.endedDot} />
                </div>
                <div className={styles.meetingBody}>
                  <h3>
                    <Link href={`/app/meetings/${encodeURIComponent(meeting.id)}`}>{meeting.title}</Link>
                  </h3>
                  <p>
                    {meeting.platform || 'Không rõ nền tảng'}
                    <span aria-hidden="true"> · </span>
                    {dateFormatter.format(new Date(meeting.startedAt))}
                  </p>
                </div>
                <span className={meeting.status === 'live' ? styles.liveStatus : styles.endedStatus}>
                  {meeting.status === 'live' ? 'Đang diễn ra' : 'Đã kết thúc'}
                </span>
              </li>
            ))}
          </ul>
        ) : meetings ? (
          <p className={styles.emptyState} role="status" aria-busy={loading}>
            {displayedResult?.status === 'live' ? 'Không có cuộc họp đang diễn ra.' : 'Chưa có cuộc họp đã kết thúc.'}
          </p>
        ) : null}
        {meetings && !error && (
          <nav className={styles.pagination} aria-label="Phân trang cuộc họp">
            <button
              type="button"
              disabled={loading || offset === 0}
              onClick={() => setOffset((value) => value - PAGE_SIZE)}
            >
              Trang trước
            </button>
            <span>Trang {displayedOffset / PAGE_SIZE + 1}</span>
            <button
              type="button"
              disabled={loading || !hasNext}
              onClick={() => setOffset((value) => value + PAGE_SIZE)}
            >
              Trang sau
            </button>
          </nav>
        )}
      </div>
    </section>
  );
}
