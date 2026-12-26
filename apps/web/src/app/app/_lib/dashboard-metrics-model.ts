export type MetricsScope = 'own' | 'all';
export type MetricsPeriod = 'month' | 'range';

function isValidMonth(month: string) {
  const monthNumber = Number(month.slice(5, 7));
  return /^\d{4}-\d{2}$/.test(month) && monthNumber >= 1 && monthNumber <= 12;
}

export function buildMetricsQuery({
  scope,
  period,
  month,
  startDate,
  endDate,
}: {
  scope: MetricsScope;
  period: MetricsPeriod;
  month: string;
  startDate: string;
  endDate: string;
}) {
  let query = `scope=${scope}`;
  let validationError = '';
  if (period === 'month') {
    if (!isValidMonth(month)) {
      validationError = 'Hãy chọn một tháng hợp lệ.';
    } else {
      const [year, value] = month.split('-').map(Number);
      const lastDay = new Date(Date.UTC(year, value, 0)).getUTCDate();
      query += `&startDate=${month}-01&endDate=${month}-${String(lastDay).padStart(2, '0')}`;
    }
  } else if (!startDate || !endDate || startDate > endDate) {
    validationError = 'Ngày bắt đầu phải nằm trước hoặc trùng ngày kết thúc.';
  } else {
    query += `&startDate=${startDate}&endDate=${endDate}`;
  }
  return { query, validationError };
}

export function formatMetricsMonth(month: string) {
  if (!isValidMonth(month)) {
    return 'tháng đã chọn';
  }
  return new Intl.DateTimeFormat('vi-VN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${month}-01T12:00:00.000Z`),
  );
}
