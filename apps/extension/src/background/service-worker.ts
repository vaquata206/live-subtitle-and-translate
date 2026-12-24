import {
  broadcast,
  isBackgroundRequest,
  isOffscreenRequest,
  type BackgroundRequest,
  type BackgroundResponses,
  type BroadcastEvent,
  type OffscreenRequest,
} from '../lib/messages';
import { loadSettings } from '../lib/settings';
import { getWebAppOrigin, loadExtensionAuth, extensionAuthStatus, webApi } from '../lib/extension-auth';
import {
  ExtensionShareResponseSchema,
  ExtensionShareStatusSchema,
  ExtensionShareStopResponseSchema,
} from '@lst/protocol/auth';
import { newId } from '@lst/core/id';
import { applyFinalSegment, applyTranslation, createSession, renameSpeaker } from '@lst/core/transcript/session';
import type { CaptureState, CaptureStatus, Session } from '@lst/core/types';
import { LIMITS } from '@lst/protocol';
import { sessionStore } from './store';
import { publisherOutbox } from './publisher-outbox';
import {
  closeActivePublisher,
  closePublisher,
  connectPublisher,
  drainPublisher,
  hasPublisher,
  canQueuePublisher,
  publishEvent,
  publishSpeakingSpeaker,
} from './publisher';

const STATE_KEY = 'captureState';
const OFFSCREEN_PATH = 'offscreen/index.html';
const ACTIVE: CaptureStatus[] = ['starting', 'connecting', 'listening', 'reconnecting'];
const SHARE_REQUEST_TIMEOUT_MS = 15_000;
const sharedSegments = new Set<string>();
let publishFromSeconds = Infinity;
// Invalidate asynchronous local writes started before a share boundary changes.
let publishGeneration = 0;
let speakerNamesGeneration = -1;
const publishedSpeakerNames = new Map<number, string | null>();
type SavedShare = {
  pin: string;
  slug?: string;
  meetingId?: string;
  status?: 'active' | 'paused';
  revision?: number;
  attempted?: boolean;
  creationUnconfirmed?: boolean;
};
const ShareControlResponseSchema = ExtensionShareStatusSchema.pick({ status: true, revision: true });

// Opening the panel automatically on action click does NOT grant activeTab (and suppresses
// action.onClicked), which tabCapture requires. We open the panel ourselves in onClicked instead.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(console.error);

const PENDING_INVOKE_KEY = 'pendingInvokeTabId';

async function getState(): Promise<CaptureState> {
  const data = await chrome.storage.session.get(STATE_KEY);
  return (data[STATE_KEY] as CaptureState | undefined) ?? { status: 'idle' };
}

async function setState(patch: Partial<CaptureState>, replace = false): Promise<CaptureState> {
  const next = replace ? ({ status: 'idle', ...patch } as CaptureState) : { ...(await getState()), ...patch };
  await chrome.storage.session.set({ [STATE_KEY]: next });
  broadcast({ type: 'CAPTURE_STATE', state: next });
  void updateBadge(next);
  return next;
}

async function updateBadge(state: CaptureState) {
  const on = ACTIVE.includes(state.status);
  await chrome.action.setBadgeText({ text: on ? 'REC' : '' });
  if (on) await chrome.action.setBadgeBackgroundColor({ color: state.status === 'listening' ? '#dc2626' : '#f59e0b' });
}

const isActive = (s: CaptureState) => ACTIVE.includes(s.status);

async function publishWithReconnect(
  session: NonNullable<Awaited<ReturnType<typeof sessionStore.get>>>,
  event: Parameters<typeof publishEvent>[1],
) {
  if (!sharing && !controlling && !stopping && !signingOut && canQueuePublisher(session.id)) {
    try {
      await publishEvent(session.id, event);
    } catch (error) {
      broadcast({
        type: 'PUBLISH_STATE',
        sessionId: session.id,
        connected: false,
        message:
          error instanceof Error && error.message.startsWith('Bộ đệm')
            ? error.message
            : 'Không gửi được nội dung chia sẻ. Hãy thử chia sẻ lại; phiên cục bộ vẫn tiếp tục.',
      });
    }
  }
  if (session.endedAt && hasPublisher(session.id)) await closePublisher(session.id);
}

function publishSpeakerName(session: Session, speaker: number | null, generation: number) {
  if (speaker === null || generation !== publishGeneration) return;
  if (speakerNamesGeneration !== generation) {
    publishedSpeakerNames.clear();
    speakerNamesGeneration = generation;
  }
  const original = session.speakerNames[speaker] ?? '';
  const name = original.slice(0, LIMITS.speakerNameMax).replace(/[\uD800-\uDBFF]$/, '');
  if (publishedSpeakerNames.get(speaker) === name) return;
  publishedSpeakerNames.set(speaker, name);
  if (name !== original) {
    broadcast({
      type: 'PUBLISH_STATE',
      sessionId: session.id,
      connected: hasPublisher(session.id),
      message: 'Tên người nói quá dài nên được rút gọn khi chia sẻ.',
    });
  }
  void publishWithReconnect(session, { type: 'speaker.rename', speaker, name });
}

