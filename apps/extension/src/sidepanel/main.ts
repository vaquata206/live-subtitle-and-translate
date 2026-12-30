import { languageName } from '@lst/core/languages';
import { sendToBackground, type BroadcastEvent } from '../lib/messages';
import { loadSettings, loadUiPrefs, saveUiPrefs, type Settings, type UiPrefs, type ViewMode } from '../lib/settings';
import { TRANSLATOR_LABELS } from '@lst/core/translate';
import { exportFileName, formatClock, toSrt, toTxt } from '@lst/core/transcript/export';
import { applyFinalSegment, applyTranslation, speakerLabel } from '@lst/core/transcript/session';
import type { CaptureState, CaptureStatus, Segment, Session, SessionMeta } from '@lst/core/types';
import { initSummaryTab } from './summary';
import { getWebAppOrigin } from '../lib/extension-auth';
import { initAccountPanel } from './account';
import QRCode from 'qrcode';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const els = {
  status: $<HTMLDivElement>('status'),
  statusText: $<HTMLSpanElement>('statusText'),
  toggle: $<HTMLButtonElement>('toggle'),
  notice: $<HTMLDivElement>('notice'),
  sessionSelect: $<HTMLSelectElement>('sessionSelect'),
  viewMode: $<HTMLSelectElement>('viewMode'),
  fontDown: $<HTMLButtonElement>('fontDown'),
  fontUp: $<HTMLButtonElement>('fontUp'),
  toggleTime: $<HTMLButtonElement>('toggleTime'),
  copy: $<HTMLButtonElement>('copy'),
  exportTxt: $<HTMLButtonElement>('exportTxt'),
  exportSrt: $<HTMLButtonElement>('exportSrt'),
  deleteSession: $<HTMLButtonElement>('deleteSession'),
  openSettings: $<HTMLButtonElement>('openSettings'),
  transcript: $<HTMLElement>('transcript'),
  empty: $<HTMLDivElement>('empty'),
  interim: $<HTMLDivElement>('interim'),
  jump: $<HTMLButtonElement>('jump'),
  footer: $<HTMLElement>('footer'),
  shareMeeting: $<HTMLButtonElement>('shareMeeting'),
  pauseShare: $<HTMLButtonElement>('pauseShare'),
  resumeShare: $<HTMLButtonElement>('resumeShare'),
  retryShareEnd: $<HTMLButtonElement>('retryShareEnd'),
  shareResult: $<HTMLElement>('shareResult'),
  shareOutput: $<HTMLDivElement>('shareOutput'),
  shareQr: $<HTMLCanvasElement>('shareQr'),
  shareUrl: $<HTMLTextAreaElement>('shareUrl'),
  sharePin: $<HTMLElement>('sharePin'),
  copyShareUrl: $<HTMLButtonElement>('copyShareUrl'),
  accountInfo: $<HTMLElement>('accountInfo'),
  accountLogin: $<HTMLButtonElement>('accountLogin'),
  accountRetry: $<HTMLButtonElement>('accountRetry'),
};

const STATUS_TEXT: Record<CaptureStatus, string> = {
  idle: 'Sẵn sàng',
  starting: 'Đang khởi động…',
  connecting: 'Đang kết nối nhận dạng giọng nói…',
  listening: 'Đang nghe',
  reconnecting: 'Đang kết nối lại…',
  error: 'Lỗi',
  stopped: 'Đã dừng',
};
const ACTIVE: CaptureStatus[] = ['starting', 'connecting', 'listening', 'reconnecting'];
const SPEAKER_COLORS = ['#2563eb', '#db2777', '#16a34a', '#ea580c', '#7c3aed', '#0891b2', '#ca8a04', '#be123c'];

