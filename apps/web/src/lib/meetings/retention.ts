import { EntitlementError, requireQuota, type Entitlements } from '@lst/entitlements';

const DAY_MS = 24 * 60 * 60 * 1000;

export function canReadRetainedContent(
  entitlements: Entitlements,
  meeting: { status: 'live' | 'ended'; endedAt: Date | null },
  now = Date.now(),
): boolean {
  const end = meeting.endedAt?.getTime();
  if (meeting.status === 'ended' && (end === undefined || !Number.isFinite(end))) return false;
  const elapsed = meeting.status === 'live' ? 0 : Math.max(0, now - (end ?? now)) + 1;
  try {
    requireQuota(entitlements, 'history.retention_days', elapsed / DAY_MS);
    return true;
  } catch (error) {
    if (error instanceof EntitlementError) return false;
    throw error;
  }
}
