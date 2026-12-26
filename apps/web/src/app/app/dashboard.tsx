'use client';

import Link from 'next/link';
import { AlertCircle, AudioLines, Captions, Check, LockKeyhole, RefreshCw, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Badge } from '@lst/ui/components/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@lst/ui/components/card';
import type { ReactNode } from 'react';
import { DashboardMeetings } from './dashboard-meetings';
import styles from './dashboard.module.css';

type MetricsResponse = {
  scope: 'own' | 'all';
  timezone: string;
  range: { startDate: string; endDate: string };
  metrics: { sttSeconds: number; sttMinutes: number; llmTokens: number; meetingCount: number };
};

type DashboardProps = {
  userName: string;
  timezone: string;
  metricsScope: 'own' | 'all';
  canReadMetrics: boolean;
  canViewMeetings: boolean;
  initialMonth: string;
  initialStartDate: string;
  initialEndDate: string;
  isAdmin: boolean;
  sttLimit: number;
  llmTokenLimit: number;
  canUseManagedStt: boolean;
  canUseManagedLlm: boolean;
  canPublishLive: boolean;
  canSharePinLink: boolean;
  extension: ReactNode;
};

function lastDayOfMonth(month: string) {
  const [year, value] = month.split('-').map(Number);
  return new Date(Date.UTC(year, value, 0)).getUTCDate();
}

function formatNumber(value: number, maximumFractionDigits = 0) {
  return new Intl.NumberFormat('vi-VN', { maximumFractionDigits }).format(value);
}

function formatMonth(month: string) {
  if (!/^\d{4}-\d{2}$/.test(month) || Number(month.slice(5, 7)) < 1 || Number(month.slice(5, 7)) > 12) {
    return 'tháng đã chọn';
  }
  return new Intl.DateTimeFormat('vi-VN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${month}-01T12:00:00.000Z`),
  );
}

function errorText(status: number) {
  if (status === 401) return 'Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.';
  if (status === 403) return 'Tài khoản chưa được cấp quyền xem số liệu này.';
  if (status === 400) return 'Khoảng thời gian chưa hợp lệ. Hãy kiểm tra ngày bắt đầu và kết thúc.';
  return 'Không tải được số liệu. Hãy thử lại.';
}

function quotaLabel(limit: number, unit: string) {
  if (limit === -1) return 'Không giới hạn';
  if (limit === 0) return 'Chưa có trong gói hiện tại';
  return `${formatNumber(limit)} ${unit} / tháng`;
}

function FeatureStatus({
  title,
  description,
  enabled,
  isAdmin,
}: {
  title: string;
  description: string;
  enabled: boolean;
  isAdmin: boolean;
}) {
  return (
    <article className={`${styles.feature} ${enabled ? styles.featureEnabled : styles.featureLocked}`}>
      <span className={styles.featureIcon} aria-hidden="true">
        {enabled ? <Check size={18} /> : <LockKeyhole size={18} />}
      </span>
      <div className={styles.featureCopy}>
        <h3>{title}</h3>
        <p>{description}</p>
        <p className={styles.featureState}>
          {enabled ? (isAdmin ? 'Được mở cho quản trị viên' : 'Đã bật trong gói') : 'Chưa có trong gói hiện tại'}
        </p>
      </div>
      {!enabled && (
        <Link className={styles.upgradeLink} href="/#goi-cuoc">
          Nâng cấp
        </Link>
      )}
    </article>
  );
}

