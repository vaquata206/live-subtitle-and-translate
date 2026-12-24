import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CaptureState, Session } from '@lst/core/types';
import type { BackgroundRequest, BroadcastEvent } from '../src/lib/messages';

const mocks = vi.hoisted(() => ({
  loadAuth: vi.fn(),
  connect: vi.fn(),
  drain: vi.fn(),
  publish: vi.fn(),
  close: vi.fn(),
  hasPublisher: vi.fn(),
  canQueuePublisher: vi.fn(),
  update: vi.fn(),
  get: vi.fn(),
}));
vi.mock('../src/lib/extension-auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/extension-auth')>()),
  loadExtensionAuth: mocks.loadAuth,
  extensionAuthStatus: () => 'signed_in',
  getWebAppOrigin: () => 'https://web.example.test',
}));
vi.mock('../src/background/publisher', () => ({
  connectPublisher: mocks.connect,
  drainPublisher: mocks.drain,
  publishEvent: mocks.publish,
  hasPublisher: mocks.hasPublisher,
  canQueuePublisher: mocks.canQueuePublisher,
  closePublisher: mocks.close,
  closeActivePublisher: mocks.close,
}));
vi.mock('../src/background/store', () => ({
  sessionStore: { get: mocks.get, update: mocks.update, list: async () => [], create: vi.fn() },
}));

type Listener = (message: unknown, sender: chrome.runtime.MessageSender, respond: (value: unknown) => void) => unknown;
let listener: Listener;
let session: Session;
let storage: Record<string, unknown>;
let localStorage: Record<string, unknown>;
const meetingId = '00000000-0000-4000-8000-000000000001';
const fetchMock = vi.fn();

function statusResponse(status: 'active' | 'paused', revision: number, meetingStatus: 'live' | 'ended' = 'live') {
  return Response.json({ meetingId, slug: 'abcdefghijklmnop', pin: '012345', status, revision, meetingStatus });
}

function request(message: BackgroundRequest): Promise<unknown> {
  return new Promise((resolve) => listener(message, { id: 'test-extension' }, resolve));
}
async function event(message: BroadcastEvent) {
  listener(message, { id: 'test-extension' }, () => undefined);
  // Broadcast handlers are deliberately fire-and-forget; drain their storage/publish continuations.
  for (let index = 0; index < 20; index++) await Promise.resolve();
}

