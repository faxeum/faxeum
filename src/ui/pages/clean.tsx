import {
  type ClipboardEvent,
  type KeyboardEvent,
  memo,
  type ReactNode,
  useMemo,
  useRef,
  useState,
} from 'react';
import { findPrivate, KINDS, type Kind, type Span } from '../../engine/clean/find';
import { type Entry, mask, type Part, restore, TAGS } from '../../engine/clean/swap';
import { RULES } from '../../engine/keys/detect';
import { findSecrets } from '../../engine/keys/scan';
import { installMeter, primeAssets } from '../../engine/meter';
import { Changed, chars, count, ScanBox } from '../clean/parts';
import { CopyButton, PRIVATE_FIELD, reveal } from '../keys/parts';
import { mount, useSite } from '../shell';

// Installed before anything else runs, so every later request is seen. No Worker: a text is cleaned only up to
// MAX_SIZE, 2 MB holding 44,000 values cleans in about 200 ms on the page itself, and what is drawn is capped
// below, so a Worker would add a script request and nothing else.
const meter = installMeter();
const ready = primeAssets(document);

/** The most it cleans at once, as on the hidden text check: 2 MB of text. */
const MAX_SIZE = 2 * 1024 * 1024;
/** Marks and characters drawn in a text, and values listed. Past them the page says how much is left. */
const MAX_MARKS = 1500;
const MAX_DRAWN = 50_000;
const MAX_SWAPS = 100;

const KEY_KINDS = new Set(RULES.map((rule) => rule.label)).size;

const NOTES: Record<Kind, { name: string; how: string }> = {
  seed: {
    name: 'Seed phrases',
    how: "12 to 24 English BIP-39 words, checked the way the key finder checks them. A misspelt word doesn't hide one. A real one found here can't be let through.",
  },
  key: {
    name: 'Keys and passwords',
    how: `Private keys for Ethereum, Bitcoin and Solana, SSH and PGP keys, ${KEY_KINDS} kinds of API key and token, and the passwords, secrets and PINs a config file sets or a sentence gives ("my password is …"). A password of plain words in a sentence stays: add it as a word.`,
  },
  wallet: {
    name: 'Wallet addresses',
    how: 'Ethereum-style, Bitcoin, Solana, Tron, Litecoin, Dogecoin, XRP, TON and Cosmos addresses, and ENS names. Those with a checksum must pass it.',
  },
  card: { name: 'Card numbers', how: '13 to 19 digits, with spaces or dashes, that pass the Luhn check.' },
  iban: { name: 'IBANs', how: 'Bank account numbers whose check digits add up.' },
  account: {
    name: 'Account numbers',
    how: '6 to 20 digits right after "account", "acct" or "a/c", for banks that don\'t use IBANs.',
  },
  email: { name: 'Emails', how: 'Any address with an @ and a domain.' },
  phone: {
    name: 'Phone numbers',
    how: 'International and national formats, 8 digits or more, and wa.me or t.me links. Dates, times, ranges, versions and amounts stay. A bare run of digits needs a word like "call" or "phone" before it.',
  },
  ip: {
    name: 'IP addresses',
    how: "Public IPv4 and IPv6. Home and office addresses (192.168.x.x, 10.x.x.x), localhost and documentation examples stay: they don't point to you.",
  },
  'url-secret': {
    name: 'Links with a secret',
    how: 'Links that carry a token, key, signature, password or code, RPC links with a key in the path, and user:password@host links.',
  },
  word: {
    name: 'Your words',
    how: 'The names, company or city you list: any case, whole words, longest first. Accents, apostrophes and hyphens may be written either way.',
  },
};

/** How models tend to rewrite a placeholder; every one of these comes back (see swap.test.ts). */
const VARIANTS = ['[EMAIL_1]', '[email_1]', '**[EMAIL_1]**', '{{EMAIL_1}}', '[Email-1]', 'EMAIL_1'];
/** Shown masked wherever the page would otherwise print them; the copies hold them in full. */
const SECRET = new Set<Kind>(['seed', 'key', 'url-secret']);
// A real seed phrase never goes to an AI, so it can't be let through. "Possible seed phrase" can: prose trips it.
const locked = (entry: Entry) => entry.kind === 'seed' && !entry.label.startsWith('Possible');

