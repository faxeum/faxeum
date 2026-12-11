import { type CSSProperties, useCallback, useEffect, useRef, useState } from 'react';
import fixes from '../../data/fixes.json';
import { APP_NAMES } from '../../engine/export/formats';
import type { Job } from '../../engine/export/jobs';
import type { ScanProgress } from '../../engine/export/keys';
import type { ReadNote } from '../../engine/export/read';
import { INCOMPLETE } from '../../engine/export/zip';
import { installMeter, primeAssets } from '../../engine/meter';
import { createYearCount } from '../../engine/year/client';
import {
  type Clock,
  defaultYear,
  type YearData,
  type YearStats,
  type YearsView,
  yearsOf,
} from '../../engine/year/count';
import { useDrop } from '../export/drop';
import { Notes, plural, Reading } from '../export/parts';
import { Arrow, reveal } from '../keys/parts';
import { OPEN_TOOLS } from '../release';
import { mount, useSite } from '../shell';
import { CARD, type CardSize, count, dayOfYear, drawCard, type Fact, factsOf, GRID } from '../year/card';
import { sampleFiles } from '../year/sample';

// Installed before anything else runs, so every later request is seen.
const meter = installMeter();
const runner = createYearCount((counts) => meter.absorb('worker', counts));
const ready = Promise.all([runner.ready, primeAssets(document)]);

/** The person's own clock: years, days and hours are counted on it. */
const TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
/** Its name in words, in English whatever the device's language, and the same all year: "Eastern Time". */
const ZONE =
  new Intl.DateTimeFormat('en-US', { timeZoneName: 'longGeneric' })
    .formatToParts(Date.now())
    .find((part) => part.type === 'timeZoneName')?.value ?? TIME_ZONE;
const EXPORT_OPEN = OPEN_TOOLS.some((tool) => tool.id === 'export');

const help = (id: string) => fixes.apps.find((app) => app.id === id)?.fixes.export;
const GET = [
  { name: 'ChatGPT', path: help('chatgpt')?.path ?? null, url: help('chatgpt')?.url },
  { name: 'Claude', path: help('claude')?.path ?? null, url: help('claude')?.url },
  // Takeout's own steps are generic; these name the three choices that matter here.
  { name: 'Gemini', path: ['Google Takeout', 'My Activity', 'JSON', '.zip'], url: help('gemini')?.url },
];

