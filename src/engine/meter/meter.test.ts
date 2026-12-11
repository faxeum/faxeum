import { describe, expect, test, vi } from 'vitest';
import { byteLength, installMeter, type MeterScope } from '.';

function setup() {
  let clock = 1000;
  const calls: string[] = [];
  class FakeXHR {
    open(_method: string, _url: string) {
      calls.push('xhr.open');
    }
    send(_body?: unknown) {
      calls.push('xhr.send');
    }
  }
  class FakeSocket {
    url: string;
    constructor(url: string) {
      this.url = url;
      calls.push('ws');
    }
    send(_data: unknown) {
      calls.push('ws.send');
    }
  }
  class FakeSource {
    url: string;
    constructor(url: string) {
      this.url = url;
      calls.push('es');
    }
  }
  class FakePeer {
    constructor() {
      calls.push('rtc');
    }
  }
  let deliver: ((list: { getEntries(): unknown[] }) => void) | null = null;
  class FakeObserver {
    constructor(callback: typeof deliver) {
      deliver = callback;
    }
    observe() {}
    disconnect() {
      deliver = null;
    }
  }
  const handlers = new Map<string, (event: Event) => void>();
  const fetchSpy = vi.fn(async () => new Response('ok'));
  const beaconSpy = vi.fn(() => true);
  const scope = {
    fetch: fetchSpy,
    XMLHttpRequest: FakeXHR,
    WebSocket: FakeSocket,
    EventSource: FakeSource,
    RTCPeerConnection: FakePeer,
    PerformanceObserver: FakeObserver,
    navigator: { sendBeacon: beaconSpy },
    performance: { now: () => clock },
    location: { href: 'https://faxeum.test/audit/' },
    addEventListener: (type: string, listener: (event: Event) => void) => handlers.set(type, listener),
    removeEventListener: (type: string) => handlers.delete(type),
  };
  const originalXhr = { open: FakeXHR.prototype.open, send: FakeXHR.prototype.send };
  const meter = installMeter(scope as unknown as MeterScope);
  const s = scope as unknown as Required<MeterScope> & typeof scope;
  return {
    scope: s,
    meter,
    calls,
    fetchSpy,
    beaconSpy,
    FakeXHR,
    originalXhr,
    tick: (ms: number) => {
      clock += ms;
    },
    now: () => clock,
    resources: (entries: Array<{ name: string; initiatorType: string; startTime: number }>) =>
      deliver?.({ getEntries: () => entries }),
    violate: (effectiveDirective: string, blockedURI: string) =>
      handlers.get('securitypolicyviolation')?.({ effectiveDirective, blockedURI } as unknown as Event),
    hasViolationListener: () => handlers.has('securitypolicyviolation'),
  };
}

const counts = ({
  requests,
  bytesSent,
  blocked,
}: {
  requests: number;
  bytesSent: number;
  blocked: number;
}) => ({
  requests,
  bytesSent,
  blocked,
});