let captureState: CaptureState = { status: 'idle' };
let session: Session | null = null;
let viewedSessionId: string | null = null;
let loadingSession = false;
let bufferedEvents: BroadcastEvent[] = [];
let prefs: UiPrefs;
let settings: Settings;
let shareState: 'none' | 'active' | 'paused' | 'ended' | 'error' | 'creating' | 'pausing' | 'resuming' = 'none';
let shareLink: { url: string; pin: string } | null = null;
let shareSessionId: string | null = null;
let pendingShareEnd = false;
const accountPanel = initAccountPanel(els);

const summaryTab = initSummaryTab({
  getSession: () => session,
  isLiveSession: () => isActive() && !!session && session.id === captureState.sessionId,
  getSettings: () => settings,
});

for (const tab of document.querySelectorAll<HTMLButtonElement>('.tab')) {
  tab.addEventListener('click', () => {
    const summary = tab.dataset.tab === 'summary';
    const share = tab.dataset.tab === 'share';
    document.body.classList.toggle('tab-summary', summary);
    document.body.classList.toggle('tab-share', share);
    document.querySelectorAll<HTMLButtonElement>('.tab').forEach((t) => {
      const selected = t === tab;
      t.classList.toggle('active', selected);
      t.setAttribute('aria-selected', String(selected));
    });
    summaryTab.setVisible(summary);
  });
}

// ---------- Rendering ----------

function isActive() {
  return ACTIVE.includes(captureState.status);
}

function renderStatus() {
  els.status.dataset.status = captureState.status;
  els.statusText.textContent = STATUS_TEXT[captureState.status];
  els.toggle.textContent = isActive() ? '■ Dừng' : '▶ Bắt đầu';
  els.toggle.classList.toggle('stop', isActive());
  els.toggle.disabled = captureState.status === 'starting';
  if (!isActive()) {
    clearShareOutput();
    els.shareResult.textContent = 'Bắt đầu phiên phụ đề để tạo liên kết chia sẻ.';
  } else if (shareState === 'ended' && shareSessionId !== captureState.sessionId) {
    shareState = 'none';
    shareSessionId = null;
  }
  renderShareControls();
  if (captureState.status === 'error' && captureState.message) showNotice(captureState.message);
  else if (captureState.status === 'reconnecting' && captureState.message) showNotice(captureState.message, 'info');
  else if (captureState.status === 'stopped' && captureState.message) showNotice(captureState.message, 'info');
  else if (captureState.status === 'listening') hideNotice();
}

function showNotice(text: string, kind: 'error' | 'info' = 'error', withSettingsLink = false) {
  els.notice.hidden = false;
  els.notice.className = `notice ${kind === 'info' ? 'info' : ''}`;
  els.notice.textContent = text;
  if (withSettingsLink || /Cài đặt|API key/i.test(text)) {
    const a = document.createElement('a');
    a.textContent = ' Mở Cài đặt';
    a.addEventListener('click', () => chrome.runtime.openOptionsPage());
    els.notice.append(a);
  }
}

function hideNotice() {
  els.notice.hidden = true;
}

function applyPrefs() {
  document.documentElement.style.setProperty('--font-size', `${prefs.fontSize}px`);
  document.body.dataset.view = prefs.viewMode;
  document.body.classList.toggle('hide-time', !prefs.showTimestamps);
  els.viewMode.value = prefs.viewMode;
}

function renderFooter() {
  const src = languageName(settings.sourceLanguage);
  const tgt = languageName(settings.targetLanguage);
  const tr = settings.translateEnabled
    ? `${TRANSLATOR_LABELS[settings.translatorProvider].split(' (')[0]}`
    : 'tắt dịch';
  els.footer.textContent = `${src} → ${tgt} · Deepgram ${settings.deepgramModel} · ${tr}`;
  els.footer.title = els.footer.textContent;
}

function clearShareOutput() {
  els.shareOutput.hidden = true;
  els.shareUrl.value = '';
  els.sharePin.textContent = '';
  els.shareQr.getContext('2d')?.clearRect(0, 0, els.shareQr.width, els.shareQr.height);
  shareLink = null;
}

