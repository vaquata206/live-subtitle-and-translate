import { PROTOCOL_VERSION, ServerToPublisher } from '@lst/protocol';
import type { Session } from '@lst/core/types';
import { sessionStore } from './store';
import { publisherOutbox, type UnsequencedEvent } from './publisher-outbox';
import { broadcast } from '../lib/messages';

const WINDOW_SIZE = 8;
const ACK_TIMEOUT_MS = 60_000;
const KEEPALIVE_MS = 20_000;

interface Connection {
  localId: string;
  socket: WebSocket;
  inFlight: Map<number, ReturnType<typeof setTimeout>>;
  waiters: Map<number, Array<{ resolve: () => void; reject: (error: Error) => void }>>;
  confirmed: number;
  processing: Promise<void>;
  keepAlive: ReturnType<typeof setInterval> | null;
  pumping: boolean;
  pumpRequested: boolean;
  closed: boolean;
  intentional: boolean;
  terminalSent: boolean;
}

let active: Connection | null = null;
let acceptingSessionId: string | null = null;

class ProtocolUpgradeRequired extends Error {}

function waitForWelcome(socket: WebSocket, send: () => void): Promise<ServerToPublisher> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      socket.removeEventListener('message', onMessage);
      socket.removeEventListener('close', onClose);
    };
    const onMessage = (event: MessageEvent) => {
      let raw: unknown;
      try {
        raw = JSON.parse(String(event.data));
      } catch {
        return;
      }
      const parsed = ServerToPublisher.safeParse(raw);
      if (!parsed.success) return;
      if (parsed.data.type === 'error') {
        cleanup();
        const detail = `Realtime: ${parsed.data.message}`;
        reject(parsed.data.code === 'upgrade_required' ? new ProtocolUpgradeRequired(detail) : new Error(detail));
      } else if (parsed.data.type === 'welcome') {
        cleanup();
        resolve(parsed.data);
      }
    };
    const onClose = () => {
      cleanup();
      reject(new Error('Realtime connection closed'));
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Realtime acknowledgement timed out'));
    }, 15_000);
    socket.addEventListener('message', onMessage);
    socket.addEventListener('close', onClose, { once: true });
    try {
      send();
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

function rejectWaiters(connection: Connection, error: Error) {
  for (const timer of connection.inFlight.values()) clearTimeout(timer);
  connection.inFlight.clear();
  for (const waiters of connection.waiters.values()) for (const waiter of waiters) waiter.reject(error);
  connection.waiters.clear();
}

function failConnection(connection: Connection, error: Error) {
  if (connection.closed) return;
  const superseded = active !== null && active !== connection;
  connection.closed = true;
  if (connection.keepAlive) clearInterval(connection.keepAlive);
  connection.keepAlive = null;
  if (active === connection) active = null;
  rejectWaiters(connection, error);
  if (!connection.intentional && !superseded) {
    broadcast({
      type: 'PUBLISH_STATE',
      sessionId: connection.localId,
      connected: false,
      message: error.message.startsWith('Bộ đệm')
        ? error.message
        : 'Chia sẻ bị gián đoạn. Nội dung chờ và phiên cục bộ được giữ lại.',
    });
  }
  connection.socket.close();
}

function waitForSequence(connection: Connection, seq: number): Promise<void> {
  if (seq <= connection.confirmed) return Promise.resolve();
  if (connection.closed) return Promise.reject(new Error('Realtime connection closed'));
  return new Promise((resolve, reject) => {
    const waiters = connection.waiters.get(seq) ?? [];
    waiters.push({ resolve, reject });
    connection.waiters.set(seq, waiters);
  });
}

function pump(connection: Connection) {
  connection.pumpRequested = true;
  if (connection.pumping || connection.closed) return;
  connection.pumping = true;
  void (async () => {
    do {
      connection.pumpRequested = false;
      while (!connection.closed && connection.inFlight.size < WINDOW_SIZE) {
        const events = await publisherOutbox.list(connection.localId);
        if (connection.closed) return;
        const next = events.find((event) => !connection.inFlight.has(event.seq));
        if (!next) break;
        const timer = setTimeout(
          () => failConnection(connection, new Error('Realtime acknowledgement timed out')),
          ACK_TIMEOUT_MS,
        );
        connection.inFlight.set(next.seq, timer);
        connection.terminalSent = next.type === 'meeting.end';
        connection.socket.send(JSON.stringify(next));
      }
    } while (connection.pumpRequested && !connection.closed);
  })()
    .catch((error: unknown) =>
      failConnection(connection, error instanceof Error ? error : new Error('Không thể gửi nội dung chia sẻ.')),
    )
    .finally(() => {
      connection.pumping = false;
      if (connection.pumpRequested && !connection.closed) pump(connection);
    });
}

function attachConnection(connection: Connection) {
  connection.socket.addEventListener('message', (event: MessageEvent) => {
    let raw: unknown;
    try {
      raw = JSON.parse(String(event.data));
    } catch {
      failConnection(connection, new Error('Realtime returned invalid JSON'));
      return;
    }
    const parsed = ServerToPublisher.safeParse(raw);
    if (!parsed.success) {
      failConnection(connection, new Error('Realtime returned an invalid message'));
      return;
    }
    if (parsed.data.type === 'error') {
      failConnection(connection, new Error(`Realtime: ${parsed.data.message}`));
      return;
    }
    if (parsed.data.type !== 'ack') return;
    const seq = parsed.data.seq;
    connection.processing = connection.processing
      .then(async () => {
        if (connection.inFlight.keys().next().value !== seq) throw new Error('Realtime ACK is out of order');
        const timer = connection.inFlight.get(seq);
        if (timer) clearTimeout(timer);
        await publisherOutbox.confirm(connection.localId, seq);
        const session = await sessionStore.update(connection.localId, (current) => ({ ...current, publishSeq: seq }));
        if (!session) throw new Error('Không tìm thấy phiên cục bộ.');
        connection.inFlight.delete(seq);
        if (connection.terminalSent && connection.inFlight.size === 0 && acceptingSessionId === connection.localId)
          acceptingSessionId = null;
        connection.confirmed = seq;
        for (const waiter of connection.waiters.get(seq) ?? []) waiter.resolve();
        connection.waiters.delete(seq);
        pump(connection);
      })
      .catch((error: unknown) =>
        failConnection(connection, error instanceof Error ? error : new Error('Không thể xác nhận chia sẻ.')),
      );
  });
  connection.socket.addEventListener(
    'close',
    () => {
      if (connection.keepAlive) clearInterval(connection.keepAlive);
      connection.keepAlive = null;
      if (active === connection) active = null;
      void connection.processing
        .then(async () => {
          const pending = await publisherOutbox.list(connection.localId);
          if (connection.terminalSent && pending.length === 0) connection.intentional = true;
          failConnection(connection, new Error('Realtime connection closed'));
        })
        .catch((error: unknown) =>
          failConnection(connection, error instanceof Error ? error : new Error('Không thể đọc nội dung chờ.')),
        );
    },
    { once: true },
  );
}

async function openPublisherSocket(
  session: Session,
  meetingId: string,
  token: string,
  realtimeUrl: string,
  protocol: number,
): Promise<{ socket: WebSocket; result: Extract<ServerToPublisher, { type: 'welcome' }> }> {
  const socket = new WebSocket(realtimeUrl);
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Realtime connection timed out')), 10_000);
      socket.addEventListener(
        'open',
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
      socket.addEventListener(
        'error',
        () => {
          clearTimeout(timer);
          reject(new Error('Could not connect to realtime server'));
        },
        { once: true },
      );
    });
    const result = await waitForWelcome(socket, () =>
      socket.send(
        JSON.stringify({
          type: 'hello',
          protocol,
          clientVersion: chrome.runtime.getManifest().version,
          token,
          clientMeetingId: session.id,
          meetingId,
        }),
      ),
    );
    if (result.type !== 'welcome' || result.meetingId !== meetingId) throw new Error('Realtime meeting mismatch');
    return { socket, result };
  } catch (error) {
    socket.close();
    throw error;
  }
}