// ---------- Offscreen document ----------

async function hasOffscreen(): Promise<boolean> {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)],
  });
  return contexts.length > 0;
}

let creatingOffscreen: Promise<void> | null = null;
async function ensureOffscreen(): Promise<void> {
  if (await hasOffscreen()) return;
  creatingOffscreen ??= chrome.offscreen
    .createDocument({
      url: OFFSCREEN_PATH,
      reasons: [chrome.offscreen.Reason.USER_MEDIA],
      justification: 'Capture tab audio for live transcription and translation',
    })
    .finally(() => {
      creatingOffscreen = null;
    });
  await creatingOffscreen;
}

async function closeOffscreen(): Promise<void> {
  if (await hasOffscreen()) await chrome.offscreen.closeDocument().catch(() => undefined);
}

async function sendToOffscreen(msg: OffscreenRequest): Promise<{ ok: boolean; error?: string }> {
  // The side panel also receives runtime messages but never answers offscreen requests,
  // so retry until the offscreen document's listener is registered and responds.
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      const res = (await chrome.runtime.sendMessage(msg)) as { ok: boolean; error?: string } | undefined;
      if (res) return res;
    } catch {
      // receiver not ready yet
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  return { ok: false, error: 'Offscreen document không phản hồi.' };
}

// ---------- Capture control ----------

function isNotInvokedError(e: unknown): boolean {
  return /invoked|activeTab/i.test(e instanceof Error ? e.message : String(e));
}

function friendlyCaptureError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (isNotInvokedError(e)) {
    return 'Chrome yêu cầu cấp quyền ghi âm cho tab này: hãy bấm biểu tượng extension trên thanh công cụ (hoặc Alt+Shift+S) khi đang ở tab này – phụ đề sẽ tự bắt đầu.';
  }
  if (/Chrome pages cannot be captured/i.test(msg)) return 'Không thể ghi âm trang nội bộ của Chrome (chrome://…).';
  if (/active stream/i.test(msg)) return 'Tab này đang được ghi âm bởi extension khác hoặc phiên trước. Hãy thử lại.';
  return msg;
}

async function startCapture(tabId: number): Promise<BackgroundResponses['START_CAPTURE']> {
  const current = await getState();
  if (isActive(current)) await stopCapture();

  const settings = await loadSettings();
  if (settings.sttProvider === 'deepgram' && !settings.deepgramApiKey) {
    const error = 'Chưa cấu hình Deepgram API key. Mở Cài đặt để nhập key.';
    await setState({ status: 'error', message: error }, true);
    return { ok: false, error };
  }

  await setState({ status: 'starting', tabId, message: undefined, sessionId: undefined }, true);

  let streamId: string;
  try {
    streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
  } catch (e) {
    const error = friendlyCaptureError(e);
    // Remember the tab so the next action click on it (which grants activeTab) starts capture.
    if (isNotInvokedError(e)) await chrome.storage.session.set({ [PENDING_INVOKE_KEY]: tabId });
    await setState({ status: 'error', message: error }, true);
    return { ok: false, error };
  }
  await chrome.storage.session.remove(PENDING_INVOKE_KEY);

  const tab = await chrome.tabs.get(tabId).catch(() => undefined);
  const session = createSession({
    id: newId('m'),
    title: tab?.title || 'Cuộc họp',
    url: tab?.url,
    startedAt: Date.now(),
    sourceLanguage: settings.sourceLanguage,
    targetLanguage: settings.targetLanguage,
  });
  await sessionStore.create(session);
  await setState({ sessionId: session.id });

  try {
    await ensureOffscreen();
  } catch (e) {
    const error = `Không tạo được offscreen document: ${e instanceof Error ? e.message : String(e)}`;
    await setState({ status: 'error', message: error }, true);
    return { ok: false, error };
  }

  const res = await sendToOffscreen({
    target: 'offscreen',
    type: 'OFFSCREEN_START',
    streamId,
    sessionId: session.id,
    settings,
  });
  if (!res.ok) {
    await closeOffscreen();
    await finishSession(session.id);
    const error = res.error ?? 'Không thể bắt đầu ghi âm.';
    await setState({ status: 'error', message: error, sessionId: session.id, tabId: undefined });
    return { ok: false, error };
  }
  return { ok: true, sessionId: session.id };
}