function renderShareControls() {
  const activeCapture = isActive() && !!captureState.sessionId;
  const busy = shareState === 'creating' || shareState === 'pausing' || shareState === 'resuming';
  els.shareMeeting.hidden = shareState === 'active' || shareState === 'paused' || busy || shareState === 'ended';
  els.pauseShare.hidden = shareState !== 'active';
  els.resumeShare.hidden = shareState !== 'paused';
  els.retryShareEnd.hidden = !pendingShareEnd || !viewedSessionId;
  els.retryShareEnd.disabled = isActive() || busy;
  els.shareMeeting.disabled = !activeCapture || busy;
  els.pauseShare.disabled = !activeCapture || busy;
  els.resumeShare.disabled = !activeCapture || busy;
  els.shareMeeting.textContent = shareState === 'error' ? 'Thử lại chia sẻ' : 'Chia sẻ cuộc họp';
  if (shareState === 'active') els.shareResult.textContent = 'Đang chia sẻ cuộc họp.';
  else if (shareState === 'paused') els.shareResult.textContent = 'Chia sẻ đang tạm dừng.';
  else if (shareState === 'ended') els.shareResult.textContent = 'Cuộc họp đã kết thúc.';
}

async function showShareOutput(url: string, pin: string) {
  shareLink = { url, pin };
  els.shareUrl.value = url;
  els.sharePin.textContent = pin;
  els.shareOutput.hidden = false;
  try {
    await QRCode.toCanvas(els.shareQr, url, { width: 180, margin: 2 });
  } catch {
    els.shareResult.textContent = 'Đã tạo chia sẻ nhưng không thể tạo mã QR.';
  }
}

function speakerColor(speaker: number | null) {
  return speaker === null ? 'var(--fg-2)' : SPEAKER_COLORS[speaker % SPEAKER_COLORS.length];
}

function isContinuation(prev: Segment | undefined, seg: Segment) {
  return !!prev && prev.speaker === seg.speaker && seg.start - prev.end < 4;
}

function buildSegment(seg: Segment, prev: Segment | undefined): HTMLElement {
  const el = document.createElement('div');
  el.className = 'seg';
  el.dataset.id = seg.id;
  if (isContinuation(prev, seg)) el.classList.add('cont');

  const meta = document.createElement('div');
  meta.className = 'meta';
  if (seg.speaker !== null && session) {
    const sp = document.createElement('span');
    sp.className = 'speaker';
    sp.style.setProperty('--c', speakerColor(seg.speaker));
    sp.textContent = speakerLabel(session, seg.speaker);
    sp.title = 'Bấm để đổi tên người nói';
    sp.addEventListener('click', () => beginRename(sp, seg.speaker!));
    meta.append(sp);
  }
  const time = document.createElement('span');
  time.className = 'time';
  time.textContent = formatClock(seg.start);
  meta.append(time);

  const orig = document.createElement('div');
  orig.className = 'orig';
  orig.textContent = seg.text;

  const trans = document.createElement('div');
  trans.className = 'trans';
  el.append(meta, orig, trans);
  fillTranslation(el, seg);
  return el;
}

function fillTranslation(el: HTMLElement, seg: Segment) {
  const orig = el.querySelector('.orig')!;
  const trans = el.querySelector<HTMLElement>('.trans')!;
  trans.classList.remove('pending', 'error');
  orig.classList.toggle('has-trans', !!seg.translation);
  if (seg.translation) {
    trans.textContent = seg.translation;
    trans.hidden = seg.translation === seg.text;
  } else if (seg.translationError) {
    trans.hidden = false;
    trans.classList.add('error');
    trans.textContent = `⚠ ${seg.translationError}`;
  } else if (settings.translateEnabled && isActive() && session?.id === captureState.sessionId) {
    trans.hidden = false;
    trans.classList.add('pending');
    trans.textContent = 'đang dịch…';
  } else {
    trans.hidden = true;
    trans.textContent = '';
  }
}

