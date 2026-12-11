import type { MeterCounts } from './meter';
import type { ScanMode, ScanResult } from './scan';

export interface Scanner {
  /** Resolves once the Worker has loaded, so a scan never waits on a fetch. */
  ready: Promise<void>;
  scan(text: string, mode: ScanMode): Promise<ScanResult>;
  terminate(): void;
}

interface Reply {
  ready?: true;
  id?: number;
  result?: ScanResult;
  error?: string;
  meter?: MeterCounts;
}

/**
 * Runs scans in a Web Worker, so a large paste never freezes the page. Create it at page load: the Worker
 * script is fetched then, before the person starts. onMeter receives the Worker's own network counts.
 */
export function createScanner(onMeter?: (counts: MeterCounts) => void): Scanner {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  const pending = new Map<
    number,
    { resolve: (result: ScanResult) => void; reject: (error: Error) => void }
  >();
  let next = 0;
  let markReady = () => {};
  let failReady = (_error: Error) => {};
  const ready = new Promise<void>((resolve, reject) => {
    markReady = resolve;
    failReady = reject;
  });

  worker.addEventListener('message', (event: MessageEvent<Reply>) => {
    const reply = event.data;
    if (reply.ready) return markReady();
    if (reply.meter) onMeter?.(reply.meter);
    const job = reply.id === undefined ? undefined : pending.get(reply.id);
    if (!job || reply.id === undefined) return;
    pending.delete(reply.id);
    if (reply.result) job.resolve(reply.result);
    else job.reject(new Error(`The scan failed (${reply.error ?? 'unknown error'}).`));
  });
  worker.addEventListener('error', (event) => {
    event.preventDefault();
    const error = new Error('The scanner could not start.');
    failReady(error);
    for (const job of pending.values()) job.reject(error);
    pending.clear();
  });

  return {
    ready,
    scan(text, mode) {
      const id = next++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        worker.postMessage({ id, text, mode });
      });
    },
    terminate: () => worker.terminate(),
  };
}
