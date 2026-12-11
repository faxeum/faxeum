import { useCallback, useEffect, useRef, useState } from 'react';
import fixes from '../../data/fixes.json';
import { createExportScan } from '../../engine/export/client';
import type { Job } from '../../engine/export/jobs';
import { cleanupList, type ExportScan, type ScanProgress } from '../../engine/export/keys';
import type { ReadNote } from '../../engine/export/read';
import { INCOMPLETE } from '../../engine/export/zip';
import { installMeter, primeAssets } from '../../engine/meter';
import { useDrop } from '../export/drop';
import { ChatCard, count, MaybeChats, Notes, plural, Reading, Summary } from '../export/parts';
import { sampleFiles } from '../export/sample';
import { Arrow, reveal } from '../keys/parts';
import { mount, useSite } from '../shell';

// Installed before anything else runs, so every later request is seen.
const meter = installMeter();
const runner = createExportScan((counts) => meter.absorb('worker', counts));
const ready = Promise.all([runner.ready, primeAssets(document)]);

const help = (id: string) => fixes.apps.find((app) => app.id === id)?.fixes.export;
const GET = [
  { name: 'ChatGPT', path: help('chatgpt')?.path ?? null, url: help('chatgpt')?.url },
  { name: 'Claude', path: help('claude')?.path ?? null, url: help('claude')?.url },
  // Takeout's own steps are generic; these name the three choices that matter here.
  { name: 'Gemini', path: ['Google Takeout', 'My Activity', 'JSON', '.zip'], url: help('gemini')?.url },
];

interface Dropped {
  id: number;
  name: string;
  size: number;
}

type View =
  | { state: 'idle' }
  /** late: files were dropped while it read; they are not read, and the person is told so. */
  | { state: 'busy'; files: Dropped[]; progress: ScanProgress | null; late?: true }
  | { state: 'done'; scan: ExportScan; sample: boolean }
  | { state: 'failed'; message: string; notes: ReadNote[] }
  | { state: 'stopped' };

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

const NO_FILES = "That folder holds no ZIP or JSON file. Drop the export's ZIP, or the JSON inside it.";

function Result({ scan, sample }: { scan: ExportScan; sample: boolean }) {
  const others = scan.chats - scan.flagged.length;
  // A file that couldn't be read, or only in part, is said before the numbers, which would look whole without it.
  // Files that simply hold no chats (a user.json beside the export) were read: they stay a quiet line at the end.
  const partial = scan.notes.some((note) => !note.skipped);
  const read = partial ? ', in what could be read' : '';
  const save = () =>
    download(
      `faxeum-cleanup-list-${new Date().toISOString().slice(0, 10)}.md`,
      cleanupList(scan, Date.now(), sample),
    );
  return (
    <div className="found" data-testid="result">
      {sample && (
        <p className="sample-note">
          <span className="chip chip-c">Sample</span>
          Made-up chats, read the same way as a real export. Drop your own in step 1.
        </p>
      )}
      {partial && (
        <div className="partial" data-testid="partial">
          <p className="partial-title">Not everything was read:</p>
          <Notes notes={scan.notes} />
        </div>
      )}
      <Summary scan={scan} />
      {scan.flagged.length > 0 && (
        <>
          <div className="flag-head">
            <div>
              <h3 className="h3">{plural(scan.flagged.length, 'chat', 'chats')} held a key</h3>
              <p className="hint">
                Newest first. For each one, revoke the key or move the funds first, then delete the chat: a
                copy may survive somewhere. The cleanup list is a Markdown file with the same chats, links and
                steps, every key masked.
              </p>
            </div>
            <button type="button" className="btn btn-accent" data-testid="cleanup" onClick={save}>
              Download the cleanup list
            </button>
          </div>
          <ol className="chats">
            {scan.flagged.map((chat) => (
              <ChatCard key={`${chat.app}:${chat.id}`} chat={chat} sample={sample} />
            ))}
          </ol>
        </>
      )}
      <p className="empty" data-testid="others">
        <span className="dot" />
        {scan.flagged.length === 0
          ? `No keys in ${scan.chats === 1 ? 'this chat' : `any of these ${count(scan.chats)} chats`}${read}.`
          : others > 0
            ? `No keys in ${plural(others, 'other chat', 'other chats')}${read}.`
            : `${scan.chats === 1 ? 'This chat' : 'Every chat here'} held a key.`}
      </p>
      <MaybeChats chats={scan.maybe} />
      {!partial && <Notes notes={scan.notes} />}
    </div>
  );
}

