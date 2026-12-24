import { speakerLabel } from '@lst/core/transcript/session';
import type { LifecycleEvent, SharedContent } from './viewer-types';

/** Combines sequenced and legacy captions with sharing events without mutating the inputs. */
export function buildTimeline(
  segments: ReadonlyArray<SharedContent['segments'][number]>,
  lifecycle: ReadonlyArray<LifecycleEvent>,
  meetingStart: string,
) {
  const startedAt = Date.parse(meetingStart);
  const sequenced = segments.filter((segment) => segment.seq !== undefined).sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  const unsequenced = segments.filter((segment) => segment.seq === undefined).sort((a, b) => a.startMs - b.startMs);
  const orderedSegments: SharedContent['segments'] = [];
  let sequencedIndex = 0;
  let unsequencedIndex = 0;
  // Keep durable ordering while placing legacy segments by their timestamps.
  while (sequencedIndex < sequenced.length || unsequencedIndex < unsequenced.length) {
    const known = sequenced[sequencedIndex];
    const legacy = unsequenced[unsequencedIndex];
    if (known && (!legacy || known.startMs <= legacy.startMs)) {
      orderedSegments.push(known);
      sequencedIndex++;
    } else if (legacy) {
      orderedSegments.push(legacy);
      unsequencedIndex++;
    }
  }
  const timeline = [
    ...orderedSegments.map((segment, index) => ({ type: 'segment' as const, order: index * 2 + 1, segment })),
    ...lifecycle.map((event) => {
      let boundary = -1;
      const afterSeq = event.afterSeq;
      if (afterSeq !== undefined) {
        boundary = orderedSegments.findIndex((segment) => segment.seq !== undefined && segment.seq > afterSeq);
        if (boundary < 0) {
          for (let index = orderedSegments.length - 1; index >= 0; index--) {
            const seq = orderedSegments[index]?.seq;
            if (seq !== undefined && seq <= afterSeq) {
              boundary = index + 1;
              while (
                boundary < orderedSegments.length &&
                orderedSegments[boundary]?.seq === undefined &&
                startedAt + (orderedSegments[boundary]?.startMs ?? 0) <= event.at
              ) {
                boundary++;
              }
              break;
            }
          }
        }
      }
      if (boundary < 0) {
        boundary = orderedSegments.findIndex((segment) => startedAt + segment.startMs > event.at);
        if (boundary < 0) boundary = orderedSegments.length;
      }
      return { type: 'lifecycle' as const, order: boundary * 2, event };
    }),
  ];
  return timeline.sort(
    (a, b) =>
      a.order - b.order || (a.type === 'lifecycle' && b.type === 'lifecycle' ? a.event.revision - b.event.revision : 0),
  );
}

/** Returns the display name for a known, unnamed, or unknown speaker. */
export function viewerSpeakerName(speakers: SharedContent['speakers'], speaker: number | null) {
  return speaker === null
    ? 'Người nói chưa xác định'
    : speakers?.[speaker]?.trim() || speakerLabel({ speakerNames: {} }, speaker);
}

/** Includes named, captioned, and currently speaking participants exactly once. */
export function viewerSpeakerIndexes(
  content: Pick<SharedContent, 'segments' | 'speakers'>,
  speakingSpeaker: number | null,
) {
  return Array.from(
    new Set([
      ...content.segments.flatMap((segment) => (segment.speaker === null ? [] : [segment.speaker])),
      ...(speakingSpeaker === null ? [] : [speakingSpeaker]),
      ...Object.keys(content.speakers ?? {})
        .map(Number)
        .filter((index) => Number.isInteger(index) && index >= 0 && index <= 99),
    ]),
  ).sort((a, b) => a - b);
}
