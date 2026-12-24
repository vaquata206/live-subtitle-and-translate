import { Badge } from '@lst/ui';
import { Users } from 'lucide-react';
import type { SharedContent } from '../_lib/viewer-types';

/** Renders meeting metadata and available summary without making access decisions. */
export function ViewerDetails({
  hostName,
  viewers,
  speakerIndexes,
  speakingSpeaker,
  nameFor,
  summary,
}: {
  hostName: SharedContent['hostName'];
  viewers: number | null;
  speakerIndexes: readonly number[];
  speakingSpeaker: number | null;
  nameFor: (speaker: number | null) => string;
  summary: SharedContent['summary'];
}) {
  const summaryText = summary?.liveText || summary?.minutes?.summary;
  return (
    <aside aria-label="Thông tin cuộc họp" className="flex min-w-0 flex-col gap-4">
      <section aria-labelledby="meeting-info-title" className="rounded-2xl border bg-card p-5">
        <div className="flex items-center gap-2 text-muted-foreground">
          <Users aria-hidden="true" className="size-4" />
          <h2 id="meeting-info-title" className="text-sm font-semibold">
            Thông tin cuộc họp
          </h2>
        </div>
        <dl className="mt-4 flex flex-col gap-2 text-sm">
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">Chủ cuộc họp</dt>
            <dd className="text-right font-medium">{hostName?.trim() || 'Chưa có tên'}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">Đang xem</dt>
            <dd className="font-medium">{viewers === null ? 'Chưa có dữ liệu' : `${viewers} kết nối`}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">Người nói</dt>
            <dd className="font-medium">{speakerIndexes.length}</dd>
          </div>
        </dl>
        {speakerIndexes.length ? (
          <ul aria-label="Danh sách người nói" className="mt-4 flex flex-wrap gap-2 border-t pt-4 text-sm">
            {speakerIndexes.map((speaker) => (
              <li key={speaker} className="max-w-full">
                <Badge variant={speaker === speakingSpeaker ? 'live' : 'secondary'} className="max-w-full">
                  <span className="truncate">{nameFor(speaker)}</span>
                  {speaker === speakingSpeaker ? <span className="shrink-0">· Đang nói</span> : null}
                </Badge>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-4 text-sm text-muted-foreground">Chưa xác định người nói.</p>
        )}
      </section>
      <section aria-labelledby="summary-title" className="rounded-2xl border bg-card p-5">
        <h2 id="summary-title" className="font-semibold">
          Tóm tắt &amp; Biên bản
        </h2>
        {summary?.minutes?.title ? <p className="mt-3 text-sm font-medium">{summary.minutes.title}</p> : null}
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          {summaryText || 'Tóm tắt và biên bản sẽ xuất hiện tại đây khi có nội dung.'}
        </p>
        <p className="mt-3 text-xs text-muted-foreground">Các công cụ tóm tắt và tạo biên bản sẽ được bổ sung sau.</p>
      </section>
    </aside>
  );
}
