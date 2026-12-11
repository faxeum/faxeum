import { type Conversation, least, type Message, most } from '../export/formats';
import { normal } from '../export/keys';
import type { ReadNote } from '../export/read';
import { WORDLIST } from '../keys/bip39';
import type { Confidence, Fix } from '../keys/detect';
import { findSecrets, type Position, redact } from '../keys/scan';

// What the Telegram tool does with each chat: every secret in it, masked, with who wrote it, when, and the
// words around it, which is how the person finds the message in Telegram (most chats have no link to one).
// The secrets stay inside the Worker; the page gets masked previews and a number per distinct secret.

export type Who = 'you' | 'other' | 'both';

export interface TelegramFinding {
  type: string;
  label: string;
  confidence: Confidence;
  preview: string;
  note: string | null;
  fix: Fix;
  /** The same number in every chat that holds this secret. */
  secret: number;
  who: Who;
  /** The others who wrote it, by the name Telegram shows ('' for a deleted account). */
  others: string[];
  /** When each message that holds it was sent, newest first. */
  times: number[];
  /**
   * The words around it in the newest message that holds it, every secret in them masked, and what the key
   * finder has no pattern for hidden too: a password, the rest of a mistyped seed, a long token.
   */
  near: { before: string; after: string } | null;
}

/** A chat that held at least one secret. Its name is masked too. */
export interface TelegramChat {
  id: string;
  name: string;
  /** The chat's type as the export names it: saved_messages, personal_chat, private_group… */
  kind: string;
  /** Newest first. */
  findings: TelegramFinding[];
}

export interface TelegramScan {
  files: string[];
  chats: number;
  /** Messages with text, all of them read. */
  messages: number;
  /** The person's own messages: Saved Messages, and theirs elsewhere when the export says whose it is. */
  yours: number;
  /** A Saved Messages chat was read. */
  savedChat: boolean;
  /** The first and the last message. */
  first: number | null;
  last: number | null;
  /** Distinct secrets, however many chats hold each, and how many of them sit in Saved Messages. */
  keys: number;
  saved: number;
  /** Saved Messages first, then the chat with the newest finding. */
  flagged: TelegramChat[];
  notes: ReadNote[];
}

export const SAVED = 'saved_messages';
const SEPARATOR = '\n\n';
// Characters of context either side of a secret.
const NEAR = 60;

interface Span {
  start: number;
  end: number;
  preview: string;
}

const LIST = new Set(WORDLIST);
// Stands in for each hidden character, so offsets still hold; never in a preview.
const HIDE = '\uE000';
const hide = (part: string) => HIDE.repeat(part.length);

/**
 * One message, starting at `base` in the chat, with what the key finder has no pattern for blanked: the words
 * around a key can still hold a password, a secret of no known shape, or the rest of a seed it didn't take.
 */