const SEED = 'legal winner thank year wave sausage worth useful legal winner thank yellow';

/** Made up, and plainly so: the BIP-39 test phrase, a key assembled here, Sam Rivera's studio. */
function sample() {
  const key = ['sk', 'proj', `FAKE${'aB3xY7kQ9mZ2'.repeat(4)}`].join('-');
  const text = [
    'Can you turn this into a short, friendly email to a new client? Keep it under 120 words.',
    '',
    'Client: Dana Okafor, dana.okafor@example.com, +351 912 345 678',
    'Invoice: 1,200 EUR for the Lisbon office signs, due 2025-01-15.',
    'Pay to PT50 0002 0123 1234 5678 9015 4, or USDC to 0x52908400098527886E0F7030069857D2E4169EE7',
    'Sign it from Sam Rivera, Atelier Norte.',
    '',
    'PS my invoice bot stopped working. Its config:',
    `OPENAI_API_KEY=${key}`,
    'and the wallet it pays from, in case you need it:',
    SEED,
  ].join('\n');
  return { text, words: ['Sam Rivera', 'Atelier Norte', 'Dana Okafor', 'Lisbon'] };
}

interface Result {
  text: string;
  words: string;
  spans: Span[];
}

/** A key the answer holds as written (the AI can quote one back), where it sits in the answer. */
interface Secret {
  start: number;
  end: number;
  preview: string;
}

interface Answered {
  text: string;
  secrets: Secret[];
}

/** `index`, or one before it where it would cut a letter in half. */
function cutAt(text: string, index: number) {
  const lead = text.charCodeAt(index - 1);
  return lead >= 0xd800 && lead < 0xdc00 ? index - 1 : index;
}

/**
 * A text with its swapped parts marked: placeholders on the way out, values on the way back. Secrets show masked,
 * the answer's own keys included. Drawn up to MAX_DRAWN characters and MAX_MARKS marks, so a long text shows at once.
 */
const Shown = memo(function Shown({
  parts,
  back = false,
  secrets = [],
}: {
  parts: Part[];
  back?: boolean;
  secrets?: readonly Secret[];
}) {
  const nodes: ReactNode[] = [];
  let at = 0;
  let drawn = 0;
  let marks = 0;
  let next = 0;
  let previewed = -1;
  const mark = (key: string | number, className: string, shown: string) => {
    marks++;
    drawn += shown.length;
    // A short value stays on one line, so its underline never ends in a dangling space.
    const whole = className !== 'ph' && shown.length <= 32 && !shown.includes('\n');
    nodes.push(
      <mark key={key} className={whole ? `${className} whole` : className}>
        {shown}
      </mark>,
    );
  };
  for (const part of parts) {
    if (drawn >= MAX_DRAWN || marks >= MAX_MARKS) break;
    if (typeof part === 'string') {
      const room = MAX_DRAWN - drawn;
      const piece = part.length > room ? part.slice(0, cutAt(part, room)) : part;
      const end = at + piece.length;
      // A key in the answer shows as its preview, once, even when a placeholder sits inside it.
      let from = at;
      while ((secrets[next]?.end ?? Number.POSITIVE_INFINITY) <= from) next++;
      for (let index = next; index < secrets.length; index++) {
        const secret = secrets[index];
        if (!secret || secret.start >= end) break;
        if (secret.start > from) nodes.push(piece.slice(from - at, secret.start - at));
        if (index > previewed) {
          previewed = index;
          mark(`key-${secret.start}`, 'put masked', secret.preview);
        }
        from = Math.min(secret.end, end);
      }
      if (from < end) nodes.push(piece.slice(from - at));
      drawn += piece.length;
      at = end;
      if (piece !== part) break;
      continue;
    }
    // Keyed by where the part starts, which never moves: letting a value through only changes its state.
    const key = at;
    at += part.text.length;
    const { entry } = part;
    if (!back && !entry.kept) {
      mark(key, 'ph', entry.placeholder);
      continue;
    }
    const secret = SECRET.has(entry.kind);
    mark(
      key,
      `${back ? 'put' : 'kept'}${secret ? ' masked' : ''}`,
      secret ? entry.preview : back ? entry.value : part.text,
    );
  }
  const total = parts.reduce((sum, part) => sum + (typeof part === 'string' ? part : part.text).length, 0);
  if (total > at)
    nodes.push(
      <span key="rest" className="out-rest" data-testid="rest">
        Drawn up to here, so the page stays quick. The last {count(total - at, 'character')}{' '}
        {total - at === 1 ? 'is' : 'are'} {back ? 'put back' : 'cleaned'} too, and the copy holds them.
      </span>,
    );
  return nodes;
});

