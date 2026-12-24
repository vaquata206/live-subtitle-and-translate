import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@lst/core/types';

vi.mock('../src/background/store', () => ({
  sessionStore: { update: vi.fn(async (_id: string, update: (value: Session) => Session) => update(session)) },
}));

import {
  closeActivePublisher,
  canQueuePublisher,
  connectPublisher,
  hasPublisher,
  publishEvent,
  publishSpeakingSpeaker,
} from '../src/background/publisher';
import { publisherOutbox } from '../src/background/publisher-outbox';

const meetingId = '00000000-0000-4000-8000-000000000001';
const session: Session = {
  id: 'local-id',
  title: 'Synthetic meeting',
  startedAt: 1,
  segmentCount: 1,
  sourceLanguage: 'en',
  targetLanguage: 'vi',
  segments: [{ id: 'old', text: 'synthetic local content', speaker: null, start: 0, end: 1, isFinal: true }],
  speakerNames: {},
};
const sent: Record<string, unknown>[] = [];
const notify = vi.fn();
let rejectEvent = false;
let failWrite = false;
let rejectHello = false;
let ackedSeq = 0;
let autoAck = true;
let shareRevision = 1;
let closeAfterEnd = false;
let legacyServer = false;
let localStorage: Record<string, unknown> = {};

class FakeSocket extends EventTarget {
  static OPEN = 1;
  static instances: FakeSocket[] = [];
  readyState = FakeSocket.OPEN;
  constructor() {
    super();
    FakeSocket.instances.push(this);
    queueMicrotask(() => this.dispatchEvent(new Event('open')));
  }
  send(data: string) {
    const message = JSON.parse(data);
    if (failWrite) throw new Error('synthetic write failure');
    sent.push(message);
    if (message.type === 'segment.interim') return;
    const response =
      message.type === 'hello' && legacyServer && message.protocol === 3
        ? { type: 'error', code: 'upgrade_required', message: 'Unsupported protocol', fatal: true }
        : message.type === 'hello' && rejectHello
          ? { type: 'error', code: 'forbidden', message: 'publishing not authorized', fatal: true }
          : message.type === 'hello'
            ? {
                type: 'welcome',
                meetingId,
                ackedSeq,
                ...(legacyServer ? {} : { shareRevision }),
                serverProtocol: legacyServer ? 2 : 3,
              }
            : rejectEvent
              ? { type: 'error', code: 'forbidden', message: 'Denied', fatal: true }
              : { type: 'ack', seq: message.seq };
    if (message.type === 'ping') {
      queueMicrotask(() =>
        this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ type: 'pong', at: message.at }) })),
      );
    } else if (message.type === 'hello' || autoAck || rejectEvent) {
      queueMicrotask(() => {
        this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(response) }));
        if (closeAfterEnd && message.type === 'meeting.end') this.close();
      });
    }
  }
  close() {
    this.readyState = 3;
    this.dispatchEvent(new Event('close'));
  }
}