async function endRemoteShare(sessionId: string): Promise<void> {
  const key = `share:${sessionId}`;
  const saved = (await chrome.storage.session.get(key))[key] as SavedShare | undefined;
  let outbox = await publisherOutbox.state(sessionId);
  if (!saved?.attempted && !saved?.slug && !saved?.meetingId && !outbox) return;
  if (outbox) {
    try {
      if (!outbox.endConfirmed) {
        const session = await sessionStore.get(sessionId);
        if (!session) throw new Error('Không tìm thấy phiên cục bộ.');
        const endingQueued = outbox.events.some((event) => event.type === 'meeting.end');
        if (!hasPublisher(sessionId)) {
          const auth = await loadExtensionAuth();
          if (!auth?.realtimeUrl) throw new Error('Không thể kết nối để gửi nội dung chờ.');
          try {
            await connectPublisher(session, outbox.meetingId, auth.accessToken, auth.realtimeUrl);
          } catch (error) {
            const status = await readShareStatus(sessionId, auth.accessToken);
            if (
              status?.meetingId === outbox.meetingId &&
              status.meetingStatus === 'ended' &&
              outbox.events.length === 1 &&
              outbox.events[0]?.type === 'meeting.end'
            ) {
              await chrome.storage.session.remove(key);
              await publisherOutbox.discard(sessionId);
              return;
            }
            throw error;
          }
        }
        if (outbox.events.length) await drainPublisher(sessionId);
        if (!endingQueued) {
          await publisherOutbox.append(sessionId, { type: 'meeting.end', endedAt: session.endedAt ?? Date.now() });
          await drainPublisher(sessionId);
        }
      }
      outbox = await publisherOutbox.state(sessionId);
      if (!outbox?.endConfirmed) throw new Error('Không thể xác nhận kết thúc chia sẻ.');
      await chrome.storage.session.remove(key);
      await publisherOutbox.discard(sessionId);
      return;
    } finally {
      await closePublisher(sessionId);
    }
  }
  const auth = await loadExtensionAuth();
  if (!auth) throw new Error('Phiên đăng nhập không còn hiệu lực để kết thúc chia sẻ.');
  const response = await webApi.post(
    '/api/extension/share/stop',
    { clientMeetingId: sessionId },
    auth.accessToken,
    AbortSignal.timeout(SHARE_REQUEST_TIMEOUT_MS),
  );
  if (!response.ok) throw new Error('Không thể xác nhận kết thúc chia sẻ trên máy chủ.');
  const parsed = ExtensionShareStopResponseSchema.safeParse(await response.json());
  if (!parsed.success) throw new Error('Máy chủ trả kết quả kết thúc chia sẻ không hợp lệ.');
  if (saved?.creationUnconfirmed ?? (!saved?.meetingId && !saved?.slug)) {
    // An aborted create may commit after an idempotent stop that found no meeting.
    const status = await readShareStatus(sessionId, auth.accessToken);
    if (status?.meetingStatus !== 'ended') {
      throw new Error('Không thể xác nhận meeting đã kết thúc trên máy chủ.');
    }
  }
  await chrome.storage.session.remove(key);
}

async function finishSession(sessionId: string | undefined): Promise<string | undefined> {
  if (!sessionId) return;
  await waitForShareOperations();
  const before = await sessionStore.get(sessionId);
  const endedAt = before?.endedAt ?? Date.now();
  await sessionStore.update(sessionId, (s) => (s.endedAt ? s : { ...s, endedAt }));
  sharedSegments.clear();
  publishFromSeconds = Infinity;
  try {
    await endRemoteShare(sessionId);
  } catch {
    return 'Đã dừng ghi cục bộ nhưng không thể xác nhận kết thúc chia sẻ trên máy chủ.';
  } finally {
    await closePublisher(sessionId);
  }
}

let sharing: Promise<BackgroundResponses['SHARE_MEETING']> | undefined;
let controlling: Promise<BackgroundResponses['PAUSE_SHARE']> | undefined;
let signingOut = false;

/** Waits for any in-flight share operation before ending the remote meeting. */
async function waitForShareOperations(): Promise<void> {
  try {
    if (sharing) await sharing;
    if (controlling) await controlling;
  } catch {
    console.error('Share operation failed while ending the session');
  }
}

/**
 * Stops forwarding for the local session and asks the server to pause its share.
 * Reports the confirmed server revision or an error; local forwarding stays stopped on failure.
 * Storage or publisher failures before the server request can reject the promise.
 */
