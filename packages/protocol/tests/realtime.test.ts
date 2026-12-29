import { describe, expect, it } from 'vitest';
import {
  isProtocolSupported,
  parsePublisherMessage,
  PROTOCOL_VERSION,
  ServerToPublisher,
  ViewerEvent,
  ViewerStreamQuery,
} from '../src';

const uuid = '3f1c2b7e-8a4d-4c1e-9f2a-6b5d4e3c2a10';

describe('publisher messages', () => {
  it('accepts a validated minutes update over the current protocol', () => {
    const parsed = parsePublisherMessage(
      JSON.stringify({
        type: 'minutes.update',
        seq: 1,
        minutes: {
          title: 'Synthetic meeting',
          date: 1,
          durationMinutes: 1,
          participants: [],
          summary: 'Synthetic summary',
          topics: [],
          decisions: [],
          actionItems: [],
          openQuestions: [],
          nextSteps: [],
        },
        meta: { provider: 'local', model: 'test', template: 'standard', language: 'en', generatedAt: 1, edited: false },
      }),
    );
    expect(parsed.ok).toBe(true);
  });
  it('accepts a valid hello', () => {
    const r = parsePublisherMessage(
      JSON.stringify({
        type: 'hello',
        protocol: PROTOCOL_VERSION,
        clientVersion: '0.2.0',
        token: 'jwt',
        meeting: {
          title: 'Sprint',
          sourceUrl: 'https://meet.google.com/abc',
          sourceLanguage: 'multi',
          startedAt: Date.now(),
        },
      }),
    );
    expect(r.ok).toBe(true);
  });

  it('accepts a final segment and rejects oversize text', () => {
    const seg = { id: 's1', speaker: 0, text: 'Hello', lang: 'en', start: 1, end: 2 };
    expect(parsePublisherMessage(JSON.stringify({ type: 'segment.final', seq: 1, segment: seg })).ok).toBe(true);
    const bad = parsePublisherMessage(
      JSON.stringify({ type: 'segment.final', seq: 2, segment: { ...seg, text: 'x'.repeat(2001) } }),
    );
    expect(bad.ok).toBe(false);
  });

  it('rejects unknown types, invalid JSON and negative seq', () => {
    expect(parsePublisherMessage('{"type":"nope"}').ok).toBe(false);
    expect(parsePublisherMessage('{oops').ok).toBe(false);
    expect(parsePublisherMessage(JSON.stringify({ type: 'meeting.end', seq: -1, endedAt: 1 })).ok).toBe(false);
  });

  it('accepts unsequenced legacy interim frames for compatibility', () => {
    expect(parsePublisherMessage(JSON.stringify({ type: 'segment.interim', speaker: null, text: 'hel' })).ok).toBe(
      true,
    );
  });
});

