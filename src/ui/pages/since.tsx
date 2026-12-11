import {
  type ChangeEvent,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { appName } from '../../engine/audit/prompts';
import { installMeter, primeAssets } from '../../engine/meter';
import { compareCopies, inOrder } from '../../engine/since/compare';
import { CopyError, MAX_COPY_BYTES, readCopy, type SinceCopy } from '../../engine/since/read';
import { samCopies } from '../../engine/since/sample';
import { reveal } from '../keys/parts';
import { mount, useSite } from '../shell';
import { count, date, list, Result } from '../since/result';
import { day } from '../watch/time';

// Installed before anything else runs, so every later request is seen. Comparing two copies takes
// milliseconds, so it runs here; there is no Worker to load.
const meter = installMeter();
const ready = primeAssets(document);

type Slot =
  | { state: 'empty' }
  | { state: 'loaded'; name: string; copy: SinceCopy }
  | { state: 'error'; name: string; problem: string };
type Slots = [Slot, Slot];
type Place = 0 | 1;
type Note = { text: string; quiet?: boolean };

const EMPTY: Slot = { state: 'empty' };
const TITLES = ['Your earlier copy', 'Your new copy'] as const;
const megabytes = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`;

async function load(file: File): Promise<Slot> {
  const name = file.name || 'copy';
  if (file.size > MAX_COPY_BYTES)
    return {
      state: 'error',
      name,
      problem: `This file is ${megabytes(file.size)}, far too big for a Faxeum copy. Drop the .json or .md copy you saved in step 4 of the audit.`,
    };
  try {
    return { state: 'loaded', name, copy: await readCopy(await file.text(), file.lastModified) };
  } catch (error) {
    return {
      state: 'error',
      name,
      problem:
        error instanceof CopyError
          ? error.message
          : "This file couldn't be read. Drop the .json or .md copy you saved in step 4 of the audit.",
    };
  }
}

function CopyIcon() {
  return (
    <svg className="drop-icon" viewBox="0 0 48 48" aria-hidden="true">
      <path d="M13 5h16l9 9v29H13z" />
      <path d="M29 5v9h9M19 23h13M19 29h13M19 35h8" />
    </svg>
  );
}

function Zone({
  place,
  slot,
  dragging,
  over,
  disabled,
  onFiles,
  onRemove,
}: {
  place: Place;
  slot: Slot;
  dragging: boolean;
  over: boolean;
  disabled: boolean;
  onFiles: (files: File[], place: Place) => void;
  onRemove: (place: Place) => void;
}) {
  const id = `copy-${place}`;
  const choose = (event: ChangeEvent<HTMLInputElement>) => {
    onFiles([...(event.target.files ?? [])], place);
    // The same file can be chosen again.
    event.target.value = '';
  };
  return (
    <div className="slot" data-slot={place} data-state={slot.state} data-testid="slot">
      <input
        id={id}
        className="sr-only slot-input"
        type="file"
        multiple
        disabled={disabled}
        data-testid="file"
        aria-describedby="copies-hint"
        onChange={choose}
      />
      <label className="drop" htmlFor={id} data-ready={dragging || undefined} data-over={over || undefined}>
        <span className="label slot-title">{TITLES[place]}</span>
        {slot.state === 'loaded' ? (
          <span className="slot-body">
            <b className="slot-date">{day(slot.copy.created)}</b>
            <span className="slot-name">{slot.name}</span>
            <span className="slot-meta">
              {slot.copy.facts.length
                ? `${count(slot.copy.facts.length, 'fact')} from ${list(slot.copy.apps.map(appName))}`
                : 'No facts in this copy'}
            </span>
          </span>
        ) : slot.state === 'error' ? (
          <span className="slot-body" data-testid="problem">
            <span className="slot-name">
              <span className="chip chip-warn">Not read</span> {slot.name}
            </span>
            <span className="slot-problem">{slot.problem}</span>
          </span>
        ) : (
          <span className="slot-body slot-empty">
            <CopyIcon />
            <b>Drop it here</b>
            <span>or choose the file</span>
          </span>
        )}
      </label>
      {slot.state !== 'empty' && (
        <button
          type="button"
          className="btn btn-sm btn-ghost slot-remove"
          aria-label={`Remove ${TITLES[place].toLowerCase()}`}
          onClick={() => onRemove(place)}
        >
          Remove
        </button>
      )}
    </div>
  );
}

function Since() {
  const site = useSite();
  const [slots, setSlots] = useState<Slots>([EMPTY, EMPTY]);
  // What the status line says. Quiet: a box already shows it, so only screen readers hear it.
  const [note, setNote] = useState<Note | null>(null);
  const [dragging, setDragging] = useState(false);
  const [over, setOver] = useState<Place | null>(null);
  // Counts comparisons, so each new one draws afresh and its scan line runs again.
  const [round, setRound] = useState(0);
  const resultRef = useRef<HTMLElement>(null);
  // Every change goes through commit, so a read that finishes later starts from the latest slots.
  const current = useRef<Slots>(slots);
  const tokens = useRef([0, 0]);

  const commit = (next: Slots) => {
    current.current = next;
    setSlots(next);
  };

  // The same words twice leave the live region as it was, so screen readers stay silent: clear it, then refill.
  const said = useRef<string | null>(null);
  const sayTimer = useRef(0);
  const say = (next: Note | null) => {
    window.clearTimeout(sayTimer.current);
    const again = next !== null && next.text === said.current;
    said.current = next?.text ?? null;
    setNote(again ? null : next);
    if (again) sayTimer.current = window.setTimeout(() => setNote(next), 100);
  };

  async function take(files: readonly File[], place: Place | null) {
    if (!files.length) return;
    if (files.length > 2) {
      say({ text: 'Drop two copies at most: your earlier one and your new one.' });
      return;
    }
    // Two files fill both boxes. One goes where it was dropped, else in the first box still waiting.
    const places: Place[] =
      files.length === 2 ? [0, 1] : [place ?? (current.current[0].state === 'loaded' ? 1 : 0)];
    const ids = places.map((at) => ++tokens.current[at]);
    const read = await Promise.all(files.map(load));
    let next: Slots = [...current.current];
    places.forEach((at, i) => {
      if (tokens.current[at] === ids[i]) next[at] = read[i] ?? EMPTY;
    });
    let swapped: string | null = null;
    const [a, b] = next;
    if (a.state === 'loaded' && b.state === 'loaded' && inOrder(a.copy, b.copy)[0] !== a.copy) {
      next = [b, a];
      // A pair dropped together is simply put in order; a box given the other copy says so.
      if (files.length === 1)
        swapped =
          a.copy.created === b.copy.created
            ? `Swapped them: both copies are from ${date(b.copy.created)}, so the one saved first is the earlier one.`
            : `Swapped them: the copy from ${date(b.copy.created)} is the earlier one.`;
    }
    commit(next);
    const problems = read.flatMap((slot) =>
      slot.state === 'error' ? [`${slot.name}: ${slot.problem}`] : [],
    );
    const loaded = next.filter((slot) => slot.state === 'loaded').length;
    // Which copy came in is only known once the other one does, so neither is named.
    if (problems.length) say({ text: problems.join(' '), quiet: true });
    else if (swapped) say({ text: swapped });
    else say(loaded === 1 ? { text: 'Now drop your other copy.' } : null);
    if (loaded === 2) setRound((n) => n + 1);
  }

  // After the boxes and the status line are drawn, so the scroll aims at where step 2 really is.
  useLayoutEffect(() => {
    if (round) reveal(resultRef.current);
  }, [round]);

  const remove = (place: Place) => {
    tokens.current[place]++;
    const next: Slots = [...current.current];
    next[place] = EMPTY;
    commit(next);
    say(null);
    document.getElementById(`copy-${place}`)?.focus();
  };

  // Two copies from one day are ordered by their file times; the person can say otherwise.
  const swap = () => {
    const [first, second] = current.current;
    commit([second, first]);
    say({ text: 'Swapped the two copies.' });
  };

  const sample = () => {
    const { earlier, newer } = samCopies();
    const now = Date.now();
    const file = (copy: { name: string; json: string }, at: number) =>
      new File([copy.json], `sample-${copy.name}.json`, { type: 'application/json', lastModified: at });
    void take([file(newer, now), file(earlier, now - 35 * 86_400_000)], null);
  };

  const [a, b] = slots;
  // take() puts the boxes in order, and a swap is the person's call, so the boxes' order stands.
  const comparison = useMemo(
    () => (a.state === 'loaded' && b.state === 'loaded' ? compareCopies(a.copy, b.copy, true) : null),
    [a, b],
  );
  const waiting = slots.find((slot) => slot.state === 'loaded');

  // Files dropped anywhere count, so a near miss never opens the file in place of the page.
  const onDrop = useEffectEvent((files: File[], place: Place | null) => {
    if (site.isReady) void take(files, place);
  });
  useEffect(() => {
    let depth = 0;
    const holdsFiles = (event: DragEvent) => Boolean(event.dataTransfer?.types.includes('Files'));
    const zoneOf = (event: DragEvent): Place | null => {
      const zone = event.target instanceof Element ? event.target.closest('[data-slot]') : null;
      return zone ? (Number(zone.getAttribute('data-slot')) as Place) : null;
    };
    const enter = (event: DragEvent) => {
      if (!holdsFiles(event)) return;
      depth++;
      setDragging(true);
    };
    const leave = (event: DragEvent) => {
      if (!holdsFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth) return;
      setDragging(false);
      setOver(null);
    };
    const hover = (event: DragEvent) => {
      if (!holdsFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      setOver(zoneOf(event));
    };
    const drop = (event: DragEvent) => {
      if (!holdsFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setDragging(false);
      setOver(null);
      onDrop([...(event.dataTransfer?.files ?? [])], zoneOf(event));
    };
    const events = { dragenter: enter, dragleave: leave, dragover: hover, drop } as const;
    for (const [type, listener] of Object.entries(events))
      window.addEventListener(type, listener as EventListener);
    return () => {
      for (const [type, listener] of Object.entries(events))
        window.removeEventListener(type, listener as EventListener);
    };
  }, []);

  return (
    <main className="page tool since-page">
      <header className="page-head">
        <p className="kicker">Since last time</p>
        <h1 className="h1">
          See what changed in your <em>file</em>.
        </h1>
        <p className="lede">
          Drop the copy you saved from the audit last time and the one you saved today. See what ChatGPT,
          Claude, Gemini and Meta AI added about you since, and what they dropped. Nothing leaves this tab.
        </p>
      </header>

      <section className="section" aria-labelledby="drop-title">
        <div className="section-head">
          <span className="step">1</span>
          <h2 className="h2" id="drop-title">
            Drop your two copies.
          </h2>
        </div>
        <div className="split">
          <div>
            <div className="slots">
              {([0, 1] as const).map((place) => (
                <Zone
                  key={place}
                  place={place}
                  slot={slots[place]}
                  dragging={dragging}
                  over={over === place}
                  disabled={!site.isReady}
                  onFiles={(files, at) => void take(files, at)}
                  onRemove={remove}
                />
              ))}
            </div>
            <div className="actions">
              <button
                type="button"
                className="btn btn-ghost"
                data-testid="sample"
                disabled={!site.isReady}
                onClick={sample}
              >
                Try Sam's two copies
              </button>
              <span
                className={note?.quiet ? 'status sr-only' : 'status'}
                aria-live="polite"
                data-testid="status"
              >
                {note?.text}
              </span>
            </div>
            <p className="hint" id="copies-hint">
              The .json or the .md copy, as the audit saved it. Drop both at once if you like: the date inside
              each copy decides which one is earlier. Sam is made up, like both of the sample copies.
            </p>
          </div>

          <aside className="side" aria-label="How it works">
            <h3 className="label">What happens when you drop a copy</h3>
            <ol className="notes">
              <li>Faxeum reads it here in this tab. Neither copy is sent anywhere.</li>
              <li>Facts are matched by their wording. Case and punctuation don't count.</li>
              <li>When nearly all the words match, the two show up as one changed fact.</li>
              <li>
                The meter at the top counts every request: <b>{site.reading.requests}</b> so far.
              </li>
            </ol>
            <h3 className="label notes-title">No new copy yet?</h3>
            <p className="hint side-hint">
              Run the audit again, about 60 seconds per app. Save your copy in its step 4, then drop it here.
            </p>
            <a className="btn btn-sm btn-ghost" href="/audit/">
              Run the audit
            </a>
          </aside>
        </div>
      </section>

      <section className="section" ref={resultRef} tabIndex={-1} aria-labelledby="changed-title">
        <div className="section-head">
          <span className="step">2</span>
          <h2 className="h2" id="changed-title">
            What changed.
          </h2>
        </div>
        {comparison ? (
          <Result key={round} comparison={comparison} onSwap={swap} />
        ) : (
          <p className="empty">
            <span className="dot" />
            {waiting?.state === 'loaded'
              ? `One copy in, from ${date(waiting.copy.created)}. Drop your other copy in step\u00a01 to see what changed.`
              : "Nothing compared yet. Drop your two copies in step\u00a01, or try Sam's."}
          </p>
        )}
      </section>

      <section className="section" aria-labelledby="how-title">
        <div className="section-head">
          <span className="step">3</span>
          <h2 className="h2" id="how-title">
            How it compares.
          </h2>
        </div>
        <div className="ways">
          <div className="way">
            <h3 className="way-name">Same words, same fact</h3>
            <p>
              Case and punctuation don't count, so “Lives in Lisbon.” and “lives in lisbon” are one fact. Each
              app is compared with itself, so a fact two apps keep counts once for each.
            </p>
          </div>
          <div className="way">
            <h3 className="way-name">Reworded is changed, not new</h3>
            <p>
              When nearly all the words match, the two versions sit side by side as one changed fact, with the
              different words marked. A short fact with one new word, like a new age, shows as one gone and
              one added.
            </p>
          </div>
          <div className="way">
            <h3 className="way-name">Gone isn't deleted</h3>
            <p>
              Gone means the app didn't list it this time. It may still keep it: apps don't always list
              everything. A fact you unchecked before saving a copy shows as gone too.
            </p>
          </div>
        </div>
        <p className="fine">
          An app in only one copy isn't compared. A Markdown copy doesn't hold the sensitive flags, so they
          are worked out again from the wording; the .json copy keeps them as they were saved.
        </p>
      </section>
    </main>
  );
}

mount('since', { meter, scanner: null, ready }, <Since />);
