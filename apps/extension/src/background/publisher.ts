import { PROTOCOL_VERSION, ServerToPublisher, type PublisherEvent } from '@lst/protocol';
import type { Session } from '@lst/core/types';
import { sessionStore } from './store';
import { broadcast } from '../lib/messages';

type UnsequencedEvent = PublisherEvent extends infer Event
  ? Event extends { seq: number }
    ? Omit<Event, 'seq'>
    : never
  : never;

let active: { localId: string; socket: WebSocket; nextSeq: number; sendChain: Promise<void> } | null = null;

function waitForMessage(
  socket: WebSocket,
  predicate: (message: ServerToPublisher) => boolean,
  send: () => void,
): Promise<ServerToPublisher> {
  return new Promise((resolve, reject) => {
    const onMessage = (event: MessageEvent) => {
      let message: ServerToPublisher;
      try {
        const parsed = ServerToPublisher.safeParse(JSON.parse(String(event.data)));
        if (!parsed.success) return;
        message = parsed.data;
      } catch {
        return;
      }
      if (message.type === 'error') {
        cleanup();
        const detail = message.message?.trim();
        reject(new Error(detail ? `Realtime: ${detail}` : `Realtime rejected the event (${message.code})`));
      } else if (predicate(message)) {
        cleanup();
        resolve(message);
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
    const cleanup = () => {
      clearTimeout(timer);
      socket.removeEventListener('message', onMessage);
      socket.removeEventListener('close', onClose);
    };
    socket.addEventListener('message', onMessage);
    socket.addEventListener('close', onClose, { once: true });
    // Install listeners before sending, and clean them up if the synchronous write fails.
    try {
      send();
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

async function sendSequenced(event: UnsequencedEvent, sessionId: string) {
  const connection = active;
  if (!connection || connection.localId !== sessionId || connection.socket.readyState !== WebSocket.OPEN) return;
  const pending = connection.sendChain.then(async () => {
    // A previous queued write may have failed; never reuse its sequence for different content.
    if (active !== connection || connection.socket.readyState !== WebSocket.OPEN) {
      throw new Error('Realtime connection closed');
    }
    const seq = connection.nextSeq + 1;
    const message = { ...event, seq } as PublisherEvent;
    await waitForMessage(
      connection.socket,
      (m) => m.type === 'ack' && m.seq === seq,
      () => connection.socket.send(JSON.stringify(message)),
    );
    connection.nextSeq = seq;
    await sessionStore.update(sessionId, (session) => ({ ...session, publishSeq: seq }));
  });
  connection.sendChain = pending.catch(() => {
    if (active === connection) {
      active = null;
      broadcast({
        type: 'PUBLISH_STATE',
        sessionId,
        connected: false,
        message: 'Chia sẻ bị gián đoạn. Hãy bấm chia sẻ lại; phiên cục bộ vẫn tiếp tục.',
      });
    }
    connection.socket.close();
  });
  await pending;
}

export async function connectPublisher(
  session: Session,
  meetingId: string,
  token: string,
  realtimeUrl: string,
): Promise<void> {
  await closeActivePublisher();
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
    const result = await waitForMessage(
      socket,
      (message) => message.type === 'welcome',
      () =>
        socket.send(
          JSON.stringify({
            type: 'hello',
            protocol: PROTOCOL_VERSION,
            clientVersion: chrome.runtime.getManifest().version,
            token,
            clientMeetingId: session.id,
            meetingId,
          }),
        ),
    );
    if (result.type !== 'welcome' || result.meetingId !== meetingId) {
      throw new Error('Realtime meeting mismatch');
    }
    await sessionStore.update(session.id, (current) => ({
      ...current,
      remoteMeetingId: result.meetingId,
      publishSeq: result.ackedSeq,
    }));
    if (socket.readyState !== WebSocket.OPEN) throw new Error('Realtime connection closed');
    active = { localId: session.id, socket, nextSeq: result.ackedSeq, sendChain: Promise.resolve() };
    socket.addEventListener(
      'close',
      () => {
        if (active?.socket !== socket) return;
        active = null;
        broadcast({
          type: 'PUBLISH_STATE',
          sessionId: session.id,
          connected: false,
          message: 'Kết nối chia sẻ đã đóng. Hãy thử chia sẻ lại; phiên cục bộ vẫn tiếp tục.',
        });
      },
      { once: true },
    );
    broadcast({ type: 'PUBLISH_STATE', sessionId: session.id, connected: true });
  } catch (error) {
    socket.close();
    throw error;
  }
}

export function publishEvent(sessionId: string, event: UnsequencedEvent): Promise<void> {
  return sendSequenced(event as UnsequencedEvent, sessionId);
}

/** Sends an ephemeral speaker signal without buffering or assigning a durable sequence. */
export function publishSpeakingSpeaker(sessionId: string, speaker: number | null): void {
  const connection = active;
  if (!connection || connection.localId !== sessionId || connection.socket.readyState !== WebSocket.OPEN) return;
  try {
    connection.socket.send(JSON.stringify({ type: 'segment.interim', speaker, text: '' }));
  } catch (error) {
    active = null;
    broadcast({
      type: 'PUBLISH_STATE',
      sessionId,
      connected: false,
      message: 'Chia sẻ bị gián đoạn. Hãy bấm chia sẻ lại; phiên cục bộ vẫn tiếp tục.',
    });
    connection.socket.close();
    throw error;
  }
}

export function hasPublisher(sessionId: string): boolean {
  return active?.localId === sessionId && active.socket.readyState === WebSocket.OPEN;
}

export async function closePublisher(sessionId: string): Promise<void> {
  if (active?.localId !== sessionId) return;
  const { socket } = active;
  // Detach first so an intentional stop is not reported as an unexpected disconnect.
  active = null;
  await new Promise<void>((resolve) => {
    if (socket.readyState !== WebSocket.OPEN) return resolve();
    const timer = setTimeout(resolve, 1_000);
    socket.addEventListener(
      'close',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
    socket.close(1000, 'publisher disconnected');
  });
}

export async function closeActivePublisher(): Promise<void> {
  if (active) await closePublisher(active.localId);
}