function nearBottom() {
  const t = els.transcript;
  return t.scrollHeight - t.scrollTop - t.clientHeight < 80;
}

function scrollToBottom() {
  els.transcript.scrollTop = els.transcript.scrollHeight;
  els.jump.hidden = true;
}

function renderTranscript() {
  els.transcript.replaceChildren();
  if (!session || session.segments.length === 0) {
    els.transcript.append(els.empty);
  } else {
    const frag = document.createDocumentFragment();
    session.segments.forEach((seg, i) => frag.append(buildSegment(seg, session!.segments[i - 1])));
    els.transcript.append(frag);
  }
  scrollToBottom();
  updateToolbarState();
}

function appendSegment(seg: Segment) {
  if (!session) return;
  const idx = session.segments.findIndex((s) => s.id === seg.id);
  if (idx !== session.segments.length - 1) {
    renderTranscript();
    return;
  }
  const stick = nearBottom();
  if (els.empty.isConnected) els.empty.remove();
  els.transcript.append(buildSegment(session.segments[idx], session.segments[idx - 1]));
  if (stick && prefs.autoScroll) scrollToBottom();
  else els.jump.hidden = false;
  updateToolbarState();
}

function updateSegmentTranslation(id: string) {
  const seg = session?.segments.find((s) => s.id === id);
  const el = els.transcript.querySelector<HTMLElement>(`.seg[data-id="${CSS.escape(id)}"]`);
  if (!seg || !el) return;
  const stick = nearBottom();
  fillTranslation(el, seg);
  if (stick && prefs.autoScroll) scrollToBottom();
}

function renderInterim(seg: Segment | null) {
  if (!seg || !seg.text) {
    els.interim.hidden = true;
    els.interim.replaceChildren();
    return;
  }
  els.interim.hidden = false;
  els.interim.replaceChildren();
  if (seg.speaker !== null && session) {
    const sp = document.createElement('span');
    sp.className = 'speaker';
    sp.style.setProperty('--c', speakerColor(seg.speaker));
    sp.textContent = speakerLabel(session, seg.speaker);
    els.interim.append(sp);
  }
  els.interim.append(document.createTextNode(seg.text));
}

function beginRename(chip: HTMLElement, speaker: number) {
  if (!session) return;
  const sessionId = session.id;
  const input = document.createElement('input');
  input.className = 'speaker-input';
  input.value = session.speakerNames[speaker] ?? '';
  input.placeholder = `Speaker ${speaker + 1}`;
  chip.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = async (save: boolean) => {
    if (done) return;
    done = true;
    if (save) {
      const res = await sendToBackground({ type: 'RENAME_SPEAKER', sessionId, speaker, name: input.value });
      if (res.session && session?.id === sessionId) {
        session = res.session;
        renderTranscript();
        return;
      }
    }
    input.replaceWith(chip);
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void finish(true);
    if (e.key === 'Escape') void finish(false);
  });
  input.addEventListener('blur', () => void finish(true));
}

function updateToolbarState() {
  const has = !!session && session.segments.length > 0;
  els.copy.disabled = !has;
  els.exportTxt.disabled = !has;
  els.exportSrt.disabled = !has;
  els.deleteSession.disabled = !session || (isActive() && session.id === captureState.sessionId);
}

async function refreshSessionList() {
  const { sessions } = await sendToBackground({ type: 'LIST_SESSIONS' });
  renderSessionOptions(sessions);
}

function renderSessionOptions(sessions: SessionMeta[]) {
  els.sessionSelect.replaceChildren();
  if (!sessions.length) {
    const opt = new Option('Chưa có phiên nào', '');
    els.sessionSelect.append(opt);
    els.sessionSelect.disabled = true;
    return;
  }
  els.sessionSelect.disabled = false;
  for (const s of sessions) {
    const live = isActive() && s.id === captureState.sessionId ? '● ' : '';
    const when = new Date(s.startedAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });
    els.sessionSelect.append(new Option(`${live}${when} · ${s.title} (${s.segmentCount})`, s.id));
  }
  if (viewedSessionId) els.sessionSelect.value = viewedSessionId;
}

let listRefreshTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleSessionListRefresh() {
  if (listRefreshTimer) return;
  listRefreshTimer = setTimeout(() => {
    listRefreshTimer = undefined;
    void refreshSessionList();
  }, 3000);
}

// ---------- Session switching ----------

async function viewSession(id: string | null) {
  viewedSessionId = id;
  pendingShareEnd = false;
  renderShareControls();
  renderInterim(null);
  if (!id) {
    session = null;
    renderTranscript();
    summaryTab.reset();
    return;
  }
  loadingSession = true;
  bufferedEvents = [];
  const { session: loaded, pendingShareEnd: pendingEnd } = await sendToBackground({
    type: 'GET_SESSION',
    sessionId: id,
  });
  if (viewedSessionId !== id) return;
  session = loaded;
  pendingShareEnd = pendingEnd;
  renderShareControls();
  loadingSession = false;
  const pending = bufferedEvents;
  bufferedEvents = [];
  for (const ev of pending) applyEventToSession(ev, false);
  renderTranscript();
  summaryTab.reset();
  if (els.sessionSelect.querySelector(`option[value="${CSS.escape(id)}"]`)) els.sessionSelect.value = id;
}

/** Applies a stored session snapshot without losing live segments/translations not yet persisted. */
function mergeSession(local: Session, incoming: Session): Session {
  let merged = incoming;
  const incomingById = new Map(incoming.segments.map((s) => [s.id, s]));
  for (const seg of local.segments) {
    const stored = incomingById.get(seg.id);
    if (!stored) merged = applyFinalSegment(merged, seg);
    else if (!stored.translation && !stored.translationError && (seg.translation || seg.translationError)) {
      merged = applyTranslation(merged, seg.id, seg.translation, seg.translationError);
    }
  }
  return merged;
}

function applyEventToSession(ev: BroadcastEvent, render: boolean) {
  if (!session) return;
  switch (ev.type) {
    case 'SEGMENT_FINAL':
      session = applyFinalSegment(session, ev.segment);
      if (render) {
        renderInterim(null);
        appendSegment(ev.segment);
        summaryTab.render();
      }
      break;
    case 'SEGMENT_TRANSLATED':
      session = applyTranslation(session, ev.id, ev.translation, ev.error);
      if (render) updateSegmentTranslation(ev.id);
      break;
    default:
      break;
  }
}

// ---------- Events ----------

