'use client';

import { formatClock } from '@lst/core/transcript/export';
import { Button, Input, Label, TranscriptSegment } from '@lst/ui';
import { ArrowDown, Captions } from 'lucide-react';
import type { useViewerTimeline } from '../_hooks/use-viewer-timeline';

/** Renders the filterable conversation using the supplied timeline state. */
export function ViewerTimeline({
  model,
  speakerIndexes,
  nameFor,
}: {
  model: ReturnType<typeof useViewerTimeline>;
  speakerIndexes: readonly number[];
  nameFor: (speaker: number | null) => string;
}) {
  const {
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
  } = model;
  return (
    <section
      aria-labelledby="transcript-title"
      className="flex min-w-0 flex-col overflow-hidden rounded-2xl border bg-card"
    >
      <div className="flex items-center gap-3 border-b px-5 py-4">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
          <Captions aria-hidden="true" className="size-5" />
        </span>
        <div>
          <h2 id="transcript-title" className="font-semibold">
            Nội dung cuộc trò chuyện
          </h2>
          <p className="text-xs text-muted-foreground">Nội dung trực tiếp có thể thay đổi khi kết nối lại</p>
        </div>
      </div>
      <div className="grid gap-3 border-b px-5 py-4 sm:grid-cols-2 xl:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor="viewer-search">Tìm nội dung</Label>
          <Input
            id="viewer-search"
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Tìm trong phụ đề"
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor="viewer-speaker">Người nói</Label>
          <select
            id="viewer-speaker"
            value={speakerFilter}
            onChange={(event) => setSpeakerFilter(event.target.value)}
            className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <option value="all">Tất cả người nói</option>
            {speakerIndexes.map((speaker) => (
              <option value={speaker} key={speaker}>
                {nameFor(speaker)}
              </option>
            ))}
            {content.segments.some((segment) => segment.speaker === null) ? (
              <option value="null">Người nói chưa xác định</option>
            ) : null}
          </select>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor="viewer-mode">Chế độ xem</Label>
          <select
            id="viewer-mode"
            value={viewMode}
            onChange={(event) => {
              const value = event.target.value;
              if (value === 'bilingual' || value === 'original' || value === 'translation') setViewMode(value);
            }}
            className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <option value="bilingual">Song ngữ</option>
            <option value="original">Bản gốc</option>
            <option value="translation">Bản dịch</option>
          </select>
        </div>
      </div>
      {viewMode === 'translation' ? (
        <p className="px-5 pt-2 text-xs text-muted-foreground">Hiển thị bản gốc nếu chưa có bản dịch.</p>
      ) : null}
      <div
        ref={transcriptRef}
        role="region"
        aria-label="Nội dung phụ đề"
        className="min-h-72 max-h-[65vh] overflow-y-auto px-5 py-3 focus-visible:outline-2 focus-visible:outline-ring"
        onScroll={(event) => {
          const element = event.currentTarget;
          const isFollowing = element.scrollHeight - element.scrollTop - element.clientHeight <= 48;
          followingRef.current = isFollowing;
          setFollowing(isFollowing);
        }}
      >
        <div className="sticky top-0 flex justify-end">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              followingRef.current = true;
              setFollowing(true);
              if (transcriptRef.current) transcriptRef.current.scrollTop = transcriptRef.current.scrollHeight;
            }}
          >
            <ArrowDown data-icon="inline-start" /> {following ? 'Đang theo dõi' : 'Đến mới nhất'}
          </Button>
        </div>
        {visibleTimeline.length ? (
          <ol className="flex flex-col">
            {visibleTimeline.map((item) => {
              if (item.type === 'lifecycle') {
                return (
                  <li
                    key={`lifecycle-${item.event.revision}`}
                    className="flex items-center gap-2 py-4 text-xs text-muted-foreground"
                  >
                    <time dateTime={new Date(item.event.at).toISOString()}>
                      {new Date(item.event.at).toLocaleTimeString('vi-VN', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </time>
                    <span>{item.event.action === 'paused' ? 'Chia sẻ đã tạm dừng' : 'Chia sẻ đã tiếp tục'}</span>
                  </li>
                );
              }
              const segment = item.segment;
              const translation = translations.get(segment.id);
              return (
                <li key={segment.id} className="border-b py-2 last:border-b-0">
                  <TranscriptSegment
                    speaker={nameFor(segment.speaker)}
                    speakerIndex={segment.speaker}
                    time={formatClock(segment.startMs / 1000)}
                    text={segment.text}
                    translation={translation?.text === segment.text ? undefined : translation?.text}
                    translationLang={translation?.lang}
                    mode={viewMode}
                  />
                </li>
              );
            })}
          </ol>
        ) : null}
        {!filteredSegments.length ? (
          <div className="px-6 py-12 text-center">
            <Captions aria-hidden="true" className="mx-auto size-8 text-muted-foreground" />
            <p className="mt-4 font-medium">
              {content.segments.length ? 'Không tìm thấy nội dung phù hợp' : 'Chưa có nội dung để hiển thị'}
            </p>
            <p className="mt-2 text-sm text-muted-foreground">
              {content.segments.length
                ? 'Hãy thử thay đổi bộ lọc hoặc từ khóa.'
                : 'Phụ đề sẽ xuất hiện khi người tổ chức chia sẻ nội dung.'}
            </p>
          </div>
        ) : null}
      </div>
    </section>
  );
}