async function pauseShare(sessionId: string): Promise<BackgroundResponses['PAUSE_SHARE']> {
  const state = await getState();
  if (!isActive(state) || state.sessionId !== sessionId) {
    return { ok: false, error: 'Chỉ dừng chia sẻ trong phiên đang ghi.' };
  }
  // Stop forwarding immediately; only the confirmed server state is reported back to the UI.
  publishFromSeconds = Infinity;
  sharedSegments.clear();
  await closePublisher(sessionId);
  const discarded = await publisherOutbox.discard(sessionId);
  const warning = discarded
    ? 'Một số nội dung chờ sẽ không được gửi lại; nội dung vẫn còn trong phiên cục bộ.'
    : undefined;
  const failure = (error: string) => ({ ok: false as const, error: warning ? `${error} ${warning}` : error });
  if (discarded) {
    broadcast({
      type: 'PUBLISH_STATE',
      sessionId,
      connected: false,
      message: 'Nội dung chờ trước khi tạm dừng sẽ không được gửi lại; phiên cục bộ vẫn được giữ.',
    });
  }

  const auth = await loadExtensionAuth();
  if (!auth || extensionAuthStatus(auth) !== 'signed_in') {
    return failure('Phiên đăng nhập không còn hiệu lực để dừng chia sẻ.');
  }
  const key = `share:${sessionId}`;
  const saved = (await chrome.storage.session.get(key))[key] as SavedShare | undefined;
  if (!saved?.slug) return failure('Meeting này chưa có chia sẻ đang hoạt động.');
  // Older saved shares may lack a revision; use the server's value rather than guessing.
  const revision = saved.revision ?? (await reconcileShareStatus(sessionId, auth.accessToken, saved))?.revision;
  if (revision === undefined || !Number.isSafeInteger(revision) || revision < 1) {
    return failure('Không thể xác nhận phiên bản chia sẻ. Hãy thử lại.');
  }

  let confirmedRevision: number | undefined;
  try {
    const response = await webApi.post(
      '/api/extension/share/pause',
      { action: 'pause', clientMeetingId: sessionId, revision },
      auth.accessToken,
      AbortSignal.timeout(SHARE_REQUEST_TIMEOUT_MS),
    );
    if (response.ok) {
      const parsed = ShareControlResponseSchema.safeParse(await response.json());
      if (parsed.success && parsed.data.status === 'paused' && parsed.data.revision >= revision) {
        confirmedRevision = parsed.data.revision;
      }
    }
  } catch {
    // The request may have committed even if the response was lost or malformed.
  }
  if (confirmedRevision === undefined) {
    const status = await reconcileShareStatus(sessionId, auth.accessToken, saved);
    if (status?.meetingStatus === 'live' && status.status === 'paused' && status.revision >= revision)
      confirmedRevision = status.revision;
  }
  if (confirmedRevision === undefined) return failure('Không thể xác nhận đã dừng chia sẻ. Hãy thử lại.');
  await chrome.storage.session.set({
    [key]: { ...saved, status: 'paused', revision: confirmedRevision, attempted: true },
  });
  broadcast({
    type: 'PUBLISH_STATE',
    sessionId,
    connected: false,
    status: 'paused',
    message: warning ?? 'Chia sẻ đã tạm dừng.',
  });
  return { ok: true, revision: confirmedRevision, ...(warning ? { warning } : {}) };
}

/**
 * Reads and validates the server share state for a local session and access token.
 * Returns null if the state cannot be retrieved or does not match the protocol schema.
 */