describe('server and viewer messages', () => {
  it('validates welcome and error frames', () => {
    expect(
      ServerToPublisher.safeParse({ type: 'welcome', meetingId: uuid, ackedSeq: 0, serverProtocol: 1 }).success,
    ).toBe(true);
    expect(
      ServerToPublisher.safeParse({ type: 'error', code: 'upgrade_required', message: 'x', fatal: true }).success,
    ).toBe(true);
    expect(ServerToPublisher.safeParse({ type: 'error', code: 'weird', message: 'x', fatal: true }).success).toBe(
      false,
    );
  });

  it('validates viewer events', () => {
    const snapshot = {
      type: 'snapshot',
      watermark: 8,
      meeting: { id: uuid, title: 'Synthetic', status: 'live', startedAt: '2026-01-01T00:00:00.000Z', endedAt: null },
      segments: [],
      translations: [],
      summary: { liveText: 'Synthetic summary', liveLang: 'en', minutes: { title: 'Synthetic', summary: 'Notes' } },
    };
    expect(ViewerEvent.safeParse(snapshot).success).toBe(true);
    expect(ViewerEvent.safeParse({ ...snapshot, watermark: -1 }).success).toBe(false);
    expect(ViewerEvent.safeParse({ type: 'translation', id: 's1', lang: 'vi', text: 'Xin chào' }).success).toBe(true);
    expect(ViewerEvent.safeParse({ type: 'status', status: 'paused' }).success).toBe(true);
    expect(
      ViewerEvent.safeParse({
        type: 'share.lifecycle',
        action: 'paused',
        revision: 2,
        at: 1730000000000,
      }).success,
    ).toBe(true);
  });

  it('accepts speaker names in snapshots without requiring them in older snapshots', () => {
    const snapshot = {
      type: 'snapshot',
      meeting: { id: uuid, title: 'Synthetic', status: 'live', startedAt: '2026-01-01T00:00:00.000Z', endedAt: null },
      segments: [],
      translations: [],
    };
    expect(ViewerEvent.safeParse(snapshot).success).toBe(true);
    expect(ViewerEvent.parse({ ...snapshot, speakers: { 0: 'Synthetic' } })).toMatchObject({
      speakers: { 0: 'Synthetic' },
    });
    expect(ViewerEvent.safeParse({ ...snapshot, speakers: { 0: 42 } }).success).toBe(false);
  });

  it('preserves optional sequence boundaries while accepting legacy viewer events', () => {
    const segment = { id: 's1', speaker: 0, text: 'Synthetic', start: 0, end: 1 };
    expect(ViewerEvent.parse({ type: 'segment', segment, seq: 4 })).toMatchObject({ seq: 4 });
    expect(ViewerEvent.safeParse({ type: 'segment', segment }).success).toBe(true);
    const lifecycle = { type: 'share.lifecycle', action: 'paused', revision: 2, at: 1730000000000 };
    expect(ViewerEvent.parse({ ...lifecycle, afterSeq: 4 })).toMatchObject({ afterSeq: 4 });
    expect(ViewerEvent.safeParse(lifecycle).success).toBe(true);
    expect(ViewerEvent.safeParse({ ...lifecycle, afterSeq: -1 }).success).toBe(false);
  });

  it.each(['paused', 'resumed'])('requires a valid revision and time for a %s lifecycle event', (action) => {
    const event = { type: 'share.lifecycle', action, revision: 2, at: 1730000000000 };
    expect(ViewerEvent.safeParse(event).success).toBe(true);
    expect(ViewerEvent.safeParse({ ...event, revision: 0 }).success).toBe(false);
    expect(ViewerEvent.safeParse({ ...event, revision: undefined }).success).toBe(false);
    expect(ViewerEvent.safeParse({ ...event, at: 0 }).success).toBe(false);
    expect(ViewerEvent.safeParse({ ...event, at: undefined }).success).toBe(false);
    expect(ViewerEvent.safeParse({ ...event, action: 'ended' }).success).toBe(false);
  });

  it.each([1, 2, 3, 4])('continues accepting publisher hello frames for protocol %i', (protocol) => {
    expect(isProtocolSupported(protocol)).toBe(true);
    expect(
      parsePublisherMessage(
        JSON.stringify({ type: 'hello', protocol, clientVersion: '0.2.0', token: 'synthetic-token' }),
      ).ok,
    ).toBe(true);
  });

  it('checks protocol support window', () => {
    expect(isProtocolSupported(PROTOCOL_VERSION)).toBe(true);
    expect(isProtocolSupported(1)).toBe(true);
    expect(isProtocolSupported(PROTOCOL_VERSION + 1)).toBe(false);
    expect(isProtocolSupported(0)).toBe(false);
  });

  it('accepts legacy viewer requests and supported versioned streams', () => {
    expect(ViewerStreamQuery.parse({})).toEqual({});
    expect(ViewerStreamQuery.parse({ protocol: '3' })).toEqual({ protocol: 3 });
    expect(ViewerStreamQuery.parse({ protocol: '4' })).toEqual({ protocol: 4 });
    expect(ViewerStreamQuery.safeParse({ protocol: '5' }).success).toBe(false);
    expect(ViewerStreamQuery.safeParse({ protocol: 'invalid' }).success).toBe(false);
  });
});
