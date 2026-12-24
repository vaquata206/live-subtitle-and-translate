import { describe, expect, it } from 'vitest';
import { buildTimeline, viewerSpeakerIndexes, viewerSpeakerName } from '../src/app/m/[slug]/_lib/viewer-timeline-model';
import type { SharedContent } from '../src/app/m/[slug]/_lib/viewer-types';

describe('viewer timeline model', () => {
  it('orders lifecycle events around sequenced and legacy captions without changing inputs', () => {
    const start = Date.parse('2026-01-01T00:00:00.000Z');
    const segments = [
      { id: 'later', speaker: 1, startMs: 5000, text: 'Later' },
      { id: 'first', seq: 1, speaker: 0, startMs: 1000, text: 'First' },
      { id: 'legacy', speaker: null, startMs: 2000, text: 'Legacy' },
    ];
    const lifecycle = [
      { action: 'resumed' as const, revision: 2, at: start + 3000, afterSeq: 1 },
      { action: 'paused' as const, revision: 1, at: start + 3000, afterSeq: 1 },
    ];

    const result = buildTimeline(segments, lifecycle, new Date(start).toISOString());
    expect(result.map((item) => (item.type === 'segment' ? item.segment.id : item.event.action))).toEqual([
      'first',
      'legacy',
      'paused',
      'resumed',
      'later',
    ]);
    expect(segments.map((segment) => segment.id)).toEqual(['later', 'first', 'legacy']);
    expect(lifecycle.map((event) => event.revision)).toEqual([2, 1]);
  });

  it('shares consistent speaker names and indexes across timeline and meeting details', () => {
    const content: SharedContent = {
      meeting: { id: 'meeting', title: 'Meeting', status: 'live', startedAt: '', endedAt: null },
      segments: [
        { id: 'a', speaker: 2, startMs: 0, text: 'A' },
        { id: 'b', speaker: null, startMs: 0, text: 'B' },
      ],
      speakers: { '0': '  Alex  ', '2': '', '100': 'Ignored' },
      translations: [],
      summary: null,
      grantToken: 'synthetic',
      grantExpiresAt: '',
    };

    expect(viewerSpeakerIndexes(content, 1)).toEqual([0, 1, 2]);
    expect(viewerSpeakerName(content.speakers, 0)).toBe('Alex');
    expect(viewerSpeakerName(content.speakers, 2)).toBe('Speaker 3');
    expect(viewerSpeakerName(content.speakers, null)).toBe('Người nói chưa xác định');
  });
});
