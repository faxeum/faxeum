import { useEffect, useRef } from 'react';
import { APP_NAMES, type ExportApp } from '../../engine/export/formats';
import {
  type ChatFinding,
  DELETE_HELP,
  type ExportScan,
  type FlaggedChat,
  type ScanProgress,
  utcDay,
  whereIs,
} from '../../engine/export/keys';
import type { ReadNote } from '../../engine/export/read';
import { Arrow, CONFIDENCE_CHIP, hostOf } from '../keys/parts';

export const count = (n: number) => n.toLocaleString('en-US');
export const plural = (n: number, one: string, many: string) => `${count(n)} ${n === 1 ? one : many}`;

export function size(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1e6) return `${Math.round(bytes / 1e3)} KB`;
  if (bytes < 1e9) return `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`;
  return `${(bytes / 1e9).toFixed(1)} GB`;
}

/** One line of words for what is being read, and a 0..1 share of the whole run. */
export function measure(progress: ScanProgress | null): { share: number; words: string } {
  if (!progress) return { share: 0, words: 'Opening the files…' };
  const bytes = progress.totalBytes ? progress.bytes / progress.totalBytes : 0;
  if (progress.phase === 'counting') return { share: 0.1 * bytes, words: 'Finding the chats…' };
  const chats = progress.total ? progress.done / progress.total : 0;
  return { share: 0.1 + (0.9 * (bytes + chats)) / 2, words: 'Reading every chat…' };
}

const UNITS = { chats: ['chat', 'chats'], prompts: ['prompt', 'prompts'], messages: ['message', 'messages'] };
// What progress counts for each app: Gemini has no chats, and Telegram's are read message by message.
const UNIT_OF: Record<ExportApp, keyof typeof UNITS> = {
  chatgpt: 'chats',
  claude: 'chats',
  gemini: 'prompts',
  telegram: 'messages',
};

function unit({ formats, total }: ScanProgress): string {
  const kinds = (Object.keys(UNITS) as Array<keyof typeof UNITS>).filter((kind) =>
    formats.some((format) => UNIT_OF[format] === kind),
  );
  if (kinds.length > 1) return kinds.join(' and ');
  const [one, many] = UNITS[kinds[0] ?? 'chats'];
  return total === 1 ? one : many;
}

const LATE = 'Still reading. Drop it again when this ends, or press Stop and drop all the files together.';

/** The drop zone while a run goes: the files with the scan line over the one being read, and the count. */
export function Reading({
  files,
  progress,
  late = false,
  onStop,
  found = (n) => (n ? `${plural(n, 'key', 'keys')} so far.` : 'No keys so far.'),
}: {
  /** id: its place in the drop. ChatGPT and Claude both name their file conversations.json. */
  files: ReadonlyArray<{ id: number; name: string; size: number }>;
  progress: ScanProgress | null;
  /** Files were dropped while this run goes: they are not read, and the person is told so. */
  late?: boolean;
  onStop: () => void;
  /** What progress.found counts, in words: keys unless the tool says otherwise. */
  found?: (n: number) => string;
}) {
  const { share, words } = measure(progress);
  const percent = Math.round(share * 100);
  const stop = useRef<HTMLButtonElement>(null);
  // The button that started the read is gone now: the keyboard lands on Stop instead of the top of the page.
  useEffect(() => {
    if (document.activeElement === document.body) stop.current?.focus({ preventScroll: true });
  }, []);
  const reading = progress?.phase === 'reading';
  // A screen reader hears the step and every tenth, not each tick.
  const spoken = `${words.replace('…', '')}: ${Math.floor(percent / 10) * 10}% done.`;
  return (
    <div className="reading" data-testid="reading">
      <ul className="files">
        {files.map((file) => (
          <li key={file.id} className="file-row" data-active={progress?.file === file.id || undefined}>
            <span className="file-name">{file.name}</span>
            <span className="file-size">{size(file.size)}</span>
            <span className="scan" aria-hidden="true" />
          </li>
        ))}
      </ul>
      <p className="read-count" data-testid="read-count">
        {reading && progress ? (
          <>
            <b>{count(progress.done)}</b>
            <span>
              of {count(progress.total)} {unit(progress)}
            </span>
          </>
        ) : (
          <>
            <b>{percent}%</b>
            <span>{words}</span>
          </>
        )}
      </p>
      <div
        className="bar"
        role="progressbar"
        aria-label="Reading your export"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <i style={{ transform: `scaleX(${share})` }} />
      </div>
      <div className="read-foot">
        <p className="read-now">
          {reading && progress ? (
            <>
              {words}{' '}
              <span className="read-found" data-testid="read-found">
                {found(progress.found)}
              </span>
            </>
          ) : (
            (progress?.source ?? 'Opening the files…')
          )}
        </p>
        <button ref={stop} type="button" className="btn btn-sm btn-ghost" data-testid="stop" onClick={onStop}>
          Stop
        </button>
      </div>
      {late && (
        <p className="read-late" data-testid="read-late">
          {LATE}
        </p>
      )}
      <p className="sr-only" aria-live="polite">
        {late ? LATE : spoken}
      </p>
    </div>
  );
}

