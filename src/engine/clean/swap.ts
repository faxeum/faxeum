import type { Kind, Span } from './find';

/**
 * Clean paste, part two: values out, placeholders in, and back again in the AI's answer.
 * The values live only in the entries mask() returns, in this tab; the page prints a secret only as its preview.
 */

export const TAGS: Record<Kind, string> = {
  seed: 'SEED',
  key: 'KEY',
  wallet: 'WALLET',
  card: 'CARD',
  iban: 'IBAN',
  account: 'ACCOUNT',
  email: 'EMAIL',
  phone: 'PHONE',
  ip: 'IP',
  'url-secret': 'LINK',
  word: 'NAME',
};

/** One value, however often it appears. */
export interface Entry {
  placeholder: string;
  kind: Kind;
  label: string;
  /** As first written. This is what goes back into the answer. */
  value: string;
  preview: string;
  /** How many times the text holds it. */
  count: number;
  /** Same kind, same value: how repeats and choices to keep one are matched. Never shown. */
  id: string;
  /** Let through: it stays in the clean text as written. */
  kept: boolean;
  /** The text itself put a bracket right before or after it ("[Dana](mailto:…)", "http://[2a02::5]:443"). */
  wrapped?: { open: boolean; close: boolean };
}

/** A text cut into what stays as it is and what was swapped (`text` is that occurrence as written). */
export type Part = string | { entry: Entry; text: string };

export interface Masked {
  clean: string;
  entries: Entry[];
  parts: Part[];
}

export interface Restored {
  text: string;
  /** Placeholders put back. */
  restored: number;
  /** Bracketed placeholders the answer holds that no entry made (a model can invent [EMAIL_3]), in order. */
  unknown: string[];
  parts: Part[];
}

const TAG_NAMES = Object.values(TAGS).join('|');
const NUMBER = /\d+/;