describe('publisher consent and lifecycle', () => {
  beforeEach(() => {
    sent.length = 0;
    FakeSocket.instances.length = 0;
    rejectEvent = false;
    failWrite = false;
    rejectHello = false;
    ackedSeq = 0;
    autoAck = true;
    shareRevision = 1;
    closeAfterEnd = false;
    legacyServer = false;
    localStorage = {};
    notify.mockReset();
    vi.stubGlobal('WebSocket', FakeSocket);
    vi.stubGlobal('chrome', {
      runtime: {
        getManifest: () => ({ version: '1.0' }),
        sendMessage: notify.mockResolvedValue(undefined),
      },
      storage: {
        local: {
          get: async (key: string) => ({ [key]: localStorage[key] }),
          set: async (values: Record<string, unknown>) => Object.assign(localStorage, values),
          remove: async (key: string) => {
            delete localStorage[key];
          },
        },
      },
    });
  });
  afterEach(async () => {
    await closeActivePublisher();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('keeps an idle publisher active and can send new content after more than 30 seconds', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    await connectPublisher(session, meetingId, 'synthetic', 'wss://example.test');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent.filter((event) => event.type === 'ping')).toHaveLength(3);
    expect(hasPublisher(session.id)).toBe(true);
    expect(await publisherOutbox.list(session.id)).toEqual([]);
    await publishEvent(session.id, { type: 'speaker.rename', speaker: 0, name: 'Synthetic' });
    expect(sent.at(-1)).toMatchObject({ type: 'speaker.rename', seq: 1 });
    expect(await publisherOutbox.list(session.id)).toEqual([]);
    await closeActivePublisher();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(sent.filter((event) => event.type === 'ping')).toHaveLength(3);
  });

  it('reports a heartbeat write failure and stops sending heartbeats', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    await connectPublisher(session, meetingId, 'synthetic', 'wss://example.test');
    failWrite = true;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(hasPublisher(session.id)).toBe(false);
    expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'PUBLISH_STATE', connected: false }));
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops heartbeats when the server closes the connection', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    await connectPublisher(session, meetingId, 'synthetic', 'wss://example.test');
    FakeSocket.instances.at(-1)!.close();
    await vi.advanceTimersByTimeAsync(40_000);
    expect(sent.filter((event) => event.type === 'ping')).toHaveLength(0);
    expect(hasPublisher(session.id)).toBe(false);
  });

  it('sends only hello and the existing session token, never the existing local transcript', async () => {
    await connectPublisher(session, meetingId, 'synthetic-session-token', 'wss://realtime.example.test/v1/publish');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ type: 'hello', meetingId, token: 'synthetic-session-token' });
    expect(JSON.stringify(sent)).not.toContain('synthetic local content');
  });

  it('reports the realtime denial reason from the hello handshake', async () => {
    rejectHello = true;
    await expect(
      connectPublisher(session, meetingId, 'synthetic-session-token', 'wss://realtime.example.test/v1/publish'),
    ).rejects.toThrow('Realtime: publishing not authorized');
  });

  it('falls back to protocol 2 for an older server', async () => {
    legacyServer = true;
    await connectPublisher(session, meetingId, 'synthetic', 'wss://example.test');
    expect(sent.map((event) => event.protocol)).toEqual([3, 2]);
    await publishEvent(session.id, { type: 'speaker.rename', speaker: 0, name: 'Synthetic' });
    expect(sent.at(-1)).toMatchObject({ type: 'speaker.rename', seq: 1 });
  });

  it('resumes from the committed sequence supplied by the server, not stale local state', async () => {
    ackedSeq = 7;
    await connectPublisher({ ...session, publishSeq: 99 }, meetingId, 'synthetic', 'wss://example.test');
    await publishEvent(session.id, { type: 'meeting.end', endedAt: Date.now() });
    expect(sent[1]).toMatchObject({ type: 'meeting.end', seq: 8 });
  });

  it('sends an unsequenced speaker signal without interim content', async () => {
    await connectPublisher(session, meetingId, 'synthetic', 'wss://example.test');
    publishSpeakingSpeaker(session.id, 2);
    expect(sent[1]).toEqual({ type: 'segment.interim', speaker: 2, text: '' });
    await publishEvent(session.id, { type: 'meeting.end', endedAt: 123 });
    expect(sent[2]).toMatchObject({ type: 'meeting.end', seq: 1 });
  });

  it('closes and reports a failed speaker-signal write', async () => {
    await connectPublisher(session, meetingId, 'synthetic', 'wss://example.test');
    failWrite = true;
    expect(() => publishSpeakingSpeaker(session.id, 0)).toThrow('synthetic write failure');
    expect(hasPublisher(session.id)).toBe(false);
    expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'PUBLISH_STATE', connected: false }));
  });

  it.each(['denial', 'write failure'])(
    'stops queued writes after %s and reports retryable interruption',
    async (failure) => {
      await connectPublisher(session, meetingId, 'synthetic', 'wss://example.test');
      rejectEvent = failure === 'denial';
      failWrite = failure === 'write failure';
      const results = await Promise.allSettled([
        publishEvent(session.id, { type: 'meeting.end', endedAt: Date.now() }),
        publishEvent(session.id, { type: 'meeting.end', endedAt: Date.now() }),
      ]);
      expect(results.map((result) => result.status)).toEqual(['rejected', 'rejected']);
      expect(sent.filter((message) => message.type !== 'hello').length).toBeLessThanOrEqual(
        failure === 'denial' ? 2 : 0,
      );
      expect(hasPublisher(session.id)).toBe(false);
      expect(notify).toHaveBeenCalledWith(expect.objectContaining({ type: 'PUBLISH_STATE', connected: false }));
    },
  );

  it('clears publication state when the server closes an idle connection', async () => {
    await connectPublisher(session, meetingId, 'synthetic', 'wss://example.test');
    FakeSocket.instances.at(-1)!.close();
    expect(hasPublisher(session.id)).toBe(false);
    await vi.waitFor(() =>
      expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'PUBLISH_STATE', connected: false })),
    );
    expect(notify.mock.lastCall?.[0]).not.toHaveProperty('status', 'paused');
  });

  it('sends multiple persisted events before receiving an ACK and removes them only after confirmation', async () => {
    autoAck = false;
    await connectPublisher(session, meetingId, 'synthetic', 'wss://example.test');
    const first = publishEvent(session.id, { type: 'speaker.rename', speaker: 0, name: 'One' });
    const second = publishEvent(session.id, { type: 'speaker.rename', speaker: 1, name: 'Two' });
    await vi.waitFor(() => expect(sent).toHaveLength(3));
    expect(sent.slice(1).map((message) => message.seq)).toEqual([1, 2]);
    expect(localStorage['publisher-outbox:local-id']).toMatchObject({ events: [{ seq: 1 }, { seq: 2 }] });
    const socket = FakeSocket.instances.at(-1)!;
    socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ type: 'ack', seq: 1 }) }));
    await first;
    expect(localStorage['publisher-outbox:local-id']).toMatchObject({ events: [{ seq: 2 }] });
    socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ type: 'ack', seq: 2 }) }));
    await second;
    expect(localStorage['publisher-outbox:local-id']).toMatchObject({ events: [] });
  });

  it('replays the exact pending event after a lost ACK without trusting the welcome sequence alone', async () => {
    autoAck = false;
    await connectPublisher(session, meetingId, 'synthetic', 'wss://example.test');
    const pending = publishEvent(session.id, { type: 'speaker.rename', speaker: 0, name: 'Synthetic' });
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    const rejected = expect(pending).rejects.toThrow();
    FakeSocket.instances.at(-1)!.close();
    await rejected;
    ackedSeq = 1;
    autoAck = true;
    await connectPublisher(session, meetingId, 'synthetic', 'wss://example.test');
    await vi.waitFor(() => expect(localStorage['publisher-outbox:local-id']).toMatchObject({ events: [] }));
    expect(sent.at(-1)).toMatchObject({ type: 'speaker.rename', seq: 1, name: 'Synthetic' });
  });

  it('retains new events while disconnected and replays them after reconnecting', async () => {
    await connectPublisher(session, meetingId, 'synthetic', 'wss://example.test');
    FakeSocket.instances.at(-1)!.close();
    await vi.waitFor(() => expect(hasPublisher(session.id)).toBe(false));
    await publishEvent(session.id, { type: 'speaker.rename', speaker: 0, name: 'Offline' });
    expect(await publisherOutbox.list(session.id)).toMatchObject([{ seq: 1, name: 'Offline' }]);
    expect(sent.filter((event) => event.type === 'speaker.rename')).toHaveLength(0);
    await connectPublisher(session, meetingId, 'synthetic', 'wss://example.test');
    await vi.waitFor(() => expect(sent.at(-1)).toMatchObject({ type: 'speaker.rename', seq: 1, name: 'Offline' }));
    await vi.waitFor(async () => expect(await publisherOutbox.list(session.id)).toEqual([]));
    await closeActivePublisher();
    expect(canQueuePublisher(session.id)).toBe(false);
    await expect(publishEvent(session.id, { type: 'speaker.rename', speaker: 0, name: 'Late' })).rejects.toThrow();
  });

  it('limits the number of unacknowledged writes while retaining the rest in the outbox', async () => {
    autoAck = false;
    await connectPublisher(session, meetingId, 'synthetic', 'wss://example.test');
    const pending = Array.from({ length: 10 }, (_, speaker) =>
      publishEvent(session.id, { type: 'speaker.rename', speaker, name: 'Synthetic' }),
    );
    const results = Promise.allSettled(pending);
    await vi.waitFor(() =>
      expect(localStorage['publisher-outbox:local-id']).toMatchObject({
        events: expect.arrayContaining([expect.objectContaining({ seq: 10 })]),
      }),
    );
    await vi.waitFor(() => expect(sent).toHaveLength(9));
    FakeSocket.instances
      .at(-1)!
      .dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ type: 'ack', seq: 1 }) }));
    await vi.waitFor(() => expect(sent).toHaveLength(10));
    await closeActivePublisher();
    expect((await results).filter((result) => result.status === 'fulfilled')).toHaveLength(1);
  });

  it('does not replay pending content after the sharing revision changes', async () => {
    autoAck = false;
    await connectPublisher(session, meetingId, 'synthetic', 'wss://example.test');
    const pending = publishEvent(session.id, { type: 'speaker.rename', speaker: 0, name: 'Synthetic' });
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    const rejected = expect(pending).rejects.toThrow();
    await closeActivePublisher();
    await rejected;
    shareRevision = 2;
    await expect(connectPublisher(session, meetingId, 'synthetic', 'wss://example.test')).rejects.toThrow(
      'ranh giới chia sẻ',
    );
    expect(sent.filter((event) => event.type === 'speaker.rename')).toHaveLength(1);
  });

  it('records a terminal ACK even if the server immediately closes the socket', async () => {
    closeAfterEnd = true;
    await connectPublisher(session, meetingId, 'synthetic', 'wss://example.test');
    await publishEvent(session.id, { type: 'meeting.end', endedAt: 123 });
    expect(localStorage['publisher-outbox:local-id']).toMatchObject({ events: [], endConfirmed: true });
    expect(canQueuePublisher(session.id)).toBe(false);
  });

  it('rejects new events when the bounded outbox is full without dropping the existing events', async () => {
    await connectPublisher(session, meetingId, 'synthetic', 'wss://example.test');
    FakeSocket.instances.at(-1)!.close();
    await vi.waitFor(() => expect(hasPublisher(session.id)).toBe(false));
    localStorage['publisher-outbox:local-id'] = {
      meetingId,
      revision: 1,
      nextSeq: 500,
      endConfirmed: false,
      events: Array.from({ length: 500 }, (_, index) => ({
        type: 'speaker.rename',
        seq: index + 1,
        speaker: 0,
        name: 'Synthetic',
      })),
    };
    await expect(publishEvent(session.id, { type: 'speaker.rename', speaker: 1, name: 'New' })).rejects.toThrow(
      'Bộ đệm chia sẻ đã đầy',
    );
    expect(await publisherOutbox.list(session.id)).toHaveLength(500);
    expect(canQueuePublisher(session.id)).toBe(false);
  });
});
