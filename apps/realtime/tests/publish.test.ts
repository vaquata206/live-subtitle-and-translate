import type { AddressInfo } from 'node:net';
import { Writable } from 'node:stream';
import type { FastifyServerOptions } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { PROTOCOL_VERSION, type PublisherEvent } from '@lst/protocol';
import { buildServer, denyAllDeps, PublishDeniedError, type RealtimeDeps } from '../src/server';

const MEETING = '3f1c2b7e-8a4d-4c1e-9f2a-6b5d4e3c2a10';
let close: (() => Promise<void>) | undefined;

afterEach(async () => {
  await close?.();
  close = undefined;
});

async function start(
  deps: RealtimeDeps,
  validationIntervalMs = 5_000,
  logger: FastifyServerOptions['logger'] = false,
  validationTimeoutMs = 5_000,
) {
  const app = await buildServer({ deps, logger, helloTimeoutMs: 300, validationIntervalMs, validationTimeoutMs });
  await app.listen({ port: 0, host: '127.0.0.1' });
  close = () => app.close();
  const { port } = app.server.address() as AddressInfo;
  return `ws://127.0.0.1:${port}/v1/publish`;
}

function connect(url: string) {
  const ws = new WebSocket(url);
  const inbox: Array<Record<string, unknown>> = [];
  const waiters: Array<() => void> = [];
  ws.on('message', (d) => {
    inbox.push(JSON.parse(d.toString()));
    waiters.splice(0).forEach((w) => w());
  });
  const next = async (pred: (m: Record<string, unknown>) => boolean = () => true) => {
    for (;;) {
      const i = inbox.findIndex(pred);
      if (i >= 0) return inbox.splice(i, 1)[0];
      await new Promise<void>((r) => waiters.push(r));
    }
  };
  const closed = new Promise<number>((r) => ws.on('close', (code) => r(code)));
  const open = new Promise<void>((r) => ws.on('open', () => r()));
  return { ws, next, closed, open, send: (m: unknown) => ws.send(JSON.stringify(m)) };
}

const hello = (extra: Record<string, unknown> = {}) => ({
  type: 'hello',
  protocol: PROTOCOL_VERSION,
  clientVersion: '0.2.0',
  token: 'good',
  ...extra,
});

function fakeDeps() {
  const stored: PublisherEvent[] = [];
  const deps: RealtimeDeps = {
    authenticate: async (t) => (t === 'good' ? { userId: 'u1' } : null),
    openSession: async () => ({ meetingId: MEETING, ackedSeq: 2 }),
    validateSession: async () => undefined,
    handleEvents: async (session, events) => {
      stored.push(...events.filter((event) => event.type === 'segment.interim' || event.seq > session.ackedSeq));
    },
  };
  return { deps, stored };
}

const final = (seq: number) => ({
  type: 'segment.final',
  seq,
  segment: { id: `s${seq}`, speaker: 0, text: `line ${seq}`, start: seq, end: seq + 1 },
});

