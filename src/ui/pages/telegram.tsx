import { useCallback, useEffect, useRef, useState } from 'react';
import type { Job } from '../../engine/export/jobs';
import type { ScanProgress } from '../../engine/export/keys';
import type { ReadNote } from '../../engine/export/read';
import {
  TELEGRAM_DAMAGED,
  TELEGRAM_DROP,
  TELEGRAM_ENDS_EARLY,
  TELEGRAM_NO_OWNER,
} from '../../engine/export/telegram';
import { INCOMPLETE } from '../../engine/export/zip';
import { installMeter, primeAssets } from '../../engine/meter';
import { createTelegramScan } from '../../engine/telegram/client';
import type { TelegramScan } from '../../engine/telegram/scan';
import { useDrop } from '../export/drop';
import { count, Notes, plural, Reading } from '../export/parts';
import { Arrow, reveal } from '../keys/parts';
import { mount, useSite } from '../shell';
import { ChatCard, Summary } from '../telegram/parts';
import { sampleFiles } from '../telegram/sample';

// Installed before anything else runs, so every later request is seen.
const meter = installMeter();
const runner = createTelegramScan((counts) => meter.absorb('worker', counts));
const ready = Promise.all([runner.ready, primeAssets(document)]);

const DESKTOP = 'https://desktop.telegram.org/';

interface Dropped {
  id: number;
  name: string;
  size: number;
}

type View =
  | { state: 'idle' }
  | { state: 'busy'; files: Dropped[]; progress: ScanProgress | null }
  | { state: 'done'; scan: TelegramScan; sample: boolean }
  | { state: 'failed'; message: string; notes: ReadNote[] }
  | { state: 'stopped' };

const NO_FILES =
  'That folder holds no result.json. Export again with the format set to Machine-readable JSON, then drop the new folder.';

function Result({ scan, sample }: { scan: TelegramScan; sample: boolean }) {
  const owner = !scan.notes.some((note) => note.text === TELEGRAM_NO_OWNER);
  const others = scan.chats - scan.flagged.length;
  const cut = scan.notes.some((note) => note.text === TELEGRAM_ENDS_EARLY || note.text === TELEGRAM_DAMAGED);
  return (
    <div className="found" data-testid="result">
      {sample && (
        <p className="sample-note">
          <span className="chip chip-c">Sample</span>
          Made-up chats, read the same way as a real export. Drop your own in step 1.
        </p>
      )}
      <Summary scan={scan} owner={owner} />
      {!owner && scan.flagged.length > 0 && (
        <p className="owner-note" data-testid="owner-note">
          <span className="dot" />
          {TELEGRAM_NO_OWNER} To mark your own, use Export Telegram data with Account information ticked.
        </p>
      )}
      {/* Right under the numbers: a file read only in part changes what they mean. */}
      <Notes notes={scan.notes.filter((note) => note.text !== TELEGRAM_NO_OWNER)} />
      {scan.flagged.length > 0 && (
        <>
          <div className="flag-head">
            <div>
              <h3 className="h3">{plural(scan.flagged.length, 'chat', 'chats')} held a key</h3>
              <p className="hint">
                {scan.flagged.length > 1 && 'Saved Messages first, then the newest. '}For each key, move the
                funds or revoke it first, then delete the message: a copy may survive somewhere.
              </p>
            </div>
          </div>
          <ol className="chats">
            {scan.flagged.map((chat) => (
              <ChatCard key={chat.id} chat={chat} owner={owner} />
            ))}
          </ol>
        </>
      )}
      <p className="empty" data-testid="others">
        <span className="dot" />
        {scan.flagged.length === 0
          ? `No keys in ${scan.chats === 1 ? 'this chat' : `any of these ${count(scan.chats)} chats`}.`
          : others > 0
            ? `No keys in ${plural(others, 'other chat', 'other chats')}.`
            : `${scan.chats === 1 ? 'This chat' : cut ? 'Every chat read' : 'Every chat here'} held a key.`}
      </p>
      {!sample && (
        <p className="hint done-hint">
          Done here? Delete the export folder too. It holds every message as plain text, keys included.
        </p>
      )}
    </div>
  );
}

/** The first sentence is the headline; the rest says what to do. */
function Failure({ message, notes }: { message: string; notes: ReadNote[] }) {
  const [, title = message, rest = ''] = /^(.+?\.) (.+)$/s.exec(message) ?? [];
  return (
    <div className="fail" data-testid="failure">
      <p className="fail-title">{title}</p>
      {message === INCOMPLETE ? (
        <p className="hint">
          Its end is missing, which is how a ZIP that stopped early looks. Zip the export folder again, or
          drop result.json on its own.
        </p>
      ) : (
        rest && <p className="hint">{rest}</p>
      )}
      <Notes notes={notes} />
    </div>
  );
}