const SIZES: { id: CardSize; name: string }[] = [
  { id: 'wide', name: 'Wide, for X' },
  { id: 'tall', name: 'Tall, for phones' },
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
  | { state: 'done'; data: YearData; years: YearsView; sample: boolean }
  | { state: 'failed'; message: string; notes: ReadNote[] }
  | { state: 'stopped' };

const NO_FILES = "That folder holds no ZIP or JSON file. Drop the export's ZIP, or the JSON inside it.";
const NO_DATES =
  'These chats carry no dates, so there is no year to count. Drop the export just as the app made it.';

/** Native radios in a row of chips: the arrow keys move between them. */
function Pick<T extends string | number>({
  legend,
  name,
  options,
  value,
  onPick,
}: {
  legend: string;
  name: string;
  options: { id: T; label: string; note?: string }[];
  value: T;
  onPick: (id: T) => void;
}) {
  return (
    <fieldset className="pick" data-testid={`pick-${name}`}>
      <legend className="label">{legend}</legend>
      <div className="pick-options">
        {options.map((option) => (
          <label key={option.id} className="pick-option">
            <input
              type="radio"
              name={name}
              value={option.id}
              checked={option.id === value}
              onChange={() => onPick(option.id)}
            />
            <span>
              {option.label}
              {option.note && <i>{option.note}</i>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function When({ fact, sub }: { fact: Fact; sub: string }) {
  return (
    <div className="when-cell" data-testid={`fact-${fact.id}`}>
      <span className="label">{fact.label}</span>
      <b className="when-n">
        {fact.value}
        {fact.unit && <small> {fact.unit}</small>}
      </b>
      <span className="sum-sub">{sub}</span>
    </div>
  );
}

/** One of the four big numbers. --chars lets the CSS shrink a long one to fit its cell. */
function Sum({ id, label, value, sub }: { id: string; label: string; value: string; sub: string }) {
  return (
    <div className={id === 'keys' ? 'sum-cell sum-keys' : 'sum-cell'}>
      <span className="label">{label}</span>
      <b className="sum-n" data-testid={`sum-${id}`} style={{ '--chars': value.length } as CSSProperties}>
        {value}
      </b>
      <span className="sum-sub">{sub}</span>
    </div>
  );
}

const share = (part: number, whole: number) => `${whole ? Math.round((part / whole) * 100) : 0}% of prompts`;

/**
 * The year in numbers: the four that matter set large, then when, then each app. allKeys: distinct keys in
 * all the files, dated or not, so a year without one never says there is nothing to do.
 */
function Stats({ stats, first, allKeys }: { stats: YearStats; first: Clock | null; allKeys: number }) {
  const facts = factsOf(stats, first);
  const { busiest, streak } = stats;
  // Each app's count is in the table below; here only how many apps, so the line never wraps on a phone.
  const [only] = stats.apps;
  const across =
    stats.chats === 0
      ? 'None started this year'
      : stats.apps.length === 1 && only
        ? `All in ${APP_NAMES[only.app]}`
        : `Across ${stats.apps.length} apps`;
  const none = 'No prompts';
  return (
    <div className="year-stats" data-testid="stats" data-year={stats.year}>
      <div className="sum">
        <Sum id="chats" label="Chats" value={count(stats.chats)} sub={across} />
        <Sum id="prompts" label="Prompts" value={facts.prompts.value} sub="Edits included" />
        <Sum id="words" label="Words you wrote" value={facts.words.value} sub="Pasted text too" />
        <Sum
          id="keys"
          label="Keys found"
          value={facts.keys.value}
          sub={
            stats.keys > 0
              ? 'Revoke or move funds'
              : allKeys > 0
                ? `${count(allKeys)} outside ${stats.year}`
                : 'Nothing to revoke'
          }
        />
        <span className="scan scan-once" aria-hidden="true" />
      </div>

      <div className="when">
        <When
          fact={facts.month}
          sub={busiest.month === null ? none : plural(stats.months[busiest.month] ?? 0, 'prompt', 'prompts')}
        />
        <When
          fact={facts.weekday}
          sub={busiest.weekday === null ? none : share(stats.weekdays[busiest.weekday] ?? 0, stats.yours)}
        />
        <When
          fact={facts.hour}
          sub={busiest.hour === null ? none : share(stats.hours[busiest.hour] ?? 0, stats.yours)}
        />
        <When
          fact={facts.streak}
          sub={
            !streak
              ? none
              : streak.days === 1
                ? dayOfYear(stats.year, streak.first)
                : `${dayOfYear(stats.year, streak.first)} to ${dayOfYear(stats.year, streak.last)}`
          }
        />
        <When fact={facts.chat} sub="Yours and replies" />
        <When fact={facts.since} sub={first ? 'Your first chat in these files' : 'No dates'} />
      </div>

      <table className="apps" data-testid="apps">
        <caption className="sr-only">Each app in {stats.year}</caption>
        <thead>
          <tr>
            <th scope="col">App</th>
            <th scope="col">Chats</th>
            <th scope="col">Messages</th>
            <th scope="col">Prompts</th>
            <th scope="col">Words</th>
          </tr>
        </thead>
        <tbody>
          {stats.apps.map((app) => (
            <tr key={app.app} data-app={app.app}>
              <th scope="row">{APP_NAMES[app.app]}</th>
              <td>{count(app.chats)}</td>
              <td>{count(app.messages)}</td>
              <td>{count(app.yours)}</td>
              <td>{count(app.words)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="hint" data-testid="clock">
        Years, dates and your busiest month, day and hour follow this device’s clock: {ZONE}.
        {allKeys > 0 &&
          (EXPORT_OPEN ? (
            <>
              {' '}
              <a href="/export/">See which chats held a key</a>, then revoke each key or move the funds.
            </>
          ) : (
            ' For each key found, revoke it or move the funds, then delete the chats that held it.'
          ))}
      </p>
    </div>
  );
}

/** What a screen reader hears for the card: the same counts it shows, at the size shown. */
function described(stats: YearStats, first: Clock | null, sample: boolean, size: CardSize): string {
  const facts = factsOf(stats, first);
  const apps = stats.apps.map((app) => `${APP_NAMES[app.app]} ${count(app.chats)}`).join(', ');
  const listed = GRID[size]
    .map((id) => {
      const { label, value, unit } = facts[id];
      // "with AI since", not "with ai since"
      return `${label.charAt(0).toLowerCase()}${label.slice(1)} ${value}${unit ? ` ${unit}` : ''}`;
    })
    .join(', ');
  return `${sample ? 'The sample' : 'Your'} ${stats.year} card: ${plural(stats.chats, 'chat', 'chats')} (${apps}), ${listed}, and a square for each day.`;
}

/** The card, drawn again whenever the year or the size changes, and the link that saves it. */
function Card({
  stats,
  first,
  sample,
  size,
  onSize,
}: {
  stats: YearStats;
  first: Clock | null;
  /** The made-up year: the card says so, and its file name too. */
  sample: boolean;
  size: CardSize;
  onSize: (size: CardSize) => void;
}) {
  const [card, setCard] = useState<{ url: string; key: string } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const shown = useRef<string | null>(null);
  const key = `${stats.year}:${size}`;
  useEffect(() => {
    let live = true;
    drawCard(stats, first, size, sample).then(
      (blob) => {
        if (!live) return;
        const url = URL.createObjectURL(blob);
        const old = shown.current;
        shown.current = url;
        // Safari reads a download after the click returns, so the old picture's URL outlives it a while.
        if (old) setTimeout(() => URL.revokeObjectURL(old), 40_000);
        setFailed(null);
        setCard({ url, key });
      },
      (error: unknown) => {
        if (live) setFailed(error instanceof Error ? error.message : 'The card could not be drawn.');
      },
    );
    return () => {
      live = false;
    };
  }, [stats, first, sample, size, key]);
  useEffect(
    () => () => {
      if (shown.current) URL.revokeObjectURL(shown.current);
    },
    [],
  );

  const { width, height } = CARD[size];
  const drawn = card?.key === key;
  return (
    <div className="card-bench">
      <Pick
        legend="Size"
        name="size"
        value={size}
        onPick={onSize}
        options={SIZES.map((option) => ({
          id: option.id,
          label: option.name,
          note: `${CARD[option.id].width}×${CARD[option.id].height}`,
        }))}
      />
      <figure className="card-frame" data-size={size} data-testid="card" data-drawn={drawn || undefined}>
        {card && (
          <img src={card.url} alt={described(stats, first, sample, size)} width={width} height={height} />
        )}
        {card && <span key={card.key} className="scan scan-once" aria-hidden="true" />}
      </figure>
      <div className="actions">
        {card && drawn ? (
          <a
            className="btn btn-accent"
            href={card.url}
            download={`faxeum-${sample ? 'sample' : 'my'}-${stats.year}-in-ai-${width}x${height}.png`}
            data-testid="download"
          >
            Download the card
          </a>
        ) : (
          <button type="button" className="btn btn-accent" disabled>
            Download the card
          </button>
        )}
        <span className="status" aria-live="polite">
          {failed ?? (drawn ? `PNG, ${width} × ${height}` : 'Drawing…')}
        </span>
      </div>
    </div>
  );
}

/** The first sentence is the headline; the rest says what to do. */
function Failure({ message, notes }: { message: string; notes: ReadNote[] }) {
  const [, title = message, rest = ''] = /^(.+?\.) (.+)$/s.exec(message) ?? [];
  return (
    <div className="fail" data-testid="failure">
      <p className="fail-title">{title}</p>
      {rest && (
        <p className="hint">
          {rest}
          {message === INCOMPLETE &&
            ' Its end is missing, which is how a download that stopped early looks; big exports often do. Wait for the new download to finish, then drop that file.'}
        </p>
      )}
      <Notes notes={notes} />
    </div>
  );
}

function YearPage() {
  const site = useSite();
  const [view, setView] = useState<View>({ state: 'idle' });
  const [year, setYear] = useState<number | null>(null);
  const [size, setSize] = useState<CardSize>('wide');
  const job = useRef<Job<YearData> | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const choose = useRef<HTMLButtonElement>(null);
  const statsRef = useRef<HTMLElement>(null);

  const years = view.state === 'done' ? view.years : null;
  const stats = years?.years.find((each) => each.year === year) ?? null;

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
      else if (!outcome.result.chats.some((chat) => chat.messages > 0)) {
        // No chat with a message in it (an empty chat is none). One file: its own problem is the headline.
        // Several: each one's problem is listed under it.
        const { notes, files: names } = outcome.result;
        const message =
          (names.length === 1 && notes.find((note) => note.fatal)?.text) ||
          `No ChatGPT, Claude or Gemini chats in ${names.length === 1 ? 'this file' : 'these files'}.`;
        setView({ state: 'failed', message, notes: notes.filter((note) => note.text !== message) });
      } else {
        const years = yearsOf(outcome.result, TIME_ZONE);
        const opening = defaultYear(years.years);
        if (!opening) setView({ state: 'failed', message: NO_DATES, notes: outcome.result.notes });
        else {
          setYear(opening.year);
          setView({ state: 'done', data: outcome.result, years, sample });
        }
      }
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

  // Each new result or failure, once it is drawn: aimed before, the scroll overshot it on a phone, as the drop
  // zone, a row per file while it read, shrank back.
  const ended = view.state === 'done' || view.state === 'failed' ? view : null;
  useEffect(() => {
    if (ended) reveal(statsRef.current);
  }, [ended]);

  // After Stop, the keyboard lands back on the button that starts a new read.
  useEffect(() => {
    if (view.state === 'stopped') choose.current?.focus();
  }, [view.state]);

  const busy = view.state === 'busy';
  const undated = view.state === 'done' ? view.data.undated : 0;

  return (
    <main className="page tool year">
      <header className="page-head">
        <p className="kicker">Your year in AI</p>
        <h1 className="h1">
          Every chat of your year, <em>counted</em>.
        </h1>
        <p className="lede">
          Drop your ChatGPT, Claude or Gemini export and see your year in numbers: chats, prompts, your
          busiest hour, your longest streak and the keys sitting in your chats. Then keep it as a card. Counts
          only, made in this tab.
        </p>
      </header>

      <section className="section" aria-labelledby="drop-title">
        <div className="section-head">
          <span className="step">1</span>
          <h2 className="h2" id="drop-title">
            Drop your exports.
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
                  <p className="drop-title">{over ? 'Let go to count them' : 'Drop your exports here'}</p>
                  <p className="drop-text">
                    The ZIPs from ChatGPT, Claude and Google Takeout, unzipped or not. Drop them all at once
                    for one year across your apps.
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
              The sample is a made-up year across ChatGPT, Claude and Gemini. One chat holds the public BIP-39
              test phrase, another a key that is plainly fake.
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
              <li>From each chat the reading keeps counts and times only: no title, no message.</li>
              <li>The card is drawn in this tab from those counts. You choose whether to share it.</li>
              <li>
                The meter at the top counts every request: <b>{site.reading.requests}</b> so far.
              </li>
            </ol>
          </aside>
        </div>
      </section>

      <section className="section" ref={statsRef} tabIndex={-1} aria-labelledby="stats-title">
        <div className="section-head">
          <span className="step">2</span>
          <h2 className="h2" id="stats-title">
            {stats ? (
              <>
                Your <em>{stats.year}</em>.
              </>
            ) : (
              'Your year.'
            )}
          </h2>
        </div>
        {view.state === 'done' && years && stats ? (
          <div className="found" data-testid="result">
            {view.sample && (
              <p className="sample-note">
                <span className="chip chip-c">Sample</span>
                Made-up chats, read the same way as a real export. Drop your own in step 1.
              </p>
            )}
            {years.years.length > 1 && (
              <Pick
                legend="Year"
                name="year"
                value={stats.year}
                onPick={setYear}
                options={years.years.map((each) => ({ id: each.year, label: String(each.year) }))}
              />
            )}
            <Stats
              key={stats.year}
              stats={stats}
              first={years.first}
              allKeys={new Set(view.data.keys.map((key) => key.key)).size}
            />
            {undated > 0 && (
              <p className="empty undated" data-testid="undated">
                <span className="dot" />
                {plural(undated, 'message has', 'messages have')} no date in the export, so no year counts{' '}
                {undated === 1 ? 'it' : 'them'}.
              </p>
            )}
            <Notes notes={view.data.notes} />
          </div>
        ) : view.state === 'failed' ? (
          <Failure message={view.message} notes={view.notes} />
        ) : (
          <p className="empty">
            <span className="dot" />
            {view.state === 'busy'
              ? 'Counting. Your year shows here when it ends.'
              : view.state === 'stopped'
                ? 'Stopped before the end, and nothing was kept. Drop the files again to count them.'
                : 'Nothing counted yet. Drop an export in step 1, or try the sample.'}
          </p>
        )}
      </section>

      <section className="section" aria-labelledby="card-title">
        <div className="section-head">
          <span className="step">3</span>
          <h2 className="h2" id="card-title">
            Your card.
          </h2>
        </div>
        <div className="split">
          <div>
            {stats && years ? (
              <Card
                stats={stats}
                first={years.first}
                sample={view.state === 'done' && view.sample}
                size={size}
                onSize={setSize}
              />
            ) : (
              <p className="empty">
                <span className="dot" />
                Your card shows here once your year is counted.
              </p>
            )}
          </div>
          <aside className="side" aria-label="What the card holds">
            <h3 className="label">What the card holds</h3>
            <ol className="notes">
              <li>
                Both cards: chats per app, prompts, words, busiest month and hour, longest streak and keys
                found. The tall card adds your busiest day, your longest chat and the date of your first chat.
              </li>
              <li>A square for each day of the year, brighter on the days you wrote more.</li>
              <li>No chat title, no word from a chat, no file name, no key.</li>
              <li>It is drawn in this tab, never uploaded. Saving and sharing it is up to you.</li>
            </ol>
          </aside>
        </div>
      </section>

      <section className="section" aria-labelledby="counts-title">
        <div className="section-head">
          <span className="step">4</span>
          <h2 className="h2" id="counts-title">
            What it counts.
          </h2>
        </div>
        <div className="reads">
          <div className="read-app">
            <h3 className="read-app-name">Chats and prompts</h3>
            <p>
              A chat counts in the year it started. Prompts are your messages, including the ones you edited
              later. Gemini’s export has no chats, so each day you used it counts as one.
            </p>
          </div>
          <div className="read-app">
            <h3 className="read-app-name">Your clock</h3>
            <p>
              Your busiest month, day and hour and your longest streak come from the time of each of your
              prompts, in this device’s time zone.
            </p>
          </div>
          <div className="read-app">
            <h3 className="read-app-name">Words and keys</h3>
            <p>
              Words are every word in your prompts, pasted text and attached files included. Keys get the key
              finder’s checks; only how many reaches the page.
            </p>
          </div>
        </div>
        <p className="fine">
          Reads ChatGPT, Claude and Gemini exports. A chat that is in two exports counts once. Chinese and
          Japanese characters count as a word each. The numbers count what is in your files, not everything
          each app keeps.
        </p>
      </section>
    </main>
  );
}

mount('year', { meter, scanner: null, ready }, <YearPage />);
