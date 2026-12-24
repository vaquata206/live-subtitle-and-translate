import websocket from '@fastify/websocket';
import Fastify, { type FastifyServerOptions } from 'fastify';
import {
  isProtocolSupported,
  parsePublisherMessage,
  PROTOCOL_VERSION,
  type HelloMessage,
  type PublisherEvent,
  type ServerToPublisher,
} from '@lst/protocol';

export interface Principal {
  userId: string;
  refreshTokenId?: string;
}

export interface PublishSession {
  meetingId: string;
  /** Highest sequence number already durably stored. */
  ackedSeq: number;
  /** Share revision captured by this publisher; stale sockets cannot publish after pause/resume. */
  shareRevision?: number;
  principal?: Principal;
}

export class PublishDeniedError extends Error {}

export interface RealtimeDeps {
  /** Verifies the extension refresh token from `hello`; returns null when invalid/expired. */
  authenticate(token: string): Promise<Principal | null>;
  /** Admits a publisher to a meeting; the DB implementation requires an existing owned live share. */
  openSession(principal: Principal, hello: HelloMessage): Promise<PublishSession>;
  /** Rechecks the original principal and the current meeting's publishing permissions. */
  validateSession(session: PublishSession): Promise<void>;
  /** Stores events before resolving; the DB implementation does not yet provide viewer fan-out. */
  handleEvents(session: PublishSession, events: PublisherEvent[], isStopped?: () => boolean): Promise<void>;
  validateViewerGrant?(grantToken: string, meetingId: string): Promise<boolean>;
  getViewerSnapshot?(meetingId: string): Promise<unknown>;
  getViewerReplay?(meetingId: string, afterSeq: number): Promise<Array<{ seq: number; event: unknown }>>;
  getViewerLifecycle?(
    meetingId: string,
    afterRevision: number,
  ): Promise<Array<{ revision: number; action: 'paused' | 'resumed'; at: number }>>;
}

export interface ServerOptions {
  deps: RealtimeDeps;
  logger?: FastifyServerOptions['logger'];
  /** Close connections that send no `hello` within this time. */
  helloTimeoutMs?: number;
  maxMessageBytes?: number;
  validationIntervalMs?: number;
  /** Fail closed if a database-backed operation has not completed within this time. */
  validationTimeoutMs?: number;
}

/** Explicit deny-all dependency set for tests or callers that must not admit publishers. */
export const denyAllDeps: RealtimeDeps = {
  authenticate: async () => null,
  openSession: async () => {
    throw new Error('not implemented');
  },
  validateSession: async () => {
    throw new PublishDeniedError();
  },
  handleEvents: async () => undefined,
};