/** Spelling a value differently doesn't make it another value. */
function sameness({ kind, value }: Span): string {
  switch (kind) {
    case 'email':
    case 'ip':
      return value.toLowerCase().replace(/\s+/g, ' ');
    // Zoë in either form, O'Brien with any apostrophe, Jean-Luc with a space: one name.
    case 'word':
      return value
        .normalize('NFC')
        .toLowerCase()
        .replace(/['’‘ʼ]/g, "'")
        .replace(/[\s\-‐‑]+/g, ' ');
    case 'card':
    case 'account':
      return value.replace(/\D/g, '');
    case 'phone':
      return value.replace(/[^\d+]/g, '');
    case 'iban':
      return value.replace(/\s/g, '').toUpperCase();
    case 'seed':
      return (value.toLowerCase().match(/[a-z]+/g) ?? []).join(' ');
    case 'wallet':
      return /^0x|^(?:bc|tb)1|\.eth$/i.test(value) ? value.toLowerCase() : value;
    default:
      return value;
  }
}

// Placeholder-shaped words the text already holds ("KEY_1" in someone's code): new numbers start after them.
const WRITTEN = new RegExp(String.raw`(?<![\p{L}\p{N}_])(${TAG_NAMES})_(\d+)(?![\p{L}\p{N}_])`, 'giu');

/**
 * Swaps every span for its placeholder. The same value always gets the same placeholder, numbered per kind in
 * order of first appearance. `keep` holds the ids let through; `reuse` holds earlier entries, so cleaning the
 * text again never gives a value another number (an answer to the first clean text still restores right).
 */
export function mask(
  text: string,
  spans: readonly Span[],
  { keep = new Set<string>(), reuse = [] }: { keep?: ReadonlySet<string>; reuse?: readonly Entry[] } = {},
): Masked {
  const last = new Map<string, number>();
  const bump = (tag: string, n: number) => last.set(tag, Math.max(last.get(tag) ?? 0, n));
  for (const match of text.matchAll(WRITTEN)) bump((match[1] ?? '').toUpperCase(), Number(match[2]));
  const earlier = new Map(reuse.map((entry) => [entry.id, entry.placeholder]));
  for (const entry of reuse) bump(TAGS[entry.kind], Number(NUMBER.exec(entry.placeholder)?.[0] ?? 0));

  const entries = new Map<string, Entry>();
  const parts: Part[] = [];
  let at = 0;
  for (const span of spans) {
    const id = `${span.kind}\u0000${sameness(span)}`;
    let entry = entries.get(id);
    if (!entry) {
      const tag = TAGS[span.kind];
      let placeholder = earlier.get(id);
      if (!placeholder) {
        const n = (last.get(tag) ?? 0) + 1;
        last.set(tag, n);
        placeholder = `[${tag}_${n}]`;
      }
      const { kind, label, value, preview } = span;
      entry = { placeholder, kind, label, value, preview, count: 0, id, kept: keep.has(id) };
      entries.set(id, entry);
    }
    entry.count++;
    const open = BRACKET.test(text[span.start - 1] ?? '');
    const close = BRACKET.test(text[span.end] ?? '');
    if (open || close)
      entry.wrapped = { open: open || !!entry.wrapped?.open, close: close || !!entry.wrapped?.close };
    if (span.start > at) parts.push(text.slice(at, span.start));
    parts.push({ entry, text: span.value });
    at = span.end;
  }
  if (at < text.length) parts.push(text.slice(at));
  const clean = parts
    .map((part) => (typeof part === 'string' ? part : part.entry.kept ? part.text : part.entry.placeholder))
    .join('');
  return { clean, entries: [...entries.values()], parts };
}

// What models do to "[EMAIL_1]": change its case, drop or double the brackets, escape them for Markdown
// ("\[EMAIL\_1\]"), swap the underscore for a dash or a space, wrap it in **bold** or `code`. Bold, code,
// parentheses and angle brackets stay: they are the answer's own punctuation.
const OPEN = String.raw`(?:\\?[\[{［【]\s*){0,2}`;
const CLOSE = String.raw`(?:\s*\\?[\]}］】]){0,2}`;
const ANSWER_TAG = new RegExp(
  `(${OPEN})(?<![\\p{L}\\p{N}_])(${TAG_NAMES})(\\\\?_|[- ]?)(\\d+)(?![\\p{L}\\p{N}_])(${CLOSE})`,
  'giu',
);
const BRACKET = /[[\]{}［］【】]/;
const BRACKETS = /\\?[[\]{}［］【】]/g;

/**
 * Puts the values back into an answer. A placeholder without brackets only counts when it keeps its
 * underscore ("EMAIL_1"), so prose such as "key 1" is left alone, and only bracketed ones can be unknown.
 * `entries` may hold earlier texts' too, and values let through since: an answer to any clean text restores.
 */
export function restore(answer: string, entries: readonly Entry[]): Restored {
  const known = new Map(entries.map((entry) => [entry.placeholder, entry]));
  const unknown = new Set<string>();
  const parts: Part[] = [];
  let at = 0;
  let restored = 0;
  for (const match of answer.matchAll(ANSWER_TAG)) {
    const [whole, open = '', tag = '', joint = '', n = '', close = ''] = match;
    const bracketed = BRACKET.test(open) || BRACKET.test(close);
    if (!bracketed && !joint.endsWith('_')) continue;
    const placeholder = `[${tag.toUpperCase()}_${Number(n)}]`;
    const entry = known.get(placeholder);
    if (!entry) {
      if (bracketed) unknown.add(placeholder);
      continue;
    }
    // Of two brackets on a side, the outer one is the text's own when the text had one there: "[[EMAIL_1]](mailto:…)".
    const lead =
      entry.wrapped?.open && (open.match(BRACKETS)?.length ?? 0) > 1
        ? open.slice(0, open.search(/[[{［【]/) + 1)
        : '';
    const closes = [...close.matchAll(BRACKETS)];
    const trail = entry.wrapped?.close && closes.length > 1 ? close.slice(closes.at(-1)?.index) : '';
    const start = match.index + lead.length;
    if (start > at) parts.push(answer.slice(at, start));
    parts.push({ entry, text: whole.slice(lead.length, whole.length - trail.length) });
    at = match.index + whole.length - trail.length;
    restored++;
  }
  if (at < answer.length) parts.push(answer.slice(at));
  const text = parts.map((part) => (typeof part === 'string' ? part : part.entry.value)).join('');
  return { text, restored, unknown: [...unknown], parts };
}
