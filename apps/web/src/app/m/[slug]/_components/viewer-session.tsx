'use client';

import { Badge, Button, ResponsiveSplit } from '@lst/ui';
import { AudioLines, LoaderCircle, Radio, RefreshCw } from 'lucide-react';
import { useViewerStream } from '../_hooks/use-viewer-stream';
import { useViewerTimeline } from '../_hooks/use-viewer-timeline';
import { viewerSpeakerIndexes, viewerSpeakerName } from '../_lib/viewer-timeline-model';
import type { SharedContent } from '../_lib/viewer-types';
import { ViewerDetails } from './viewer-details';
import { ViewerTimeline } from './viewer-timeline';

/**
 * Renders an authorized viewer session with explicit stream, denial and terminal states.
 * Inputs: `initialContent` supplies the meeting snapshot and short-lived viewer grant.
 * Output: Accessible viewer status, timeline and meeting details.
 * Errors: Stream and authorization errors are rendered from `useViewerStream`; no local errors are thrown.
 * Side effects: `useViewerStream` opens/reconnects the SSE stream and `useViewerTimeline` maintains timeline state.
 * Constraints: Keeps the current meeting content visible after stream termination and never exposes the grant.
 */
export function ViewerSession({ initialContent }: { initialContent: SharedContent }) {
  const { content, lifecycle, viewers, streamStatus, error, reconnect } = useViewerStream(initialContent);
  const timeline = useViewerTimeline(content, lifecycle);
  const nameFor = (speaker: number | null) => viewerSpeakerName(content.speakers, speaker);
  const speakerIndexes = viewerSpeakerIndexes(content);
  const statusText = {
    connecting: 'Đang kết nối…',
    live: 'Đang nhận nội dung trực tiếp',
    paused: 'Chia sẻ đã tạm dừng',
    ended: 'Cuộc họp đã kết thúc',
    disconnected: 'Đã mất kết nối',
    denied: 'Quyền xem không còn hiệu lực',
  }[streamStatus];

  return (
    <main className="flex min-h-screen flex-col bg-background">
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-5 py-3 sm:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex size-9 items-center justify-center rounded-xl bg-primary text-primary-foreground">
              <AudioLines aria-hidden="true" className="size-5" />
            </span>
            <h1 className="truncate text-base font-semibold">{content.meeting.title}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={streamStatus === 'live' ? 'live' : 'secondary'}>
              <Radio aria-hidden="true" className="size-3" /> {streamStatus === 'live' ? 'Trực tiếp' : 'Chia sẻ'}
            </Badge>
            <p role="status" aria-live="polite" className="flex items-center gap-2 text-sm text-muted-foreground">
              {streamStatus === 'connecting' ? (
                <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" />
              ) : null}
              {statusText}
            </p>
            {streamStatus === 'disconnected' ? (
              <Button variant="outline" size="sm" onClick={reconnect}>
                <RefreshCw data-icon="inline-start" /> Kết nối lại
              </Button>
            ) : null}
          </div>
        </div>
      </header>

      {error ? (
        <p role="alert" className="mx-auto w-full max-w-7xl px-5 pt-4 text-sm text-destructive sm:px-8">
          {error}
        </p>
      ) : null}
      <div className="mx-auto w-full max-w-7xl flex-1 px-5 py-5 sm:px-8">
        <ResponsiveSplit
          handleLabel="Điều chỉnh kích thước hai phần"
          primary={<ViewerTimeline model={timeline} speakerIndexes={speakerIndexes} nameFor={nameFor} />}
          secondary={
            <ViewerDetails
              hostName={content.hostName}
              viewers={viewers}
              speakerIndexes={speakerIndexes}
              nameFor={nameFor}
              summary={content.summary}
            />
          }
        />
      </div>
    </main>
  );
}