async function readShareStatus(sessionId: string, accessToken: string) {
  try {
    const response = await webApi.get(
      `/api/extension/share?clientMeetingId=${encodeURIComponent(sessionId)}`,
      accessToken,
      AbortSignal.timeout(SHARE_REQUEST_TIMEOUT_MS),
    );
    if (!response.ok) return null;
    const parsed = ExtensionShareStatusSchema.safeParse(await response.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Persists a fresh server revision, including when it does not match the requested action. */
async function reconcileShareStatus(sessionId: string, accessToken: string, saved: SavedShare) {
  const status = await readShareStatus(sessionId, accessToken);
  if (
    !status ||
    (saved.meetingId && status.meetingId !== saved.meetingId) ||
    (saved.slug && status.slug !== saved.slug) ||
    (saved.revision !== undefined && status.revision < saved.revision)
  ) {
    return null;
  }
  Object.assign(saved, {
    meetingId: status.meetingId,
    slug: status.slug,
    pin: status.pin,
    status: status.status,
    revision: status.revision,
    attempted: true,
    creationUnconfirmed: false,
  });
  await chrome.storage.session.set({ [`share:${sessionId}`]: saved });
  return status;
}

/**
 * Resumes the local session's share after confirming it is still live on the server.
 * Reports the confirmed revision or an error if the transition or realtime connection fails.
 * Storage failures before the server request can reject the promise.
 */
async function resumeShare(sessionId: string): Promise<BackgroundResponses['RESUME_SHARE']> {
  const state = await getState();
  if (!isActive(state) || state.sessionId !== sessionId) {
    return { ok: false, error: 'Chỉ tiếp tục chia sẻ trong phiên đang ghi.' };
  }
  const auth = await loadExtensionAuth();
  if (!auth || extensionAuthStatus(auth) !== 'signed_in') {
    return { ok: false, error: 'Phiên đăng nhập không còn hiệu lực để tiếp tục chia sẻ.' };
  }
  if (!auth.realtimeUrl) return { ok: false, error: 'Máy chủ chưa cấu hình kết nối realtime.' };
  const key = `share:${sessionId}`;
  const saved = (await chrome.storage.session.get(key))[key] as SavedShare | undefined;
  if (!saved?.slug) return { ok: false, error: 'Meeting này chưa có chia sẻ để tiếp tục.' };
  publishFromSeconds = Infinity;
  sharedSegments.clear();
  await closePublisher(sessionId);
  // Older saved shares may lack a revision; use the server's value rather than guessing.
  const revision = saved.revision ?? (await reconcileShareStatus(sessionId, auth.accessToken, saved))?.revision;
  if (revision === undefined || !Number.isSafeInteger(revision) || revision < 1) {
    return { ok: false, error: 'Không thể xác nhận phiên bản chia sẻ. Hãy thử lại.' };
  }

  let confirmedRevision: number | undefined;
  try {
    const response = await webApi.post(
      '/api/extension/share/resume',
      { action: 'resume', clientMeetingId: sessionId, revision },
      auth.accessToken,
      AbortSignal.timeout(SHARE_REQUEST_TIMEOUT_MS),
    );
    if (response.status === 403) return { ok: false, error: 'Gói hiện tại không còn quyền tiếp tục chia sẻ.' };
    if (response.ok) {
      const parsed = ShareControlResponseSchema.safeParse(await response.json());
      if (parsed.success && parsed.data.status === 'active' && parsed.data.revision >= revision) {
        confirmedRevision = parsed.data.revision;
      }
    }
  } catch {
    // Reconcile below before reporting success or reconnecting.
  }
  let meetingId = saved.meetingId;
  if (confirmedRevision === undefined || !meetingId) {
    const status = await reconcileShareStatus(sessionId, auth.accessToken, saved);
    if (status?.meetingStatus === 'live' && status.status === 'active' && status.revision >= revision) {
      confirmedRevision = status.revision;
      meetingId = status.meetingId;
    }
  }
  if (confirmedRevision === undefined || !meetingId) {
    return { ok: false, error: 'Không thể xác nhận tiếp tục chia sẻ. Hãy thử lại.' };
  }
  await chrome.storage.session.set({
    [key]: { ...saved, meetingId, status: 'active', revision: confirmedRevision, attempted: true },
  });
  const session = await sessionStore.get(sessionId);
  if (!session) return { ok: false, error: 'Không tìm thấy phiên đang ghi.' };
  if (stopping || signingOut) return { ok: false, error: 'Phiên đang dừng, không thể tiếp tục chia sẻ.' };
  try {
    await connectPublisher(session, meetingId, auth.accessToken, auth.realtimeUrl);
  } catch (error) {
    const detail = error instanceof Error && error.message.startsWith('Realtime:') ? ` ${error.message}` : '';
    return { ok: false, error: `Không kết nối được realtime khi tiếp tục chia sẻ.${detail}` };
  }
  const latest = await getState();
  if (stopping || signingOut || !isActive(latest) || latest.sessionId !== sessionId) {
    await closePublisher(sessionId);
    return { ok: false, error: 'Phiên đã dừng trong khi tiếp tục chia sẻ.' };
  }
  // Do not publish utterances that began while sharing was paused.
  publishFromSeconds = Math.max(0, (Date.now() - session.startedAt) / 1000);
  broadcast({ type: 'PUBLISH_STATE', sessionId, connected: true, status: 'active' });
  return { ok: true, revision: confirmedRevision };
}

async function shareMeeting(sessionId: string): Promise<BackgroundResponses['SHARE_MEETING']> {
  const state = await getState();
  if (!isActive(state) || state.sessionId !== sessionId) return { ok: false, error: 'Chỉ chia sẻ phiên đang ghi.' };
  const auth = await loadExtensionAuth();
  if (!auth || extensionAuthStatus(auth) !== 'signed_in') {
    return { ok: false, error: 'Hãy đăng nhập trong Cài đặt trước khi chia sẻ.' };
  }
  if (!auth.realtimeUrl) return { ok: false, error: 'Máy chủ chưa cấu hình kết nối realtime.' };
  const session = await sessionStore.get(sessionId);
  if (!session) return { ok: false, error: 'Không tìm thấy phiên đang ghi.' };
  const key = `share:${sessionId}`;
  const saved = (await chrome.storage.session.get(key))[key] as SavedShare | undefined;
  if (saved?.status === 'paused') return { ok: false, error: 'Chia sẻ đang tạm dừng. Hãy chọn tiếp tục chia sẻ.' };
  if (hasPublisher(sessionId) && saved?.slug) {
    return {
      ok: true,
      url: new URL(`/m/${saved.slug}`, getWebAppOrigin(import.meta.env.VITE_WEB_APP_URL)).toString(),
      pin: saved.pin,
    };
  }
  // A timed-out request may still create a server share that must be stopped later.
  await chrome.storage.session.set({
    [key]: {
      ...saved,
      pin: saved?.pin ?? '',
      attempted: true,
      creationUnconfirmed: saved?.creationUnconfirmed ?? (!saved?.meetingId && !saved?.slug),
    },
  });
  let response: Response;
  try {
    response = await webApi.post(
      '/api/extension/share',
      {
        clientMeetingId: session.id,
        title: session.title,
        sourceLanguage: session.sourceLanguage,
        startedAt: session.startedAt,
      },
      auth.accessToken,
      AbortSignal.timeout(SHARE_REQUEST_TIMEOUT_MS),
    );
  } catch {
    return { ok: false, error: 'Không kết nối được máy chủ chia sẻ. Hãy thử lại.' };
  }
  if (response.status === 401) return { ok: false, error: 'Phiên đăng nhập hết hạn. Hãy đăng nhập lại.' };
  if (response.status === 403) {
    let feature: string | undefined;
    try {
      const body = (await response.clone().json()) as { feature?: unknown };
      feature = typeof body.feature === 'string' ? body.feature : undefined;
    } catch {
      // Keep a generic entitlement message if the server response is not JSON.
    }
    if (feature === 'publish.live') return { ok: false, error: 'Gói hiện tại thiếu quyền phát cuộc họp lên web.' };
    if (feature === 'share.pin_link') return { ok: false, error: 'Gói hiện tại thiếu quyền chia sẻ bằng link và PIN.' };
    if (feature === 'meetings.live_concurrent') {
      return { ok: false, error: 'Đã đạt giới hạn số cuộc họp phát cùng lúc. Hãy dừng cuộc họp đang chia sẻ.' };
    }
    return { ok: false, error: 'Gói hiện tại không có quyền chia sẻ cuộc họp.' };
  }
  if (!response.ok && response.status !== 409) {
    if (response.status === 500) return { ok: false, error: 'Máy chủ chia sẻ đang gặp lỗi. Hãy thử lại.' };
    return { ok: false, error: 'Không thể tạo chia sẻ. Hãy thử lại.' };
  }
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    return { ok: false, error: 'Máy chủ trả kết quả chia sẻ không hợp lệ.' };
  }
  if (response.status === 409) {
    let code: string | undefined;
    try {
      const body = (await response.clone().json()) as { error?: unknown };
      code = typeof body.error === 'string' ? body.error : undefined;
    } catch {
      // Preserve the stable conflict message below.
    }
    if (code === 'meeting_ended') {
      return { ok: false, error: 'Cuộc họp này đã kết thúc. Hãy bắt đầu phiên mới để chia sẻ.' };
    }
    if (code === 'share_conflict') {
      return { ok: false, error: 'Chia sẻ không còn nhất quán. Hãy dừng phiên và tạo phiên mới.' };
    }
    return {
      ok: false,
      error: 'Chia sẻ này không còn khả dụng. Hãy bắt đầu cuộc họp mới để chia sẻ.',
    };
  }
  const parsed = ExtensionShareResponseSchema.safeParse(data);
  if (!parsed.success) return { ok: false, error: 'Máy chủ trả kết quả chia sẻ không hợp lệ.' };
  const pin = parsed.data.pin;
  await chrome.storage.session.set({
    [key]: {
      pin,
      slug: parsed.data.slug,
      meetingId: parsed.data.meetingId,
      status: parsed.data.status ?? 'active',
      ...(parsed.data.revision === undefined ? {} : { revision: parsed.data.revision }),
      attempted: true,
    },
  });
  if (parsed.data.status === 'paused') {
    return { ok: false, error: 'Chia sẻ đang tạm dừng. Hãy chọn tiếp tục chia sẻ.' };
  }
  try {
    await connectPublisher(session, parsed.data.meetingId, auth.accessToken, auth.realtimeUrl);
  } catch (error) {
    const detail = error instanceof Error && error.message.startsWith('Realtime:') ? ` ${error.message}` : '';
    return { ok: false, error: `Không kết nối được realtime. Hãy thử chia sẻ lại.${detail}` };
  }
  const latest = await getState();
  const currentAuth = await loadExtensionAuth();
  if (
    stopping ||
    signingOut ||
    !isActive(latest) ||
    latest.sessionId !== sessionId ||
    currentAuth?.accessToken !== auth.accessToken
  ) {
    await publishEvent(sessionId, { type: 'meeting.end', endedAt: Date.now() });
    await closePublisher(sessionId);
    return { ok: false, error: 'Phiên đã dừng trong khi tạo chia sẻ.' };
  }
  sharedSegments.clear();
  // Exclude utterances that started before consent, even if STT finalizes or redelivers them later.
  publishFromSeconds = Math.max(0, (Date.now() - session.startedAt) / 1000);
  return {
    ok: true,
    url: new URL(`/m/${parsed.data.slug}`, getWebAppOrigin(import.meta.env.VITE_WEB_APP_URL)).toString(),
    pin,
  };
}

let stopping: Promise<void> | null = null;
async function stopCapture(finalStatus: CaptureStatus = 'stopped', message?: string): Promise<void> {
  if (!stopping) publishGeneration++;
  stopping ??= (async () => {
    const state = await getState();
    if (await hasOffscreen()) {
      await sendToOffscreenOnce({ target: 'offscreen', type: 'OFFSCREEN_STOP' });
      await closeOffscreen();
    }
    const warning = await finishSession(state.sessionId);
    await setState({ status: finalStatus, message: warning ?? message, sessionId: state.sessionId, tabId: undefined });
  })().finally(() => {
    stopping = null;
  });
  return stopping;
}

async function sendToOffscreenOnce(msg: OffscreenRequest) {
  try {
    await Promise.race([chrome.runtime.sendMessage(msg), new Promise((r) => setTimeout(r, 3000))]);
  } catch {
    // offscreen already gone
  }
}

// ---------- Messaging ----------

async function handleRequest(msg: BackgroundRequest): Promise<unknown> {
  switch (msg.type) {
    case 'START_CAPTURE':
      return startCapture(msg.tabId);
    case 'STOP_CAPTURE':
      await stopCapture();
      return { ok: true };
    case 'GET_STATE': {
      const state = await getState();
      let session = state.sessionId ? await sessionStore.get(state.sessionId) : null;
      if (!session) {
        const [latest] = await sessionStore.list();
        session = latest ? await sessionStore.get(latest.id) : null;
      }
      let share: {
        slug: string;
        pin: string;
        status: 'active' | 'paused' | 'ended';
        revision?: number;
      } | null = null;
      if (state.sessionId) {
        const key = `share:${state.sessionId}`;
        const saved = (await chrome.storage.session.get(key))[key] as SavedShare | undefined;
        if (saved?.slug) {
          let status: 'active' | 'paused' | 'ended' = saved.status ?? 'active';
          let revision = saved.revision;
          const auth = await loadExtensionAuth();
          if (auth && extensionAuthStatus(auth) === 'signed_in') {
            const remote = await readShareStatus(state.sessionId, auth.accessToken);
            if (remote) {
              status = remote.meetingStatus === 'ended' ? 'ended' : remote.status;
              revision = remote.revision;
            }
          }
          share = { slug: saved.slug, pin: saved.pin, status, revision };
        }
      }
      return { state, session, share };
    }
    case 'LIST_SESSIONS':
      return { sessions: await sessionStore.list() };
    case 'GET_SESSION': {
      const session = await sessionStore.get(msg.sessionId);
      const saved = (await chrome.storage.session.get(`share:${msg.sessionId}`))[`share:${msg.sessionId}`] as
        SavedShare | undefined;
      const outbox = await publisherOutbox.state(msg.sessionId);
      return { session, pendingShareEnd: Boolean(session?.endedAt && (outbox || saved?.attempted)) };
    }
    case 'DELETE_SESSION': {
      const session = await sessionStore.get(msg.sessionId);
      const saved = (await chrome.storage.session.get(`share:${msg.sessionId}`))[`share:${msg.sessionId}`] as
        SavedShare | undefined;
      const outbox = await publisherOutbox.state(msg.sessionId);
      if (session?.endedAt && (outbox || saved?.attempted)) {
        return { ok: false, error: 'Hãy hoàn tất kết thúc chia sẻ trước khi xóa phiên này.' };
      }
      await sessionStore.delete(msg.sessionId);
      await publisherOutbox.discard(msg.sessionId);
      return { ok: true };
    }
    case 'RETRY_SHARE_END': {
      const state = await getState();
      const session = await sessionStore.get(msg.sessionId);
      if (isActive(state) || !session?.endedAt)
        return { ok: false, error: 'Chỉ thử lại kết thúc khi không có phiên đang ghi.' };
      try {
        await endRemoteShare(msg.sessionId);
        if (state.sessionId === msg.sessionId) await setState({ message: undefined });
        return { ok: true };
      } catch {
        return { ok: false, error: 'Chưa thể lưu nội dung chờ và kết thúc chia sẻ. Hãy thử lại.' };
      }
    }
    case 'SIGN_OUT':
      if (signingOut) return { ok: false, error: 'Đang đăng xuất. Hãy thử lại.' };
      signingOut = true;
      publishGeneration++;
      try {
        await waitForShareOperations();
        sharedSegments.clear();
        publishFromSeconds = Infinity;
        const state = await getState();
        try {
          if (state.sessionId) await endRemoteShare(state.sessionId);
        } finally {
          await closeActivePublisher();
        }
        return { ok: true };
      } finally {
        signingOut = false;
      }
    case 'SHARE_MEETING':
      if (controlling || stopping || signingOut)
        return { ok: false, error: 'Một thao tác chia sẻ khác đang diễn ra. Hãy thử lại.' };
      if (!sharing && !hasPublisher(msg.sessionId)) publishGeneration++;
      sharing ??= shareMeeting(msg.sessionId).finally(() => {
        sharing = undefined;
      });
      return sharing;
    case 'PAUSE_SHARE':
    case 'RESUME_SHARE':
      if (sharing || controlling || stopping || signingOut)
        return { ok: false, error: 'Một thao tác chia sẻ khác đang diễn ra. Hãy thử lại.' };
      publishGeneration++;
      controlling = (msg.type === 'PAUSE_SHARE' ? pauseShare(msg.sessionId) : resumeShare(msg.sessionId)).finally(
        () => {
          controlling = undefined;
        },
      );
      return controlling;
    case 'RENAME_SPEAKER': {
      const generation = publishGeneration;
      const eligible = !sharing && !controlling && !stopping && !signingOut && canQueuePublisher(msg.sessionId);
      const session = await sessionStore.update(msg.sessionId, (s) => renameSpeaker(s, msg.speaker, msg.name));
      if (session) {
        broadcast({ type: 'SESSION_UPDATED', session });
        if (eligible && generation === publishGeneration) {
          publishSpeakerName(session, msg.speaker, generation);
        }
      }
      return { session };
    }
    case 'UPDATE_SUMMARY': {
      const session = await sessionStore.update(msg.sessionId, (s) => ({
        ...s,
        summary: { ...s.summary, ...msg.patch },
      }));
      if (session) {
        broadcast({ type: 'SESSION_UPDATED', session });
      }
      return { session };
    }
  }
}

async function handleEvent(ev: BroadcastEvent): Promise<void> {
  switch (ev.type) {
    case 'STATUS': {
      const state = await getState();
      if (ev.sessionId && state.sessionId && ev.sessionId !== state.sessionId) return;
      if (ev.status === 'stopped' || ev.status === 'error') {
        if (isActive(state)) await stopCapture(ev.status, ev.message);
      } else if (isActive(state)) {
        await setState({ status: ev.status, message: ev.message });
      }
      return;
    }
    case 'SEGMENT_INTERIM': {
      const generation = publishGeneration;
      if (
        sharing ||
        controlling ||
        stopping ||
        signingOut ||
        !hasPublisher(ev.sessionId) ||
        ev.segment.start < publishFromSeconds
      )
        return;
      // Only the speaker index crosses the wire; interim transcript text stays local.
      publishSpeakingSpeaker(ev.sessionId, ev.segment.text ? ev.segment.speaker : null);
      if (ev.segment.speaker !== null) {
        if (speakerNamesGeneration !== generation) {
          publishedSpeakerNames.clear();
          speakerNamesGeneration = generation;
        }
        if (!publishedSpeakerNames.has(ev.segment.speaker)) {
          publishedSpeakerNames.set(ev.segment.speaker, null);
          const session = await sessionStore.get(ev.sessionId);
          if (
            session &&
            generation === publishGeneration &&
            publishedSpeakerNames.get(ev.segment.speaker) === null &&
            !sharing &&
            !controlling &&
            !stopping &&
            !signingOut &&
            hasPublisher(ev.sessionId)
          )
            publishSpeakerName(session, ev.segment.speaker, generation);
        }
      }
      return;
    }
    case 'SEGMENT_FINAL': {
      const generation = publishGeneration;
      const eligible =
        !sharing &&
        !controlling &&
        !stopping &&
        !signingOut &&
        canQueuePublisher(ev.sessionId) &&
        ev.segment.start >= publishFromSeconds;
      await sessionStore
        .update(ev.sessionId, (s) => applyFinalSegment(s, ev.segment))
        .then((session) => {
          if (
            session &&
            eligible &&
            generation === publishGeneration &&
            !sharing &&
            !controlling &&
            !stopping &&
            !signingOut &&
            canQueuePublisher(session.id)
          ) {
            sharedSegments.add(ev.segment.id);
            publishSpeakerName(session, ev.segment.speaker, generation);
            void publishWithReconnect(session, {
              type: 'segment.final',
              segment: {
                id: ev.segment.id,
                speaker: ev.segment.speaker,
                text: ev.segment.text,
                start: ev.segment.start,
                end: ev.segment.end,
                ...(ev.segment.language ? { lang: ev.segment.language } : {}),
              },
            });
          }
        });
      return;
    }
    case 'SEGMENT_TRANSLATED': {
      const generation = publishGeneration;
      const eligible = !sharing && !controlling && !stopping && !signingOut && canQueuePublisher(ev.sessionId);
      await sessionStore
        .update(ev.sessionId, (s) => applyTranslation(s, ev.id, ev.translation, ev.error))
        .then((session) => {
          if (session && eligible && generation === publishGeneration && ev.translation && sharedSegments.has(ev.id))
            void publishWithReconnect(session, {
              type: 'segment.translation',
              id: ev.id,
              lang: session.targetLanguage,
              text: ev.translation,
            });
        });
      return;
    }
    default:
      return;
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return;
  if (isOffscreenRequest(msg)) return;
  if (isBackgroundRequest(msg)) {
    handleRequest(msg).then(sendResponse, (e) => sendResponse({ ok: false, error: String(e?.message ?? e) }));
    return true;
  }
  void handleEvent(msg as BroadcastEvent).catch(console.error);
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command !== 'toggle-capture' || !tab?.id) return;
  const tabId = tab.id;
  // sidePanel.open must be called synchronously within the user gesture.
  chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => undefined);
  void getState().then(async (s) => {
    if (isActive(s)) await stopCapture();
    else await startCapture(tabId);
  });
});

chrome.action.onClicked.addListener((tab) => {
  if (!tab.id) return;
  const tabId = tab.id;
  // Must run synchronously within the user gesture; opens the window-wide panel.
  chrome.sidePanel.open({ windowId: tab.windowId }).catch(console.error);
  void (async () => {
    const data = await chrome.storage.session.get(PENDING_INVOKE_KEY);
    const state = await getState();
    if (data[PENDING_INVOKE_KEY] === tabId && !isActive(state)) await startCapture(tabId);
  })();
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void getState().then((s) => {
    if (isActive(s) && s.tabId === tabId) void stopCapture('stopped', 'Tab cuộc họp đã đóng.');
  });
});

chrome.runtime.onStartup.addListener(() => {
  void setState({ status: 'idle' }, true);
});