describe('explicit sharing service worker flow', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    session = {
      id: 'local-id',
      title: 'Synthetic meeting',
      startedAt: Date.now() - 10_000,
      sourceLanguage: 'en',
      targetLanguage: 'vi',
      segmentCount: 0,
      segments: [],
      speakerNames: {},
    };
    storage = { captureState: { status: 'listening', sessionId: session.id } satisfies CaptureState };
    localStorage = {};
    mocks.get.mockImplementation(async () => session);
    mocks.update.mockImplementation(async (_id: string, update: (value: Session) => Session) => {
      session = update(session);
      return session;
    });
    mocks.loadAuth.mockResolvedValue({ accessToken: 'T'.repeat(43), realtimeUrl: 'wss://realtime.example.test' });
    mocks.hasPublisher.mockReturnValue(false);
    mocks.canQueuePublisher.mockReturnValue(false);
    mocks.connect.mockImplementation(async (value: Session, remoteMeetingId: string) => {
      const { publisherOutbox } = await import('../src/background/publisher-outbox');
      await publisherOutbox.initialise(value.id, remoteMeetingId, 1, 0);
      mocks.hasPublisher.mockReturnValue(true);
      mocks.canQueuePublisher.mockReturnValue(true);
    });
    mocks.drain.mockImplementation(async (id: string) => {
      const { publisherOutbox } = await import('../src/background/publisher-outbox');
      const events = await publisherOutbox.list(id);
      for (const item of events) await publisherOutbox.confirm(id, item.seq);
      return events.at(-1)?.type === 'meeting.end';
    });
    mocks.close.mockImplementation(async () => {
      mocks.hasPublisher.mockReturnValue(false);
      mocks.canQueuePublisher.mockReturnValue(false);
    });
    mocks.publish.mockResolvedValue(undefined);
    vi.stubEnv('VITE_WEB_APP_URL', 'https://web.example.test');
    fetchMock.mockReset().mockImplementation(async () =>
      Response.json({
        meetingId,
        slug: 'abcdefghijklmnop',
        pin: '012345',
      }),
    );
    const addListener = vi.fn<(handler: Listener) => void>();
    const noopEvent = { addListener: vi.fn() };
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('chrome', {
      sidePanel: { setPanelBehavior: async () => undefined },
      runtime: {
        id: 'test-extension',
        onMessage: { addListener },
        onStartup: noopEvent,
        sendMessage: vi.fn(async () => undefined),
        getContexts: async () => [],
        getURL: (path: string) => path,
        ContextType: { OFFSCREEN_DOCUMENT: 'offscreen' },
      },
      storage: {
        local: {
          get: async (key: string) => ({ [key]: localStorage[key] }),
          set: async (values: Record<string, unknown>) => {
            Object.assign(localStorage, values);
          },
          remove: async (key: string) => {
            delete localStorage[key];
          },
        },
        session: {
          get: async (key: string) => ({ [key]: storage[key] }),
          set: async (values: Record<string, unknown>) => {
            Object.assign(storage, values);
          },
          remove: async (key: string) => {
            delete storage[key];
          },
        },
      },
      action: {
        onClicked: noopEvent,
        setBadgeText: async () => undefined,
        setBadgeBackgroundColor: async () => undefined,
      },
      commands: { onCommand: noopEvent },
      tabs: { onRemoved: noopEvent },
    });
    await import('../src/background/service-worker');
    listener = addListener.mock.calls[0][0];
  });

  it('does not publish on load, read state, or local transcript updates without consent', async () => {
    await request({ type: 'GET_STATE' });
    await event({
      type: 'SEGMENT_FINAL',
      sessionId: session.id,
      segment: {
        id: 'old',
        text: 'synthetic',
        speaker: null,
        start: 0,
        end: 1,
        isFinal: true,
      },
    });
    expect(session.segments).toHaveLength(1);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.connect).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it('queues new final content while the publisher connection is interrupted', async () => {
    await request({ type: 'SHARE_MEETING', sessionId: session.id });
    mocks.hasPublisher.mockReturnValue(false);
    await event({
      type: 'SEGMENT_FINAL',
      sessionId: session.id,
      segment: { id: 'offline', speaker: null, text: 'synthetic', start: 1000, end: 1001, isFinal: true },
    });
    expect(mocks.publish).toHaveBeenCalledWith(
      session.id,
      expect.objectContaining({ type: 'segment.final', segment: expect.objectContaining({ id: 'offline' }) }),
    );
  });

  it('keeps interim captions local and publishes speaker names only with eligible final captions', async () => {
    session.speakerNames = { 0: 'Synthetic speaker' };
    const interim = (start: number) =>
      event({
        type: 'SEGMENT_INTERIM',
        sessionId: session.id,
        segment: { id: 'interim', speaker: 0, text: 'synthetic local interim', start, end: start + 1, isFinal: false },
      });

    const final = (start: number) =>
      event({
        type: 'SEGMENT_FINAL',
        sessionId: session.id,
        segment: { id: `final-${start}`, speaker: 0, text: 'synthetic final', start, end: start + 1, isFinal: true },
      });

    await interim(1000);
    expect(mocks.publish).not.toHaveBeenCalled();
    await request({ type: 'SHARE_MEETING', sessionId: session.id });
    await interim(0);
    await interim(1000);
    await interim(1001);
    expect(mocks.publish).not.toHaveBeenCalled();
    await final(0);
    expect(mocks.publish).not.toHaveBeenCalled();
    await final(1000);
    expect(mocks.publish.mock.calls.filter((call) => call[1].type === 'speaker.rename')).toEqual([
      [session.id, { type: 'speaker.rename', speaker: 0, name: 'Synthetic speaker' }],
    ]);

    storage[`share:${session.id}`] = { ...(storage[`share:${session.id}`] as object), revision: 1 };
    fetchMock.mockResolvedValueOnce(Response.json({ status: 'paused', revision: 2 }));
    await request({ type: 'PAUSE_SHARE', sessionId: session.id });
    mocks.publish.mockClear();
    await interim(1000);
    expect(mocks.publish).not.toHaveBeenCalled();
    await request({ type: 'RENAME_SPEAKER', sessionId: session.id, speaker: 0, name: '' });

    fetchMock.mockResolvedValueOnce(Response.json({ status: 'active', revision: 3 }));
    await request({ type: 'RESUME_SHARE', sessionId: session.id });
    await interim(0);
    await interim(1000);
    await final(0);
    expect(mocks.publish).not.toHaveBeenCalled();
    await final(1000);
    expect(mocks.publish).toHaveBeenCalledWith(session.id, { type: 'speaker.rename', speaker: 0, name: '' });
  });

  it.each([true, false])(
    'reports and removes unconfirmed events when pausing, whether the server transition succeeds (%s)',
    async (succeeds) => {
      await request({ type: 'SHARE_MEETING', sessionId: session.id });
      const { publisherOutbox } = await import('../src/background/publisher-outbox');
      await publisherOutbox.append(session.id, { type: 'speaker.rename', speaker: 0, name: 'Synthetic' });
      storage[`share:${session.id}`] = { ...(storage[`share:${session.id}`] as object), revision: 1 };
      if (succeeds) {
        fetchMock.mockResolvedValueOnce(Response.json({ status: 'paused', revision: 2 }));
      } else {
        mocks.loadAuth.mockResolvedValueOnce(null);
      }
      const result = await request({ type: 'PAUSE_SHARE', sessionId: session.id });
      expect(result).toMatchObject(
        succeeds
          ? { ok: true, warning: expect.stringContaining('không được gửi lại') }
          : { ok: false, error: expect.stringContaining('không được gửi lại') },
      );
      expect(await publisherOutbox.state(session.id)).toBeNull();
      if (succeeds) {
        fetchMock.mockResolvedValueOnce(Response.json({ status: 'active', revision: 3 }));
        await request({ type: 'RESUME_SHARE', sessionId: session.id });
        expect(await publisherOutbox.list(session.id)).toEqual([]);
      }
    },
  );

  it('reports and safely shortens a speaker name that exceeds the wire limit', async () => {
    session.speakerNames = { 0: 'x'.repeat(79) + '😀' };
    await request({ type: 'SHARE_MEETING', sessionId: session.id });
    await event({
      type: 'SEGMENT_FINAL',
      sessionId: session.id,
      segment: { id: 'final', speaker: 0, text: 'synthetic', start: 1000, end: 1001, isFinal: true },
    });
    expect(mocks.publish).toHaveBeenCalledWith(session.id, {
      type: 'speaker.rename',
      speaker: 0,
      name: 'x'.repeat(79),
    });
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'PUBLISH_STATE',
        connected: true,
        message: expect.stringContaining('rút gọn'),
      }),
    );
  });

  it('restores an active or paused share state for a reopened side panel', async () => {
    storage[`share:${session.id}`] = {
      pin: '012345',
      slug: 'abcdefghijklmnop',
      meetingId,
      status: 'paused',
      revision: 4,
    };
    fetchMock.mockResolvedValueOnce(statusResponse('paused', 4));

    await expect(request({ type: 'GET_STATE' })).resolves.toMatchObject({
      state: { status: 'listening', sessionId: session.id },
      share: { slug: 'abcdefghijklmnop', pin: '012345', status: 'paused', revision: 4 },
    });

    storage[`share:${session.id}`] = {
      pin: '012345',
      slug: 'abcdefghijklmnop',
      meetingId,
      status: 'active',
      revision: 5,
    };
    fetchMock.mockResolvedValueOnce(statusResponse('active', 5));

    await expect(request({ type: 'GET_STATE' })).resolves.toMatchObject({
      share: { status: 'active', revision: 5 },
    });
  });

  it('marks a restored share ended instead of offering resume', async () => {
    storage[`share:${session.id}`] = {
      pin: '012345',
      slug: 'abcdefghijklmnop',
      meetingId,
      status: 'active',
      revision: 6,
    };
    fetchMock.mockResolvedValueOnce(statusResponse('active', 6, 'ended'));

    await expect(request({ type: 'GET_STATE' })).resolves.toMatchObject({
      share: { status: 'ended', revision: 6 },
    });
  });

  it('requires login and an active capture, without affecting local capture', async () => {
    mocks.loadAuth.mockResolvedValueOnce(null);
    expect(await request({ type: 'SHARE_MEETING', sessionId: session.id })).toMatchObject({ ok: false });
    storage.captureState = { status: 'stopped', sessionId: session.id };
    expect(await request({ type: 'SHARE_MEETING', sessionId: session.id })).toMatchObject({ ok: false });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.connect).not.toHaveBeenCalled();
    expect(session.endedAt).toBeUndefined();
  });

  it('reports the exact missing sharing entitlement without changing capture', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'forbidden', feature: 'publish.live' }, { status: 403 }));
    expect(await request({ type: 'SHARE_MEETING', sessionId: session.id })).toEqual({
      ok: false,
      error: 'Gói hiện tại thiếu quyền phát cuộc họp lên web.',
    });
    expect(mocks.connect).not.toHaveBeenCalled();
    expect(storage.captureState).toMatchObject({ status: 'listening' });
  });

  it.each([401, 403, 409, 500])(
    'keeps capture local when the server responds %s, then allows a stable retry',
    async (status) => {
      fetchMock.mockResolvedValueOnce(Response.json({ error: 'share_conflict' }, { status }));
      expect(await request({ type: 'SHARE_MEETING', sessionId: session.id })).toMatchObject({ ok: false });
      expect(mocks.connect).not.toHaveBeenCalled();
      expect(storage.captureState).toMatchObject({ status: 'listening' });
      expect(await request({ type: 'SHARE_MEETING', sessionId: session.id })).toEqual({
        ok: true,
        url: 'https://web.example.test/m/abcdefghijklmnop',
        pin: '012345',
      });
      expect(fetchMock.mock.calls.map((call) => JSON.parse(call[1].body).clientMeetingId)).toEqual([
        session.id,
        session.id,
      ]);
      expect(mocks.connect).toHaveBeenCalledWith(
        expect.objectContaining({ id: session.id }),
        meetingId,
        'T'.repeat(43),
        'wss://realtime.example.test',
      );
    },
  );

  it('requests a server-managed share without submitting PIN input', async () => {
    await request({ type: 'SHARE_MEETING', sessionId: session.id });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      clientMeetingId: session.id,
      title: session.title,
      sourceLanguage: session.sourceLanguage,
      startedAt: session.startedAt,
    });
    expect(String(fetchMock.mock.calls[0][0])).not.toContain('012345');
  });

  it('reads the current revision when an older saved share does not contain one', async () => {
    storage[`share:${session.id}`] = { pin: '012345', slug: 'abcdefghijklmnop', meetingId };
    fetchMock
      .mockResolvedValueOnce(
        Response.json({
          meetingId,
          slug: 'abcdefghijklmnop',
          pin: '012345',
          status: 'active',
          meetingStatus: 'live',
          revision: 7,
        }),
      )
      .mockResolvedValueOnce(Response.json({ status: 'paused', revision: 8 }));
    expect(await request({ type: 'PAUSE_SHARE', sessionId: session.id })).toEqual({ ok: true, revision: 8 });
    expect(String(fetchMock.mock.calls[0][0])).toContain('clientMeetingId=');
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
      action: 'pause',
      clientMeetingId: session.id,
      revision: 7,
    });
  });

  it('uses the recovered revision to resume an older saved share', async () => {
    storage[`share:${session.id}`] = { pin: '012345', slug: 'abcdefghijklmnop', meetingId };
    fetchMock
      .mockResolvedValueOnce(
        Response.json({
          meetingId,
          slug: 'abcdefghijklmnop',
          pin: '012345',
          status: 'paused',
          meetingStatus: 'live',
          revision: 7,
        }),
      )
      .mockResolvedValueOnce(Response.json({ status: 'active', revision: 8 }));
    expect(await request({ type: 'RESUME_SHARE', sessionId: session.id })).toEqual({ ok: true, revision: 8 });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
      action: 'resume',
      clientMeetingId: session.id,
      revision: 7,
    });
    expect(mocks.connect).toHaveBeenCalledOnce();
  });

  it.each(['PAUSE_SHARE', 'RESUME_SHARE'] as const)('does not send %s without a confirmed revision', async (type) => {
    storage[`share:${session.id}`] = { pin: '012345', slug: 'abcdefghijklmnop', meetingId };
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'unavailable' }, { status: 503 }));
    expect(await request({ type, sessionId: session.id })).toMatchObject({ ok: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1].method).toBeUndefined();
  });

  it.each([
    ['PAUSE_SHARE', 'pause', 'active', 'paused'],
    ['RESUME_SHARE', 'resume', 'paused', 'active'],
  ] as const)(
    'recovers %s after a lost response only when the server confirms the transition',
    async (type, action, previous, desired) => {
      storage[`share:${session.id}`] = {
        pin: '012345',
        slug: 'abcdefghijklmnop',
        meetingId,
        status: previous,
        revision: 1,
      };
      fetchMock.mockRejectedValueOnce(new Error('response lost')).mockResolvedValueOnce(statusResponse(desired, 2));
      expect(await request({ type, sessionId: session.id })).toEqual({ ok: true, revision: 2 });
      expect(JSON.parse(fetchMock.mock.calls[0][1].body).action).toBe(action);
      expect(storage[`share:${session.id}`]).toMatchObject({ status: desired, revision: 2, attempted: true });
      expect(mocks.connect).toHaveBeenCalledTimes(type === 'RESUME_SHARE' ? 1 : 0);
    },
  );

  it.each([
    ['PAUSE_SHARE', 'active', 'paused'],
    ['RESUME_SHARE', 'paused', 'active'],
  ] as const)(
    'refreshes a stale revision when %s does not match the current server state',
    async (type, current, desired) => {
      storage[`share:${session.id}`] = {
        pin: '012345',
        slug: 'abcdefghijklmnop',
        meetingId,
        status: current,
        revision: 1,
      };
      fetchMock
        .mockResolvedValueOnce(Response.json({ error: 'stale_revision', revision: 5 }, { status: 409 }))
        .mockResolvedValueOnce(statusResponse(current, 5))
        .mockResolvedValueOnce(Response.json({ status: desired, revision: 6 }));
      expect(await request({ type, sessionId: session.id })).toMatchObject({ ok: false });
      expect(storage[`share:${session.id}`]).toMatchObject({ status: current, revision: 5 });
      expect(await request({ type, sessionId: session.id })).toEqual({ ok: true, revision: 6 });
      expect(JSON.parse(fetchMock.mock.calls[2][1].body).revision).toBe(5);
    },
  );

  it.each(['PAUSE_SHARE', 'RESUME_SHARE'] as const)(
    'never reports %s success from malformed responses or an ended meeting',
    async (type) => {
      storage[`share:${session.id}`] = { pin: '012345', slug: 'abcdefghijklmnop', meetingId, revision: 1 };
      const desired = type === 'PAUSE_SHARE' ? 'paused' : 'active';
      fetchMock
        .mockResolvedValueOnce(Response.json({ status: desired, revision: 0 }))
        .mockResolvedValueOnce(statusResponse(desired, 2, 'ended'));
      expect(await request({ type, sessionId: session.id })).toMatchObject({ ok: false });
      expect(mocks.connect).not.toHaveBeenCalled();
    },
  );

  it('reconciles an aborted pause request without claiming an unconfirmed transition', async () => {
    storage[`share:${session.id}`] = {
      pin: '012345',
      slug: 'abcdefghijklmnop',
      meetingId,
      status: 'active',
      revision: 1,
    };
    const controller = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(controller.signal);
    fetchMock
      .mockImplementationOnce(
        (_url: URL, init: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
          }),
      )
      .mockResolvedValueOnce(statusResponse('active', 2));
    try {
      const pending = request({ type: 'PAUSE_SHARE', sessionId: session.id });
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
      controller.abort();
      expect(await pending).toMatchObject({ ok: false });
      expect(storage[`share:${session.id}`]).toMatchObject({ status: 'active', revision: 2 });
      expect(mocks.connect).not.toHaveBeenCalled();
    } finally {
      timeout.mockRestore();
    }
  });

  it('does not connect a publisher when create/retry returns a paused share', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({ meetingId, slug: 'abcdefghijklmnop', pin: '012345', status: 'paused', revision: 2 }),
    );
    expect(await request({ type: 'SHARE_MEETING', sessionId: session.id })).toMatchObject({ ok: false });
    expect(storage[`share:${session.id}`]).toMatchObject({ status: 'paused', revision: 2, attempted: true });
    expect(mocks.connect).not.toHaveBeenCalled();
  });

  it('does not claim resume success when realtime connection fails after the server transition', async () => {
    storage[`share:${session.id}`] = {
      pin: '012345',
      slug: 'abcdefghijklmnop',
      meetingId,
      status: 'paused',
      revision: 1,
    };
    fetchMock.mockResolvedValueOnce(Response.json({ status: 'active', revision: 2 }));
    mocks.connect.mockRejectedValueOnce(new Error('realtime unavailable'));
    expect(await request({ type: 'RESUME_SHARE', sessionId: session.id })).toMatchObject({ ok: false });
    expect(storage[`share:${session.id}`]).toMatchObject({ status: 'active', revision: 2 });
  });

  it('rejects concurrent share controls instead of racing revisions', async () => {
    storage[`share:${session.id}`] = { pin: '012345', slug: 'abcdefghijklmnop', meetingId, revision: 1 };
    let finish!: (response: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => (finish = resolve)));
    const pending = request({ type: 'PAUSE_SHARE', sessionId: session.id });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(await request({ type: 'RESUME_SHARE', sessionId: session.id })).toMatchObject({ ok: false });
    finish(Response.json({ status: 'paused', revision: 2 }));
    expect(await pending).toEqual({ ok: true, revision: 2 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(['STOP_CAPTURE', 'SIGN_OUT'] as const)(
    '%s ends a paused share through the stop endpoint rather than meeting.end',
    async (type) => {
      storage[`share:${session.id}`] = {
        pin: '012345',
        slug: 'abcdefghijklmnop',
        meetingId,
        status: 'active',
        revision: 1,
      };
      fetchMock
        .mockResolvedValueOnce(Response.json({ status: 'paused', revision: 2 }))
        .mockResolvedValueOnce(Response.json({ ok: true }));
      expect(await request({ type: 'PAUSE_SHARE', sessionId: session.id })).toEqual({ ok: true, revision: 2 });
      expect(await request({ type })).toEqual({ ok: true });
      expect(String(fetchMock.mock.calls[1][0])).toContain('/api/extension/share/stop');
      expect(mocks.publish).not.toHaveBeenCalled();
      expect(storage[`share:${session.id}`]).toBeUndefined();
      expect(Boolean(session.endedAt)).toBe(type === 'STOP_CAPTURE');
    },
  );

  it('keeps the remote cleanup marker and reports a warning when stopping fails', async () => {
    storage[`share:${session.id}`] = {
      pin: '012345',
      slug: 'abcdefghijklmnop',
      meetingId,
      status: 'paused',
      revision: 2,
    };
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'request_failed' }, { status: 500 }));
    expect(await request({ type: 'STOP_CAPTURE' })).toEqual({ ok: true });
    expect(storage[`share:${session.id}`]).toBeDefined();
    expect(storage.captureState).toMatchObject({
      status: 'stopped',
      message: expect.stringContaining('không thể xác nhận'),
    });
  });

  it('does not treat a malformed stop response as confirmation', async () => {
    storage[`share:${session.id}`] = {
      pin: '012345',
      slug: 'abcdefghijklmnop',
      meetingId,
      status: 'paused',
      revision: 2,
    };
    fetchMock.mockResolvedValueOnce(Response.json({ ok: false }));
    await request({ type: 'STOP_CAPTURE' });
    expect(storage[`share:${session.id}`]).toBeDefined();
    expect(storage.captureState).toMatchObject({ message: expect.stringContaining('không thể xác nhận') });
  });

  it('retains cleanup after an uncertain create until the server confirms the meeting ended', async () => {
    fetchMock
      .mockRejectedValueOnce(new Error('create response lost'))
      .mockResolvedValueOnce(Response.json({ ok: true }))
      .mockResolvedValueOnce(Response.json({ error: 'not_found' }, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ ok: true }))
      .mockResolvedValueOnce(statusResponse('active', 1, 'ended'));
    expect(await request({ type: 'SHARE_MEETING', sessionId: session.id })).toMatchObject({ ok: false });
    await request({ type: 'STOP_CAPTURE' });
    expect(storage[`share:${session.id}`]).toMatchObject({ attempted: true, creationUnconfirmed: true });
    expect(storage.captureState).toMatchObject({ message: expect.stringContaining('không thể xác nhận') });
    await request({ type: 'STOP_CAPTURE' });
    expect(storage[`share:${session.id}`]).toBeUndefined();
  });

  it('preserves pending events when ending fails and lets the user retry', async () => {
    await request({ type: 'SHARE_MEETING', sessionId: session.id });
    mocks.drain.mockRejectedValueOnce(new Error('ack lost'));
    expect(await request({ type: 'STOP_CAPTURE' })).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(storage[`share:${session.id}`]).toBeDefined();
    expect(localStorage[`publisher-outbox:${session.id}`]).toMatchObject({
      events: [expect.objectContaining({ type: 'meeting.end' })],
    });
    expect(await request({ type: 'RETRY_SHARE_END', sessionId: session.id })).toEqual({ ok: true });
    expect(storage[`share:${session.id}`]).toBeUndefined();
    expect(localStorage[`publisher-outbox:${session.id}`]).toBeUndefined();
  });

  it('does not backfill segments or translations that began before resume', async () => {
    storage[`share:${session.id}`] = {
      pin: '012345',
      slug: 'abcdefghijklmnop',
      meetingId,
      status: 'paused',
      revision: 1,
    };
    fetchMock.mockResolvedValueOnce(Response.json({ status: 'active', revision: 2 }));
    expect(await request({ type: 'RESUME_SHARE', sessionId: session.id })).toEqual({ ok: true, revision: 2 });
    await event({
      type: 'SEGMENT_FINAL',
      sessionId: session.id,
      segment: { id: 'before', text: 'synthetic', speaker: null, start: 0, end: 1, isFinal: true },
    });
    await event({ type: 'SEGMENT_TRANSLATED', sessionId: session.id, id: 'before', translation: 'synthetic' });
    expect(mocks.publish).not.toHaveBeenCalled();
    await event({
      type: 'SEGMENT_FINAL',
      sessionId: session.id,
      segment: { id: 'after', text: 'synthetic', speaker: null, start: 100, end: 101, isFinal: true },
    });
    expect(mocks.publish).toHaveBeenCalledWith(session.id, expect.objectContaining({ type: 'segment.final' }));
  });

  it('does not publish an in-flight local segment after a pause and resume', async () => {
    await request({ type: 'SHARE_MEETING', sessionId: session.id });
    let release!: () => void;
    const pending = new Promise<void>((resolve) => (release = resolve));
    mocks.update.mockImplementationOnce(async (_id: string, update: (value: Session) => Session) => {
      await pending;
      session = update(session);
      return session;
    });
    await event({
      type: 'SEGMENT_FINAL',
      sessionId: session.id,
      segment: { id: 'late', text: 'synthetic', speaker: null, start: 100, end: 101, isFinal: true },
    });
    fetchMock
      .mockResolvedValueOnce(Response.json({ status: 'paused', revision: 2 }))
      .mockResolvedValueOnce(Response.json({ status: 'active', revision: 3 }));
    storage[`share:${session.id}`] = {
      ...(storage[`share:${session.id}`] as object),
      revision: 1,
    };
    expect(await request({ type: 'PAUSE_SHARE', sessionId: session.id })).toEqual({ ok: true, revision: 2 });
    expect(await request({ type: 'RESUME_SHARE', sessionId: session.id })).toEqual({ ok: true, revision: 3 });
    release();
    for (let index = 0; index < 20; index++) await Promise.resolve();
    await event({ type: 'SEGMENT_TRANSLATED', sessionId: session.id, id: 'late', translation: 'synthetic' });
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it('does not publish an in-flight speaker rename after a pause and resume', async () => {
    await request({ type: 'SHARE_MEETING', sessionId: session.id });
    let release!: () => void;
    const pending = new Promise<void>((resolve) => (release = resolve));
    mocks.update.mockImplementationOnce(async (_id: string, update: (value: Session) => Session) => {
      await pending;
      session = update(session);
      return session;
    });
    const rename = request({ type: 'RENAME_SPEAKER', sessionId: session.id, speaker: 0, name: 'Synthetic' });
    await vi.waitFor(() => expect(mocks.update).toHaveBeenCalled());
    storage[`share:${session.id}`] = { ...(storage[`share:${session.id}`] as object), revision: 1 };
    fetchMock
      .mockResolvedValueOnce(Response.json({ status: 'paused', revision: 2 }))
      .mockResolvedValueOnce(Response.json({ status: 'active', revision: 3 }));
    await request({ type: 'PAUSE_SHARE', sessionId: session.id });
    await request({ type: 'RESUME_SHARE', sessionId: session.id });
    release();
    await rename;
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it.each(['STOP_CAPTURE', 'SIGN_OUT'] as const)(
    'does not leave a resumed publisher running when %s occurs during connection',
    async (type) => {
      storage[`share:${session.id}`] = {
        pin: '012345',
        slug: 'abcdefghijklmnop',
        meetingId,
        status: 'paused',
        revision: 2,
        attempted: true,
      };
      fetchMock
        .mockResolvedValueOnce(Response.json({ status: 'active', revision: 3 }))
        .mockResolvedValueOnce(Response.json({ ok: true }));
      let release!: () => void;
      mocks.connect.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            release = () => {
              mocks.hasPublisher.mockReturnValue(true);
              resolve();
            };
          }),
      );
      const resuming = request({ type: 'RESUME_SHARE', sessionId: session.id });
      await vi.waitFor(() => expect(mocks.connect).toHaveBeenCalledOnce());
      const stopping = request({ type });
      release();
      expect(await resuming).toMatchObject({ ok: false });
      expect(await stopping).toEqual({ ok: true });
      expect(mocks.hasPublisher(session.id)).toBe(false);
      expect(String(fetchMock.mock.calls[1][0])).toContain('/api/extension/share/stop');
    },
  );

  it('reports network/realtime failures and can retry without stopping capture', async () => {
    fetchMock.mockRejectedValueOnce(new Error('synthetic offline'));
    expect(await request({ type: 'SHARE_MEETING', sessionId: session.id })).toMatchObject({ ok: false });
    mocks.connect.mockRejectedValueOnce(new Error('synthetic closed'));
    expect(await request({ type: 'SHARE_MEETING', sessionId: session.id })).toMatchObject({ ok: false });
    expect(await request({ type: 'SHARE_MEETING', sessionId: session.id })).toMatchObject({ ok: true });
    expect(session.endedAt).toBeUndefined();
  });

  it.each([200, 409])('reports malformed server JSON without exposing its body (%s)', async (status) => {
    fetchMock.mockResolvedValueOnce(new Response('synthetic-sensitive-body', { status }));
    const response = await request({ type: 'SHARE_MEETING', sessionId: session.id });
    expect(response).toEqual({ ok: false, error: 'Máy chủ trả kết quả chia sẻ không hợp lệ.' });
    expect(mocks.connect).not.toHaveBeenCalled();
    expect(session.endedAt).toBeUndefined();
  });

  it('ends a share accepted while capture is stopping and never publishes transcript', async () => {
    let releaseConnection: (() => void) | undefined;
    mocks.connect.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseConnection = () => {
            mocks.hasPublisher.mockReturnValue(true);
            resolve();
          };
        }),
    );
    const sharing = request({ type: 'SHARE_MEETING', sessionId: session.id });
    await vi.waitFor(() => expect(mocks.connect).toHaveBeenCalled());
    const stopping = request({ type: 'STOP_CAPTURE' });
    if (!releaseConnection) throw new Error('The pending connection was not initialized');
    releaseConnection();
    expect(await sharing).toMatchObject({ ok: false });
    expect(await stopping).toEqual({ ok: true });
    expect(storage.captureState).toMatchObject({ status: 'stopped' });
    expect(mocks.publish.mock.calls.every((call) => call[1].type === 'meeting.end')).toBe(true);
    expect(mocks.close).toHaveBeenCalled();
  });

  it('excludes late pre-consent segments and their translations but publishes new content', async () => {
    await request({ type: 'SHARE_MEETING', sessionId: session.id });
    await event({
      type: 'SEGMENT_FINAL',
      sessionId: session.id,
      segment: {
        id: 'old',
        text: 'synthetic old',
        speaker: null,
        start: 0,
        end: 1,
        isFinal: true,
      },
    });
    await event({ type: 'SEGMENT_TRANSLATED', sessionId: session.id, id: 'old', translation: 'synthetic translation' });
    expect(mocks.publish).not.toHaveBeenCalled();
    await event({
      type: 'SEGMENT_FINAL',
      sessionId: session.id,
      segment: {
        id: 'new',
        text: 'synthetic new',
        speaker: null,
        start: 100,
        end: 101,
        isFinal: true,
      },
    });
    await event({ type: 'SEGMENT_TRANSLATED', sessionId: session.id, id: 'new', translation: 'synthetic translation' });
    expect(mocks.publish.mock.calls.map((call) => call[1].type)).toEqual(['segment.final', 'segment.translation']);
    await request({ type: 'STOP_CAPTURE' });
    expect(mocks.drain).toHaveBeenCalledWith(session.id);
    expect(session.endedAt).toBeDefined();
    expect(storage.captureState).toMatchObject({ status: 'stopped' });
  });

  it('closes sharing on logout but leaves the local recording active', async () => {
    await request({ type: 'SHARE_MEETING', sessionId: session.id });
    expect(await request({ type: 'SIGN_OUT' })).toEqual({ ok: true });
    expect(mocks.close).toHaveBeenCalled();
    expect(storage.captureState).toMatchObject({ status: 'listening' });
    expect(session.endedAt).toBeUndefined();
  });
});