export function Dashboard({
  userName,
  timezone,
  metricsScope,
  canReadMetrics,
  canViewMeetings,
  initialMonth,
  initialStartDate,
  initialEndDate,
  isAdmin,
  sttLimit,
  llmTokenLimit,
  canUseManagedStt,
  canUseManagedLlm,
  canPublishLive,
  canSharePinLink,
  extension,
}: DashboardProps) {
  const [period, setPeriod] = useState<'month' | 'range'>('month');
  const [month, setMonth] = useState(initialMonth);
  const [startDate, setStartDate] = useState(initialStartDate);
  const [endDate, setEndDate] = useState(initialEndDate);
  const [requestResult, setRequestResult] = useState<{
    key: string;
    metrics?: MetricsResponse;
    error?: string;
  } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  let query = `scope=${metricsScope}`;
  let validationError = '';
  if (period === 'month') {
    if (!/^\d{4}-\d{2}$/.test(month) || Number(month.slice(5, 7)) < 1 || Number(month.slice(5, 7)) > 12) {
      validationError = 'Hãy chọn một tháng hợp lệ.';
    } else {
      const lastDay = lastDayOfMonth(month);
      query += `&startDate=${month}-01&endDate=${month}-${String(lastDay).padStart(2, '0')}`;
    }
  } else if (!startDate || !endDate || startDate > endDate) {
    validationError = 'Ngày bắt đầu phải nằm trước hoặc trùng ngày kết thúc.';
  } else {
    query += `&startDate=${startDate}&endDate=${endDate}`;
  }
  const requestKey = `${query}:${reloadKey}`;
  const matchingResult = requestResult?.key === requestKey ? requestResult : null;
  const metrics = validationError ? null : (matchingResult?.metrics ?? null);
  const error = validationError || matchingResult?.error || '';
  const loading = canReadMetrics && !validationError && matchingResult === null;

  useEffect(() => {
    if (!canReadMetrics || validationError) return;
    const controller = new AbortController();
    fetch(`/api/metrics?${query}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          setRequestResult({ key: requestKey, error: errorText(response.status) });
          return;
        }
        const result = (await response.json()) as MetricsResponse;
        setRequestResult({ key: requestKey, metrics: result });
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return;
        setRequestResult({ key: requestKey, error: 'Không thể kết nối để tải số liệu. Hãy thử lại.' });
      });

    return () => controller.abort();
  }, [canReadMetrics, query, requestKey, validationError]);

  const isEmpty =
    metrics !== null &&
    metrics.metrics.sttSeconds === 0 &&
    metrics.metrics.llmTokens === 0 &&
    metrics.metrics.meetingCount === 0;
  const selectedPeriod =
    period === 'month' ? (month ? formatMonth(month) : 'tháng đã chọn') : `${startDate} – ${endDate}`;

  return (
    <section className={styles.dashboard} aria-labelledby="dashboard-title">
      <header className={styles.header}>
        <div>
          <p className={styles.intro}>Chào {userName}</p>
          <h1 id="dashboard-title">Tổng quan hoạt động</h1>
          <p className={styles.subtitle}>Theo dõi cuộc họp và mức sử dụng được ghi nhận trên máy chủ.</p>
        </div>
        <Badge variant="secondary">{metricsScope === 'all' ? 'Toàn hệ thống' : 'Tài khoản của bạn'}</Badge>
      </header>

      <section className={styles.periodSection} aria-labelledby="period-heading">
        <div className={styles.periodHeading}>
          <h2 id="period-heading">Kỳ báo cáo</h2>
          <span>Múi giờ: {timezone}</span>
        </div>
        <div className={styles.periodControls}>
          <div className={styles.periodModes} role="group" aria-label="Cách chọn kỳ báo cáo">
            <button type="button" aria-pressed={period === 'month'} onClick={() => setPeriod('month')}>
              Theo tháng
            </button>
            <button type="button" aria-pressed={period === 'range'} onClick={() => setPeriod('range')}>
              Khoảng ngày
            </button>
          </div>
          {period === 'month' ? (
            <label className={styles.dateField}>
              <span>Tháng</span>
              <input
                type="month"
                value={month}
                onChange={(event) => setMonth(event.target.value)}
                aria-label="Chọn tháng báo cáo"
              />
            </label>
          ) : (
            <div className={styles.rangeFields}>
              <label className={styles.dateField}>
                <span>Từ ngày</span>
                <input
                  type="date"
                  value={startDate}
                  onChange={(event) => setStartDate(event.target.value)}
                  aria-label="Ngày bắt đầu"
                />
              </label>
              <label className={styles.dateField}>
                <span>Đến hết ngày</span>
                <input
                  type="date"
                  value={endDate}
                  onChange={(event) => setEndDate(event.target.value)}
                  aria-label="Ngày kết thúc"
                />
              </label>
            </div>
          )}
        </div>
      </section>

      <section className={styles.metricsSection} aria-labelledby="metrics-heading">
        <div className={styles.metricsHeading}>
          <div>
            <h2 id="metrics-heading">Mức sử dụng</h2>
            {metrics && (
              <p>
                {metrics.range.startDate} – {metrics.range.endDate}
              </p>
            )}
          </div>
          {loading && (
            <span className={styles.loadingLabel} role="status">
              Đang cập nhật…
            </span>
          )}
        </div>

        {!canReadMetrics ? (
          <p className={styles.notice} role="status">
            Tài khoản chưa được cấp quyền xem số liệu sử dụng.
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
        ) : loading && !metrics ? (
          <p className={styles.notice} role="status">
            Đang tải số liệu {selectedPeriod}…
          </p>
        ) : metrics ? (
          <>
            <div className={styles.metricGrid} aria-busy={loading}>
              <Card className={styles.metric}>
                <CardHeader>
                  <div className={styles.metricTitle}>
                    <CardTitle>Phút phụ đề</CardTitle>
                    <Captions size={19} aria-hidden="true" />
                  </div>
                </CardHeader>
                <CardContent>
                  <p className={styles.metricValue}>{formatNumber(metrics.metrics.sttMinutes, 2)}</p>
                  <p className={styles.metricDetail}>{formatNumber(metrics.metrics.sttSeconds)} giây đã xử lý</p>
                </CardContent>
              </Card>
              <Card className={styles.metric}>
                <CardHeader>
                  <div className={styles.metricTitle}>
                    <CardTitle>Token AI</CardTitle>
                    <Sparkles size={19} aria-hidden="true" />
                  </div>
                </CardHeader>
                <CardContent>
                  <p className={styles.metricValue}>{formatNumber(metrics.metrics.llmTokens)}</p>
                  <p className={styles.metricDetail}>Token nhà cung cấp ghi nhận</p>
                </CardContent>
              </Card>
              <Card className={styles.metric}>
                <CardHeader>
                  <div className={styles.metricTitle}>
                    <CardTitle>Cuộc họp</CardTitle>
                    <AudioLines size={19} aria-hidden="true" />
                  </div>
                </CardHeader>
                <CardContent>
                  <p className={styles.metricValue}>{formatNumber(metrics.metrics.meetingCount)}</p>
                  <p className={styles.metricDetail}>Bắt đầu trong kỳ đã chọn</p>
                </CardContent>
              </Card>
            </div>
            {isEmpty && (
              <p className={styles.emptyState} role="status">
                Chưa có hoạt động được ghi nhận trong kỳ này.
              </p>
            )}
          </>
        ) : (
          <p className={styles.notice} role="status">
            Chưa có số liệu cho kỳ đã chọn.
          </p>
        )}
      </section>

      <div className={styles.workspaceColumn}>
        <DashboardMeetings canViewMeetings={canViewMeetings} timezone={timezone} />
        <div className={styles.extensionSection}>{extension}</div>
      </div>
      <div className={styles.sideColumn}>
        <section className={styles.quotaSection} aria-labelledby="quota-heading">
          <div className={styles.sideHeading}>
            <h2 id="quota-heading">Hạn mức gói</h2>
            <p>Hạn mức tài khoản mỗi tháng, không phụ thuộc kỳ báo cáo.</p>
          </div>
          <dl className={styles.quotaList}>
            <div>
              <dt>Phụ đề</dt>
              <dd>{quotaLabel(sttLimit, 'phút')}</dd>
            </div>
            <div>
              <dt>AI</dt>
              <dd>{quotaLabel(llmTokenLimit, 'token')}</dd>
            </div>
          </dl>
        </section>
        <section className={styles.featuresSection} aria-labelledby="features-heading">
          <div className={styles.sideHeading}>
            <h2 id="features-heading">Tính năng web</h2>
            <p>Trạng thái theo gói hiện tại.</p>
            {isAdmin && <span className={styles.adminStatus}>Không giới hạn cho quản trị viên</span>}
          </div>
          <div className={styles.featureGrid}>
            <FeatureStatus
              title="STT do máy chủ"
              description="Nhận phụ đề bằng dịch vụ được quản lý trên máy chủ."
              enabled={canUseManagedStt}
              isAdmin={isAdmin}
            />
            <FeatureStatus
              title="Biên bản bằng AI máy chủ"
              description="Tạo biên bản với mô hình AI do nền tảng cung cấp."
              enabled={canUseManagedLlm}
              isAdmin={isAdmin}
            />
            <FeatureStatus
              title="Phát cuộc họp lên web"
              description="Đồng bộ cuộc họp trực tiếp từ extension."
              enabled={canPublishLive}
              isAdmin={isAdmin}
            />
            <FeatureStatus
              title="Chia sẻ bằng link và mã PIN"
              description="Cho phép người xem mở nội dung đã chia sẻ."
              enabled={canSharePinLink}
              isAdmin={isAdmin}
            />
          </div>
        </section>
      </div>
    </section>
  );
}