/** The new words in `text`, one per comma, semicolon or line: 2 characters or more, none twice, in any case. */
function newWords(text: string, words: readonly string[]): string[] {
  const out: string[] = [];
  const same = (a: string) => (b: string) =>
    a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase();
  for (const raw of text.split(/[,;\r\n]+/)) {
    const word = raw.trim().replace(/\s+/g, ' ');
    if ([...word].length >= 2 && !words.some(same(word)) && !out.some(same(word))) out.push(word);
  }
  return out;
}

function Words({ words, setWords }: { words: string[]; setWords: (words: string[]) => void }) {
  const [draft, setDraft] = useState('');
  const fresh = newWords(draft, words);
  const add = (text = draft) => {
    const list = newWords(text, words);
    if (list.length) setWords([...words, ...list]);
    setDraft('');
  };
  const enter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    add();
  };
  // A one-line field drops the line breaks of a pasted list, so a list is added as it comes.
  const paste = (event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = event.clipboardData.getData('text');
    if (!/[,;\r\n]/.test(pasted.trim())) return;
    event.preventDefault();
    const { selectionStart, selectionEnd, value } = event.currentTarget;
    add(
      `${value.slice(0, selectionStart ?? value.length)}${pasted}${value.slice(selectionEnd ?? value.length)}`,
    );
  };
  return (
    <div className="words">
      <label className="field-label" htmlFor="word">
        <span className="label">Words to hide</span>
        <span className="label field-count">{words.length ? count(words.length, 'word') : 'None yet'}</span>
      </label>
      <div className="word-row">
        <input
          id="word"
          className="word-input"
          data-testid="word-input"
          value={draft}
          placeholder="A name, a company, a city"
          aria-describedby="word-hint"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={enter}
          onPaste={paste}
          {...PRIVATE_FIELD}
        />
        <button
          type="button"
          className="btn btn-ghost"
          data-testid="word-add"
          disabled={!fresh.length}
          onClick={() => add()}
        >
          Add
        </button>
      </div>
      <p className="hint" id="word-hint">
        Press Enter after each one, or paste a list with commas or one per line. Any case, whole words only,
        so "Sam" leaves "Samantha" alone.
      </p>
      {words.length > 0 && (
        <ul className="word-list" aria-label="Words to hide">
          {words.map((item) => (
            <li key={item} className="word" data-testid="word">
              <span>{item}</span>
              <button
                type="button"
                aria-label={`Remove ${item}`}
                onClick={() => setWords(words.filter((other) => other !== item))}
              >
                <svg viewBox="0 0 12 12" aria-hidden="true">
                  <path d="M3 3l6 6M9 3l-6 6" />
                </svg>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Swaps({ entries, toggle }: { entries: Entry[]; toggle: (entry: Entry) => void }) {
  return (
    <ul className="swaps">
      {entries.slice(0, MAX_SWAPS).map((entry) => (
        <li
          key={entry.placeholder}
          className="swap"
          data-testid="swap"
          data-kind={entry.kind}
          data-kept={entry.kept || undefined}
        >
          <p className="swap-head">
            <code className="swap-tag">{entry.placeholder}</code>
            <span className="swap-label">{entry.label}</span>
            {entry.count > 1 && <span className="swap-n">×{entry.count}</span>}
          </p>
          <code className="swap-preview" data-testid="swap-preview">
            {entry.preview}
          </code>
          {locked(entry) ? (
            <span className="swap-lock">Never sent</span>
          ) : (
            <button
              type="button"
              className="btn btn-sm btn-ghost swap-keep"
              aria-pressed={entry.kept}
              aria-label={`Keep this one: ${entry.placeholder}, ${entry.label}`}
              onClick={() => toggle(entry)}
            >
              Keep this one
            </button>
          )}
        </li>
      ))}
      {entries.length > MAX_SWAPS && (
        <li className="swap-more">
          And {count(entries.length - MAX_SWAPS, 'more value')}, swapped the same way. Only the first{' '}
          {MAX_SWAPS} can be kept as written.
        </li>
      )}
    </ul>
  );
}

function Clean() {
  const site = useSite();
  const [input, setInput] = useState('');
  const [words, setWords] = useState<string[]>([]);
  const [result, setResult] = useState<Result | null>(null);
  const [keep, setKeep] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [run, setRun] = useState(0);
  const [answer, setAnswer] = useState('');
  const [answered, setAnswered] = useState<Answered | null>(null);
  // Every entry so far: cleaning again never gives a value another number, so an earlier answer still restores.
  const earlier = useRef<Entry[]>([]);
  const sendRef = useRef<HTMLElement>(null);
  const backRef = useRef<HTMLElement>(null);

  const masked = useMemo(
    () => (result ? mask(result.text, result.spans, { keep, reuse: earlier.current }) : null),
    [result, keep],
  );
  const back = useMemo(
    // Earlier texts' entries too: an answer to any text cleaned here, or with a value let through since, restores.
    () => (masked && answered ? restore(answered.text, [...earlier.current, ...masked.entries]) : null),
    [masked, answered],
  );
  const stale = result !== null && (result.text !== input || result.words !== words.join('\n'));
  const answerStale = back !== null && answered?.text !== answer;

  async function clean(text: string, list: string[]) {
    if (busy || !text.trim()) return;
    if (text.length > MAX_SIZE) {
      setFailure("That's over 2 MB of text. Clean it in parts.");
      return;
    }
    setBusy(true);
    setFailure(null);
    try {
      const spans = await findPrivate(text, list);
      // One entry per value: cleaning again and again must not grow the list.
      if (masked)
        earlier.current = [
          ...new Map([...earlier.current, ...masked.entries].map((entry) => [entry.id, entry])).values(),
        ];
      setResult({ text, words: list.join('\n'), spans });
      // The scan line passes over the clean text, and each placeholder stamps in as the line reaches it.
      setRun((n) => n + 1);
      reveal(sendRef.current);
    } catch {
      setFailure('The clean failed. Reload the page and try again.');
    } finally {
      setBusy(false);
    }
  }

  const trySample = () => {
    if (busy) return;
    const { text, words: list } = sample();
    setInput(text);
    setWords(list);
    void clean(text, list);
  };

  const toggle = (entry: Entry) =>
    setKeep((previous) => {
      const next = new Set(previous);
      if (!next.delete(entry.id)) next.add(entry.id);
      return next;
    });

  const putBack = async () => {
    const text = answer;
    // The AI can quote a key back as written: it shows masked like the rest, and the copy holds it in full.
    const secrets = (await findSecrets(text)).flatMap(({ positions, preview }) =>
      positions.map(({ start, end }) => ({ start, end, preview })),
    );
    setAnswered({ text, secrets: secrets.sort((a, b) => a.start - b.start) });
    reveal(backRef.current);
  };

  const swapped = masked ? masked.entries.filter((entry) => !entry.kept).length : 0;
  const kept = masked ? masked.entries.length - swapped : 0;
  const secretsKept = masked?.entries.some((entry) => entry.kept && SECRET.has(entry.kind));
  const secretsBack =
    (answered?.secrets.length ?? 0) > 0 ||
    back?.parts.some((part) => typeof part !== 'string' && SECRET.has(part.entry.kind));

  return (
    <main className="page tool clean">
      <header className="page-head">
        <p className="kicker">Clean paste</p>
        <h1 className="h1">
          Clean it before you <em>paste</em> it.
        </h1>
        <p className="lede">
          Paste what you're about to send to ChatGPT, Claude or Gemini. Your keys, wallet addresses, emails,
          phone numbers and the names you list become placeholders (step 4 lists what it finds), and the
          answer gets your real values back. Nothing leaves this tab.
        </p>
      </header>

      <section className="section" aria-labelledby="paste-title">
        <div className="section-head">
          <span className="step">1</span>
          <h2 className="h2" id="paste-title">
            Paste what you're about to send.
          </h2>
        </div>
        <div className="split">
          <div>
            <label className="field-label" htmlFor="text">
              <span className="label">Your text</span>
              <span className="label field-count">{chars(input)}</span>
            </label>
            <textarea
              id="text"
              className="paste"
              data-testid="input"
              value={input}
              placeholder="Paste a message, an email thread, a config file or a document here."
              onChange={(event) => {
                setInput(event.target.value);
                setFailure(null);
              }}
              {...PRIVATE_FIELD}
            />
            <Words words={words} setWords={setWords} />
            <div className="actions">
              <button
                type="button"
                className="btn btn-accent"
                data-testid="clean"
                disabled={!site.isReady || !input.trim()}
                aria-disabled={busy || undefined}
                onClick={() => void clean(input, words)}
              >
                Clean it
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                data-testid="sample"
                disabled={!site.isReady}
                aria-disabled={busy || undefined}
                onClick={trySample}
              >
                Try a sample
              </button>
              <span className="status" aria-live="polite">
                {busy ? 'Cleaning…' : failure}
              </span>
            </div>
            <p className="hint">
              Nothing is saved. Your text and your words live in this tab only, and are gone when you close
              it. The sample is made up: Sam Rivera's studio, a fake key and the public BIP-39 test phrase.
            </p>
          </div>

          <aside className="side" aria-label="How it works">
            <h3 className="label">What happens when you clean</h3>
            <ol className="notes">
              <li>Every check in step 4 runs on your text, here in this tab.</li>
              <li>
                Each value becomes a placeholder such as <code>[EMAIL_1]</code>. The same value always gets
                the same one, so the AI can still follow along.
              </li>
              <li>You send the clean text. In step 3, the answer gets your real values back.</li>
              <li>
                The meter at the top counts every request: <b>{site.reading.requests}</b> so far.
              </li>
            </ol>
          </aside>
        </div>
      </section>

      <section className="section" ref={sendRef} tabIndex={-1} aria-labelledby="send-title">
        <div className="section-head">
          <span className="step">2</span>
          <h2 className="h2" id="send-title">
            Send this instead.
          </h2>
        </div>
        {masked ? (
          <div className="send" data-testid="result">
            <p className="sum">
              <b data-testid="swap-count">{swapped.toLocaleString('en-US')}</b>
              <span>
                {swapped === 1 ? 'value' : 'values'} swapped for placeholders
                {kept > 0 && `, ${kept} kept as written`}.
                {masked.entries.length === 0 &&
                  ' Nothing matched the patterns in step 4. Names, streets and anything only you would know: add them as words, and read the text before you send it.'}
              </span>
            </p>
            {stale &&
              (input.trim() ? (
                <Changed
                  what="Your text or words changed since. Clean it again before you copy it."
                  again="Clean it again"
                  onAgain={() => void clean(input, words)}
                />
              ) : (
                <Changed what="The box is empty. The result below is for the text you cleaned before." />
              ))}
            <div className="split split-send">
              <div>
                <ScanBox run={run} stale={stale} testId="clean-text">
                  <Shown parts={masked.parts} />
                </ScanBox>
                <div className="actions">
                  {stale ? (
                    <button type="button" className="btn btn-accent copy-big" disabled>
                      Copy clean text
                    </button>
                  ) : (
                    <CopyButton
                      text={masked.clean}
                      label="Copy clean text"
                      className="btn btn-accent copy-big"
                    />
                  )}
                </div>
                <p className="hint">
                  Paste it into the AI as it is. Placeholders keep their square brackets.
                  {secretsKept &&
                    ' A key or link you keep shows masked here, and goes into the copy in full.'}
                </p>
              </div>
              {masked.entries.length > 0 && (
                <div className="side">
                  <h3 className="label">What was swapped</h3>
                  <Swaps entries={masked.entries} toggle={toggle} />
                </div>
              )}
            </div>
          </div>
        ) : (
          <p className="empty">
            <span className="dot" />
            Nothing cleaned yet. Paste a text in step 1, or try the sample.
          </p>
        )}
      </section>

      <section className="section" aria-labelledby="back-title">
        <div className="section-head">
          <span className="step">3</span>
          <h2 className="h2" id="back-title">
            Paste the answer back.
          </h2>
        </div>
        <div className="split split-back">
          <div>
            <label className="field-label" htmlFor="answer">
              <span className="label">The AI's answer</span>
              <span className="label field-count">{chars(answer)}</span>
            </label>
            <textarea
              id="answer"
              className="paste paste-answer"
              data-testid="answer"
              value={answer}
              placeholder="Paste the whole answer here, placeholders and all."
              onChange={(event) => setAnswer(event.target.value)}
              {...PRIVATE_FIELD}
            />
            <div className="actions">
              <button
                type="button"
                className="btn btn-accent"
                data-testid="restore"
                disabled={!masked || !answer.trim()}
                onClick={() => void putBack()}
              >
                Put my values back
              </button>
            </div>
            {!masked && <p className="hint">Clean a text first: the answer needs its placeholders.</p>}
          </div>

          <section className="side back" ref={backRef} tabIndex={-1} aria-labelledby="back-label">
            <div className="field-label">
              <span className="label" id="back-label">
                With your values
              </span>
              <span className="label back-count" aria-live="polite">
                {back && (
                  <>
                    <b data-testid="restored-count">{back.restored}</b>{' '}
                    {back.restored === 1 ? 'value' : 'values'} put back
                  </>
                )}
              </span>
            </div>
            {back ? (
              <>
                <div className="out" data-stale={answerStale || undefined}>
                  <pre
                    className="out-text"
                    data-testid="restored"
                    // biome-ignore lint/a11y/noNoninteractiveTabindex: a long text scrolls, and a keyboard must reach it
                    tabIndex={0}
                  >
                    <Shown parts={back.parts} back secrets={answered?.secrets} />
                  </pre>
                </div>
                <div className="actions">
                  {answerStale ? (
                    <button type="button" className="btn btn-accent" disabled>
                      Copy the answer
                    </button>
                  ) : (
                    <CopyButton text={back.text} label="Copy the answer" className="btn btn-accent" />
                  )}
                </div>
                {answerStale && (
                  <Changed
                    what="The answer changed since."
                    again="Put them back again"
                    onAgain={() => void putBack()}
                  />
                )}
                {secretsBack && (
                  <p className="hint">
                    Keys, seed phrases and secret links stay masked on screen. The copy holds them in full.
                  </p>
                )}
                {back.unknown.length > 0 && (
                  <div className="unknown" data-testid="unknown">
                    <span className="dot" />
                    <p>
                      {back.unknown.length === 1
                        ? "This placeholder isn't one of yours, so it stays as it is. Check what the AI meant by it."
                        : "These placeholders aren't yours, so they stay as they are. Check what the AI meant by them."}
                    </p>
                    <p className="unknown-list">
                      {back.unknown.map((placeholder) => (
                        <code key={placeholder}>{placeholder}</code>
                      ))}
                    </p>
                  </div>
                )}
              </>
            ) : (
              <div className="out back-empty">
                <p className="back-wait">
                  <span className="dot" />
                  Your answer comes back here, with your values in place.
                </p>
                <p className="hint">
                  The AI may bold a placeholder, change its case or its brackets. All of these come back as
                  your email:
                </p>
                <p className="variants">
                  {VARIANTS.map((variant) => (
                    <code key={variant}>{variant}</code>
                  ))}
                </p>
              </div>
            )}
          </section>
        </div>
      </section>

      <section className="section" aria-labelledby="kinds-title">
        <div className="section-head">
          <span className="step">4</span>
          <h2 className="h2" id="kinds-title">
            What it swaps.
          </h2>
        </div>
        <ul className="kinds">
          {KINDS.map((kind) => (
            <li key={kind} className="kind">
              <code className="swap-tag">[{TAGS[kind]}_1]</code>
              <h3 className="kind-name">{NOTES[kind].name}</h3>
              <p>{NOTES[kind].how}</p>
            </li>
          ))}
        </ul>
        <p className="fine">
          Finds the patterns above. It can't know everything that points to you, like a street, a job title or
          a rare hobby: add those as words, and read the clean text before you send it.
        </p>
      </section>
    </main>
  );
}

mount('clean', { meter, scanner: null, ready }, <Clean />);