chrome.runtime.onMessage.addListener((msg: BroadcastEvent & { target?: string }) => {
  if (msg?.target) return;
  switch (msg.type) {
    case 'PUBLISH_STATE':
      if (msg.sessionId === captureState.sessionId) {
        if (msg.status === 'paused') {
          shareState = 'paused';
          shareSessionId = msg.sessionId;
          els.shareResult.textContent = msg.message ?? 'Chia sẻ đã tạm dừng.';
        } else if (msg.connected) {
          shareState = 'active';
          shareSessionId = msg.sessionId;
          els.shareResult.textContent = msg.message ?? 'Đã kết nối chia sẻ.';
        } else {
          shareState = 'error';
          els.shareResult.textContent = msg.message ?? 'Kết nối chia sẻ đã đóng.';
        }
        renderShareControls();
      }
      break;
    case 'CAPTURE_STATE': {
      const prevSession = captureState.sessionId;
      const wasActive = isActive();
      captureState = msg.state;
      if (msg.state.sessionId && msg.state.sessionId !== prevSession) {
        shareState = 'none';
        shareSessionId = null;
        clearShareOutput();
      }
      renderStatus();
      if (!isActive() && msg.state.sessionId === viewedSessionId) void viewSession(viewedSessionId);
      if (isActive() && msg.state.sessionId && msg.state.sessionId !== prevSession) {
        hideNotice();
        void viewSession(msg.state.sessionId).then(refreshSessionList);
      } else if (wasActive && !isActive()) {
        renderInterim(null);
        void refreshSessionList();
        if (session) renderTranscript();
      }
      updateToolbarState();
      summaryTab.render();
      break;
    }
    case 'SEGMENT_INTERIM':
      if (msg.sessionId === viewedSessionId && !loadingSession) renderInterim(msg.segment);
      break;
    case 'SEGMENT_FINAL':
    case 'SEGMENT_TRANSLATED':
      if (msg.type === 'SEGMENT_FINAL') scheduleSessionListRefresh();
      if (msg.sessionId !== viewedSessionId) break;
      if (loadingSession) bufferedEvents.push(msg);
      else applyEventToSession(msg, true);
      break;
    case 'SESSION_UPDATED':
      if (msg.session.id === viewedSessionId) {
        const namesChanged = JSON.stringify(session?.speakerNames ?? {}) !== JSON.stringify(msg.session.speakerNames);
        session = session ? mergeSession(session, msg.session) : msg.session;
        if (namesChanged) renderTranscript();
        summaryTab.render();
      }
      break;
    default:
      break;
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.extensionAuth) {
    void accountPanel.refresh();
  }
  if (area === 'local' && changes.settings) {
    void loadSettings().then((s) => {
      settings = s;
      renderFooter();
      summaryTab.render();
    });
  }
});

els.shareMeeting.addEventListener('click', async () => {
  if (
    !captureState.sessionId ||
    !isActive() ||
    shareState === 'creating' ||
    shareState === 'pausing' ||
    shareState === 'resuming'
  )
    return;
  clearShareOutput();
  shareState = 'creating';
  renderShareControls();
  const shareAuth = accountPanel.getAuth();
  if (!shareAuth || Date.parse(shareAuth.expiresAt) <= Date.now()) {
    els.shareResult.textContent = 'Hãy đăng nhập trong Cài đặt trước khi chia sẻ.';
    shareState = 'error';
    renderShareControls();
    return;
  }
  if (!shareAuth.realtimeUrl) {
    els.shareResult.textContent = 'Máy chủ chưa cấu hình kết nối realtime.';
    shareState = 'error';
    renderShareControls();
    return;
  }
  let permission: Promise<boolean>;
  try {
    const web = new URL(getWebAppOrigin(import.meta.env.VITE_WEB_APP_URL));
    const realtime = new URL(shareAuth.realtimeUrl);
    const scheme = realtime.protocol === 'wss:' ? 'https:' : 'http:';
    permission = chrome.permissions.request({
      origins: Array.from(new Set([`${web.protocol}//${web.hostname}/*`, `${scheme}//${realtime.hostname}/*`])),
    });
  } catch {
    els.shareResult.textContent = 'Cấu hình kết nối không hợp lệ.';
    shareState = 'error';
    renderShareControls();
    return;
  }
  els.shareMeeting.disabled = true;
  els.shareResult.textContent = 'Đang tạo chia sẻ…';
  try {
    if (!(await permission)) {
      els.shareResult.textContent = 'Cần cấp quyền kết nối máy chủ để chia sẻ.';
      shareState = 'error';
      return;
    }
    const result = await sendToBackground({
      type: 'SHARE_MEETING',
      sessionId: captureState.sessionId,
    });
    if (!result.ok) {
      els.shareResult.textContent = result.error;
      shareState = 'error';
      renderShareControls();
      return;
    }
    shareState = 'active';
    shareSessionId = captureState.sessionId;
    await showShareOutput(result.url, result.pin);
    renderShareControls();
  } catch {
    els.shareResult.textContent = 'Không thể tạo chia sẻ. Hãy thử lại.';
    shareState = 'error';
  } finally {
    renderShareControls();
  }
});