function TelegramPage() {
  const site = useSite();
  const [view, setView] = useState<View>({ state: 'idle' });
  const job = useRef<Job<TelegramScan> | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const choose = useRef<HTMLButtonElement>(null);
  const foundRef = useRef<HTMLElement>(null);

  const read = useCallback(
    async (files: File[], sample = false) => {
      if (!site.isReady || job.current || !files.length) return;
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
        // One file: its own problem is the headline. Several: each one's problem is listed under it.
        const { notes, files: names } = outcome.result;
        const message =
          (names.length === 1 && notes.find((note) => note.fatal)?.text) ||
          `No Telegram chats in ${names.length === 1 ? 'this file' : 'these files'}. ${TELEGRAM_DROP}`;
        setView({ state: 'failed', message, notes: notes.filter((note) => note.text !== message) });
      } else setView({ state: 'done', scan: outcome.result, sample });
      reveal(foundRef.current);
    },
    [site.isReady],
  );

  const over = useDrop(
    useCallback(
      (files: File[], folder: boolean) => {
        if (files.length || !folder) return void read(files);
        if (job.current) return;
        setView({ state: 'failed', message: NO_FILES, notes: [] });
        reveal(foundRef.current);
      },
      [read],
    ),
  );

  // After Stop, the keyboard lands back on the button that starts a new read.
  useEffect(() => {
    if (view.state === 'stopped') choose.current?.focus();
  }, [view.state]);

  const busy = view.state === 'busy';

  return (
    <main className="page tool telegram">
      <header className="page-head">
        <p className="kicker">Telegram scan</p>
        <h1 className="h1">
          The seed phrases sitting in your <em>Telegram</em>.
        </h1>
        <p className="lede">
          Saved Messages is where people keep them. Drop Telegram Desktop’s export and Faxeum reads every
          message for seed phrases, private keys and API keys, then shows where each one sits. Nothing leaves
          this tab.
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
                <Reading files={view.files} progress={view.progress} onStop={() => job.current?.cancel()} />
              ) : (
                <div className="drop-idle">
                  <p className="drop-title">{over ? 'Let go to read it' : 'Drop your export here'}</p>
                  <p className="drop-text">
                    The folder Telegram Desktop’s export makes, or result.json inside it. Zipped works too,
                    and so does one chat’s own export.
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
              The sample is four made-up chats. Saved Messages holds the public BIP-39 test phrase, and two
              chats hold keys that are plainly fake.
            </p>
          </div>

          <aside className="side" aria-label="How to get your export">
            <h3 className="label">Get your export</h3>
            <ol className="steps get">
              <li>
                Open Telegram Desktop on a computer. The phone apps can’t export.{' '}
                <a className="get-link" href={DESKTOP} target="_blank" rel="noopener noreferrer">
                  Get it
                  <Arrow />
                </a>
              </li>
              <li>
                <span className="path">
                  <span>Settings</span>
                  <span>Advanced</span>
                  <span>Export Telegram data</span>
                </span>
              </li>
              <li>
                Tick <b>Personal chats</b> and <b>Private groups</b>, and under Private groups untick{' '}
                <b>Only my messages</b>, so what others posted there is checked too. Saved Messages comes with
                Personal chats.
              </li>
              <li>
                Tick <b>Bot chats</b> too if a trading bot ever showed you a wallet key.
              </li>
              <li>Untick photos, videos and files, so the export stays small.</li>
              <li>
                Set the format to <b>Machine-readable JSON</b>, then Export.
              </li>
              <li>
                Drop the folder it makes, or <b>result.json</b> inside it.
              </li>
            </ol>
            <h3 className="label notes-title">What happens when you drop it</h3>
            <ol className="notes">
              <li>
                The file is read here, in this tab, a piece at a time, so a big export never freezes it.
              </li>
              <li>Every message gets the key finder’s checks, yours and everyone else’s.</li>
              <li>Results show masked previews only. The keys stay in the file on your device.</li>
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
          <Failure message={view.message} notes={view.notes} />
        ) : (
          <p className="empty">
            <span className="dot" />
            {view.state === 'busy'
              ? 'Reading. The chats that held a key show here when it ends.'
              : view.state === 'stopped'
                ? 'Stopped before the end, and nothing was kept. Drop the file again to read it.'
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
            <h3 className="read-app-name">Saved Messages</h3>
            <p>Every note you sent yourself. All of it is yours, so every key in it is listed as yours.</p>
          </div>
          <div className="read-app">
            <h3 className="read-app-name">Chats, groups and bots</h3>
            <p>
              Your messages and everyone else’s, a bot’s included, captions too. Each key names who wrote it,
              so you know whose it is to change.
            </p>
          </div>
          <div className="read-app">
            <h3 className="read-app-name">Not in the export</h3>
            <p>
              Secret chats, which live only on the devices that started them, and any text inside photos,
              voice messages or files. Other people’s messages in groups exported with Only my messages
              ticked.
            </p>
          </div>
        </div>
        <p className="fine">
          It finds the patterns the <a href="/keys/">key finder</a> lists, in each message’s latest text. Read
          each result before you act on it. A chat that is in two exports counts once.
        </p>
      </section>
    </main>
  );
}

mount('telegram', { meter, scanner: null, ready }, <TelegramPage />);