describe('installMeter', () => {
  test('counts nothing before start, but still lets calls through', async () => {
    const { scope, meter, fetchSpy, calls } = setup();
    await scope.fetch('/x');
    new scope.WebSocket('wss://x.test');
    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(calls).toEqual(['ws']);
    expect(meter.read()).toMatchObject({
      started: false,
      requests: 0,
      bytesSent: 0,
      blocked: 0,
      entries: [],
    });
  });

  test('counts every channel after start, with the bytes each tried to send', async () => {
    const { scope, meter, tick } = setup();
    meter.start();
    tick(250);
    await scope.fetch('/api', { method: 'POST', body: 'héllo' });
    const xhr = new scope.XMLHttpRequest();
    xhr.open('POST', 'https://other.test/collect');
    xhr.send('abc');
    scope.navigator.sendBeacon?.('/beacon', new Blob(['12345']));
    const socket = new scope.WebSocket('wss://socket.test');
    socket.send(new Uint8Array(2));
    new scope.EventSource('/events');
    new scope.RTCPeerConnection();
    const reading = meter.read();
    expect(counts(reading)).toEqual({ requests: 7, bytesSent: 6 + 3 + 5 + 2, blocked: 0 });
    expect(reading.entries.map((e) => [e.kind, e.url])).toEqual([
      ['fetch', 'https://faxeum.test/api'],
      ['xhr', 'https://other.test/collect'],
      ['beacon', 'https://faxeum.test/beacon'],
      ['websocket', 'wss://socket.test/'],
      ['websocket', 'wss://socket.test'],
      ['eventsource', 'https://faxeum.test/events'],
      ['webrtc', 'webrtc:'],
    ]);
    expect(reading.entries[0]?.at).toBe(250);
  });

  test('counts resource loads once, and ignores ones from before start', async () => {
    const { scope, meter, resources, now } = setup();
    resources([{ name: 'https://faxeum.test/early.png', initiatorType: 'img', startTime: now() }]);
    meter.start();
    await scope.fetch('/x');
    resources([
      { name: 'https://faxeum.test/x', initiatorType: 'fetch', startTime: now() },
      { name: 'https://cdn.test/pixel.gif', initiatorType: 'img', startTime: now() },
      { name: 'https://faxeum.test/before.css', initiatorType: 'link', startTime: now() - 1 },
    ]);
    expect(meter.read().entries.map((e) => e.kind)).toEqual(['fetch', 'resource:img']);
  });

  test('counts CSP refusals as blocked', () => {
    const { meter, violate } = setup();
    meter.start();
    violate('connect-src', 'https://evil.test/steal');
    violate('img-src', 'data');
    expect(counts(meter.read())).toEqual({ requests: 0, bytesSent: 0, blocked: 2 });
  });

  test('does not count data, blob or about URLs', async () => {
    const { scope, meter } = setup();
    meter.start();
    await scope.fetch('data:text/plain,hi');
    await scope.fetch('blob:https://faxeum.test/1234');
    expect(meter.read().requests).toBe(0);
  });

  test('adds counts from the Worker, replacing them per source', () => {
    const { meter } = setup();
    meter.absorb('worker', { requests: 1, bytesSent: 10, blocked: 0 });
    meter.absorb('worker', { requests: 2, bytesSent: 20, blocked: 1 });
    expect(counts(meter.read())).toEqual({ requests: 2, bytesSent: 20, blocked: 1 });
  });

  test('notifies subscribers until they unsubscribe', async () => {
    const { scope, meter } = setup();
    const seen: number[] = [];
    const stop = meter.subscribe((reading) => seen.push(reading.requests));
    meter.start();
    await scope.fetch('/a');
    stop();
    await scope.fetch('/b');
    expect(seen).toEqual([0, 1]);
  });

  test('dispose puts every original back', () => {
    const { scope, meter, fetchSpy, beaconSpy, FakeXHR, originalXhr, hasViolationListener } = setup();
    expect(FakeXHR.prototype.open).not.toBe(originalXhr.open);
    expect(scope.fetch).not.toBe(fetchSpy);
    meter.dispose();
    expect(scope.fetch).toBe(fetchSpy);
    expect(scope.navigator.sendBeacon).toBe(beaconSpy);
    expect(scope.WebSocket.name).toBe('FakeSocket');
    expect(scope.EventSource.name).toBe('FakeSource');
    expect(scope.RTCPeerConnection.name).toBe('FakePeer');
    expect(FakeXHR.prototype.open).toBe(originalXhr.open);
    expect(FakeXHR.prototype.send).toBe(originalXhr.send);
    expect(hasViolationListener()).toBe(false);
  });
});

describe('byteLength', () => {
  test.each([
    [null, 0],
    ['abc', 3],
    ['é', 2],
    [new Blob(['1234']), 4],
    [new ArrayBuffer(8), 8],
    [new Uint16Array(3), 6],
    [new URLSearchParams({ a: 'b' }), 3],
  ])('%s', (body, bytes) => {
    expect(byteLength(body)).toBe(bytes);
  });

  test('FormData counts names and values', () => {
    const form = new FormData();
    form.append('k', 'vv');
    expect(byteLength(form)).toBe(3);
  });
});