export async function buildServer({
  deps,
  logger = true,
  helloTimeoutMs = 10_000,
  maxMessageBytes = 64 * 1024,
  validationIntervalMs = 5_000,
  validationTimeoutMs = 5_000,
}: ServerOptions) {
  const app = Fastify({ logger, trustProxy: true });
  await app.register(websocket, { options: { maxPayload: maxMessageBytes } });
  const viewerSubscribers = new Map<string, Set<{ send: (event: string, data: unknown, id?: string) => void }>>();
  const fanoutViewer = (meetingId: string, event: unknown, id?: string) => {
    for (const subscriber of viewerSubscribers.get(meetingId) ?? []) {
      subscriber.send('message', event, id);
    }
  };

  app.get('/health', async () => ({ status: 'ok', service: 'realtime', protocol: PROTOCOL_VERSION }));

  app.get('/v1/publish', { websocket: true }, (socket, req) => {
    let stopped = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    const send = (msg: ServerToPublisher) => {
      if (!stopped && socket.readyState === socket.OPEN) socket.send(JSON.stringify(msg));
    };
    const fail = (code: Extract<ServerToPublisher, { type: 'error' }>['code'], message: string, fatal = true) => {
      if (stopped) return;
      send({ type: 'error', code, message, fatal });
      if (fatal) {
        stopped = true;
        if (timer) clearInterval(timer);
        socket.close(code === 'unauthorized' ? 4401 : code === 'upgrade_required' ? 4426 : 4400, code);
      }
    };
    const failOperation = (error: unknown) => {
      if (error instanceof PublishDeniedError || (error instanceof Error && error.name === 'EntitlementError')) {
        fail('forbidden', 'publishing not authorized');
      } else {
        req.log.error({ code: 'PUBLISH_VALIDATION_FAILED' }, 'publisher operation failed');
        fail('internal', 'publisher operation failed');
      }
    };
    const finishMeeting = () => {
      stopped = true;
      if (timer) clearInterval(timer);
      socket.close(1000, 'meeting ended');
    };
    const withTimeout = async <T>(operation: Promise<T>): Promise<T> => {
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          operation,
          new Promise<never>((_resolve, reject) => {
            timeout = setTimeout(() => reject(new Error('publisher operation timed out')), validationTimeoutMs);
          }),
        ]);
      } finally {
        if (timeout) clearTimeout(timeout);
      }
    };

    let session: PublishSession | null = null;
    let handshaking = false;
    // Serialises event handling so acks stay in order.
    let queue: Promise<void> = Promise.resolve();
    const helloTimer = setTimeout(() => fail('unauthorized', 'hello timeout'), helloTimeoutMs);

    socket.on('close', () => {
      stopped = true;
      clearTimeout(helloTimer);
      if (timer) clearInterval(timer);
    });

    socket.on('message', (data: Buffer, isBinary: boolean) => {
      if (stopped) return;
      if (isBinary) return fail('invalid_message', 'binary frames are not supported');
      const parsed = parsePublisherMessage(data.toString('utf8'));
      if (!parsed.ok) return fail('invalid_message', 'invalid message', false);
      const msg = parsed.message;

      if (msg.type === 'ping') return send({ type: 'pong', at: msg.at });

      if (msg.type === 'hello') {
        if (session || handshaking) return fail('invalid_message', 'duplicate hello', false);
        // Reserve the handshake while asynchronous authentication and meeting admission are in flight.
        handshaking = true;
        clearTimeout(helloTimer);
        if (!isProtocolSupported(msg.protocol)) {
          return fail('upgrade_required', `Protocol ${msg.protocol} is not supported; please update the extension.`);
        }
        void (async () => {
          try {
            // A valid credential identifies the actor; meeting ownership and entitlements are checked separately.
            const principal = await withTimeout(deps.authenticate(msg.token));
            if (stopped) return;
            if (!principal) return fail('unauthorized', 'invalid or expired token');
            const opened = await withTimeout(deps.openSession(principal, msg));
            if (stopped) return;
            session = opened;
            send({
              type: 'welcome',
              meetingId: session.meetingId,
              ackedSeq: session.ackedSeq,
              serverProtocol: PROTOCOL_VERSION,
            });
            // Coalesce missed ticks without overlapping checks or delaying a follow-up until another tick.
            let checking = false;
            let pending = false;
            const check = () => {
              if (stopped) return;
              if (checking) {
                pending = true;
                return;
              }
              checking = true;
              void withTimeout(deps.validateSession(opened))
                .catch(failOperation)
                .finally(() => {
                  checking = false;
                  if (pending && !stopped) {
                    pending = false;
                    check();
                  }
                });
            };
            timer = setInterval(check, validationIntervalMs);
          } catch (error) {
            failOperation(error);
          } finally {
            handshaking = false;
          }
        })();
        return;
      }

      if (!session) return fail('unauthorized', 'send hello first');
      const current = session;
      queue = queue
        .then(async () => {
          if (stopped) return;
          // Even interim and replayed events must pass current authorization.
          await withTimeout(deps.validateSession(current));
          if (stopped) return;
          await withTimeout(deps.handleEvents(current, [msg], () => stopped));
          if (!stopped && msg.type !== 'segment.interim') {
            let viewerEvent: unknown = null;
            if (msg.type === 'segment.final') viewerEvent = { type: 'segment', segment: msg.segment };
            if (msg.type === 'segment.translation')
              viewerEvent = { type: 'translation', id: msg.id, lang: msg.lang, text: msg.text };
            if (msg.type === 'summary.live') viewerEvent = { type: 'summary', text: msg.text, lang: msg.lang };
            if (msg.type === 'meeting.meta') viewerEvent = { type: 'status', status: 'live' };
            if (msg.type === 'meeting.end') viewerEvent = { type: 'status', status: 'ended' };
            if (viewerEvent) fanoutViewer(current.meetingId, viewerEvent, String(msg.seq));
          }
          if (stopped || msg.type === 'segment.interim') return;
          current.ackedSeq = Math.max(current.ackedSeq, msg.seq);
          // Acknowledge only after storage succeeds, allowing retry after a lost response.
          send({ type: 'ack', seq: msg.seq });
          if (msg.type === 'meeting.end') finishMeeting();
        })
        .catch(failOperation);
    });
  });

  app.options('/v1/viewer/:meetingId/stream', async (_req, reply) => {
    return reply
      .header('Access-Control-Allow-Origin', '*')
      .header('Access-Control-Allow-Headers', 'Authorization, Accept, Last-Event-ID')
      .header('Access-Control-Allow-Methods', 'GET, OPTIONS')
      .send();
  });

  app.get('/v1/viewer/:meetingId/stream', async (req, reply) => {
    const meetingId = (req.params as { meetingId?: string }).meetingId;
    const authorization = req.headers.authorization;
    const grant =
      typeof authorization === 'string' && authorization.toLowerCase().startsWith('bearer ')
        ? authorization.slice(7).trim()
        : undefined;
    if (
      !meetingId ||
      !grant ||
      !/^[A-Za-z0-9_-]{32,128}$/.test(grant) ||
      !deps.validateViewerGrant ||
      !(await deps.validateViewerGrant(grant, meetingId))
    ) {
      return reply.code(403).send({ error: 'invalid_grant' });
    }

    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      'Access-Control-Allow-Origin': '*',
    });

    const subscriber = {
      send: (event: string, data: unknown, id?: string) => {
        if (reply.raw.destroyed) return;
        if (id) reply.raw.write(`id: ${id}\n`);
        reply.raw.write(`event: ${event}\n`);
        reply.raw.write(`data: ${JSON.stringify(data)}\n\n`);
      },
    };
    const subscribers = viewerSubscribers.get(meetingId) ?? new Set();
    subscribers.add(subscriber);
    viewerSubscribers.set(meetingId, subscribers);

    let closed = false;
    const timerHolder: { current?: ReturnType<typeof setInterval> } = {};
    const close = () => {
      if (closed) return;
      closed = true;
      if (timerHolder.current) clearInterval(timerHolder.current);
      subscribers.delete(subscriber);
      if (!reply.raw.destroyed) reply.raw.end();
    };
    req.raw.on('close', close);

    try {
      if (deps.getViewerSnapshot) {
        const snapshot = await deps.getViewerSnapshot(meetingId);
        subscriber.send(
          'snapshot',
          snapshot && typeof snapshot === 'object'
            ? { type: 'snapshot', ...(snapshot as Record<string, unknown>) }
            : { type: 'snapshot', meeting: null, segments: [], translations: [] },
        );
      }
      const lastEventId = req.headers['last-event-id'];
      const afterSeq = typeof lastEventId === 'string' && /^\d+$/.test(lastEventId) ? Number(lastEventId) : 0;
      if (deps.getViewerReplay) {
        const replay = await deps.getViewerReplay(meetingId, afterSeq);
        for (const item of replay) subscriber.send('message', item.event, String(item.seq));
      }
    } catch {
      reply.raw.write('event: error\ndata: {"error":"viewer_sync_failed"}\n\n');
      close();
      return reply;
    }

    let revision = 0;
    timerHolder.current = setInterval(() => {
      void (async () => {
        if (closed) return;
        try {
          if (!(await deps.validateViewerGrant?.(grant, meetingId))) {
            subscriber.send('status', { type: 'status', status: 'ended' });
            close();
            return;
          }
          if (deps.getViewerLifecycle) {
            const lifecycle = await deps.getViewerLifecycle(meetingId, revision);
            for (const item of lifecycle) {
              subscriber.send(
                'share.lifecycle',
                { type: 'share.lifecycle', action: item.action, revision: item.revision, at: item.at },
                `lifecycle:${item.revision}`,
              );
              revision = Math.max(revision, item.revision);
            }
          }
        } catch {
          subscriber.send('error', { error: 'viewer_sync_failed' });
          close();
        }
      })();
    }, validationIntervalMs);

    return reply;
  });

  return app;
}
