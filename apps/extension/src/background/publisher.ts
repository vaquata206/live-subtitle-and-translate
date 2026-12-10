import { PROTOCOL_VERSION, type PublisherEvent, type ServerToPublisher } from '@lst/protocol';
import type { Session } from '@lst/core/types';
import { sessionStore } from './store';

type UnsequencedEvent = PublisherEvent extends infer Event
  ? Event extends { seq: number }
    ? Omit<Event, 'seq'>
    : never
  : never;

let active: { localId: string; socket: WebSocket; nextSeq: number; sendChain: Promise<void> } | null = null;

function waitForMessage(
  socket: WebSocket,
  predicate: (message: ServerToPublisher) => boolean,
): Promise<ServerToPublisher> {
  return new Promise((resolve, reject) => {
    const onMessage = (event: MessageEvent) => {
      let message: ServerToPublisher;
      try {
        message = JSON.parse(String(event.data)) as ServerToPublisher;
      } catch {
        return;
      }
      if (message.type === 'error' && message.fatal) {
        cleanup();
        reject(new Error(message.message));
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
  });
}

async function sendSequenced(event: UnsequencedEvent, sessionId: string) {
  const connection = active;
  if (!connection || connection.localId !== sessionId || connection.socket.readyState !== WebSocket.OPEN) return;
  const pending = connection.sendChain.then(async () => {
    const seq = connection.nextSeq + 1;
    const message = { ...event, seq } as PublisherEvent;
    const ack = waitForMessage(connection.socket, (m) => m.type === 'ack' && m.seq === seq);
    connection.socket.send(JSON.stringify(message));
    await ack;
    connection.nextSeq = seq;
    await sessionStore.update(sessionId, (session) => ({ ...session, publishSeq: seq }));
  });
  connection.sendChain = pending.catch(() => undefined);
  await pending;
}

export async function connectPublisher(
  session: Session,
  meetingId: string,
  token: string,
  realtimeUrl: string,
): Promise<void> {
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
    const welcome = waitForMessage(socket, (message) => message.type === 'welcome');
    socket.send(
      JSON.stringify({
        type: 'hello',
        protocol: PROTOCOL_VERSION,
        clientVersion: chrome.runtime.getManifest().version,
        token,
        clientMeetingId: session.id,
        meetingId,
      }),
    );
    const result = await welcome;
    if (result.type !== 'welcome' || result.meetingId !== meetingId) {
      throw new Error('Realtime meeting mismatch');
    }
    await sessionStore.update(session.id, (current) => ({
      ...current,
      remoteMeetingId: result.meetingId,
      publishSeq: result.ackedSeq,
    }));
    active = { localId: session.id, socket, nextSeq: result.ackedSeq, sendChain: Promise.resolve() };
  } catch (error) {
    socket.close();
    throw error;
  }
}

export function publishEvent(sessionId: string, event: UnsequencedEvent): Promise<void> {
  return sendSequenced(event as UnsequencedEvent, sessionId);
}

export function hasPublisher(sessionId: string): boolean {
  return active?.localId === sessionId && active.socket.readyState === WebSocket.OPEN;
}

export async function closePublisher(sessionId: string): Promise<void> {
  if (active?.localId !== sessionId) return;
  await new Promise<void>((resolve) => {
    const socket = active!.socket;
    if (socket.readyState !== WebSocket.OPEN) return resolve();
    socket.addEventListener('close', () => resolve(), { once: true });
    socket.close(1000, 'meeting ended');
  });
  active = null;
}

export async function closeActivePublisher(): Promise<void> {
  if (active) await closePublisher(active.localId);
}
