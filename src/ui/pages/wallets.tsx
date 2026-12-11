import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import fixes from '../../data/fixes.json';
import type { Job } from '../../engine/export/jobs';
import type { ScanProgress } from '../../engine/export/keys';
import type { ReadNote } from '../../engine/export/read';
import { TELEGRAM_NO_OWNER } from '../../engine/export/telegram';
import { INCOMPLETE } from '../../engine/export/zip';
import { installMeter, primeAssets } from '../../engine/meter';
import { CHAIN_NAMES } from '../../engine/wallets/address';
import { createWalletScan } from '../../engine/wallets/client';
import {
  addressKey,
  type Listed,
  type ListRead,
  lookup,
  MAX_LISTED,
  NOT_DATA,
  PASTED,
  readList,
  type Spotted,
  type WalletScan,
} from '../../engine/wallets/scan';
import { useDrop } from '../export/drop';
import { count, Notes, plural, Reading } from '../export/parts';
import { Arrow, PRIVATE_FIELD, reveal } from '../keys/parts';
import { mount, useSite } from '../shell';
import { AddressCard, and, Missing, Picker, Summary } from '../wallets/parts';
import { SAMPLE_ADDRESS, sampleFiles } from '../wallets/sample';

// Installed before anything else runs, so every later request is seen.
const meter = installMeter();
const runner = createWalletScan((counts) => meter.absorb('worker', counts));
const ready = Promise.all([runner.ready, primeAssets(document)]);

const help = (id: string) => fixes.apps.find((app) => app.id === id)?.fixes.export;
const GET: { name: string; path: string[] | null; url?: string; link?: [text: string, label: string] }[] = [
  { name: 'ChatGPT', path: help('chatgpt')?.path ?? null, url: help('chatgpt')?.url },
  { name: 'Claude', path: help('claude')?.path ?? null, url: help('claude')?.url },
  // Takeout's own steps are generic; these name the three choices that matter here.
  { name: 'Gemini', path: ['Google Takeout', 'My Activity', 'JSON', '.zip'], url: help('gemini')?.url },
  // Telegram has no help page on its export; the link is the desktop app, the only one that exports.
  {
    name: 'Telegram',
    path: ['Telegram Desktop', 'Settings', 'Advanced', 'Export Telegram data', 'JSON'],
    url: 'https://desktop.telegram.org/',
    link: ['Get it', 'Get Telegram Desktop'],
  },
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
  | { state: 'done'; scan: WalletScan; sample: boolean }
  | { state: 'failed'; message: string; notes: ReadNote[] }
  | { state: 'stopped' };

const NO_FILES = "That folder holds no ZIP or JSON file. Drop the export's ZIP, or the JSON inside it.";
const EMPTY: ListRead = { addresses: [], unread: [], secret: [], over: 0 };

/** "Line 3", "Lines 3 and 5", "Lines 2, 3, 4 and 6 more" */
function lines(numbers: readonly number[]): string {
  const named = numbers.map((n) => count(n));
  const shown = named.length > 4 ? [...named.slice(0, 3), `${count(named.length - 3)} more`] : named;
  return `${numbers.length === 1 ? 'Line' : 'Lines'} ${and(shown)}`;
}

/** What the address box holds, in words. Never repeats a line: one could hold a key. */
function ListState({ own }: { own: ListRead }) {
  const chains = [...new Set(own.addresses.map((one) => CHAIN_NAMES[one.chain]))];
  return (
    <div className="list-state" id="list-state" data-testid="list-state" aria-live="polite">
      {own.secret.length > 0 && (
        <p className="list-warn" data-testid="list-warn">
          <span className="dot" />
          <span>
            {lines(own.secret)} {own.secret.length === 1 ? 'holds' : 'hold'} a seed phrase or a private key.
            Delete {own.secret.length === 1 ? 'it' : 'them'}: only addresses go here.
          </span>
        </p>
      )}
      {own.addresses.length > 0 && (
        <p>
          {plural(own.addresses.length, 'address', 'addresses')}: {and(chains)}.
          {own.over > 0 && ` Only the first ${MAX_LISTED} are looked for.`}
        </p>
      )}
      {own.unread.length > 0 && <p className="muted">No address on {lines(own.unread).toLowerCase()}.</p>}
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
          Its end is missing, which is how a download that stopped early looks; big exports often do. Wait for
          the new download to finish, then drop that file.
        </p>
      ) : (
        rest && <p className="hint">{rest}</p>
      )}
      <Notes notes={notes} />
    </div>
  );
}