function range(scan: ExportScan): [string, string] | null {
  if (scan.first === null || scan.last === null) return null;
  return [utcDay(scan.first), utcDay(scan.last)];
}

/** The big numbers: chats, the person's messages, keys found, and the dates they span. */
export function Summary({ scan }: { scan: ExportScan }) {
  const apps = (Object.keys(scan.apps) as ExportApp[]).map(
    // a no-break space keeps each app with its count
    (app) => `${APP_NAMES[app]}\u00a0${count(scan.apps[app]?.chats ?? 0)}`,
  );
  const dates = range(scan);
  return (
    <div className="sum">
      <div className="sum-cell">
        <span className="label">Chats</span>
        <b className="sum-n" data-testid="sum-chats">
          {count(scan.chats)}
        </b>
        {/* one app a line: a wrapped line of three would strand a separator or a count */}
        <span className="sum-sub sum-apps">
          {apps.map((app, i) => (
            // the space is lost at the line start, but copied text and screen readers keep the apps apart
            <span key={app}>{i ? ` ${app}` : app}</span>
          ))}
        </span>
      </div>
      <div className="sum-cell">
        <span className="label">Your messages</span>
        <b className="sum-n" data-testid="sum-yours">
          {count(scan.yours)}
        </b>
        <span className="sum-sub">Edited ones too</span>
      </div>
      <div className="sum-cell sum-keys">
        <span className="label">Keys found</span>
        <b className="sum-n" data-testid="sum-keys">
          {count(scan.keys)}
        </b>
        <span className="sum-sub">
          {scan.flagged.length ? `In ${plural(scan.flagged.length, 'chat', 'chats')}` : 'Nothing to revoke'}
        </span>
      </div>
      <div className="sum-cell sum-range" data-testid="sum-range">
        <span className="label">Dates, UTC</span>
        {dates ? (
          <span className="sum-dates">
            <b>{dates[0]}</b>
            {dates[1] !== dates[0] && (
              <>
                <span>to</span>
                <b>{dates[1]}</b>
              </>
            )}
          </span>
        ) : (
          <b className="sum-n">—</b>
        )}
      </div>
      <span className="scan scan-once" aria-hidden="true" />
    </div>
  );
}

