import websocket from '@fastify/websocket';
import Fastify, { type FastifyServerOptions } from 'fastify';
import {
  isProtocolSupported,
  parsePublisherMessage,
  PROTOCOL_VERSION,
  ViewerStreamQuery,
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
  /** Protocol 3 authorizes once at connection; meeting/share state is still checked per event. */
  authorizationMode?: 'connection' | 'continuous';
  principal?: Principal;
}

export class PublishDeniedError extends Error {}

export interface ViewerSnapshot {
  watermark: number;
  [key: string]: unknown;
}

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
  /** Authorizes only the terminal status for an already-connected viewer, never meeting content. */
  validateViewerEnd?(grantToken: string, meetingId: string): Promise<boolean>;
  getViewerSnapshot?(meetingId: string): Promise<ViewerSnapshot | null>;
  getViewerReplay?(meetingId: string, afterSeq: number): Promise<Array<{ seq: number; event: unknown }>>;
  /**
   * Checks whether a meeting has reached its database-backed terminal state.
   * Inputs: `meetingId` identifies the meeting to inspect.
   * Output: `true` when the meeting is ended; otherwise `false`.
   * Errors: Propagates database lookup failures so the caller can fail closed.
   * Side effects: None.
   * Constraints: Does not authorize a viewer or expose meeting content.
   */
  isViewerMeetingEnded?(meetingId: string): Promise<boolean>;
  getViewerLifecycle?(
    meetingId: string,
    afterRevision: number,
  ): Promise<Array<{ revision: number; action: 'paused' | 'resumed'; at: number; afterSeq?: number }>>;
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