describe('realtime publish endpoint', () => {
  it('answers health checks', async () => {
    const app = await buildServer({ deps: denyAllDeps, logger: false });
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.json()).toMatchObject({ status: 'ok', protocol: PROTOCOL_VERSION });
    await app.close();
  });

  it('rejects viewer streams without a valid bearer grant', async () => {
    const app = await buildServer({ deps: denyAllDeps, logger: false });
    const res = await app.inject({
      method: 'GET',
      url: `/v1/viewer/${MEETING}/stream`,
      headers: { authorization: `Bearer ${'a'.repeat(64)}` },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'invalid_grant' });
    await app.close();
  });

  it('handshakes, acks in order and skips already-acked events', async () => {
    const { deps, stored } = fakeDeps();
    const c = connect(await start(deps));
    await c.open;
    c.send(hello());
    expect(await c.next()).toMatchObject({ type: 'welcome', meetingId: MEETING, ackedSeq: 2 });
    c.send(final(2)); // duplicate of already stored data
    c.send(final(3));
    c.send(final(4));
    expect(await c.next()).toEqual({ type: 'ack', seq: 2 });
    expect(await c.next()).toEqual({ type: 'ack', seq: 3 });
    expect(await c.next()).toEqual({ type: 'ack', seq: 4 });
    expect(stored.map((e) => ('seq' in e ? e.seq : -1))).toEqual([3, 4]);
    c.send({ type: 'ping', at: 5 });
    expect(await c.next()).toEqual({ type: 'pong', at: 5 });
    c.ws.close();
  });

  it('does not acknowledge an unverifiable replay even if its sequence was previously acknowledged', async () => {
    const { deps } = fakeDeps();
    deps.handleEvents = async () => {
      throw new PublishDeniedError();
    };
    const c = connect(await start(deps));
    await c.open;
    c.send(hello());
    await c.next();
    c.send(final(2));
    expect(await c.next()).toMatchObject({ type: 'error', code: 'forbidden', fatal: true });
    expect(await c.closed).toBe(4400);
  });

  it('rejects bad tokens, old protocols and events before hello', async () => {
    const { deps } = fakeDeps();
    const url = await start(deps);

    const a = connect(url);
    await a.open;
    a.send(hello({ token: 'bad' }));
    expect(await a.next()).toMatchObject({ type: 'error', code: 'unauthorized', fatal: true });
    expect(await a.closed).toBe(4401);

    const b = connect(url);
    await b.open;
    b.send(hello({ protocol: PROTOCOL_VERSION + 1 }));
    expect(await b.next()).toMatchObject({ type: 'error', code: 'upgrade_required' });
    expect(await b.closed).toBe(4426);

    const c = connect(url);
    await c.open;
    c.send(final(1));
    expect(await c.next()).toMatchObject({ type: 'error', code: 'unauthorized' });
  });

  it('continues accepting the minimum supported protocol version', async () => {
    const { deps } = fakeDeps();
    const c = connect(await start(deps));
    await c.open;
    c.send(hello({ protocol: 1 }));
    expect(await c.next()).toMatchObject({ type: 'welcome', serverProtocol: PROTOCOL_VERSION });
    c.ws.close();
  });

  it('reports invalid messages without closing, and times out silent clients', async () => {
    const { deps } = fakeDeps();
    const url = await start(deps);
    const a = connect(url);
    await a.open;
    a.send(hello());
    await a.next((m) => m.type === 'welcome');
    a.send({ type: 'segment.final', seq: 9, segment: { id: 'x' } });
    expect(await a.next()).toMatchObject({ type: 'error', code: 'invalid_message', fatal: false });
    a.ws.close();

    const b = connect(url);
    await b.open;
    expect(await b.closed).toBe(4401);
  });

  it('maps entitlement errors to forbidden', async () => {
    const { deps } = fakeDeps();
    deps.openSession = async () => {
      const e = new Error('Gói hiện tại chưa có tính năng publish.live');
      e.name = 'EntitlementError';
      throw e;
    };
    const c = connect(await start(deps));
    await c.open;
    c.send(hello());
    expect(await c.next()).toMatchObject({ type: 'error', code: 'forbidden' });
  });

  it.each([1, 2])('accepts and acknowledges events on protocol %i', async (protocol) => {
    const { deps, stored } = fakeDeps();
    const c = connect(await start(deps));
    await c.open;
    c.send(hello({ protocol }));
    await c.next();
    c.send(final(3));
    expect(await c.next()).toEqual({ type: 'ack', seq: 3 });
    expect(stored).toHaveLength(1);
    c.ws.close();
  });

  it.each([
    ['duplicate', final(2)],
    ['interim', { type: 'segment.interim', speaker: 0, text: 'synthetic' }],
    ['new event', final(3)],
  ])('revalidates %s and closes without storing or acknowledging after revocation', async (_label, event) => {
    const { deps, stored } = fakeDeps();
    deps.validateSession = async () => {
      throw new PublishDeniedError();
    };
    const c = connect(await start(deps));
    await c.open;
    c.send(hello());
    await c.next();
    c.send(event);
    expect(await c.next()).toMatchObject({ type: 'error', code: 'forbidden', fatal: true });
    expect(await c.closed).toBe(4400);
    expect(stored).toEqual([]);
  });

  it('closes on an idle revocation within one tick and does not overlap slow checks', async () => {
    const { deps } = fakeDeps();
    let rejectCheck: ((error: Error) => void) | undefined;
    const validate = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectCheck = reject;
        }),
    );
    deps.validateSession = validate;
    const c = connect(await start(deps, 20));
    await c.open;
    c.send(hello());
    await c.next();
    await vi.waitFor(() => expect(validate).toHaveBeenCalledTimes(1), { interval: 5, timeout: 1000 });
    await new Promise((resolve) => setTimeout(resolve, 70));
    expect(validate).toHaveBeenCalledTimes(1);
    rejectCheck?.(new PublishDeniedError());
    expect(await c.next()).toMatchObject({ code: 'forbidden', fatal: true });
    expect(await c.closed).toBe(4400);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(validate).toHaveBeenCalledTimes(1);
  });

  it('immediately rechecks after a slow idle check missed a tick', async () => {
    const { deps } = fakeDeps();
    let finishFirst: (() => void) | undefined;
    const validate = vi.fn(async () => {
      if (validate.mock.calls.length === 1) {
        await new Promise<void>((resolve) => {
          finishFirst = resolve;
        });
      } else {
        throw new PublishDeniedError();
      }
    });
    deps.validateSession = validate;
    const c = connect(await start(deps, 50));
    await c.open;
    c.send(hello());
    await c.next();
    await vi.waitFor(() => expect(finishFirst).toBeDefined(), { interval: 5, timeout: 1000 });
    await new Promise((resolve) => setTimeout(resolve, 70));
    expect(validate).toHaveBeenCalledTimes(1);
    finishFirst?.();
    expect(await c.next()).toMatchObject({ code: 'forbidden' });
    expect(await c.closed).toBe(4400);
    expect(validate).toHaveBeenCalledTimes(2);
  });

  it('does not expose database parameters or publisher content in errors or logs', async () => {
    const { deps } = fakeDeps();
    deps.authenticate = async () => {
      throw new Error('private-db-parameter');
    };
    let logs = '';
    const stream = new Writable({
      write(chunk, _encoding, callback) {
        logs += chunk.toString();
        callback();
      },
    });
    const c = connect(await start(deps, 5_000, { level: 'info', stream }));
    await c.open;
    c.send(hello({ token: 'private-test-token' }));
    const error = await c.next();
    expect(await c.closed).toBe(4400);
    expect(error).toMatchObject({ code: 'internal', fatal: true });
    expect(JSON.stringify(error) + logs).not.toContain('private-db-parameter');
    expect(JSON.stringify(error) + logs).not.toContain('private-test-token');
  });

  it('fails closed when idle validation exceeds its timeout', async () => {
    const { deps } = fakeDeps();
    let release: (() => void) | undefined;
    deps.validateSession = () =>
      new Promise<void>((resolve) => {
        release = resolve;
      });
    const c = connect(await start(deps, 20, false, 40));
    await c.open;
    c.send(hello());
    await c.next();
    expect(await c.next()).toMatchObject({ type: 'error', code: 'internal', fatal: true });
    expect(await c.closed).toBe(4400);
    release?.();
  });

  it('fails closed on an idle database error without exposing its details', async () => {
    const { deps } = fakeDeps();
    deps.validateSession = async () => {
      throw new Error('private database parameters');
    };
    const c = connect(await start(deps, 20));
    await c.open;
    c.send(hello());
    await c.next();
    expect(await c.next()).toEqual({
      type: 'error',
      code: 'internal',
      message: 'publisher operation failed',
      fatal: true,
    });
    expect(await c.closed).toBe(4400);
  });

  it('times out a stalled event validation without storing or acknowledging', async () => {
    const { deps, stored } = fakeDeps();
    let release: (() => void) | undefined;
    deps.validateSession = () =>
      new Promise<void>((resolve) => {
        release = resolve;
      });
    const c = connect(await start(deps, 5_000, false, 40));
    await c.open;
    c.send(hello());
    await c.next();
    c.send(final(3));
    expect(await c.next()).toMatchObject({ type: 'error', code: 'internal', fatal: true });
    expect(await c.closed).toBe(4400);
    release?.();
    expect(stored).toEqual([]);
  });

  it('times out a stalled event operation and cancels its eventual write', async () => {
    const { deps, stored } = fakeDeps();
    let release: (() => void) | undefined;
    let finished: (() => void) | undefined;
    const workFinished = new Promise<void>((resolve) => {
      finished = resolve;
    });
    deps.handleEvents = async (_session, events, isStopped) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      if (!isStopped?.()) stored.push(...events);
      finished?.();
    };
    const c = connect(await start(deps, 5_000, false, 40));
    await c.open;
    c.send(hello());
    await c.next();
    c.send(final(3));
    c.send(final(4));
    expect(await c.next()).toMatchObject({ type: 'error', code: 'internal', fatal: true });
    expect(await c.closed).toBe(4400);
    release?.();
    await workFinished;
    expect(stored).toEqual([]);
  });

  it('fails closed on database errors and ignores queued events after a fatal denial', async () => {
    const { deps, stored } = fakeDeps();
    let release: (() => void) | undefined;
    const validate = vi.fn(async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      throw new Error('sensitive database parameters');
    });
    deps.validateSession = validate;
    const c = connect(await start(deps));
    await c.open;
    c.send(hello());
    await c.next();
    c.send(final(3));
    c.send(final(4));
    await vi.waitFor(() => expect(release).toBeDefined());
    release?.();
    const error = await c.next();
    expect(error).toEqual({ type: 'error', code: 'internal', message: 'publisher operation failed', fatal: true });
    expect(await c.closed).toBe(4400);
    expect(validate).toHaveBeenCalledTimes(1);
    expect(stored).toEqual([]);
  });

  it('cancels in-flight storage and queued work after a concurrent idle denial', async () => {
    const { deps, stored } = fakeDeps();
    let release: (() => void) | undefined;
    let finished: (() => void) | undefined;
    const workFinished = new Promise<void>((resolve) => {
      finished = resolve;
    });
    const validate = vi.fn(async () => {
      if (validate.mock.calls.length > 1) throw new PublishDeniedError();
    });
    deps.validateSession = validate;
    deps.handleEvents = async (_session, events, isStopped) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      if (!isStopped?.()) stored.push(...events);
      finished?.();
    };
    const c = connect(await start(deps, 200));
    await c.open;
    c.send(hello());
    await c.next();
    c.send(final(3));
    c.send(final(4));
    await vi.waitFor(() => expect(release).toBeDefined(), { interval: 5, timeout: 1000 });
    expect(await c.next()).toMatchObject({ code: 'forbidden' });
    expect(await c.closed).toBe(4400);
    release?.();
    await workFinished;
    expect(stored).toEqual([]);
    expect(validate).toHaveBeenCalledTimes(2);
  });

  it('acknowledges meeting end after storage, closes, and discards subsequent queued events', async () => {
    const { deps, stored } = fakeDeps();
    let commit: (() => void) | undefined;
    deps.handleEvents = async (_session, events) => {
      await new Promise<void>((resolve) => {
        commit = resolve;
      });
      stored.push(...events);
    };
    const c = connect(await start(deps));
    await c.open;
    c.send(hello());
    await c.next();
    c.send({ type: 'meeting.end', seq: 3, endedAt: Date.now() });
    c.send(final(4));
    await vi.waitFor(() => expect(commit).toBeDefined());
    expect(stored).toEqual([]);
    commit?.();
    expect(await c.next()).toEqual({ type: 'ack', seq: 3 });
    expect(await c.closed).toBe(1000);
    expect(stored.map((event) => event.type)).toEqual(['meeting.end']);
  });
});
