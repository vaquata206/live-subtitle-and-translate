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

async function openViewer(
  publisherUrl: string,
  includeViewerCounts = false,
  token = 'a'.repeat(43),
  protocol?: number,
  lastEventId?: string,
) {
  const controller = new AbortController();
  const url =
    publisherUrl.replace('ws:', 'http:').replace('/v1/publish', `/v1/viewer/${MEETING}/stream`) +
    (protocol === undefined ? '' : `?protocol=${protocol}`);
  const response = await fetch(url, {
    headers: {
      authorization: `Bearer ${token}`,
      ...(lastEventId === undefined ? {} : { 'Last-Event-ID': lastEventId }),
    },
    signal: controller.signal,
  });
  expect(response.status).toBe(200);
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let receivedEventId: string | undefined;
  return {
    abort: () => controller.abort(),
    getLastEventId: () => receivedEventId,
    next: async (): Promise<Record<string, unknown> | null> => {
      for (;;) {
        const index = buffer.indexOf('\n\n');
        if (index >= 0) {
          const block = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          const lines = block.split('\n');
          const data = lines.find((line) => line.startsWith('data:'));
          const id = lines.find((line) => line.startsWith('id:'));
          if (id) receivedEventId = id.slice(3).trim();
          if (data) {
            const event = JSON.parse(data.slice(5)) as Record<string, unknown>;
            if (includeViewerCounts || event.type !== 'viewers') return event;
          }
          continue;
        }
        const chunk = await reader.read();
        if (chunk.done) return null;
        buffer += decoder.decode(chunk.value, { stream: true });
      }
    },
  };
}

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

  it('returns only the terminal status to an authorized viewer reconnecting after the meeting ended', async () => {
    const { deps } = fakeDeps();
    deps.validateViewerGrant = async () => false;
    deps.validateViewerEnd = async () => true;
    deps.getViewerSnapshot = vi.fn(async () => ({ watermark: 0, sensitive: 'not sent' }));
    const viewer = await openViewer(await start(deps));
    try {
      expect(await viewer.next()).toEqual({ type: 'status', status: 'ended' });
      expect(deps.getViewerSnapshot).not.toHaveBeenCalled();
    } finally {
      viewer.abort();
    }
  });

  it('delivers live content before storage completes but acknowledges only after commit', async () => {
    const { deps } = fakeDeps();
    let commit!: () => void;
    let started!: () => void;
    const waiting = new Promise<void>((resolve) => (commit = resolve));
    const storing = new Promise<void>((resolve) => (started = resolve));
    deps.validateViewerGrant = async () => true;
    deps.getViewerSnapshot = async () => ({ watermark: 2, meeting: { id: MEETING }, segments: [], translations: [] });
    deps.handleEvents = async () => {
      started();
      await waiting;
    };
    const url = await start(deps);
    const viewer = await openViewer(url, false, 'a'.repeat(43), 3);
    const legacy = await openViewer(url);
    const publisher = connect(url);
    try {
      await viewer.next();
      await legacy.next();
      await publisher.open;
      publisher.send(hello());
      await publisher.next();
      publisher.send(final(3));
      publisher.send(final(4));
      await storing;
      expect(await viewer.next()).toMatchObject({ type: 'segment', segment: { id: 's3' } });
      expect(await viewer.next()).toMatchObject({ type: 'segment', segment: { id: 's4' } });
      const ack = publisher.next((message) => message.type === 'ack');
      const legacyEvent = legacy.next();
      expect(
        await Promise.race([ack.then(() => 'ack'), new Promise((resolve) => setTimeout(() => resolve('waiting'), 30))]),
      ).toBe('waiting');
      expect(
        await Promise.race([
          legacyEvent.then(() => 'received'),
          new Promise((resolve) => setTimeout(() => resolve('waiting'), 30)),
        ]),
      ).toBe('waiting');
      commit();
      expect(await legacyEvent).toMatchObject({ type: 'segment', segment: { id: 's3' } });
      expect(await ack).toEqual({ type: 'ack', seq: 3 });
      expect(await publisher.next((message) => message.type === 'ack')).toEqual({ type: 'ack', seq: 4 });
    } finally {
      commit();
      viewer.abort();
      legacy.abort();
      publisher.ws.close();
    }
  });

  it('does not deliver a queued preview from a continuously authorized publisher after sharing is paused', async () => {
    const { deps } = fakeDeps();
    let paused = false;
    let release!: () => void;
    let blocked!: () => void;
    const waiting = new Promise<void>((resolve) => (release = resolve));
    const validating = new Promise<void>((resolve) => (blocked = resolve));
    let validations = 0;
    deps.validateSession = async () => {
      if (++validations === 2) {
        blocked();
        await waiting;
      }
      if (paused) throw new PublishDeniedError();
    };
    deps.validateViewerGrant = async () => true;
    deps.getViewerSnapshot = async () => ({ watermark: 2, meeting: { id: MEETING }, segments: [], translations: [] });
    const url = await start(deps);
    const viewer = await openViewer(url, false, 'a'.repeat(43), 3);
    const publisher = connect(url);
    try {
      await viewer.next();
      await publisher.open;
      publisher.send(hello());
      await publisher.next();
      publisher.send(final(3));
      await validating;
      paused = true;
      release();
      const event = viewer.next();
      expect(
        await Promise.race([
          event.then(() => 'received'),
          new Promise((resolve) => setTimeout(() => resolve('none'), 50)),
        ]),
      ).toBe('none');
    } finally {
      release();
      viewer.abort();
      publisher.ws.close();
    }
  });

  it('validates protocol 3 admission once rather than once per viewer and rejects events after pause', async () => {
    const { deps } = fakeDeps();
    let paused = false;
    deps.openSession = async () => ({ meetingId: MEETING, ackedSeq: 2, authorizationMode: 'connection' });
    deps.validateSession = vi.fn(async () => {
      if (paused) throw new PublishDeniedError();
    });
    deps.validateViewerGrant = async () => true;
    deps.getViewerSnapshot = async () => ({ watermark: 2, meeting: { id: MEETING }, segments: [], translations: [] });
    const url = await start(deps);
    const first = await openViewer(url, false, 'a'.repeat(43), 3);
    const second = await openViewer(url, false, 'b'.repeat(43), 3);
    const publisher = connect(url);
    try {
      await first.next();
      await second.next();
      await publisher.open;
      publisher.send(hello());
      await publisher.next();
      publisher.send(final(3));
      expect(await first.next()).toMatchObject({ type: 'segment', segment: { id: 's3' } });
      expect(await second.next()).toMatchObject({ type: 'segment', segment: { id: 's3' } });
      await publisher.next((message) => message.type === 'ack');
      expect(deps.validateSession).toHaveBeenCalledTimes(1);
      paused = true;
      publisher.send(final(4));
      expect(await publisher.next((message) => message.type === 'error')).toMatchObject({ code: 'forbidden' });
      const event = first.next();
      expect(
        await Promise.race([
          event.then(() => 'received'),
          new Promise((resolve) => setTimeout(() => resolve('none'), 50)),
        ]),
      ).toBe('none');
    } finally {
      first.abort();
      second.abort();
      publisher.ws.close();
    }
  });

  it('keeps a protocol 3 viewer connected after grant revocation until it reconnects', async () => {
    const { deps } = fakeDeps();
    let authorized = true;
    deps.validateViewerGrant = async () => authorized;
    deps.getViewerSnapshot = async () => ({ watermark: 2, meeting: { id: MEETING }, segments: [], translations: [] });
    const url = await start(deps);
    const viewer = await openViewer(url, false, 'a'.repeat(43), 3);
    const publisher = connect(url);
    try {
      await viewer.next();
      await publisher.open;
      publisher.send(hello());
      await publisher.next();
      authorized = false;
      publisher.send(final(3));
      expect(await viewer.next()).toMatchObject({ type: 'segment', segment: { id: 's3' } });
      await publisher.next((message) => message.type === 'ack');
      const response = await fetch(
        url.replace('ws:', 'http:').replace('/v1/publish', `/v1/viewer/${MEETING}/stream?protocol=3`),
        {
          headers: { authorization: `Bearer ${'a'.repeat(43)}` },
        },
      );
      expect(response.status).toBe(403);
    } finally {
      viewer.abort();
      publisher.ws.close();
    }
  });

  it('updates the connection count when viewers join and leave', async () => {
    const { deps } = fakeDeps();
    deps.validateViewerGrant = async () => true;
    deps.getViewerSnapshot = async () => ({ watermark: 2, meeting: { id: MEETING }, segments: [], translations: [] });
    const url = await start(deps);
    const first = await openViewer(url, true);
    let second: Awaited<ReturnType<typeof openViewer>> | undefined;
    try {
      await first.next();
      expect(await first.next()).toEqual({ type: 'viewers', count: 1 });
      second = await openViewer(url, true);
      await second.next();
      expect(await second.next()).toEqual({ type: 'viewers', count: 2 });
      expect(await first.next()).toEqual({ type: 'viewers', count: 2 });
      second.abort();
      expect(await first.next()).toEqual({ type: 'viewers', count: 1 });
    } finally {
      second?.abort();
      first.abort();
    }
  });

  it('does not delay captions behind a slow viewer-count validation', async () => {
    const { deps } = fakeDeps();
    let release!: () => void;
    let started!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const validating = new Promise<void>((resolve) => {
      started = resolve;
    });
    let block = false;
    deps.validateViewerGrant = async (grant) => {
      if (block && grant === 'a'.repeat(43)) {
        block = false;
        started();
        await waiting;
      }
      return true;
    };
    deps.getViewerSnapshot = async () => ({ watermark: 2, meeting: { id: MEETING }, segments: [], translations: [] });
    const url = await start(deps);
    const first = await openViewer(url, true);
    const publisher = connect(url);
    let second: Awaited<ReturnType<typeof openViewer>> | undefined;
    try {
      await first.next();
      await first.next();
      await publisher.open;
      publisher.send(hello());
      await publisher.next();
      block = true;
      second = await openViewer(url, true, 'b'.repeat(43));
      await validating;
      publisher.send(final(3));
      await publisher.next((message) => message.type === 'ack');
      const event = await Promise.race([
        first.next(),
        new Promise<never>((_resolve, reject) =>
          setTimeout(() => reject(new Error('viewer caption was blocked by the count')), 500),
        ),
      ]);
      expect(event).toMatchObject({ type: 'segment', segment: { id: 's3' } });
    } finally {
      release();
      second?.abort();
      first.abort();
      publisher.ws.close();
    }
  });

  it('delivers a lifecycle change committed during snapshot synchronization only once', async () => {
    const { deps } = fakeDeps();
    let releaseSnapshot!: () => void;
    let snapshotStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      snapshotStarted = resolve;
    });
    const waitForSnapshot = new Promise<void>((resolve) => {
      releaseSnapshot = resolve;
    });
    let lifecycleCommitted = false;
    deps.validateViewerGrant = async () => true;
    deps.getViewerSnapshot = async () => {
      snapshotStarted();
      await waitForSnapshot;
      return { watermark: 7, meeting: { id: MEETING }, segments: [], translations: [] };
    };
    deps.getViewerLifecycle = async (_meetingId, revision) =>
      lifecycleCommitted && revision < 2 ? [{ revision: 2, action: 'paused', at: 123, afterSeq: 7 }] : [];
    const pendingViewer = openViewer(await start(deps, 25), true);
    let viewer: Awaited<ReturnType<typeof openViewer>> | undefined;
    try {
      await started;
      lifecycleCommitted = true;
      releaseSnapshot();
      viewer = await pendingViewer;
      expect((await viewer.next())?.type).toBe('snapshot');
      await viewer.next();
      expect(await viewer.next()).toEqual({
        type: 'share.lifecycle',
        revision: 2,
        action: 'paused',
        at: 123,
        afterSeq: 7,
      });
      await new Promise((resolve) => setTimeout(resolve, 75));
      const nextEvent = viewer.next();
      const outcome = await Promise.race([
        nextEvent.then(() => 'duplicate'),
        new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 50)),
      ]);
      expect(outcome).toBe('timeout');
    } finally {
      releaseSnapshot();
      viewer?.abort();
    }
  });

  it.each(['publisher', 'fallback'] as const)(
    'sends only an authorized terminal status when the meeting ends through %s',
    async (source) => {
      const { deps } = fakeDeps();
      let ended = false;
      deps.validateViewerGrant = async () => !ended;
      deps.validateViewerEnd = async () => ended;
      deps.isViewerMeetingEnded = async () => ended;
      deps.getViewerSnapshot = async () => ({ watermark: 2, meeting: { id: MEETING }, segments: [], translations: [] });
      deps.handleEvents = async (_session, events) => {
        if (events.some((event) => event.type === 'meeting.end')) ended = true;
      };
      const url = await start(deps, 50);
      const viewer = await openViewer(url, true, 'a'.repeat(43), 3);
      const publisher = connect(url);
      try {
        await viewer.next();
        await viewer.next();
        await publisher.open;
        publisher.send(hello());
        await publisher.next();
        if (source === 'publisher') {
          publisher.send({ type: 'meeting.end', seq: 3, endedAt: Date.now() });
          await publisher.next((message) => message.type === 'ack');
        } else {
          ended = true;
        }
        expect(await viewer.next()).toEqual({ type: 'status', status: 'ended' });
        expect(await viewer.next()).toBeNull();
      } finally {
        viewer.abort();
        publisher.ws.close();
      }
    },
  );

  it('fails closed when the terminal-state database poll fails', async () => {
    const { deps } = fakeDeps();
    deps.validateViewerGrant = async () => true;
    deps.validateViewerEnd = async () => false;
    deps.isViewerMeetingEnded = async () => {
      throw new Error('synthetic database failure');
    };
    deps.getViewerSnapshot = async () => ({ watermark: 2, meeting: { id: MEETING }, segments: [], translations: [] });
    const viewer = await openViewer(await start(deps, 25));
    try {
      expect((await viewer.next())?.type).toBe('snapshot');
      expect(await viewer.next()).toEqual({ error: 'viewer_sync_failed' });
      expect(await viewer.next()).toBeNull();
    } finally {
      viewer.abort();
    }
  });

  it('does not disclose terminal status to a revoked viewer', async () => {
    const { deps } = fakeDeps();
    let valid = true;
    deps.validateViewerGrant = async () => valid;
    deps.validateViewerEnd = async () => false;
    deps.getViewerSnapshot = async () => ({ watermark: 2, meeting: { id: MEETING }, segments: [], translations: [] });
    const viewer = await openViewer(await start(deps, 50), true);
    try {
      await viewer.next();
      await viewer.next();
      valid = false;
      expect(await viewer.next()).toBeNull();
    } finally {
      viewer.abort();
    }
  });

  it('delivers names and captions, then stops on grant revocation', async () => {
    const { deps } = fakeDeps();
    let authorized = true;
    deps.validateViewerGrant = async () => authorized;
    deps.getViewerSnapshot = async () => ({
      watermark: 2,
      meeting: { id: MEETING, title: 'Synthetic', status: 'live', startedAt: new Date().toISOString(), endedAt: null },
      segments: [],
      translations: [],
      speakers: { 0: 'Original' },
    });
    const url = await start(deps);
    const viewer = await openViewer(url);
    const publisher = connect(url);
    try {
      expect(await viewer.next()).toMatchObject({ type: 'snapshot', speakers: { 0: 'Original' } });
      await publisher.open;
      publisher.send(hello());
      await publisher.next();
      publisher.send({ type: 'speaker.rename', seq: 3, speaker: 0, name: 'Updated' });
      await publisher.next((message) => message.type === 'ack');
      expect(await viewer.next()).toEqual({ type: 'speakers', names: { 0: 'Updated' } });
      publisher.send(final(4));
      await publisher.next((message) => message.type === 'ack');
      expect(await viewer.next()).toMatchObject({ type: 'segment', segment: { id: 's4' } });
      authorized = false;
      publisher.send(final(5));
      expect(await viewer.next()).toBeNull();
    } finally {
      viewer.abort();
      publisher.ws.close();
    }
  });

  it.each([1, 2, 3, 4])(
    'ignores legacy speaker signals on protocol %i without interrupting captions',
    async (protocol) => {
      const { deps, stored } = fakeDeps();
      deps.validateViewerGrant = async () => true;
      deps.getViewerSnapshot = async () => ({ watermark: 2, meeting: { id: MEETING }, segments: [], translations: [] });
      const url = await start(deps);
      const viewer = await openViewer(url);
      const publisher = connect(url);
      try {
        await viewer.next();
        await publisher.open;
        publisher.send(hello({ protocol }));
        await publisher.next();
        publisher.send({ type: 'segment.interim', speaker: 0, text: 'synthetic local text' });
        publisher.send(final(3));
        expect(await publisher.next()).toEqual({ type: 'ack', seq: 3 });
        expect(await viewer.next()).toMatchObject({ type: 'segment', segment: { id: 's3' } });
        expect(stored).toEqual([final(3)]);
      } finally {
        viewer.abort();
        publisher.ws.close();
      }
    },
  );

  it('orders snapshot and replay before queued names without delivering the same rename twice', async () => {
    const { deps } = fakeDeps();
    let releaseSnapshot!: () => void;
    let snapshotStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      snapshotStarted = resolve;
    });
    const waitForSnapshot = new Promise<void>((resolve) => {
      releaseSnapshot = resolve;
    });
    let replayAfterSeq = -1;
    deps.validateViewerGrant = async () => true;
    deps.getViewerSnapshot = async () => {
      snapshotStarted();
      await waitForSnapshot;
      return { watermark: 2, meeting: { id: MEETING }, speakers: { 0: 'Original' }, segments: [], translations: [] };
    };
    deps.getViewerReplay = async (_meetingId, afterSeq) => {
      replayAfterSeq = afterSeq;
      return [{ seq: 3, event: { type: 'speakers', names: { 0: 'First' } } }];
    };
    const url = await start(deps);
    const pendingViewer = openViewer(url, false, 'a'.repeat(43), undefined, '1');
    const publisher = connect(url);
    let viewer: Awaited<ReturnType<typeof openViewer>> | undefined;
    try {
      await started;
      await publisher.open;
      publisher.send(hello());
      await publisher.next();
      publisher.send({ type: 'speaker.rename', seq: 3, speaker: 0, name: 'First' });
      await publisher.next((message) => message.type === 'ack');
      releaseSnapshot();
      viewer = await pendingViewer;
      expect(await viewer.next()).toMatchObject({ type: 'snapshot', watermark: 2, speakers: { 0: 'Original' } });
      expect(replayAfterSeq).toBe(2);
      expect(await viewer.next()).toEqual({ type: 'speakers', names: { 0: 'First' } });
      publisher.send({ type: 'speaker.rename', seq: 4, speaker: 0, name: 'Second' });
      await publisher.next((message) => message.type === 'ack');
      expect(await viewer.next()).toEqual({ type: 'speakers', names: { 0: 'Second' } });
    } finally {
      releaseSnapshot();
      viewer?.abort();
      publisher.ws.close();
    }
  });

  it('uses a fresh snapshot when replay for an expired reconnect cursor is unavailable', async () => {
    const { deps } = fakeDeps();
    deps.validateViewerGrant = async () => true;
    deps.getViewerSnapshot = async () => ({
      watermark: 10,
      meeting: { id: MEETING },
      segments: [{ id: 's10', seq: 10 }],
      translations: [],
    });
    deps.getViewerReplay = vi.fn(async () => []);
    const viewer = await openViewer(await start(deps), false, 'a'.repeat(43), undefined, '2');

    try {
      expect(await viewer.next()).toMatchObject({
        type: 'snapshot',
        watermark: 10,
        segments: [{ id: 's10', seq: 10 }],
      });
      expect(deps.getViewerReplay).toHaveBeenCalledWith(MEETING, 10);
    } finally {
      viewer.abort();
    }
  });

  it('resumes a numeric durable cursor after a realtime service restart', async () => {
    const { deps } = fakeDeps();
    const replayCursors: number[] = [];
    deps.validateViewerGrant = async () => true;
    deps.getViewerReplay = async (_meetingId, afterSeq) => {
      replayCursors.push(afterSeq);
      return [{ seq: afterSeq + 1, event: { type: 'speakers', names: { 0: `Speaker ${afterSeq + 1}` } } }];
    };

    const firstViewer = await openViewer(await start(deps), false, 'a'.repeat(43), undefined, '6');
    try {
      expect(await firstViewer.next()).toEqual({ type: 'speakers', names: { 0: 'Speaker 7' } });
      expect(firstViewer.getLastEventId()).toBe('7');
    } finally {
      firstViewer.abort();
      await close?.();
      close = undefined;
    }

    const restartedViewer = await openViewer(await start(deps), false, 'a'.repeat(43), undefined, '7');
    try {
      expect(await restartedViewer.next()).toEqual({ type: 'speakers', names: { 0: 'Speaker 8' } });
      expect(restartedViewer.getLastEventId()).toBe('8');
      expect(replayCursors).toEqual([6, 7]);
    } finally {
      restartedViewer.abort();
    }
  });

  it('does not interpret a lifecycle SSE id as a numeric content cursor', async () => {
    const { deps } = fakeDeps();
    deps.validateViewerGrant = async () => true;
    deps.getViewerSnapshot = async () => ({
      watermark: 10,
      meeting: { id: MEETING },
      segments: [],
      translations: [],
    });
    deps.getViewerReplay = vi.fn(async () => []);
    const viewer = await openViewer(await start(deps), false, 'a'.repeat(43), undefined, 'lifecycle:9');

    try {
      expect(await viewer.next()).toMatchObject({ type: 'snapshot', watermark: 10 });
      expect(deps.getViewerReplay).toHaveBeenCalledWith(MEETING, 10);
    } finally {
      viewer.abort();
    }
  });

  it('closes a viewer when event authorization times out', async () => {
    const { deps } = fakeDeps();
    let block = false;
    deps.validateViewerGrant = async () => (block ? new Promise<boolean>(() => {}) : true);
    deps.getViewerSnapshot = async () => ({ watermark: 2, meeting: { id: MEETING }, segments: [], translations: [] });
    const url = await start(deps, 5_000, false, 100);
    const viewer = await openViewer(url, true);
    const publisher = connect(url);
    try {
      await viewer.next();
      expect(await viewer.next()).toEqual({ type: 'viewers', count: 1 });
      await publisher.open;
      publisher.send(hello());
      await publisher.next();
      block = true;
      publisher.send(final(3));
      expect(await viewer.next()).toBeNull();
    } finally {
      viewer.abort();
      publisher.ws.close();
    }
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

  it.each([1, 2, 3])('continues accepting legacy protocol %s', async (protocol) => {
    const { deps } = fakeDeps();
    const c = connect(await start(deps));
    await c.open;
    c.send(hello({ protocol }));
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
    const validate = vi.fn(async () => {});
    deps.validateSession = validate;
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
    c.send({ type: 'segment.interim', speaker: 0, text: '' });
    await vi.waitFor(() => expect(commit).toBeDefined());
    expect(validate).toHaveBeenCalledTimes(1);
    expect(stored).toEqual([]);
    commit?.();
    expect(await c.next()).toEqual({ type: 'ack', seq: 3 });
    expect(await c.closed).toBe(1000);
    expect(stored.map((event) => event.type)).toEqual(['meeting.end']);
  });
});