function Result({
  scan,
  sample,
  own,
  picked,
  onToggle,
}: {
  scan: WalletScan;
  sample: boolean;
  own: ListRead;
  picked: ReadonlySet<string>;
  onToggle: (key: string) => void;
}) {
  // The sample's chats are made up: the person's own addresses are never looked up in them, so none reads as absent.
  const mine = sample ? EMPTY.addresses : own.addresses;
  // The person's own list first, then what they ticked, each once.
  const asked = useMemo(() => {
    const listed = new Set(mine.map((one) => one.key));
    const ticked = scan.addresses.flatMap((one): Listed[] => {
      const key = addressKey(one.address);
      return picked.has(key) && !listed.has(key) ? [{ address: one.address, chain: one.chain, key }] : [];
    });
    return [...mine, ...ticked];
  }, [mine, picked, scan]);
  const answer = useMemo(() => lookup(scan, asked), [scan, asked]);
  const candidates = useMemo(() => {
    const listed = new Set(mine.map((one) => one.key));
    return scan.addresses.filter((one) => one.yours && !listed.has(addressKey(one.address)));
  }, [scan, mine]);
  const found = answer.matches.filter((match): match is typeof match & { spotted: Spotted } =>
    Boolean(match.spotted),
  );
  const missing = answer.matches.filter((match) => !match.spotted);
  const owner = !scan.notes.some((note) => note.text === TELEGRAM_NO_OWNER);
  // Ticking an address in the picker adds a card and changes the numbers: a screen reader hears the new answer.
  const them = asked.length === 1 ? 'it' : 'them';
  const spoken = asked.length
    ? `${plural(asked.length, 'address', 'addresses')}: ${
        answer.chats ? `${plural(answer.chats, 'chat names', 'chats name')} ${them}` : `no chat names ${them}`
      }${answer.keys ? `, ${count(answer.keys)} ${answer.keys === 1 ? 'holds' : 'hold'} a key too` : ''}.`
    : '';

  return (
    <div className="found" data-testid="result">
      <p className="sr-only" aria-live="polite" data-testid="spoken">
        {spoken}
      </p>
      {sample && (
        <p className="sample-note">
          <span className="chip chip-c">Sample</span>
          Made-up chats, read the same way as a real export. The addresses are public test addresses from the
          Ethereum and Bitcoin specs.
        </p>
      )}
      <Summary scan={scan} answer={answer} asked={asked.length} />
      {!owner && (
        <p className="owner-note" data-testid="owner-note">
          <span className="dot" />
          This Telegram export doesn’t say which account is yours, so only Saved Messages count as your
          messages. Every message was still read for your addresses. To mark your own, use Export Telegram
          data with Account information ticked.
        </p>
      )}
      {candidates.length > 0 && (
        <Picker candidates={candidates} picked={picked} onToggle={onToggle} more={mine.length > 0} />
      )}
      {found.length > 0 && (
        <>
          <div className="flag-head">
            <div>
              <h3 className="h3">The chats that name {found.length === 1 ? 'it' : 'them'}</h3>
              <p className="hint">
                The chats that hold a key first, then the newest. Open each chat and delete it in the app; if
                it holds a key too, move the funds or revoke the key first. Anything next to an address there,
                a name, a city, a plan, is tied to it for as long as the chat is kept.
              </p>
            </div>
          </div>
          <ol className="addrs">
            {found.map((match) => (
              <AddressCard key={match.listed.key} match={match} scan={scan} sample={sample} />
            ))}
          </ol>
        </>
      )}
      {missing.length > 0 && <Missing matches={missing} />}
      {asked.length === 0 && (
        <p className="empty" data-testid="others">
          <span className="dot" />
          {candidates.length > 0
            ? 'Tick yours above, or paste them in step 1.'
            : scan.addresses.length === 0
              ? `No wallet addresses in ${scan.chats === 1 ? 'this chat' : `any of these ${count(scan.chats)} chats`}.`
              : `${plural(scan.addresses.length, 'address is', 'addresses are')} named here, none in your own messages. Paste yours in step 1 to look for them.`}
        </p>
      )}
      <Notes notes={scan.notes.filter((note) => note.text !== TELEGRAM_NO_OWNER)} />
    </div>
  );
}

