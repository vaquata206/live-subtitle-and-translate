import { PublisherEvent, type PublisherEvent as PublisherEventType } from '@lst/protocol';

type SequencedEvent = Extract<PublisherEventType, { seq: number }>;
export type UnsequencedEvent = SequencedEvent extends infer Event
  ? Event extends { seq: number }
    ? Omit<Event, 'seq'>
    : never
  : never;

interface Outbox {
  meetingId: string;
  revision: number | undefined;
  nextSeq: number;
  endConfirmed: boolean;
  events: SequencedEvent[];
}

const MAX_EVENTS = 500;
const MAX_BYTES = 2 * 1024 * 1024;
const keyFor = (sessionId: string) => `publisher-outbox:${sessionId}`;
let chain: Promise<unknown> = Promise.resolve();

function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = chain.then(fn, fn);
  chain = next.catch(() => undefined);
  return next;
}

async function read(sessionId: string): Promise<Outbox | null> {
  const value: unknown = (await chrome.storage.local.get(keyFor(sessionId)))[keyFor(sessionId)];
  if (value === undefined) return null;
  if (!value || typeof value !== 'object') throw new Error('Dữ liệu chờ chia sẻ không hợp lệ.');
  const record = value as Record<string, unknown>;
  if (
    typeof record.meetingId !== 'string' ||
    (record.revision !== undefined && (!Number.isSafeInteger(record.revision) || Number(record.revision) < 1)) ||
    !Number.isSafeInteger(record.nextSeq) ||
    Number(record.nextSeq) < 0 ||
    (record.endConfirmed !== undefined && typeof record.endConfirmed !== 'boolean') ||
    !Array.isArray(record.events)
  ) {
    throw new Error('Dữ liệu chờ chia sẻ không hợp lệ.');
  }
  const events: SequencedEvent[] = [];
  for (const raw of record.events) {
    const parsed = PublisherEvent.safeParse(raw);
    if (!parsed.success || !('seq' in parsed.data)) throw new Error('Sự kiện chờ chia sẻ không hợp lệ.');
    const previous = events.at(-1);
    if (previous && parsed.data.seq !== previous.seq + 1) throw new Error('Thứ tự sự kiện chờ không hợp lệ.');
    events.push(parsed.data);
  }
  if (events.length && events[events.length - 1]!.seq !== record.nextSeq)
    throw new Error('Thứ tự sự kiện chờ không hợp lệ.');
  return {
    meetingId: record.meetingId,
    revision: record.revision as number | undefined,
    nextSeq: record.nextSeq as number,
    endConfirmed: record.endConfirmed === true,
    events,
  };
}

async function write(sessionId: string, outbox: Outbox): Promise<void> {
  if (outbox.events.length > MAX_EVENTS || new TextEncoder().encode(JSON.stringify(outbox)).byteLength > MAX_BYTES)
    throw new Error('Bộ đệm chia sẻ đã đầy; nội dung vẫn còn trong phiên cục bộ.');
  await chrome.storage.local.set({ [keyFor(sessionId)]: outbox });
}

/** Persists unacknowledged events separately from the local transcript. */
export const publisherOutbox = {
  initialise(sessionId: string, meetingId: string, revision: number | undefined, ackedSeq: number): Promise<void> {
    return serial(async () => {
      const current = await read(sessionId);
      if (current?.endConfirmed) throw new Error('Cuộc họp đã được xác nhận kết thúc.');
      if (current?.events.length) {
        if (
          current.meetingId !== meetingId ||
          revision === undefined ||
          current.revision === undefined ||
          current.revision !== revision
        ) {
          throw new Error('Không thể khôi phục nội dung chờ qua ranh giới chia sẻ.');
        }
        if (ackedSeq > current.nextSeq || ackedSeq < current.events[0]!.seq - 1)
          throw new Error('Thứ tự chia sẻ không nhất quán với máy chủ.');
        return;
      }
      await write(sessionId, { meetingId, revision, nextSeq: ackedSeq, endConfirmed: false, events: [] });
    });
  },

  list(sessionId: string): Promise<SequencedEvent[]> {
    return serial(async () => (await read(sessionId))?.events ?? []);
  },

  state(sessionId: string): Promise<Outbox | null> {
    return serial(() => read(sessionId));
  },

  append(sessionId: string, event: UnsequencedEvent): Promise<SequencedEvent> {
    return serial(async () => {
      const current = await read(sessionId);
      if (!current) throw new Error('Bộ đệm chia sẻ chưa sẵn sàng.');
      if (current.events.some((pending) => pending.type === 'meeting.end'))
        throw new Error('Cuộc họp đang chờ kết thúc.');
      const parsed = PublisherEvent.safeParse({ ...event, seq: current.nextSeq + 1 });
      if (!parsed.success || !('seq' in parsed.data)) throw new Error('Sự kiện chia sẻ không hợp lệ.');
      const next = { ...current, nextSeq: parsed.data.seq, events: [...current.events, parsed.data] };
      await write(sessionId, next);
      return parsed.data;
    });
  },

  confirm(sessionId: string, seq: number): Promise<void> {
    return serial(async () => {
      const current = await read(sessionId);
      if (!current || current.events[0]?.seq !== seq) throw new Error('Xác nhận chia sẻ không đúng thứ tự.');
      await write(sessionId, {
        ...current,
        endConfirmed: current.endConfirmed || current.events[0]!.type === 'meeting.end',
        events: current.events.slice(1),
      });
    });
  },

  discard(sessionId: string): Promise<number> {
    return serial(async () => {
      const current = await read(sessionId);
      await chrome.storage.local.remove(keyFor(sessionId));
      return current?.events.length ?? 0;
    });
  },
};
