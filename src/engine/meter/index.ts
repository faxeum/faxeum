export interface MeterCounts {
  /** Requests attempted since the person started, blocked or not. */
  requests: number;
  /** Bytes of request bodies those requests tried to send. */
  bytesSent: number;
  /** Attempts the Content Security Policy refused. */
  blocked: number;
}

export interface MeterEntry {
  kind: string;
  url: string;
  bytes: number;
  blocked: boolean;
  /** Milliseconds after start. */
  at: number;
}

export interface MeterReading extends MeterCounts {
  started: boolean;
  /** The latest entries, oldest first. */
  entries: MeterEntry[];
}

export interface Meter {
  /** Counting begins here. Anything before it, such as loading the page, is not counted. */
  start(): void;
  read(): MeterReading;
  subscribe(listener: (reading: MeterReading) => void): () => void;
  /** Adds counts taken in another scope, such as the Worker, under a name that replaces its previous counts. */
  absorb(source: string, counts: MeterCounts): void;
  dispose(): void;
}

type Listener = (event: Event) => void;
interface EventTargetLike {
  addEventListener(type: string, listener: Listener): void;
  removeEventListener(type: string, listener: Listener): void;
}

/** The parts of a window or worker scope the meter watches. Any of them may be missing. */
export interface MeterScope extends Partial<EventTargetLike> {
  fetch?: typeof fetch;
  XMLHttpRequest?: typeof XMLHttpRequest;
  WebSocket?: typeof WebSocket;
  EventSource?: typeof EventSource;
  RTCPeerConnection?: typeof RTCPeerConnection;
  PerformanceObserver?: typeof PerformanceObserver;
  navigator?: { sendBeacon?: (url: string | URL, data?: BodyInit | null) => boolean };
  performance?: { now(): number };
  location?: { href: string };
  document?: EventTargetLike;
}

const MAX_ENTRIES = 100;
// Data, blob and about URLs never leave the device.
const LOCAL = /^(?:data|blob|about):/i;
// Requests the wrappers already counted show up again as resource entries of these types.
const WRAPPED_TYPES = new Set(['fetch', 'xmlhttprequest', 'beacon', 'other']);

export function byteLength(body: unknown): number {
  if (body == null) return 0;
  if (typeof body === 'string') return new TextEncoder().encode(body).length;
  if (body instanceof Blob) return body.size;
  if (body instanceof ArrayBuffer) return body.byteLength;
  if (ArrayBuffer.isView(body)) return body.byteLength;
  if (body instanceof URLSearchParams) return byteLength(body.toString());
  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    let total = 0;
    for (const [name, value] of body) total += byteLength(name) + byteLength(value);
    return total;
  }
  return 0;
}

/**
 * Watches every way a page or worker can send data: fetch, XHR, sendBeacon, WebSocket, EventSource and
 * WebRTC through wrappers, everything else through resource timing, and refusals through CSP violation
 * events. The wrappers only count; the Content Security Policy is what blocks.
 */
