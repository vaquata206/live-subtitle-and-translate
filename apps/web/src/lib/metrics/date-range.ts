function dateParts(date: string) {
  const [year, month, day] = date.split('-').map(Number);
  return { year, month, day };
}

function localMidnightToUtc(date: string, timezone: string): Date {
  const { year, month, day } = dateParts(date);
  const target = Date.UTC(year, month - 1, day);
  let candidate = target;
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });

  // Resolve the timezone offset at the requested local date, including DST changes.
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const parts = Object.fromEntries(
      formatter.formatToParts(new Date(candidate)).map(({ type, value }) => [type, value]),
    );
    const represented = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      Number(parts.second),
    );
    const adjustment = target - represented;
    candidate += adjustment;
    if (adjustment === 0) break;
  }
  return new Date(candidate);
}

function nextDate(date: string) {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + 1);
  return value.toISOString().slice(0, 10);
}

export function resolveMetricsRange(timezone: string, startDate?: string, endDate?: string, now = new Date()) {
  let start: string;
  let endInclusive: string;
  if (startDate && endDate) {
    start = startDate;
    endInclusive = endDate;
  } else {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: '2-digit' })
        .formatToParts(now)
        .map(({ type, value }) => [type, value]),
    );
    start = `${parts.year}-${parts.month}-01`;
    const year = Number(parts.year);
    const month = Number(parts.month);
    const nextMonth = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
    endInclusive = new Date(`${nextMonth}T00:00:00.000Z`).toISOString().slice(0, 10);
    return {
      start: localMidnightToUtc(start, timezone),
      end: localMidnightToUtc(endInclusive, timezone),
      timezone,
      startDate: start,
      endDate: new Date(new Date(`${endInclusive}T00:00:00.000Z`).getTime() - 86_400_000).toISOString().slice(0, 10),
    };
  }

  return {
    start: localMidnightToUtc(start, timezone),
    end: localMidnightToUtc(nextDate(endInclusive), timezone),
    timezone,
    startDate: start,
    endDate: endInclusive,
  };
}