els.pauseShare.addEventListener('click', async () => {
  if (!captureState.sessionId || !isActive() || shareState !== 'active') return;
  let warning: string | undefined;
  shareState = 'pausing';
  els.shareResult.textContent = 'Đang xác nhận dừng chia sẻ…';
  renderShareControls();
  try {
    const result = await sendToBackground({
      type: 'PAUSE_SHARE',
      sessionId: captureState.sessionId,
    });
    if (!result.ok) {
      shareState = 'error';
      els.shareResult.textContent = result.error;
    } else {
      shareState = 'paused';
      shareSessionId = captureState.sessionId;
      warning = result.warning;
      els.shareResult.textContent = 'Chia sẻ đã tạm dừng.';
    }
  } catch {
    shareState = 'error';
    els.shareResult.textContent = 'Không thể xác nhận dừng chia sẻ. Hãy thử lại.';
  } finally {
    renderShareControls();
    if (warning) els.shareResult.textContent = warning;
  }
});

els.resumeShare.addEventListener('click', async () => {
  if (!captureState.sessionId || !isActive() || shareState !== 'paused') return;
  shareState = 'resuming';
  els.shareResult.textContent = 'Đang xác nhận tiếp tục chia sẻ…';
  renderShareControls();
  try {
    const result = await sendToBackground({
      type: 'RESUME_SHARE',
      sessionId: captureState.sessionId,
    });
    if (!result.ok) {
      shareState = 'paused';
      els.shareResult.textContent = result.error;
    } else {
      shareState = 'active';
      shareSessionId = captureState.sessionId;
      els.shareResult.textContent = 'Chia sẻ đã tiếp tục.';
    }
  } catch {
    shareState = 'paused';
    els.shareResult.textContent = 'Không thể xác nhận tiếp tục chia sẻ. Hãy thử lại.';
  } finally {
    renderShareControls();
  }
});

els.retryShareEnd.addEventListener('click', async () => {
  if (!viewedSessionId || isActive()) return;
  els.retryShareEnd.disabled = true;
  try {
    const result = await sendToBackground({ type: 'RETRY_SHARE_END', sessionId: viewedSessionId });
    if (result.ok) {
      pendingShareEnd = false;
      els.shareResult.textContent = 'Đã lưu nội dung chờ và kết thúc chia sẻ.';
    } else {
      els.shareResult.textContent = result.error;
    }
  } catch {
    els.shareResult.textContent = 'Không thể kết thúc chia sẻ. Hãy thử lại.';
  } finally {
    renderShareControls();
  }
});

els.copyShareUrl.addEventListener('click', async () => {
  if (!shareLink) return;
  try {
    await navigator.clipboard.writeText(shareLink.url);
    els.shareResult.textContent = 'Đã sao chép đường dẫn chia sẻ.';
  } catch {
    els.shareUrl.focus();
    els.shareUrl.select();
    els.shareResult.textContent = 'Chọn và sao chép đường dẫn trong ô bên trên.';
  }
});

els.toggle.addEventListener('click', async () => {
  hideNotice();
  if (isActive()) {
    els.toggle.disabled = true;
    await sendToBackground({ type: 'STOP_CAPTURE' });
    els.toggle.disabled = false;
    return;
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) {
    showNotice('Không tìm thấy tab đang mở.');
    return;
  }
  els.toggle.disabled = true;
  const res = await sendToBackground({ type: 'START_CAPTURE', tabId: tab.id });
  els.toggle.disabled = false;
  if (!res.ok) showNotice(res.error);
});

els.sessionSelect.addEventListener('change', () => void viewSession(els.sessionSelect.value || null));

els.viewMode.addEventListener('change', async () => {
  prefs = await saveUiPrefs({ viewMode: els.viewMode.value as ViewMode });
  applyPrefs();
});

