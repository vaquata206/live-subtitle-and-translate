'use client';

import { AlertCircle, CalendarClock, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import styles from './meetings-list.module.css';

type Meeting = {
  id: string;
  title: string;
  platform: string | null;
  status: 'live' | 'ended';
  startedAt: string;
  endedAt: string | null;
};

function errorText(status: number) {
  if (status === 401) return 'Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.';
  if (status === 403) return 'Tài khoản chưa được cấp quyền xem danh sách cuộc họp.';
  return 'Không tải được danh sách cuộc họp. Hãy thử lại.';
}

export function MeetingsList({ timezone }: { timezone: string }) {
  const [requestResult, setRequestResult] = useState<{
    key: number;
    meetings?: Meeting[];
    error?: string;
  } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const currentResult = requestResult?.key === reloadKey ? requestResult : null;
  const meetings = currentResult?.meetings ?? null;
  const error = currentResult?.error ?? '';
  const loading = currentResult === null;
  const dateFormatter = new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: timezone,
  });

  useEffect(() => {
    const controller = new AbortController();

    fetch('/api/meetings?limit=50&offset=0', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          setRequestResult({ key: reloadKey, error: errorText(response.status) });
          return;
        }
        const result = (await response.json()) as { meetings: Meeting[] };
        setRequestResult({ key: reloadKey, meetings: result.meetings });
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return;
        setRequestResult({ key: reloadKey, error: 'Không thể kết nối để tải danh sách cuộc họp. Hãy thử lại.' });
      });

    return () => controller.abort();
  }, [reloadKey]);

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

      <div className={styles.listHeading}>
        <h2>Cuộc họp đã ghi nhận</h2>
        <span>Tối đa 50 cuộc họp</span>
      </div>

      {loading && meetings === null ? (
        <p className={styles.notice} role="status">
          Đang tải cuộc họp…
        </p>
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
                <h3>{meeting.title}</h3>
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
        <p className={styles.emptyState} role="status">
          Chưa có cuộc họp nào được ghi nhận.
        </p>
      ) : null}
    </section>
  );
}
