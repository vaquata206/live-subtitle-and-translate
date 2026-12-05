import { PROTOCOL_VERSION, type PublisherEvent, type ServerToPublisher } from '@lst/protocol';
import type { Session } from '@lst/core/types';
import type { Settings } from '../lib/settings';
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

async function snapshot(session: Session) {
  for (const segment of session.endedAt ? [] : session.segments) {
    await sendSequenced(
      {
        type: 'segment.final',
        segment: {
          id: segment.id,
          speaker: segment.speaker,
          text: segment.text,
          start: segment.start,
          end: segment.end,
          ...(segment.language ? { lang: segment.language } : {}),
        },
      },
      session.id,
    );
    if (segment.translation) {
      await sendSequenced(
        { type: 'segment.translation', id: segment.id, lang: session.targetLanguage, text: segment.translation },
        session.id,
      );
    }
  }
  for (const [index, name] of Object.entries(session.endedAt ? {} : session.speakerNames)) {
    await sendSequenced({ type: 'speaker.rename', speaker: Number(index), name }, session.id);
  }
  if (!session.endedAt && session.summary?.live) {
    await sendSequenced(
      {
        type: 'summary.live',
        text: session.summary.live.text,
        upToSegment: session.summary.live.upToSegment,
        lang: session.summary.live.language,
      },
      session.id,
    );
  }
  if (session.summary?.minutes && session.summary.minutesMeta) {
    await sendSequenced(
      { type: 'minutes.update', minutes: session.summary.minutes, meta: session.summary.minutesMeta },
      session.id,
    );
  }
}

export async function connectPublisher(session: Session, settings: Settings): Promise<void> {
  if (!settings.realtimeUrl || !settings.realtimeAccessToken) return;
  const socket = new WebSocket(settings.realtimeUrl);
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
  active = { localId: session.id, socket, nextSeq: session.publishSeq ?? 0, sendChain: Promise.resolve() };
  const welcome = waitForMessage(socket, (message) => message.type === 'welcome');
  socket.send(
    JSON.stringify({
      type: 'hello',
      protocol: PROTOCOL_VERSION,
      clientVersion: chrome.runtime.getManifest().version,
      token: settings.realtimeAccessToken,
      clientMeetingId: session.id,
      ...(session.remoteMeetingId
        ? { meetingId: session.remoteMeetingId }
        : {
            meeting: {
              title: session.title,
              sourceUrl: session.url,
              sourceLanguage: session.sourceLanguage,
              startedAt: session.startedAt,
            },
          }),
    }),
  );
  const result = await welcome;
  if (result.type !== 'welcome') return;
  active.nextSeq = result.ackedSeq;
  await sessionStore.update(session.id, (current) => ({
    ...current,
    remoteMeetingId: result.meetingId,
    publishSeq: result.ackedSeq,
  }));
  const current = await sessionStore.get(session.id);
  if (current) await snapshot(current);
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