export async function connectPublisher(
  session: Session,
  meetingId: string,
  token: string,
  realtimeUrl: string,
): Promise<void> {
  await closeActivePublisher();
  let connectionResult: Awaited<ReturnType<typeof openPublisherSocket>>;
  try {
    connectionResult = await openPublisherSocket(session, meetingId, token, realtimeUrl, PROTOCOL_VERSION);
  } catch (error) {
    if (!(error instanceof ProtocolUpgradeRequired)) throw error;
    connectionResult = await openPublisherSocket(session, meetingId, token, realtimeUrl, 2);
  }
  const { socket, result } = connectionResult;
  try {
    await publisherOutbox.initialise(session.id, meetingId, result.shareRevision, result.ackedSeq);
    const pending = await publisherOutbox.list(session.id);
    if (!pending.length) {
      const updated = await sessionStore.update(session.id, (current) => ({ ...current, publishSeq: result.ackedSeq }));
      if (!updated) throw new Error('Không tìm thấy phiên cục bộ.');
    }
    if (socket.readyState !== WebSocket.OPEN) throw new Error('Realtime connection closed');
    const connection: Connection = {
      localId: session.id,
      socket,
      inFlight: new Map(),
      waiters: new Map(),
      confirmed: pending.length ? pending[0]!.seq - 1 : result.ackedSeq,
      processing: Promise.resolve(),
      keepAlive: null,
      pumping: false,
      pumpRequested: false,
      closed: false,
      intentional: false,
      terminalSent: false,
    };
    active = connection;
    acceptingSessionId = session.id;
    attachConnection(connection);
    // Chrome suspends an idle extension service worker after 30 seconds without WebSocket activity.
    connection.keepAlive = setInterval(() => {
      try {
        if (connection.socket.readyState !== WebSocket.OPEN) throw new Error('Realtime connection closed');
        connection.socket.send(JSON.stringify({ type: 'ping', at: Date.now() }));
      } catch (error) {
        failConnection(connection, error instanceof Error ? error : new Error('Không thể duy trì kết nối realtime.'));
      }
    }, KEEPALIVE_MS);
    broadcast({ type: 'PUBLISH_STATE', sessionId: session.id, connected: true });
    pump(connection);
  } catch (error) {
    socket.close();
    throw error;
  }
}

