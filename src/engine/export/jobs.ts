import { installMeter, type MeterCounts } from '../meter';
import { ExportError } from './zip';

// One small protocol for every tool that reads dropped files in a Worker: run a job, stream its progress,
// cancel it, get one outcome. serve() runs inside the Worker, connect() on the page.

export type Outcome<Result> =
  | { status: 'done'; result: Result }
  | { status: 'cancelled' }
  | { status: 'failed'; message: string };

type Ask = { run: number; files: File[] } | { cancel: number };

interface Reply<Result, Progress> {
  ready?: true;
  id?: number;
  progress?: Progress;
  outcome?: Outcome<Result>;
  meter?: MeterCounts;
}

export interface JobTools<Progress> {
  signal: AbortSignal;
  progress: (progress: Progress) => void;
}

/** Inside a Worker: runs each job the page sends. Errors reach the page as plain words, never file contents. */
export function serve<Result, Progress>(
  work: (files: File[], tools: JobTools<Progress>) => Promise<Result>,
): void {
  const post = (reply: Reply<Result, Progress>) =>
    (self as unknown as { postMessage(message: unknown): void }).postMessage(reply);
  const meter = installMeter();
  const running = new Map<number, AbortController>();
  self.addEventListener('message', async (event: MessageEvent<Ask>) => {
    const ask = event.data;
    if ('cancel' in ask) {
      running.get(ask.cancel)?.abort();
      return;
    }
    const id = ask.run;
    const controller = new AbortController();
    running.set(id, controller);
    meter.start();
    let outcome: Outcome<Result>;
    try {
      const progress = (value: Progress) => post({ id, progress: value, meter: meter.read() });
      outcome = { status: 'done', result: await work(ask.files, { signal: controller.signal, progress }) };
    } catch (error) {
      outcome = controller.signal.aborted
        ? { status: 'cancelled' }
        : {
            status: 'failed',
            // An error's own message could quote the file, so only ours get through.
            message: error instanceof ExportError ? error.message : 'The files could not be read.',
          };
    }
    running.delete(id);
    post({ id, outcome, meter: meter.read() });
  });
  post({ ready: true });
}

export interface Job<Result> {
  done: Promise<Outcome<Result>>;
  cancel(): void;
}

export interface Runner<Result, Progress> {
  /** Resolves once the Worker has loaded, so a job never waits on a fetch. */
  ready: Promise<void>;
  run(files: readonly File[], onProgress: (progress: Progress) => void): Job<Result>;
}

/** On the page: drives a Worker that called serve(). onMeter receives the Worker's own network counts. */
export function connect<Result, Progress>(
  worker: Worker,
  onMeter?: (counts: MeterCounts) => void,
): Runner<Result, Progress> {
  const jobs = new Map<
    number,
    { settle: (outcome: Outcome<Result>) => void; onProgress: (p: Progress) => void }
  >();
  let next = 0;
  let markReady = () => {};
  let failReady = (_error: Error) => {};
  const ready = new Promise<void>((resolve, reject) => {
    markReady = resolve;
    failReady = reject;
  });

  worker.addEventListener('message', (event: MessageEvent<Reply<Result, Progress>>) => {
    const reply = event.data;
    if (reply.ready) return markReady();
    if (reply.meter) onMeter?.(reply.meter);
    const job = reply.id === undefined ? undefined : jobs.get(reply.id);
    if (!job || reply.id === undefined) return;
    if (reply.progress) job.onProgress(reply.progress);
    if (reply.outcome) {
      jobs.delete(reply.id);
      job.settle(reply.outcome);
    }
  });
  worker.addEventListener('error', (event) => {
    event.preventDefault();
    failReady(new Error('The reader could not start.'));
    for (const job of jobs.values())
      job.settle({ status: 'failed', message: 'The reader stopped. Reload the page and try again.' });
    jobs.clear();
  });

  return {
    ready,
    run(files, onProgress) {
      const id = next++;
      const done = new Promise<Outcome<Result>>((settle) => jobs.set(id, { settle, onProgress }));
      worker.postMessage({ run: id, files: [...files] } satisfies Ask);
      return { done, cancel: () => worker.postMessage({ cancel: id } satisfies Ask) };
    },
  };
}
