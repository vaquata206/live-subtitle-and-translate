'use client';

import { useEffect, useState } from 'react';
import {
  buildMetricsQuery,
  formatMetricsMonth,
  type MetricsPeriod,
  type MetricsScope,
} from '../_lib/dashboard-metrics-model';

type MetricsResponse = {
  scope: MetricsScope;
  timezone: string;
  range: { startDate: string; endDate: string };
  metrics: { sttSeconds: number; sttMinutes: number; llmTokens: number; meetingCount: number };
};

function errorText(status: number) {
  if (status === 401) return 'Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.';
  if (status === 403) return 'Tài khoản chưa được cấp quyền xem số liệu này.';
  if (status === 400) return 'Khoảng thời gian chưa hợp lệ. Hãy kiểm tra ngày bắt đầu và kết thúc.';
  return 'Không tải được số liệu. Hãy thử lại.';
}

export function useDashboardMetrics({
  canReadMetrics,
  metricsScope,
  initialMonth,
  initialStartDate,
  initialEndDate,
}: {
  canReadMetrics: boolean;
  metricsScope: MetricsScope;
  initialMonth: string;
  initialStartDate: string;
  initialEndDate: string;
}) {
  const [period, setPeriod] = useState<MetricsPeriod>('month');
  const [month, setMonth] = useState(initialMonth);
  const [startDate, setStartDate] = useState(initialStartDate);
  const [endDate, setEndDate] = useState(initialEndDate);
  const [requestResult, setRequestResult] = useState<{
    key: string;
    metrics?: MetricsResponse;
    error?: string;
  } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const { query, validationError } = buildMetricsQuery({ scope: metricsScope, period, month, startDate, endDate });
  const requestKey = `${query}:${reloadKey}`;
  // Only display results for the active period and retry.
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

  const selectedPeriod =
    period === 'month' ? (month ? formatMetricsMonth(month) : 'tháng đã chọn') : `${startDate} – ${endDate}`;

  return {
    period,
    setPeriod,
    month,
    setMonth,
    startDate,
    setStartDate,
    endDate,
    setEndDate,
    metrics,
    error,
    loading,
    selectedPeriod,
    retry: () => setReloadKey((value) => value + 1),
  };
}
