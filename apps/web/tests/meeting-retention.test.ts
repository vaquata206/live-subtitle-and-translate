import { describe, expect, it } from 'vitest';
import { resolveEntitlements } from '@lst/entitlements';
import { canReadRetainedContent } from '../src/lib/meetings/retention';

const day = 86_400_000;
const now = Date.parse('2026-01-03T00:00:00Z');

describe('meeting content retention', () => {
  it('permits live content at zero days but denies ended content', () => {
    const entitlements = resolveEntitlements({ code: 'user', features: {} });
    expect(canReadRetainedContent(entitlements, { status: 'live', endedAt: null }, now)).toBe(true);
    expect(canReadRetainedContent(entitlements, { status: 'ended', endedAt: new Date(now) }, now)).toBe(false);
  });

  it('uses the exact end-time boundary and permits unlimited retention', () => {
    const limited = resolveEntitlements({ code: 'custom', features: { 'history.retention_days': 1 } });
    const unlimited = resolveEntitlements({ code: 'admin', features: { 'history.retention_days': -1 } });
    expect(canReadRetainedContent(limited, { status: 'ended', endedAt: new Date(now - day + 1) }, now)).toBe(true);
    expect(canReadRetainedContent(limited, { status: 'ended', endedAt: new Date(now - day) }, now)).toBe(false);
    expect(canReadRetainedContent(unlimited, { status: 'ended', endedAt: new Date(now - day * 500) }, now)).toBe(true);
    expect(canReadRetainedContent(unlimited, { status: 'ended', endedAt: null }, now)).toBe(false);
  });
});