/** Persists an event before sending; disconnected events remain pending until a later reconnect. */
export async function publishEvent(sessionId: string, event: UnsequencedEvent): Promise<void> {
  const connection = active;
  if (acceptingSessionId !== sessionId) throw new Error('Realtime is not connected');
  let queued: Awaited<ReturnType<typeof publisherOutbox.append>>;
  try {
    queued = await publisherOutbox.append(sessionId, event);
  } catch (error) {
    acceptingSessionId = null;
    if (connection)
      failConnection(connection, error instanceof Error ? error : new Error('Không thể lưu nội dung chờ.'));
    throw error;
  }
  if (!connection || connection.localId !== sessionId || connection.closed) return;
  const confirmed = waitForSequence(connection, queued.seq);
  pump(connection);
  await confirmed;
}

/** Waits for every event already queued when called; returns whether that queue included a meeting end. */
export async function drainPublisher(sessionId: string): Promise<boolean> {
  const connection = active;
  if (!connection || connection.localId !== sessionId || connection.closed)
    throw new Error('Realtime is not connected');
  const events = await publisherOutbox.list(sessionId);
  const last = events.at(-1);
  if (!last) return false;
  const confirmed = waitForSequence(connection, last.seq);
  pump(connection);
  await confirmed;
  return last.type === 'meeting.end';
}

/** Sends an ephemeral speaker signal without buffering or assigning a durable sequence. */
export function publishSpeakingSpeaker(sessionId: string, speaker: number | null): void {
  const connection = active;
  if (!connection || connection.localId !== sessionId || connection.socket.readyState !== WebSocket.OPEN) return;
  try {
    connection.socket.send(JSON.stringify({ type: 'segment.interim', speaker, text: '' }));
  } catch (error) {
    failConnection(connection, error instanceof Error ? error : new Error('Không thể gửi trạng thái người nói.'));
    throw error;
  }
}

export function hasPublisher(sessionId: string): boolean {
  return active?.localId === sessionId && !active.closed && active.socket.readyState === WebSocket.OPEN;
}

export function canQueuePublisher(sessionId: string): boolean {
  return acceptingSessionId === sessionId;
}

export async function closePublisher(sessionId: string): Promise<void> {
  if (acceptingSessionId === sessionId) acceptingSessionId = null;
  if (active?.localId !== sessionId) return;
  const connection = active;
  connection.intentional = true;
  failConnection(connection, new Error('Realtime connection closed'));
  await connection.processing;
}

export async function closeActivePublisher(): Promise<void> {
  if (acceptingSessionId) await closePublisher(acceptingSessionId);
  else if (active) await closePublisher(active.localId);
}
