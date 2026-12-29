import { z } from 'zod';

/**
 * Realtime protocol between the extension (publisher), the realtime service and viewers.
 * Bump PROTOCOL_VERSION on breaking changes; the server must accept MIN_SUPPORTED_PROTOCOL..PROTOCOL_VERSION
 * because installed extensions update later than the server.
 */
export const PROTOCOL_VERSION = 4;
/** Viewer delivery semantics are unchanged since protocol 3, including against older servers. */
export const VIEWER_STREAM_PROTOCOL_VERSION = 3;
export const MIN_SUPPORTED_PROTOCOL = 1;

export const LIMITS = {
  segmentTextMax: 2000,
  titleMax: 300,
  langCode: 16,
  speakerNameMax: 80,
  maxBatch: 100,
} as const;

const langCode = z.string().min(2).max(LIMITS.langCode);
const segmentId = z.string().min(1).max(64);
const seconds = z
  .number()
  .finite()
  .min(0)
  .max(24 * 3600);
const seq = z.number().int().nonnegative();

// ---------- Publisher (extension) → server, over WebSocket ----------

export const HelloMessage = z.object({
  type: z.literal('hello'),
  protocol: z.number().int().positive(),
  clientVersion: z.string().max(32),
  token: z.string().min(1).max(4096),
  /** Resume an existing meeting; omitted to create a new one. */
  meetingId: z.uuid().optional(),
  /** Stable extension-local ID used to make first-time creation retry-safe. */
  clientMeetingId: z.string().min(1).max(64).optional(),
  /** Last sequence number the client believes the server acknowledged. */
  resumeFromSeq: seq.optional(),
  meeting: z
    .object({
      title: z.string().max(LIMITS.titleMax),
      sourceUrl: z.url().max(2048).optional(),
      sourceLanguage: z.string().max(LIMITS.langCode),
      startedAt: z.number().int().positive(),
    })
    .optional(),
});

const sequenced = { seq };

export const SegmentFinalEvent = z.object({
  type: z.literal('segment.final'),
  ...sequenced,
  segment: z.object({
    id: segmentId,
    speaker: z.number().int().min(0).max(99).nullable(),
    text: z.string().min(1).max(LIMITS.segmentTextMax),
    lang: langCode.optional(),
    start: seconds,
    end: seconds,
  }),
});

export const SegmentTranslationEvent = z.object({
  type: z.literal('segment.translation'),
  ...sequenced,
  id: segmentId,
  lang: langCode,
  text: z.string().max(LIMITS.segmentTextMax * 2),
});

/** Legacy publisher frame accepted for compatibility and ignored by current servers. */
export const SegmentInterimEvent = z.object({
  type: z.literal('segment.interim'),
  speaker: z.number().int().min(0).max(99).nullable(),
  text: z.string().max(LIMITS.segmentTextMax),
});

export const SpeakerRenameEvent = z.object({
  type: z.literal('speaker.rename'),
  ...sequenced,
  speaker: z.number().int().min(0).max(99),
  name: z.string().max(LIMITS.speakerNameMax),
});

export const SummaryLiveEvent = z.object({
  type: z.literal('summary.live'),
  ...sequenced,
  text: z.string().max(10_000),
  upToSegment: z.number().int().nonnegative(),
  lang: langCode,
});

const referenceList = z.object({ text: z.string(), refs: z.array(z.number().int().nonnegative()) });
const minutesDocument = z.object({
  title: z.string(),
  date: z.number().int().positive(),
  durationMinutes: z.number().nonnegative(),
  participants: z.array(z.string()),
  summary: z.string(),
  topics: z.array(
    z.object({ title: z.string(), points: z.array(z.string()), refs: z.array(z.number().int().nonnegative()) }),
  ),
  decisions: z.array(referenceList),
  actionItems: z.array(
    z.object({ task: z.string(), owner: z.string(), due: z.string(), refs: z.array(z.number().int().nonnegative()) }),
  ),
  openQuestions: z.array(z.string()),
  nextSteps: z.array(z.string()),
});

export const MinutesUpdateEvent = z.object({
  type: z.literal('minutes.update'),
  ...sequenced,
  minutes: minutesDocument,
  meta: z.object({
    provider: z.string(),
    model: z.string(),
    template: z.string(),
    language: langCode,
    generatedAt: z.number().int().positive(),
    edited: z.boolean(),
  }),
});

export const MeetingMetaEvent = z.object({
  type: z.literal('meeting.meta'),
  ...sequenced,
  title: z.string().max(LIMITS.titleMax),
});

export const MeetingEndEvent = z.object({
  type: z.literal('meeting.end'),
  ...sequenced,
  endedAt: z.number().int().positive(),
});

