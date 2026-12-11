import type { MeterCounts } from '../meter';
import { FORMATS, type PhotoReport } from './index';

export interface PhotoResult {
  report: PhotoReport;
  /** The clean copy, or null when there is none (`report.problem` says why). */
  clean: Blob | null;
  crc: number;
}

export interface PhotoReader {
  /** Resolves once the Worker has loaded, so reading a photo never waits on a fetch. */
  ready: Promise<void>;
  read(file: Blob): Promise<PhotoResult>;
  terminate(): void;
}

interface Reply {
  ready?: true;
  id?: number;
  report?: PhotoReport;
  clean?: ArrayBuffer | null;
  crc?: number;
  error?: string | null;
  meter?: MeterCounts;
}

export const UNREADABLE = "Faxeum couldn't read this photo. It may be damaged.";

/** Reads photos in a Web Worker, one message per photo, so a big batch never freezes the page. */
export function createPhotoReader(onMeter?: (counts: MeterCounts) => void): PhotoReader {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  const pending = new Map<
    number,
    { resolve: (result: PhotoResult) => void; reject: (error: Error) => void }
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
    if (!reply.report) return job.reject(new Error(reply.error ?? UNREADABLE));
    const type = FORMATS[reply.report.format].mime;
    job.resolve({
      report: reply.report,
      clean: reply.clean ? new Blob([reply.clean], { type }) : null,
      crc: reply.crc ?? 0,
    });
  });
  worker.addEventListener('error', (event) => {
    event.preventDefault();
    const error = new Error('The photo reader could not start. Reload to try again.');
    failReady(error);
    for (const job of pending.values()) job.reject(error);
    pending.clear();
  });

  return {
    ready,
    read(file) {
      const id = next++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        worker.postMessage({ id, file });
      });
    },
    terminate: () => worker.terminate(),
  };
}