/**
 * Builds the WebSocket publisher and SSE viewer server with injected persistence and authorization.
 * Inputs: `deps` provides authentication, persistence and viewer authorization; `logger` configures Fastify logging;
 * `helloTimeoutMs` bounds publisher handshakes; `maxMessageBytes` limits WebSocket frame size;
 * `validationIntervalMs` controls idle checks; `validationTimeoutMs` bounds database-backed checks.
 * Output: A configured Fastify instance that the caller can listen on or close.
 * Errors: Rejects when Fastify or its WebSocket plugin cannot be initialized.
 * Side effects: Registers HTTP/WebSocket routes and maintains in-memory viewer subscriber queues.
 * Constraints: Uses one process-local subscriber registry and closes slow or unsynchronized streams.
 */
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
  type ViewerSubscriber = {
    enqueue: (
      data: unknown,
      id?: string,
      publisher?: PublishSession,
      isCurrent?: () => boolean,
      preview?: boolean,
      legacyOnly?: boolean,
    ) => void;
    updateCount: (count: number) => void;
  };
  const viewerSubscribers = new Map<string, Set<ViewerSubscriber>>();
  const withViewerTimeout = async <T>(operation: Promise<T>): Promise<T> => {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        operation,
        new Promise<never>((_resolve, reject) => {
          timeout = setTimeout(() => reject(new Error('viewer operation timed out')), validationTimeoutMs);
        }),
      ]);
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  };
  const fanoutViewer = (
    meetingId: string,
    event: unknown,
    id?: string,
    publisher?: PublishSession,
    isCurrent?: () => boolean,
    preview?: boolean,
    legacyOnly?: boolean,
  ) => {
    for (const subscriber of viewerSubscribers.get(meetingId) ?? []) {
      subscriber.enqueue(event, id, publisher, isCurrent, preview, legacyOnly);
    }
  };
  const updateViewerCounts = (meetingId: string) => {
    const subscribers = viewerSubscribers.get(meetingId);
    if (!subscribers) return;
    for (const subscriber of subscribers) subscriber.updateCount(subscribers.size);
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
    let ending = false;
    // Admission and persistence have separate ordered queues so committed writes do not block live delivery.
    let admission: Promise<void> = Promise.resolve();
    let writes: Promise<void> = Promise.resolve();
    let receivedSeq = 0;
    let pendingWrites = 0;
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
            receivedSeq = opened.ackedSeq;
            send({
              type: 'welcome',
              meetingId: session.meetingId,
              ackedSeq: session.ackedSeq,
              ...(session.shareRevision === undefined ? {} : { shareRevision: session.shareRevision }),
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
      if (ending) return;
      // Installed older extensions may still send this retired, unsequenced frame.
      if (msg.type === 'segment.interim') return;
      if (msg.type === 'meeting.end') ending = true;
      const replay = msg.seq <= current.ackedSeq;
      if (!replay && msg.seq !== receivedSeq + 1) return fail('invalid_message', 'event sequence gap');
      if (!replay) receivedSeq = msg.seq;
      if (++pendingWrites > 64) return fail('rate_limited', 'too many pending events');
      admission = admission
        .then(async () => {
          if (stopped) return;
          await withTimeout(deps.validateSession(current));
          if (stopped) return;
          let viewerEvent: unknown;
          if (!replay && msg.type !== 'meeting.end') {
            if (msg.type === 'segment.final') viewerEvent = { type: 'segment', seq: msg.seq, segment: msg.segment };
            if (msg.type === 'segment.translation')
              viewerEvent = { type: 'translation', id: msg.id, lang: msg.lang, text: msg.text };
            if (msg.type === 'speaker.rename') viewerEvent = { type: 'speakers', names: { [msg.speaker]: msg.name } };
            if (msg.type === 'summary.live') viewerEvent = { type: 'summary', text: msg.text, lang: msg.lang };
            if (viewerEvent)
              fanoutViewer(current.meetingId, viewerEvent, String(msg.seq), current, () => !stopped, true);
          }
          writes = writes
            .then(async () => {
              if (stopped) return;
              await withTimeout(deps.handleEvents(current, [msg], () => stopped));
              if (stopped) return;
              if (viewerEvent)
                fanoutViewer(current.meetingId, viewerEvent, String(msg.seq), undefined, undefined, false, true);
              if (!replay && msg.type === 'meeting.meta')
                fanoutViewer(current.meetingId, { type: 'status', status: 'live' }, String(msg.seq));
              if (!replay && msg.type === 'meeting.end')
                fanoutViewer(current.meetingId, { type: 'status', status: 'ended' }, String(msg.seq));
              current.ackedSeq = Math.max(current.ackedSeq, msg.seq);
              send({ type: 'ack', seq: msg.seq });
              if (msg.type === 'meeting.end') finishMeeting();
            })
            .catch(failOperation)
            .finally(() => {
              pendingWrites--;
            });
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

  /**
   * Synchronizes an authorized viewer with a fresh snapshot, committed replay and queued live events.
   * Inputs: `req` supplies the meeting id, optional protocol version, reconnect cursor and bearer grant;
   * `reply` provides the HTTP/SSE response socket.
   * Output: An SSE response, an authorization/availability error, or a terminal status for an ended meeting.
   * Errors: Database synchronization failures are reported with a safe error event and close the stream.
   * Side effects: Registers a process-local subscriber and writes events to the response socket.
   * Constraints: Subscriber registration precedes snapshot reads; previews never receive durable SSE IDs.
   */
  app.get('/v1/viewer/:meetingId/stream', async (req, reply) => {
    const meetingId = (req.params as { meetingId?: string }).meetingId;
    const query = ViewerStreamQuery.safeParse(req.query);
    if (!query.success) return reply.code(400).send({ error: 'invalid_query' });
    const fastDelivery = (query.data.protocol ?? 1) >= 3;
    const authorization = req.headers.authorization;
    const grant =
      typeof authorization === 'string' && authorization.toLowerCase().startsWith('bearer ')
        ? authorization.slice(7).trim()
        : undefined;
    if (!meetingId || !grant || !/^[A-Za-z0-9_-]{32,128}$/.test(grant) || !deps.validateViewerGrant) {
      return reply.code(403).send({ error: 'invalid_grant' });
    }
    try {
      if (!(await withViewerTimeout(deps.validateViewerGrant(grant, meetingId)))) {
        if (deps.validateViewerEnd && (await withViewerTimeout(deps.validateViewerEnd(grant, meetingId)))) {
          return reply
            .header('Content-Type', 'text/event-stream')
            .header('Cache-Control', 'no-store')
            .header('Access-Control-Allow-Origin', '*')
            .send('event: message\ndata: {"type":"status","status":"ended"}\n\n');
        }
        return reply.code(403).send({ error: 'invalid_grant' });
      }
    } catch {
      req.log.error({ code: 'VIEWER_VALIDATION_FAILED' }, 'viewer authorization failed');
      return reply.code(503).send({ error: 'viewer_unavailable' });
    }

    const viewerAllowed = () =>
      fastDelivery ? Promise.resolve(true) : withViewerTimeout(deps.validateViewerGrant!(grant, meetingId));
    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      'Access-Control-Allow-Origin': '*',
    });

    let closed = false;
    let pending = 0;
    let queue = Promise.resolve();
    const lastEventId = req.headers['last-event-id'];
    const requestedAfterSeq =
      typeof lastEventId === 'string' && /^\d+$/.test(lastEventId) && Number.isSafeInteger(Number(lastEventId))
        ? Number(lastEventId)
        : 0;
    let replayedThrough = requestedAfterSeq;
    let pendingCount: number | undefined;
    let checkingCount = false;
    let finishSync!: () => void;
    const synced = new Promise<void>((resolve) => {
      finishSync = resolve;
    });
    const timerHolder: { current?: ReturnType<typeof setInterval> } = {};
    const subscribers = viewerSubscribers.get(meetingId) ?? new Set<ViewerSubscriber>();
    const close = () => {
      if (closed) return;
      closed = true;
      if (timerHolder.current) clearInterval(timerHolder.current);
      subscribers.delete(subscriber);
      if (subscribers.size === 0) viewerSubscribers.delete(meetingId);
      else updateViewerCounts(meetingId);
      if (!reply.raw.destroyed) reply.raw.end();
    };
    const send = (event: string, data: unknown, id?: string) => {
      if (closed || reply.raw.destroyed) return;
      if (id) reply.raw.write(`id: ${id}\n`);
      reply.raw.write(`event: ${event}\n`);
      reply.raw.write(`data: ${JSON.stringify(data)}\n\n`);
      if (reply.raw.writableLength > 256 * 1024) close();
    };
    const endOrClose = async () => {
      if (!closed && deps.validateViewerEnd && (await withViewerTimeout(deps.validateViewerEnd(grant, meetingId)))) {
        send('message', { type: 'status', status: 'ended' });
      }
      close();
    };
    const processCount = () => {
      if (checkingCount) return;
      checkingCount = true;
      void (async () => {
        await synced;
        while (pendingCount !== undefined && !closed) {
          const count = pendingCount;
          pendingCount = undefined;
          if (!(await viewerAllowed())) {
            await endOrClose();
            return;
          }
          send('message', { type: 'viewers', count });
        }
      })()
        .catch(() => {
          req.log.error({ code: 'VIEWER_FANOUT_FAILED' }, 'viewer event delivery failed');
          close();
        })
        .finally(() => {
          checkingCount = false;
          if (pendingCount !== undefined && !closed) processCount();
        });
    };
    const subscriber: ViewerSubscriber = {
      updateCount(count) {
        pendingCount = count;
        processCount();
      },
      enqueue(data, id, publisher, isCurrent, preview, legacyOnly) {
        if (closed) return;
        if ((preview && !fastDelivery) || (legacyOnly && fastDelivery)) return;
        if (++pending > 64) {
          close();
          return;
        }
        queue = queue
          .then(async () => {
            await synced;
            if (id && /^\d+$/.test(id) && Number(id) <= replayedThrough) return;
            if (closed || !(await viewerAllowed())) {
              await endOrClose();
              return;
            }
            if (publisher) {
              if (isCurrent && !isCurrent()) return;
              // Avoid repeating the admission check for every protocol 3 viewer.
              if (publisher.authorizationMode !== 'connection') {
                try {
                  await withViewerTimeout(deps.validateSession(publisher));
                } catch (error) {
                  if (
                    error instanceof PublishDeniedError ||
                    (error instanceof Error && error.name === 'EntitlementError')
                  )
                    return;
                  throw error;
                }
              }
              if (closed || !(await viewerAllowed())) {
                await endOrClose();
                return;
              }
              if (isCurrent && !isCurrent()) return;
            }
            send('message', data, preview ? undefined : id);
            if (
              data &&
              typeof data === 'object' &&
              'type' in data &&
              data.type === 'status' &&
              'status' in data &&
              data.status === 'ended'
            )
              close();
          })
          .catch(() => {
            req.log.error({ code: 'VIEWER_FANOUT_FAILED' }, 'viewer event delivery failed');
            close();
          })
          .finally(() => {
            pending--;
          });
      },
    };
    subscribers.add(subscriber);
    viewerSubscribers.set(meetingId, subscribers);
    reply.raw.on('close', close);
    updateViewerCounts(meetingId);

    try {
      if (deps.getViewerSnapshot) {
        const snapshot = await withViewerTimeout(deps.getViewerSnapshot(meetingId));
        if (closed || !(await viewerAllowed())) {
          await endOrClose();
          return reply;
        }
        if (snapshot && (!Number.isSafeInteger(snapshot.watermark) || snapshot.watermark < 0)) {
          throw new Error('Invalid viewer snapshot watermark');
        }
        const snapshotData: Record<string, unknown> = snapshot
          ? { ...snapshot }
          : { meeting: null, segments: [], translations: [] };
        if (snapshot) {
          // The snapshot includes every committed content update through this sequence.
          replayedThrough = snapshot.watermark;
        }
        send('snapshot', { ...snapshotData, type: 'snapshot' });
      }
      if (deps.getViewerReplay) {
        const replay = await withViewerTimeout(deps.getViewerReplay(meetingId, replayedThrough));
        if (closed || !(await viewerAllowed())) {
          await endOrClose();
          return reply;
        }
        for (const item of replay) {
          // Snapshot-covered or already-replayed sequences must not be applied a second time.
          if (item.seq <= replayedThrough) continue;
          send('message', item.event, String(item.seq));
          replayedThrough = Math.max(replayedThrough, item.seq);
        }
      }
    } catch {
      req.log.error({ code: 'VIEWER_SYNC_FAILED' }, 'viewer synchronization failed');
      if (!closed) reply.raw.write('event: error\ndata: {"error":"viewer_sync_failed"}\n\n');
      close();
      return reply;
    } finally {
      finishSync();
    }

    if (closed) return reply;
    let revision = 0;
    let checking = false;
    timerHolder.current = setInterval(() => {
      void (async () => {
        if (closed || checking) return;
        checking = true;
        try {
          if (!(await viewerAllowed())) {
            await endOrClose();
            return;
          }
          // Protocol 3+ keeps connection-scoped authorization, but still observes API-driven terminal state.
          if (deps.isViewerMeetingEnded && (await withViewerTimeout(deps.isViewerMeetingEnded(meetingId)))) {
            await endOrClose();
            return;
          }
          if (deps.getViewerLifecycle) {
            const lifecycle = await withViewerTimeout(deps.getViewerLifecycle(meetingId, revision));
            if (closed || !(await viewerAllowed())) {
              await endOrClose();
              return;
            }
            for (const item of lifecycle) {
              send(
                'share.lifecycle',
                {
                  type: 'share.lifecycle',
                  action: item.action,
                  revision: item.revision,
                  at: item.at,
                  ...(item.afterSeq === undefined ? {} : { afterSeq: item.afterSeq }),
                },
                `lifecycle:${item.revision}`,
              );
              revision = Math.max(revision, item.revision);
            }
          }
        } catch {
          req.log.error({ code: 'VIEWER_SYNC_FAILED' }, 'viewer synchronization failed');
          send('error', { error: 'viewer_sync_failed' });
          close();
        } finally {
          checking = false;
        }
      })();
    }, validationIntervalMs);

    return reply;
  });

  return app;
}
