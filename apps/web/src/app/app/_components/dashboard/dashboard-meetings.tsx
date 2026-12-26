'use client';

import Link from 'next/link';
import { RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { DashboardMeetingsSkeleton } from './dashboard-loading';
import styles from './dashboard.module.css';

type Meeting = {
  id: string;
  title: string;
  platform: string | null;
  startedAt: string;
};

function isMeetingList(value: unknown): value is { meetings: Meeting[] } {
  if (!value || typeof value !== 'object' || !('meetings' in value) || !Array.isArray(value.meetings)) return false;
  return (
    value.meetings.length <= 4 &&
    value.meetings.every(
      (meeting: unknown) =>
        meeting !== null &&
        typeof meeting === 'object' &&
        'id' in meeting &&
        typeof meeting.id === 'string' &&
        'title' in meeting &&
        typeof meeting.title === 'string' &&
        'platform' in meeting &&
        (meeting.platform === null || typeof meeting.platform === 'string') &&
        'startedAt' in meeting &&
        typeof meeting.startedAt === 'string' &&
        !Number.isNaN(Date.parse(meeting.startedAt)),
    )
  );
}

export function DashboardMeetings({ canViewMeetings, timezone }: { canViewMeetings: boolean; timezone: string }) {
  const [result, setResult] = useState<{ key: number; meetings?: Meeting[]; error?: string } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const current = result?.key === reloadKey ? result : null;

  useEffect(() => {
    if (!canViewMeetings) return;
    const controller = new AbortController();
    fetch('/api/meetings?status=live&limit=4&offset=0', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          const error =
            response.status === 401
              ? 'Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.'
              : response.status === 403
                ? 'Tài khoản chưa được cấp quyền xem danh sách cuộc họp.'
                : 'Không tải được danh sách cuộc họp. Hãy thử lại.';
          setResult({ key: reloadKey, error });
          return;
        }
        const data: unknown = await response.json();
        if (!isMeetingList(data)) {
          setResult({ key: reloadKey, error: 'Dữ liệu cuộc họp nhận được không hợp lệ. Hãy thử lại.' });
          return;
        }
        setResult({ key: reloadKey, meetings: data.meetings });
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return;
        setResult({ key: reloadKey, error: 'Không thể kết nối để tải danh sách cuộc họp. Hãy thử lại.' });
      });

    return () => controller.abort();
  }, [canViewMeetings, reloadKey]);

  const dateFormatter = new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: timezone,
  });

  return (
    <section className={styles.meetingsSection} aria-labelledby="live-meetings-heading">
      <div className={styles.metricsHeading}>
        <div>
          <h2 id="live-meetings-heading">Cuộc họp đang diễn ra</h2>
          <p>Tối đa 4 cuộc họp. Chọn làm mới để cập nhật danh sách.</p>
        </div>
        {canViewMeetings && (
          <div className={styles.meetingsActions}>
            <button type="button" className={styles.refreshButton} onClick={() => setReloadKey((value) => value + 1)}>
              <RefreshCw size={15} aria-hidden="true" />
              Làm mới
            </button>
            <Link className={styles.meetingsLink} href="/app/meetings">
              Xem tất cả
            </Link>
          </div>
        )}
      </div>
      {!canViewMeetings ? (
        <p className={styles.notice} role="status">
          Tài khoản chưa được cấp quyền xem danh sách cuộc họp.
        </p>
      ) : !current ? (
        <div role="status">
          <span className="sr-only">Đang tải cuộc họp…</span>
          <DashboardMeetingsSkeleton />
        </div>
      ) : current.error ? (
        <div className={styles.errorState} role="alert">
          <p>{current.error}</p>
          <button type="button" onClick={() => setReloadKey((value) => value + 1)}>
            Thử lại
          </button>
        </div>
      ) : current.meetings?.length ? (
        <div className={styles.meetingTableScroll}>
          <table className={styles.meetingTable}>
            <thead>
              <tr>
                <th scope="col">Cuộc họp</th>
                <th scope="col">Nền tảng</th>
                <th scope="col">Bắt đầu</th>
                <th scope="col">Trạng thái</th>
              </tr>
            </thead>
            <tbody>
              {current.meetings.map((meeting) => (
                <tr key={meeting.id}>
                  <th scope="row">
                    <Link href={`/app/meetings/${encodeURIComponent(meeting.id)}`}>{meeting.title}</Link>
                  </th>
                  <td>{meeting.platform || 'Không rõ'}</td>
                  <td>{dateFormatter.format(new Date(meeting.startedAt))}</td>
                  <td>
                    <span className={styles.liveLabel}>
                      <span className={styles.liveDot} aria-hidden="true" />
                      Đang diễn ra
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className={styles.notice} role="status">
          Không có cuộc họp đang diễn ra.
        </p>
      )}
    </section>
  );
}
