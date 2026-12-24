'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { buildTimeline } from '../_lib/viewer-timeline-model';
import type { LifecycleEvent, SharedContent, ViewerMode } from '../_lib/viewer-types';

/** Keeps timeline filters and follow state outside the responsive panels that can remount. */
export function useViewerTimeline(content: SharedContent, lifecycle: LifecycleEvent[]) {
  const [search, setSearch] = useState('');
  const [speakerFilter, setSpeakerFilter] = useState('all');
  const [viewMode, setViewMode] = useState<ViewerMode>('bilingual');
  const [following, setFollowing] = useState(true);
  const followingRef = useRef(true);
  const transcriptRef = useRef<HTMLDivElement>(null);
  const segments = content.segments;
  const meetingStart = content.meeting.startedAt;
  const timeline = useMemo(
    () => (meetingStart ? buildTimeline(segments, lifecycle, meetingStart) : []),
    [segments, lifecycle, meetingStart],
  );

  useEffect(() => {
    const transcript = transcriptRef.current;
    if (transcript && followingRef.current) transcript.scrollTop = transcript.scrollHeight;
  }, [content.segments, content.translations, lifecycle, search, speakerFilter, viewMode]);

  const translations = new Map(content.translations.map((item) => [item.segmentId, item]));
  const query = search.trim().toLocaleLowerCase('vi');
  const filteredSegments = content.segments.filter((segment) => {
    if (speakerFilter !== 'all' && String(segment.speaker) !== speakerFilter) return false;
    const translation = translations.get(segment.id);
    return !query || `${segment.text} ${translation?.text ?? ''}`.toLocaleLowerCase('vi').includes(query);
  });
  const visibleSegmentIds = new Set(filteredSegments.map((segment) => segment.id));
  const visibleTimeline = timeline.filter(
    (item) => item.type === 'lifecycle' || visibleSegmentIds.has(item.segment.id),
  );

  return {
    content,
    search,
    setSearch,
    speakerFilter,
    setSpeakerFilter,
    viewMode,
    setViewMode,
    following,
    setFollowing,
    followingRef,
    transcriptRef,
    translations,
    filteredSegments,
    visibleTimeline,
  };
}