function WalletsPage() {
  const site = useSite();
  const [view, setView] = useState<View>({ state: 'idle' });
  const [list, setList] = useState('');
  const [own, setOwn] = useState<ListRead>(EMPTY);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [pasted, setPasted] = useState('');
  const job = useRef<Job<WalletScan> | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const choose = useRef<HTMLButtonElement>(null);
  const foundRef = useRef<HTMLElement>(null);

  // The list is read as it is typed; the newest read wins.
  useEffect(() => {
    let live = true;
    void readList(list).then((read) => {
      if (live) setOwn(read);
    });
    return () => {
      live = false;
    };
  }, [list]);

  const start = useCallback(
    async (files: File[], sample = false) => {
      if (!site.isReady || !files.length) return;
      // Only one read at a time, and a file dropped now must not look read: say so, where the reading shows.
      if (job.current) return setView((now) => (now.state === 'busy' ? { ...now, late: true } : now));
      const dropped = files.map((file, id) => ({ id, name: file.name, size: file.size }));
      setPicked(new Set());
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
          `No ChatGPT, Claude, Gemini or Telegram chats in ${names.length === 1 ? 'this file' : 'these files'}.`;
        // Nothing was read: a web page's advice is what the person needs now, not its name in the skipped list.
        const rest = notes
          .filter((note) => note.text !== message)
          .map((note) => (note.text === NOT_DATA ? { file: note.file, text: note.text, fatal: true } : note));
        setView({ state: 'failed', message, notes: rest });
      } else {
        setView({ state: 'done', scan: outcome.result, sample });
        // The sample's own address is ticked, so its chats show at once.
        if (sample) setPicked(new Set([addressKey(SAMPLE_ADDRESS)]));
      }
    },
    [site.isReady],
  );

  const over = useDrop(
    useCallback(
      (files: File[], folder: boolean) => {
        if (files.length || !folder) return void start(files);
        if (job.current) return;
        setView({ state: 'failed', message: NO_FILES, notes: [] });
      },
      [start],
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

  const toggle = useCallback(
    (key: string) =>
      setPicked((now) => {
        const next = new Set(now);
        if (!next.delete(key)) next.add(key);
        return next;
      }),
    [],
  );

  const busy = view.state === 'busy';
  const listCount = own.addresses.length ? plural(own.addresses.length, 'address', 'addresses') : 'Empty';

  return (
    <main className="page tool wallets">
      <header className="page-head">
        <p className="kicker">Wallet finder</p>
        <h1 className="h1">
          Which chats name your <em>wallet</em>.
        </h1>
        <p className="lede">
          An address is public, and so is every payment it ever made. A chat that puts your name or your plans
          next to it ties all of that to you, key or no key. Drop your ChatGPT, Claude, Gemini or Telegram
          export and see every chat that names your addresses, and what sits next to them. Nothing leaves this
          tab.
        </p>
      </header>

      <section className="section" aria-labelledby="list-title">
        <div className="section-head">
          <span className="step">1</span>
          <h2 className="h2" id="list-title">
            Paste your addresses.
          </h2>
        </div>
        <div className="split">
          <div>
            <label className="field-label" htmlFor="addresses">
              <span className="label">Your addresses</span>
              <span className="label field-count">{listCount}</span>
            </label>
            <textarea
              id="addresses"
              className="paste paste-list"
              data-testid="addresses"
              value={list}
              placeholder={'One per line:\n0x…\nbc1…\na Solana address\nyourname.eth'}
              aria-describedby="list-state list-hint"
              onChange={(event) => setList(event.target.value)}
              {...PRIVATE_FIELD}
            />
            <ListState own={own} />
            <p className="hint" id="list-hint">
              Or leave it empty: once your chats are read, pick yours from the addresses in your own messages.
              The list lives in this tab only and is never saved.
            </p>
          </div>

          <aside className="side" aria-label="What counts as an address">
            <h3 className="label">What it looks for</h3>
            <ol className="notes">
              <li>Ethereum-style addresses: 0x and 40 characters, the same on every chain that uses them.</li>
              <li>Bitcoin addresses, bc1…, 1… and 3…, with their checksum checked.</li>
              <li>Solana addresses, and ENS names such as yourname.eth.</li>
              <li>
                It looks nothing up, so an ENS name and the address it points to are two entries: list both.
              </li>
            </ol>
          </aside>
        </div>
      </section>

      <section className="section" aria-labelledby="drop-title">
        <div className="section-head">
          <span className="step">2</span>
          <h2 className="h2" id="drop-title">
            Drop your chats.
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
                  found={(n) => (n ? `${plural(n, 'address', 'addresses')} so far.` : 'No addresses so far.')}
                />
              ) : (
                <div className="drop-idle">
                  <p className="drop-title">{over ? 'Let go to read them' : 'Drop your exports here'}</p>
                  <p className="drop-text">
                    The ZIP from ChatGPT, Claude or Google Takeout, unzipped or not, or Telegram’s
                    result.json. Several at once are fine.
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
                      onClick={() => void start(sampleFiles(), true)}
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
                  void start(files);
                }}
              />
            </div>
            <p className="hint">
              The sample is seven made-up chats from ChatGPT, Claude and Telegram. Its addresses are public
              test addresses, and one chat holds the public BIP-39 test phrase.
            </p>
            <details className="paste-chat" data-testid="paste-chat">
              <summary>Or paste a chat</summary>
              <label className="field-label" htmlFor="chat">
                <span className="label">One chat, as text</span>
                <span className="label field-count">
                  {pasted ? plural(pasted.length, 'character', 'characters') : 'Empty'}
                </span>
              </label>
              <textarea
                id="chat"
                className="paste"
                data-testid="chat-input"
                value={pasted}
                placeholder="Paste a whole chat, or the part you want read."
                onChange={(event) => setPasted(event.target.value)}
                {...PRIVATE_FIELD}
              />
              <div className="actions">
                <button
                  type="button"
                  className="btn btn-accent"
                  data-testid="read-chat"
                  disabled={!site.isReady || !pasted.trim()}
                  aria-disabled={busy || undefined}
                  onClick={() => void start([new File([pasted], PASTED, { type: 'text/plain' })])}
                >
                  Read this chat
                </button>
              </div>
              <p className="hint">A chat saved as a .txt or .md file can be dropped above instead.</p>
            </details>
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
                      aria-label={entry.link?.[1] ?? `${entry.name} help page`}
                    >
                      {entry.link?.[0] ?? 'Help'}
                      <Arrow />
                    </a>
                  )}
                </li>
              ))}
            </ul>
            <p className="hint">
              ChatGPT and Claude email you a link to a ZIP. In Takeout, pick only My Activity, as JSON, with
              Gemini Apps. Telegram exports from its desktop app only: tick Personal chats and Private groups,
              untick Only my messages under Private groups so what others posted is in it, untick photos,
              videos and files, and pick Machine-readable JSON.
            </p>
            <h3 className="label notes-title">What happens when you drop it</h3>
            <ol className="notes">
              <li>
                The files are read here, in this tab, a piece at a time, so a big export never freezes it.
              </li>
              <li>
                Every address in every message is found: yours, the app’s and other people’s in a group.
              </li>
              <li>Keys next to an address show masked. The files stay on your device.</li>
              <li>
                The meter at the top counts every request: <b>{site.reading.requests}</b> so far.
              </li>
            </ol>
          </aside>
        </div>
      </section>

      <section className="section" ref={foundRef} tabIndex={-1} aria-labelledby="found-title">
        <div className="section-head">
          <span className="step">3</span>
          <h2 className="h2" id="found-title">
            Where they appear.
          </h2>
        </div>
        {view.state === 'done' ? (
          <Result scan={view.scan} sample={view.sample} own={own} picked={picked} onToggle={toggle} />
        ) : view.state === 'failed' ? (
          <Failure message={view.message} notes={view.notes} />
        ) : (
          <p className="empty">
            <span className="dot" />
            {view.state === 'busy'
              ? 'Reading. The chats that name your addresses show here when it ends.'
              : view.state === 'stopped'
                ? 'Stopped before the end, and nothing was kept. Drop the files again to read them.'
                : 'Nothing read yet. Drop your chats in step 2, or try the sample.'}
          </p>
        )}
      </section>

      <section className="section" aria-labelledby="reads-title">
        <div className="section-head">
          <span className="step">4</span>
          <h2 className="h2" id="reads-title">
            What it reads.
          </h2>
        </div>
        <div className="reads">
          <div className="read-app">
            <h3 className="read-app-name">ChatGPT, Claude and Gemini</h3>
            <p>
              Every message in the export, yours and the app’s, including the ones you edited away. Gemini
              comes from Google Takeout, grouped by day.
            </p>
          </div>
          <div className="read-app">
            <h3 className="read-app-name">Telegram</h3>
            <p>
              Every chat, group and Saved Messages in Telegram Desktop’s export. Your messages there are the
              ones it counts as yours.
            </p>
          </div>
          <div className="read-app">
            <h3 className="read-app-name">Nothing else</h3>
            <p>
              Only the files you drop, here in this tab. It looks up no balance, no wallet and no name behind
              an address.
            </p>
          </div>
        </div>
        <p className="fine">
          It finds addresses in the text of your chats, not in pictures. Keys next to one are masked by the{' '}
          <a href="/keys/">key finder</a>’s checks. Read each result before you act on it. A chat that is in
          two exports counts once.
        </p>
      </section>
    </main>
  );
}

mount('wallets', { meter, scanner: null, ready }, <WalletsPage />);