export function installMeter(scope: MeterScope = globalThis as MeterScope): Meter {
  let startedAt: number | null = null;
  const local: MeterCounts = { requests: 0, bytesSent: 0, blocked: 0 };
  const absorbed = new Map<string, MeterCounts>();
  const entries: MeterEntry[] = [];
  const listeners = new Set<(reading: MeterReading) => void>();
  const claims = new Map<string, number>();
  const undo: Array<() => void> = [];
  const now = () => scope.performance?.now() ?? Date.now();

  const resolve = (url: unknown): string => {
    const raw =
      typeof url === 'object' && url && 'url' in url ? String((url as { url: unknown }).url) : String(url);
    try {
      return new URL(raw, scope.location?.href).href;
    } catch {
      return raw;
    }
  };

  const read = (): MeterReading => {
    const total = { ...local };
    for (const counts of absorbed.values()) {
      total.requests += counts.requests;
      total.bytesSent += counts.bytesSent;
      total.blocked += counts.blocked;
    }
    return { started: startedAt !== null, ...total, entries: [...entries] };
  };
  const notify = () => {
    const reading = read();
    for (const listener of listeners) listener(reading);
  };
  const record = (kind: string, url: string, bytes: number, blocked = false) => {
    if (startedAt === null || (!blocked && LOCAL.test(url))) return;
    if (blocked) local.blocked++;
    else {
      local.requests++;
      local.bytesSent += bytes;
    }
    entries.push({ kind, url, bytes, blocked, at: Math.round(now() - startedAt) });
    if (entries.length > MAX_ENTRIES) entries.shift();
    notify();
  };
  const claim = (url: string) => {
    if (startedAt !== null) claims.set(url, (claims.get(url) ?? 0) + 1);
  };
  const swap = <K extends keyof MeterScope>(target: MeterScope, key: K, value: MeterScope[K]) => {
    const original = target[key];
    target[key] = value;
    undo.push(() => {
      target[key] = original;
    });
  };

  const originalFetch = scope.fetch;
  if (originalFetch) {
    swap(scope, 'fetch', ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = resolve(input);
      claim(url);
      record('fetch', url, byteLength(init?.body));
      return originalFetch.call(scope, input, init);
    }) as typeof fetch);
  }

  const XHR = scope.XMLHttpRequest;
  if (XHR) {
    const urls = new WeakMap<object, string>();
    const { open, send } = XHR.prototype;
    XHR.prototype.open = function (this: XMLHttpRequest, ...args: [string, string | URL, ...unknown[]]) {
      urls.set(this, resolve(args[1]));
      return (open as (...a: unknown[]) => void).apply(this, args);
    };
    XHR.prototype.send = function (this: XMLHttpRequest, body?: Document | XMLHttpRequestBodyInit | null) {
      const url = urls.get(this) ?? '';
      claim(url);
      record('xhr', url, byteLength(body));
      return send.call(this, body);
    };
    undo.push(() => {
      XHR.prototype.open = open;
      XHR.prototype.send = send;
    });
  }

  const navigator = scope.navigator;
  const beacon = navigator?.sendBeacon;
  if (navigator && beacon) {
    navigator.sendBeacon = (url, data) => {
      const resolved = resolve(url);
      claim(resolved);
      record('beacon', resolved, byteLength(data));
      return beacon.call(navigator, url, data);
    };
    undo.push(() => {
      navigator.sendBeacon = beacon;
    });
  }

  const Socket = scope.WebSocket;
  if (Socket) {
    swap(
      scope,
      'WebSocket',
      class extends Socket {
        constructor(url: string | URL, protocols?: string | string[]) {
          record('websocket', resolve(url), 0);
          super(url, protocols);
        }
        override send(data: Parameters<WebSocket['send']>[0]) {
          record('websocket', this.url, byteLength(data));
          super.send(data);
        }
      },
    );
  }

  const Source = scope.EventSource;
  if (Source) {
    swap(
      scope,
      'EventSource',
      class extends Source {
        constructor(url: string | URL, init?: EventSourceInit) {
          const resolved = resolve(url);
          claim(resolved);
          record('eventsource', resolved, 0);
          super(url, init);
        }
      },
    );
  }

  // CSP cannot stop WebRTC, so it is at least counted.
  const Peer = scope.RTCPeerConnection;
  if (Peer) {
    swap(
      scope,
      'RTCPeerConnection',
      class extends Peer {
        constructor(config?: RTCConfiguration) {
          record('webrtc', 'webrtc:', 0);
          super(config);
        }
      },
    );
  }

  let observer: PerformanceObserver | undefined;
  if (scope.PerformanceObserver) {
    observer = new scope.PerformanceObserver((list) => {
      for (const entry of list.getEntries() as PerformanceResourceTiming[]) {
        if (startedAt === null || entry.startTime < startedAt) continue;
        const claimed = claims.get(entry.name) ?? 0;
        if (claimed > 0 && WRAPPED_TYPES.has(entry.initiatorType)) {
          claims.set(entry.name, claimed - 1);
          continue;
        }
        record(`resource:${entry.initiatorType || 'other'}`, entry.name, 0);
      }
    });
    observer.observe({ type: 'resource' });
  }

  const target = scope.document ?? (scope.addEventListener ? (scope as EventTargetLike) : undefined);
  const onViolation: Listener = (event) => {
    const violation = event as SecurityPolicyViolationEvent;
    record(`csp:${violation.effectiveDirective}`, violation.blockedURI || 'inline', 0, true);
  };
  target?.addEventListener('securitypolicyviolation', onViolation);

  return {
    start() {
      if (startedAt !== null) return;
      startedAt = now();
      notify();
    },
    read,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    absorb(source, counts) {
      absorbed.set(source, {
        requests: counts.requests,
        bytesSent: counts.bytesSent,
        blocked: counts.blocked,
      });
      notify();
    },
    dispose() {
      for (const step of undo.reverse()) step();
      observer?.disconnect();
      target?.removeEventListener('securitypolicyviolation', onViolation);
      listeners.clear();
    },
  };
}

/** Loads the page's fonts and the given images up front, so starting an audit fetches nothing. */
export async function primeAssets(doc: Document, images: readonly string[] = []): Promise<void> {
  await Promise.all([...doc.fonts].map((font) => font.load().catch(() => undefined)));
  await Promise.all(
    images.map(async (src) => {
      const image = new Image();
      image.src = src;
      await image.decode().catch(() => undefined);
    }),
  );
}
