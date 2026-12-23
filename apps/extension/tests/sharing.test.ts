import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CaptureState, Session } from '@lst/core/types';
import type { BackgroundRequest, BroadcastEvent } from '../src/lib/messages';

const mocks = vi.hoisted(() => ({
  loadAuth: vi.fn(),
  connect: vi.fn(),
  publish: vi.fn(),
  close: vi.fn(),
  hasPublisher: vi.fn(),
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
  publishEvent: mocks.publish,
  hasPublisher: mocks.hasPublisher,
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
const meetingId = '00000000-0000-4000-8000-000000000001';
const fetchMock = vi.fn();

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
    mocks.get.mockImplementation(async () => session);
    mocks.update.mockImplementation(async (_id: string, update: (value: Session) => Session) => {
      session = update(session);
      return session;
    });
    mocks.loadAuth.mockResolvedValue({ accessToken: 'T'.repeat(43), realtimeUrl: 'wss://realtime.example.test' });
    mocks.hasPublisher.mockReturnValue(false);
    mocks.connect.mockImplementation(async () => {
      mocks.hasPublisher.mockReturnValue(true);
    });
    mocks.close.mockImplementation(async () => {
      mocks.hasPublisher.mockReturnValue(false);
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

  it('requires login and an active capture, without affecting local capture', async () => {
    mocks.loadAuth.mockResolvedValueOnce(null);
    expect(await request({ type: 'SHARE_MEETING', sessionId: session.id })).toMatchObject({ ok: false });
    storage.captureState = { status: 'stopped', sessionId: session.id };
    expect(await request({ type: 'SHARE_MEETING', sessionId: session.id })).toMatchObject({ ok: false });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.connect).not.toHaveBeenCalled();
    expect(session.endedAt).toBeUndefined();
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
    expect(mocks.publish).toHaveBeenLastCalledWith(session.id, expect.objectContaining({ type: 'meeting.end' }));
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