export const PublisherEvent = z.discriminatedUnion('type', [
  SegmentFinalEvent,
  SegmentTranslationEvent,
  SegmentInterimEvent,
  SpeakerRenameEvent,
  SummaryLiveEvent,
  MinutesUpdateEvent,
  MeetingMetaEvent,
  MeetingEndEvent,
]);

export const PublisherMessage = z.discriminatedUnion('type', [
  HelloMessage,
  SegmentFinalEvent,
  SegmentTranslationEvent,
  SegmentInterimEvent,
  SpeakerRenameEvent,
  SummaryLiveEvent,
  MinutesUpdateEvent,
  MeetingMetaEvent,
  MeetingEndEvent,
  z.object({ type: z.literal('ping'), at: z.number() }),
]);

// ---------- Server → publisher ----------

export const ServerToPublisher = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('welcome'),
    meetingId: z.uuid(),
    ackedSeq: seq,
    shareRevision: z.number().int().positive().optional(),
    shareUrl: z.url().optional(),
    serverProtocol: z.number().int(),
  }),
  z.object({ type: z.literal('ack'), seq }),
  z.object({ type: z.literal('viewers'), count: z.number().int().nonnegative() }),
  z.object({ type: z.literal('limit.reached'), feature: z.string(), message: z.string() }),
  z.object({
    type: z.literal('error'),
    code: z.enum(['unauthorized', 'forbidden', 'upgrade_required', 'invalid_message', 'rate_limited', 'internal']),
    message: z.string(),
    fatal: z.boolean(),
  }),
  z.object({ type: z.literal('pong'), at: z.number() }),
]);

/** Older viewers omit the version and retain continuous authorization and committed-only delivery. */
export const ViewerStreamQuery = z.object({
  protocol: z.coerce.number().int().min(1).max(PROTOCOL_VERSION).optional(),
});

// ---------- Server → viewer, over SSE (`event:` name = `type`) ----------

export const ViewerEvent = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('snapshot'),
    /** Highest committed publisher sequence represented by this snapshot; previews never advance it. */
    watermark: seq.optional(),
    meeting: z.object({
      id: z.uuid(),
      title: z.string(),
      status: z.enum(['live', 'ended']),
      startedAt: z.string(),
      endedAt: z.string().nullable(),
    }),
    shareStatus: z.enum(['active', 'paused']).optional(),
    speakers: z.record(z.string(), z.string()).optional(),
    segments: z.array(
      z.object({
        id: segmentId,
        speaker: z.number().int().nullable(),
        seq: seq.optional(),
        startMs: z.number().int().nonnegative(),
        endMs: z.number().int().nonnegative(),
        text: z.string(),
      }),
    ),
    translations: z.array(z.object({ segmentId: segmentId, lang: langCode, text: z.string() })),
    summary: z
      .object({
        liveText: z.string().nullable(),
        liveLang: langCode.nullable(),
        minutes: z.object({ title: z.string(), summary: z.string() }).nullable(),
      })
      .nullable()
      .optional(),
  }),
  z.object({ type: z.literal('segment'), seq: seq.optional(), segment: SegmentFinalEvent.shape.segment }),
  z.object({ type: z.literal('translation'), id: segmentId, lang: langCode, text: z.string() }),
  // Older realtime servers can still send this frame to updated viewers.
  z.object({ type: z.literal('interim'), speaker: z.number().int().nullable(), text: z.string() }),
  z.object({ type: z.literal('speakers'), names: z.record(z.string(), z.string()) }),
  z.object({ type: z.literal('summary'), text: z.string(), lang: langCode }),
  z.object({ type: z.literal('status'), status: z.enum(['live', 'paused', 'ended']) }),
  z.object({
    type: z.literal('share.lifecycle'),
    action: z.enum(['paused', 'resumed']),
    revision: z.number().int().positive(),
    at: z.number().int().positive(),
    afterSeq: seq.optional(),
  }),
  z.object({ type: z.literal('viewers'), count: z.number().int().nonnegative() }),
]);

export type HelloMessage = z.infer<typeof HelloMessage>;
export type PublisherEvent = z.infer<typeof PublisherEvent>;
export type PublisherMessage = z.infer<typeof PublisherMessage>;
export type ServerToPublisher = z.infer<typeof ServerToPublisher>;
export type ViewerEvent = z.infer<typeof ViewerEvent>;

export function isProtocolSupported(version: number): boolean {
  return version >= MIN_SUPPORTED_PROTOCOL && version <= PROTOCOL_VERSION;
}

/** Parses an incoming publisher frame; returns a typed message or a validation error string. */
export function parsePublisherMessage(
  raw: string,
): { ok: true; message: PublisherMessage } | { ok: false; error: string } {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'Invalid JSON' };
  }
  const result = PublisherMessage.safeParse(json);
  if (!result.success) return { ok: false, error: z.prettifyError(result.error) };
  return { ok: true, message: result.data };
}
