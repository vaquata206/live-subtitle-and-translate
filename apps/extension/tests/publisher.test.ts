import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@lst/core/types';

vi.mock('../src/background/store', () => ({
  sessionStore: { update: vi.fn(async () => null) },
}));

import { connectPublisher } from '../src/background/publisher';

const meetingId = '00000000-0000-4000-8000-000000000001';
const sent: unknown[] = [];

class FakeSocket extends EventTarget {
  static OPEN = 1;
  readyState = FakeSocket.OPEN;
  constructor() {
    super();
    queueMicrotask(() => this.dispatchEvent(new Event('open')));
  }
  send(data: string) {
    sent.push(JSON.parse(data));
    queueMicrotask(() =>
      this.dispatchEvent(
        new MessageEvent('message', {
          data: JSON.stringify({ type: 'welcome', meetingId, ackedSeq: 0 }),
        }),
      ),
    );
  }
  close() {
    this.readyState = 3;
    this.dispatchEvent(new Event('close'));
  }
}

describe('publisher consent boundary', () => {
  beforeEach(() => {
    sent.length = 0;
    vi.stubGlobal('WebSocket', FakeSocket);
    vi.stubGlobal('chrome', { runtime: { getManifest: () => ({ version: '1.0' }) } });
  });

  it('connects to the approved meeting without transmitting the existing local transcript', async () => {
    const session: Session = {
      id: 'local-id',
      title: 'Synthetic meeting',
      startedAt: 1,
      segmentCount: 1,
      sourceLanguage: 'en',
      targetLanguage: 'vi',
      segments: [{ id: 'old', text: 'old local content', speaker: null, start: 0, end: 1, isFinal: true }],
      speakerNames: {},
    };
    await connectPublisher(session, meetingId, 'temporary-token', 'wss://realtime.example.test/v1/publish');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ type: 'hello', meetingId });
    expect(JSON.stringify(sent)).not.toContain('old local content');
  });
});