function quiet(text: string, spans: readonly Span[], base: number): string {
  let out = text
    // a URL's password: scheme://user:password@host
    .replace(/(\/\/[^\s:@/]+:)([^\s@/]+)(?=@)/g, (_, user: string, pass: string) => user + hide(pass))
    // the value of NAME_KEY=, NAME_SECRET=, NAME_TOKEN=, NAME_PASSWORD=
    .replace(
      /(\w*(?:key|secret|token|pass(?:word)?|pwd)=)(\S+)/gi,
      (_, name: string, value: string) => name + hide(value),
    )
    // the word after password, pin, secret…: "password: hunter2", "pin is 0420"; never the colon of "Private key:"
    .replace(
      /((?<![A-Za-z])(?:pass(?:word|phrase|code)?|pwd|pin|secret|token|key)\b(?:[^\S\n]*[:=]\s*|[^\S\n]+)(?:is[^\S\n]+)?)([^\s:=\uE000]\S*)/gi,
      (_, lead: string, value: string) => lead + hide(value),
    )
    // long tokens: 16 or more characters mixing letters and digits, and 20 or more of hex or base64
    .replace(/[^\s\uE000]{16,}/g, (token) =>
      /\d/.test(token) && /[A-Za-z]/.test(token) ? hide(token) : token,
    )
    .replace(/[A-Za-z0-9+/]{20,}/g, hide);
  // Three or more BIP-39 words in a row, besides the secrets found, read as findSeeds reads a run (its gap
  // rule): the rest of a 24-word seed with a typo, of which the finder took only a 12-word window.
  const taken = (at: number) => spans.some((span) => span.start <= base + at && base + at < span.end);
  let free: Array<[number, number]> = [];
  let previous = -1;
  const flush = () => {
    if (free.length >= 3)
      for (const [from, to] of free) out = out.slice(0, from) + HIDE.repeat(to - from) + out.slice(to);
    free = [];
    previous = -1;
  };
  for (const word of text.matchAll(/[A-Za-z]+/g)) {
    const listed = LIST.has(word[0].toLowerCase());
    const gap = previous < 0 ? '' : text.slice(previous, word.index);
    if (!listed || gap.length > 24 || /[;!?]|(?<!\d)[.:]/.test(gap)) flush();
    if (!listed) continue;
    previous = word.index + word[0].length;
    if (!taken(word.index)) free.push([word.index, previous]);
  }
  flush();
  // The punctuation around a key went with its token, but is no part of it: "got it: (<key>), thanks".
  const show = (i: number) => {
    out = out.slice(0, i) + text.charAt(i) + out.slice(i + 1);
  };
  for (const { start, end } of spans) {
    for (let i = end - base; out[i] === HIDE && /[)\]}"'’”,.;:!?]/.test(text.charAt(i)); i++) show(i);
    for (let i = start - base - 1; out[i] === HIDE && /[([{"'‘“]/.test(text.charAt(i)); i--) show(i);
  }
  return out;
}

/**
 * The chat's text[from, to), read from `view` (that stretch of it, quieted, starting at `base`), with every
 * secret in it, or any part of one, replaced by its masked preview.
 */
function masked(view: string, base: number, from: number, to: number, spans: readonly Span[]): string {
  const plain = (a: number, b: number) =>
    view.slice(a - base, b - base).replace(/\uE000+(?:\s+\uE000+)*/g, '•••');
  // another secret's preview, kept in one piece on the page: "7929165130:AY…" never ends a line before "cp73"
  const whole = (preview: string) => preview.replace(/ /g, '\u00a0').replace(/…/g, '…\u2060');
  let out = '';
  let at = from;
  for (const span of spans) {
    if (span.end <= from || span.start >= to) continue;
    out += plain(at, Math.max(at, span.start)) + whole(span.preview);
    at = Math.max(at, Math.min(to, span.end));
  }
  return out + plain(at, to);
}

/** A few words either side of a secret, inside its own message, cut at whole words. */
function near(text: string, spans: readonly Span[], at: Position, start: number, end: number) {
  const own = spans.filter((span) => span.end > start && span.start < end);
  const view = quiet(text.slice(start, end), own, start);
  const from = Math.max(start, at.start - NEAR);
  const to = Math.min(end, at.end + NEAR);
  let before = masked(view, start, from, at.start, own);
  let after = masked(view, start, Math.min(at.end, to), to, own);
  // a word the window cut in two goes
  if (from > start)
    before = `…${(/\S/.test(text[from - 1] ?? '') ? before.replace(/^\S*/, '') : before).trimStart()}`;
  if (to < end) after = `${(/\S/.test(text[to] ?? '') ? after.replace(/\S*$/, '') : after).trimEnd()}…`;
  before = before.replace(/\s+/g, ' ').trimStart();
  after = after.replace(/\s+/g, ' ').trimEnd();
  return before.replace('…', '').trim() || after.replace('…', '').trim() ? { before, after } : null;
}

interface Entry extends TelegramChat {
  updated: number | null;
  messages: number;
  yours: number;
  first: number | null;
  last: number | null;
}

const newest = (finding: TelegramFinding | undefined) => finding?.times[0] ?? 0;
const byNewest = (a: TelegramFinding, b: TelegramFinding) => newest(b) - newest(a);

/** Collects the chats of one run. The same chat dropped twice counts once; its newer copy wins. */
export function createTelegramTally() {
  const secrets = new Map<string, number>();
  const chats = new Map<string, Entry>();
  const mask = async (words: string) => redact(words, await findSecrets(words));

  async function add(chat: Conversation): Promise<void> {
    const { messages } = chat;
    const starts: number[] = [];
    let length = 0;
    for (const message of messages) {
      starts.push(length);
      length += message.text.length + SEPARATOR.length;
    }
    // Known limit: one string per chat, scanned at about 20 ms per MB; batch it if a chat's text nears 100 MB
    const text = messages.map((message) => message.text).join(SEPARATOR);
    const indexAt = (offset: number) => {
      let lo = 0;
      let hi = starts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if ((starts[mid] ?? 0) <= offset) lo = mid;
        else hi = mid - 1;
      }
      return lo;
    };

    const found = await findSecrets(text);
    const spans = found
      .flatMap((finding) =>
        finding.positions.map(({ start, end }) => ({ start, end, preview: finding.preview })),
      )
      .sort((a, b) => a.start - b.start);
    const findings: TelegramFinding[] = [];
    for (const finding of found) {
      const first = finding.positions[0] as Position;
      const key = `${finding.type}\u0000${normal(finding.type, text.slice(first.start, first.end))}`;
      const secret = secrets.get(key) ?? secrets.size + 1;
      secrets.set(key, secret);
      const held = [...new Set(finding.positions.map((position) => indexAt(position.start)))].map(
        (i) => messages[i] as Message,
      );
      const yours = held.filter((message) => message.role === 'you').length;
      const names = new Set(held.flatMap((message) => (message.role === 'you' ? [] : [message.from ?? ''])));
      // The newest copy (Telegram writes the oldest message first): the one dated first on the page.
      const last = finding.positions.at(-1) as Position;
      const i = indexAt(last.start);
      findings.push({
        type: finding.type,
        label: finding.label,
        confidence: finding.confidence,
        preview: finding.preview,
        note: finding.note,
        fix: finding.fix,
        secret,
        who: yours === held.length ? 'you' : yours ? 'both' : 'other',
        others: await Promise.all([...names].map(mask)),
        times: held.flatMap((message) => message.time ?? []).sort((a, b) => b - a),
        near: near(text, spans, last, starts[i] ?? 0, (starts[i] ?? 0) + (messages[i]?.text.length ?? 0)),
      });
    }
    findings.sort(byNewest);

    const times = messages.flatMap((message) => message.time ?? []);
    const entry: Entry = {
      id: chat.id,
      // A chat's name could hold a key too.
      name: await mask(chat.title),
      kind: chat.kind ?? 'chat',
      findings,
      updated: chat.updated,
      messages: messages.length,
      yours: messages.filter((message) => message.role === 'you').length,
      first: least(times),
      last: most(times),
    };
    const key = `${chat.app}:${chat.id}`;
    const known = chats.get(key);
    if (!known) {
      chats.set(key, entry);
      return;
    }
    // Two copies of one chat: the newer one's counts, and every secret either of them held.
    const [newer, older] = (entry.updated ?? 0) >= (known.updated ?? 0) ? [entry, known] : [known, entry];
    const has = new Set(newer.findings.map((finding) => finding.secret));
    newer.findings.push(...older.findings.filter((finding) => !has.has(finding.secret)));
    newer.findings.sort(byNewest);
    chats.set(key, newer);
  }

  function result(notes: ReadNote[], files: string[]): TelegramScan {
    const all = [...chats.values()];
    const flagged = all
      .filter((chat) => chat.findings.length)
      .sort(
        (a, b) =>
          Number(b.kind === SAVED) - Number(a.kind === SAVED) ||
          newest(b.findings[0]) - newest(a.findings[0]),
      );
    const distinct = (list: readonly Entry[]) =>
      new Set(list.flatMap((chat) => chat.findings.map((finding) => finding.secret))).size;
    return {
      files,
      chats: all.length,
      messages: all.reduce((sum, chat) => sum + chat.messages, 0),
      yours: all.reduce((sum, chat) => sum + chat.yours, 0),
      savedChat: all.some((chat) => chat.kind === SAVED),
      first: least(all.flatMap((chat) => chat.first ?? [])),
      last: most(all.flatMap((chat) => chat.last ?? [])),
      keys: distinct(flagged),
      saved: distinct(flagged.filter((chat) => chat.kind === SAVED)),
      flagged: flagged.map(({ id, name, kind, findings }) => ({ id, name, kind, findings })),
      notes,
    };
  }

  return {
    add,
    result,
    /** Distinct secrets so far. */
    get found() {
      return secrets.size;
    },
  };
}