function ExportPage() {
  const site = useSite();
  const [view, setView] = useState<View>({ state: 'idle' });
  const job = useRef<Job<ExportScan> | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const choose = useRef<HTMLButtonElement>(null);
  const foundRef = useRef<HTMLElement>(null);

  const read = useCallback(
    async (files: File[], sample = false) => {
      if (!site.isReady || !files.length) return;
      // Only one read at a time, and a file dropped now must not look read: say so, where the reading shows.
      if (job.current) return setView((now) => (now.state === 'busy' ? { ...now, late: true } : now));
      const dropped = files.map((file, id) => ({ id, name: file.name, size: file.size }));
      setView({ state: 'busy', files: dropped, progress: null });
      const run = runner.run(files, (progress) =>
        setView((now) => (now.state === 'busy' ? { ...now, progress } : now)),
      );
      job.current = run;
      const outcome = await run.done;
      job.current = null;
      if (outcome.status === 'cancelled') return setView({ state: 'stopped' });
      if (outcome.status === 'failed') setView({ state: 'failed', message: outcome.message, notes: [] });
      else if (outcome.result.chats === 0) {
        // One file: its own problem is the headline, not the plain "no chats" that follows any problem; that
        // line then goes. Several: each one's problem is listed under the plain line.
        const { notes, files: names } = outcome.result;
        const own =
          names.length === 1
            ? (notes.find((note) => !note.skipped) ?? notes.find((note) => note.fatal))
            : undefined;
        const message =
          own?.text ??
          `No ChatGPT, Claude or Gemini chats in ${names.length === 1 ? 'this file' : 'these files'}.`;
        const rest = notes.filter((note) => note !== own && !(own && !own.skipped && note.skipped));
        setView({ state: 'failed', message, notes: rest });
      } else setView({ state: 'done', scan: outcome.result, sample });
    },
    [site.isReady],
  );

  const over = useDrop(
    useCallback(
      (files: File[], folder: boolean) => {
        if (files.length || !folder) return void read(files);
        if (job.current) return;
        setView({ state: 'failed', message: NO_FILES, notes: [] });
      },
      [read],
    ),
  );

  // Each new result or failure, once it is drawn: aimed before, the scroll landed short of it on a phone, as the
  // drop zone, a row per file while it read, shrank back.
  const ended = view.state === 'done' || view.state === 'failed' ? view : null;
  useEffect(() => {
    if (ended) reveal(foundRef.current);
  }, [ended]);

  // After Stop, the keyboard lands back on the button that starts a new read.
  useEffect(() => {
    if (view.state === 'stopped') choose.current?.focus();
  }, [view.state]);

  const busy = view.state === 'busy';

  return (
    <main className="page tool export">
      <header className="page-head">
        <p className="kicker">Export scan</p>
        <h1 className="h1">
          Every chat you ever had, <em>scanned</em>.
        </h1>
        <p className="lede">
          Drop your ChatGPT, Claude or Gemini export. Faxeum reads every chat in it for seed phrases, private
          keys and API keys, and links you to each chat that held one. Nothing leaves this tab.
        </p>
      </header>

      <section className="section" aria-labelledby="drop-title">
        <div className="section-head">
          <span className="step">1</span>
          <h2 className="h2" id="drop-title">
            Drop your export.
          </h2>
        </div>
        <div className="split">
          <div>
            <div
              className="drop"
              data-testid="drop"
              data-over={(over && !busy) || undefined}
              data-busy={busy || undefined}
            >
              {view.state === 'busy' ? (
                <Reading
                  files={view.files}
                  progress={view.progress}
                  late={view.late}
                  onStop={() => job.current?.cancel()}
                />
              ) : (
                <div className="drop-idle">
                  <p className="drop-title">{over ? 'Let go to read it' : 'Drop your export here'}</p>
                  <p className="drop-text">
                    The ZIP from ChatGPT, Claude or Google Takeout, unzipped or not. Several at once are fine.
                  </p>
                  <div className="actions">
                    <button
                      ref={choose}
                      type="button"
                      className="btn btn-accent"
                      data-testid="choose"
                      disabled={!site.isReady}
                      onClick={() => input.current?.click()}
                    >
                      Choose files
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      data-testid="sample"
                      disabled={!site.isReady}
                      onClick={() => void read(sampleFiles(), true)}
                    >
                      Try a sample
                    </button>
                  </div>
                  {view.state === 'stopped' && (
                    <p className="status" aria-hidden="true">
                      Stopped. Nothing was kept.
                    </p>
                  )}
                </div>
              )}
              {/* Mounted in every state, so a screen reader hears the change to "stopped". */}
              <p className="sr-only" aria-live="polite">
                {view.state === 'stopped' ? 'Stopped. Nothing was kept.' : ''}
              </p>
              <input
                ref={input}
                type="file"
                multiple
                hidden
                data-testid="file-input"
                onChange={(event) => {
                  const files = [...(event.target.files ?? [])];
                  event.target.value = '';
                  void read(files);
                }}
              />
            </div>
            <p className="hint">
              The sample is five made-up chats. Three hold the public BIP-39 test phrase or a key that is
              plainly fake.
            </p>
          </div>

          <aside className="side" aria-label="How to get your export">
            <h3 className="label">Get your export</h3>
            <ul className="paths">
              {GET.map((entry) => (
                <li key={entry.name}>
                  <span className="label">{entry.name}</span>
                  {entry.path ? (
                    <span className="path">
                      {entry.path.map((step) => (
                        <span key={step}>{step}</span>
                      ))}
                    </span>
                  ) : (
                    <span className="path path-none">Steps on its help page</span>
                  )}
                  {entry.url && (
                    <a
                      href={entry.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`${entry.name} help page`}
                    >
                      Help
                      <Arrow />
                    </a>
                  )}
                </li>
              ))}
            </ul>
            <p className="hint">
              ChatGPT and Claude email you a link to a ZIP. In Takeout, pick only My Activity, set its format
              to JSON and its data to Gemini Apps, and choose .zip. Meta AI has no export to read yet.
            </p>
            <h3 className="label notes-title">What happens when you drop it</h3>
            <ol className="notes">
              <li>
                The files are read here, in this tab, a piece at a time, so a big export never freezes it.
              </li>
              <li>Every chat gets the key finder's checks, including the messages you edited later.</li>
              <li>Results show masked previews only. The keys stay in the files on your device.</li>
              <li>
                The meter at the top counts every request: <b>{site.reading.requests}</b> so far.
              </li>
            </ol>
          </aside>
        </div>
      </section>

      <section className="section" ref={foundRef} tabIndex={-1} aria-labelledby="found-title">
        <div className="section-head">
          <span className="step">2</span>
          <h2 className="h2" id="found-title">
            What it found.
          </h2>
        </div>
        {view.state === 'done' ? (
          <Result scan={view.scan} sample={view.sample} />
        ) : view.state === 'failed' ? (
          <div className="fail" data-testid="failure">
            <p className="fail-title">{view.message}</p>
            {view.message === INCOMPLETE && (
              <p className="hint">
                Its end is missing, which is how a download that stopped early looks; big exports often do.
                Wait for the new download to finish, then drop that file.
              </p>
            )}
            <Notes notes={view.notes} />
          </div>
        ) : (
          <p className="empty">
            <span className="dot" />
            {view.state === 'busy'
              ? 'Reading. The chats that held a key show here when it ends.'
              : view.state === 'stopped'
                ? 'Stopped before the end, and nothing was kept. Drop the files again to read them.'
                : 'Nothing read yet. Drop an export in step 1, or try the sample.'}
          </p>
        )}
      </section>

      <section className="section" aria-labelledby="reads-title">
        <div className="section-head">
          <span className="step">3</span>
          <h2 className="h2" id="reads-title">
            What it reads.
          </h2>
        </div>
        <div className="reads">
          <div className="read-app">
            <h3 className="read-app-name">ChatGPT</h3>
            <p>
              Every message, including the versions you edited away: the export keeps them on side branches,
              and so does the scan.
            </p>
          </div>
          <div className="read-app">
            <h3 className="read-app-name">Claude</h3>
            <p>
              Every message, the text of the files you attached (an .env file lands there), and what Claude's
              tools wrote and read.
            </p>
          </div>
          <div className="read-app">
            <h3 className="read-app-name">Gemini</h3>
            <p>
              Your prompts and its answers, from My Activity in Google Takeout. Takeout has no chats, so they
              are grouped by day.
            </p>
          </div>
        </div>
        <p className="fine">
          It finds the patterns the <a href="/keys/">key finder</a> lists and reads text only, not images or
          voice. Read each result before you act on it. A chat that is in two exports counts once.
        </p>
      </section>
    </main>
  );
}

mount('export', { meter, scanner: null, ready }, <ExportPage />);
