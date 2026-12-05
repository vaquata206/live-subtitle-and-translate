import { and, count, eq, gte, inArray, lt, schema, sum } from '@lst/db';
import { UsageMetricsQuerySchema } from '@lst/protocol';
import { NextResponse, type NextRequest } from 'next/server';
import { getUserPermissions, hasPermission } from '@/lib/auth/authorization';
import { getCurrentUser, getServerDb } from '@/lib/auth/server';
import { resolveMetricsRange } from '@/lib/metrics/date-range';

const METRIC_KINDS = ['ai.managed_stt_seconds', 'ai.managed_llm_tokens'] as const;

export async function GET(request: NextRequest) {
  const actor = await getCurrentUser();
  if (!actor) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const parsed = UsageMetricsQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });

  const db = getServerDb();
  const permissions = await getUserPermissions(db, actor.id);
  const permission = parsed.data.scope === 'all' ? 'dashboard.usage.read.all' : 'dashboard.usage.read.own';
  if (!hasPermission(permissions, permission)) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }

  const [account] = await db
    .select({ timezone: schema.users.timezone })
    .from(schema.users)
    .where(eq(schema.users.id, actor.id))
    .limit(1);
  if (!account) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const range = resolveMetricsRange(account.timezone, parsed.data.startDate, parsed.data.endDate);
  const userFilter = parsed.data.scope === 'all' ? undefined : eq(schema.usageEvents.userId, actor.id);
  const meetingUserFilter = parsed.data.scope === 'all' ? undefined : eq(schema.meetings.ownerId, actor.id);
  const eventFilters = [
    inArray(schema.usageEvents.kind, [...METRIC_KINDS]),
    gte(schema.usageEvents.at, range.start),
    lt(schema.usageEvents.at, range.end),
    ...(userFilter ? [userFilter] : []),
  ];
  const meetingFilters = [
    gte(schema.meetings.startedAt, range.start),
    lt(schema.meetings.startedAt, range.end),
    ...(meetingUserFilter ? [meetingUserFilter] : []),
  ];

  const [usageRows, [meetingRow]] = await Promise.all([
    db
      .select({ kind: schema.usageEvents.kind, total: sum(schema.usageEvents.qty) })
      .from(schema.usageEvents)
      .where(and(...eventFilters))
      .groupBy(schema.usageEvents.kind),
    db
      .select({ total: count(schema.meetings.id) })
      .from(schema.meetings)
      .where(and(...meetingFilters)),
  ]);
  const usage = Object.fromEntries(usageRows.map(({ kind, total }) => [kind, Number(total ?? 0)]));
  const sttSeconds = usage[METRIC_KINDS[0]] ?? 0;

  return NextResponse.json(
    {
      scope: parsed.data.scope,
      timezone: range.timezone,
      range: {
        startDate: range.startDate,
        endDate: range.endDate,
        start: range.start.toISOString(),
        end: range.end.toISOString(),
      },
      metrics: {
        sttSeconds,
        sttMinutes: sttSeconds / 60,
        llmTokens: usage[METRIC_KINDS[1]] ?? 0,
        meetingCount: meetingRow?.total ?? 0,
      },
    },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}