els.fontDown.addEventListener('click', async () => {
  prefs = await saveUiPrefs({ fontSize: Math.max(11, prefs.fontSize - 1) });
  applyPrefs();
});

els.fontUp.addEventListener('click', async () => {
  prefs = await saveUiPrefs({ fontSize: Math.min(28, prefs.fontSize + 1) });
  applyPrefs();
});

els.toggleTime.addEventListener('click', async () => {
  prefs = await saveUiPrefs({ showTimestamps: !prefs.showTimestamps });
  applyPrefs();
});

els.copy.addEventListener('click', async () => {
  if (!session) return;
  await navigator.clipboard.writeText(toTxt(session, prefs.viewMode));
  flash(els.copy, '✓');
});

function download(content: string, filename: string, mime: string) {
  const url = URL.createObjectURL(new Blob([content], { type: `${mime};charset=utf-8` }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

els.exportTxt.addEventListener('click', () => {
  if (session) download(toTxt(session, prefs.viewMode), exportFileName(session, 'txt'), 'text/plain');
});

els.exportSrt.addEventListener('click', () => {
  if (session) download(toSrt(session, prefs.viewMode), exportFileName(session, 'srt'), 'application/x-subrip');
});

let deleteTimer: ReturnType<typeof setTimeout> | undefined;
els.deleteSession.addEventListener('click', async () => {
  if (!session) return;
  if (!els.deleteSession.classList.contains('confirm')) {
    els.deleteSession.classList.add('confirm');
    els.deleteSession.textContent = 'Xoá?';
    deleteTimer = setTimeout(resetDeleteButton, 3000);
    return;
  }
  clearTimeout(deleteTimer);
  resetDeleteButton();
  const deleted = await sendToBackground({ type: 'DELETE_SESSION', sessionId: session.id });
  if (!deleted.ok) {
    showNotice(deleted.error);
    return;
  }
  const { sessions } = await sendToBackground({ type: 'LIST_SESSIONS' });
  renderSessionOptions(sessions);
  await viewSession(sessions[0]?.id ?? null);
});

function resetDeleteButton() {
  els.deleteSession.classList.remove('confirm');
  els.deleteSession.textContent = '🗑';
}

els.openSettings.addEventListener('click', () => chrome.runtime.openOptionsPage());

els.transcript.addEventListener('scroll', () => {
  if (nearBottom()) els.jump.hidden = true;
});
els.jump.addEventListener('click', scrollToBottom);

function flash(btn: HTMLButtonElement, text: string) {
  const old = btn.textContent;
  btn.textContent = text;
  setTimeout(() => (btn.textContent = old), 1200);
}

// ---------- Init ----------

async function init() {
  [prefs, settings] = await Promise.all([loadUiPrefs(), loadSettings()]);
  applyPrefs();
  renderFooter();
  const { state, session: current, share } = await sendToBackground({ type: 'GET_STATE' });
  captureState = state;
  session = current;
  viewedSessionId = current?.id ?? null;
  if (current?.endedAt) {
    const result = await sendToBackground({ type: 'GET_SESSION', sessionId: current.id });
    pendingShareEnd = result.pendingShareEnd;
  }
  if (share && isActive()) {
    shareState = share.status === 'ended' ? 'ended' : share.status;
    shareSessionId = current?.id ?? captureState.sessionId ?? null;
    if (share.status !== 'ended') {
      const url = new URL(`/m/${share.slug}`, getWebAppOrigin(import.meta.env.VITE_WEB_APP_URL)).toString();
      await showShareOutput(url, share.pin);
    } else {
      clearShareOutput();
    }
  } else if (share) {
    shareState = 'ended';
    shareSessionId = current?.id ?? captureState.sessionId ?? null;
  }
  renderStatus();
  renderTranscript();
  summaryTab.render();
  await refreshSessionList();
  if (!settings.deepgramApiKey) showNotice('Chưa có Deepgram API key – cần để nhận dạng giọng nói.', 'info', true);
}

void init();
