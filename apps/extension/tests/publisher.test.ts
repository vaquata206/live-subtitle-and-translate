import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@lst/core/types';

vi.mock('../src/background/store', () => ({
  sessionStore: { update: vi.fn(async () => null) },
}));

import {
  closeActivePublisher,
  connectPublisher,
  hasPublisher,
  publishEvent,
  publishSpeakingSpeaker,
} from '../src/background/publisher';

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
    const response =
      message.type === 'hello' && rejectHello
        ? { type: 'error', code: 'forbidden', message: 'publishing not authorized', fatal: true }
        : message.type === 'hello'
          ? { type: 'welcome', meetingId, ackedSeq, serverProtocol: 2 }
          : rejectEvent
            ? { type: 'error', code: 'forbidden', message: 'Denied', fatal: true }
            : { type: 'ack', seq: message.seq };
    queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(response) })));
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
    notify.mockReset();
    vi.stubGlobal('WebSocket', FakeSocket);
    vi.stubGlobal('chrome', {
      runtime: {
        getManifest: () => ({ version: '1.0' }),
        sendMessage: notify.mockResolvedValue(undefined),
      },
    });
  });
  afterEach(async () => {
    await closeActivePublisher();
    vi.unstubAllGlobals();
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
      expect(sent.filter((message) => message.type !== 'hello')).toHaveLength(failure === 'denial' ? 1 : 0);
      expect(hasPublisher(session.id)).toBe(false);
      expect(notify).toHaveBeenCalledWith(expect.objectContaining({ type: 'PUBLISH_STATE', connected: false }));
    },
  );

  it('clears publication state when the server closes an idle connection', async () => {
    await connectPublisher(session, meetingId, 'synthetic', 'wss://example.test');
    FakeSocket.instances.at(-1)!.close();
    expect(hasPublisher(session.id)).toBe(false);
    expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'PUBLISH_STATE', connected: false }));
    expect(notify.mock.lastCall?.[0]).not.toHaveProperty('status', 'paused');
  });
});