function Finding({ finding, app }: { finding: ChatFinding; app: ExportApp }) {
  return (
    <li className="find" data-testid="finding" data-type={finding.type}>
      <p className="find-meta">
        <span className={CONFIDENCE_CHIP[finding.confidence]}>{finding.confidence} confidence</span>
        <span className="find-label">{finding.label}</span>
      </p>
      <code className="finding-preview" data-testid="finding-preview">
        {finding.preview}
      </code>
      <p className="find-where" data-testid="finding-where">
        {whereIs(finding, app)}
        {finding.note && ` ${finding.note}`}
      </p>
      <details className="find-fix">
        <summary>What to do</summary>
        <ol className="steps">
          {finding.fix.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        {finding.fix.url && (
          <a
            className="btn btn-sm btn-ghost"
            href={finding.fix.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            {/* the host never goes to a line of its own */}
            Revoke it at{'\u00a0'}
            {hostOf(finding.fix.url)}
            <Arrow />
          </a>
        )}
      </details>
    </li>
  );
}

/** The chat in its app. The sample's chats are made up, so there it goes nowhere and says so. */
function OpenChat({ chat, sample }: { chat: FlaggedChat; sample: boolean }) {
  const label = chat.app === 'gemini' ? 'Open your Gemini activity' : 'Open this chat';
  if (sample)
    return (
      <p className="chat-open">
        <button type="button" className="btn btn-sm btn-accent" data-testid="open-chat" disabled>
          {label}
        </button>
        <span className="chat-sample">In a real export this opens the chat in {APP_NAMES[chat.app]}.</span>
      </p>
    );
  return (
    <a
      className="btn btn-sm btn-accent"
      href={chat.url}
      target="_blank"
      rel="noopener noreferrer"
      data-testid="open-chat"
    >
      {label}
      <Arrow />
    </a>
  );
}

/** A chat that held a key: where to open it, what it held, and where its app says how to delete it. */
export function ChatCard({ chat, sample = false }: { chat: FlaggedChat; sample?: boolean }) {
  const name = APP_NAMES[chat.app];
  const gemini = chat.app === 'gemini';
  return (
    <li className="chat" data-testid="chat" data-app={chat.app}>
      <div className="chat-what">
        <p className="chat-meta">
          <span className="chip">{name}</span>
          {/* a Gemini title names its day, the person's own; the others' dates are UTC, like the summary's */}
          {chat.created !== null && !gemini && <span className="chat-date">{utcDay(chat.created)}</span>}
        </p>
        <h4 className="h3 chat-title">{chat.title}</h4>
        <OpenChat chat={chat} sample={sample} />
        <p className="chat-delete">
          {gemini
            ? `Then delete ${chat.findings.length > 1 ? 'those prompts' : 'that prompt'} in `
            : 'Then delete it: '}
          <a href={DELETE_HELP[chat.app]} target="_blank" rel="noopener noreferrer">
            {gemini ? 'My Activity' : `how to delete a chat in ${name}`}
          </a>
          .
        </p>
      </div>
      <ul className="chat-finds">
        {chat.findings.map((finding) => (
          <Finding key={`${finding.type}:${finding.secret}`} finding={finding} app={chat.app} />
        ))}
      </ul>
    </li>
  );
}

/**
 * Chats whose only finding is a list of words in the app's reply that fails the seed checksum: most likely a
 * poem's words, not a key, so they aren't counted. Still listed, in case the app copied a seed with a typo.
 */
export function MaybeChats({ chats }: { chats: readonly FlaggedChat[] }) {
  if (!chats.length) return null;
  return (
    <ul className="maybe" data-testid="maybe">
      {chats.map((chat) => (
        <li key={`${chat.app}:${chat.id}`}>
          <p>
            <b>Maybe not a key:</b> a list of words in {APP_NAMES[chat.app]}’s reply looks like a seed, but
            its checksum fails.
          </p>
          <p className="maybe-chat">
            <span className="maybe-title">{chat.title}</span>
            <a href={chat.url} target="_blank" rel="noopener noreferrer">
              Open this chat
              <Arrow />
            </a>
          </p>
        </li>
      ))}
    </ul>
  );
}

/** What could not be read, per file, in plain words. Files that simply hold no chats share one line. */
export function Notes({ notes }: { notes: readonly ReadNote[] }) {
  const problems = notes.filter((note) => !note.skipped);
  const skipped = [...new Set(notes.flatMap((note) => (note.skipped ? note.file : [])))];
  if (!problems.length && !skipped.length) return null;
  const named = skipped.length > 4 ? [...skipped.slice(0, 3), `${count(skipped.length - 3)} more`] : skipped;
  return (
    <ul className="read-notes" data-testid="notes">
      {problems.map((note) => (
        <li key={`${note.file}:${note.text}`}>
          <span className="read-notes-file">{note.file}</span>{' '}
          {/* the label names the file: a note that starts with it goes on from there */}
          {note.text.startsWith(note.file) ? note.text.slice(note.file.length).trimStart() : note.text}
        </li>
      ))}
      {skipped.length > 0 && (
        <li data-testid="skipped">
          No chats to read in{' '}
          {named.length > 1 ? `${named.slice(0, -1).join(', ')} and ${named.at(-1)}` : named[0]}.
        </li>
      )}
    </ul>
  );
}
