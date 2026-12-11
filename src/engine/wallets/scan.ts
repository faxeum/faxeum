import { type Conversation, type ExportApp, least, most } from '../export/formats';
import type { JobTools } from '../export/jobs';
import type { ScanProgress } from '../export/keys';
import { AI_APPS, type ReadNote, readExports } from '../export/read';
import { mask as maskKey } from '../keys/detect';
import { type Finding, findSecrets, redact } from '../keys/scan';
import { type Chain, findAddresses, shortAddress } from './address';

// Find your wallet in your chats. The Worker reads the dropped files once and indexes every address the chats
// name, with the chats that name it and the words around it; the page then answers for any address the person
// pastes or picks, at once, without reading the files again. Keys never leave the Worker: the words around an
// address come with every secret masked and every other address shortened.

/** Where a chat came from: an app's export, or a chat pasted or dropped as text. */
export type Source = ExportApp | 'text';
export type Role = 'you' | 'app' | 'other';

/** A Conversation, or a chat that came as text. */
export interface Chat extends Omit<Conversation, 'app'> {
  app: Source;
}

/** A chat that names at least one address. */
export interface NamedChat {
  app: Source;
  id: string;
  /** Masked: a title can quote a key. */
  title: string;
  /** Where the person opens it; '' for Telegram and text. */
  url: string;
  /** Telegram's chat type (saved_messages, private_group…). */
  kind?: string;
  /** The label of each kind of secret the chat also holds ("Seed phrase (12 words)"), never the secret. */
  keys: string[];
}

/** The words either side of an address, from one message. */
export interface Near {
  before: string;
  after: string;
  /** Who wrote that message. */
  by: Role;
  /** Telegram: the sender's name, masked; '' for a deleted account. */
  from?: string;
  /** The address as this message writes it, which may differ in case from the person's list. */
  address: string;
}

/** One chat that names one address. */
export interface Mention {
  /** Index into WalletScan.named. */
  chat: number;
  /** When the first and the last message naming it were written. */
  first: number | null;
  last: number | null;
  /** How many times the chat names it. */
  times: number;
  /** The person wrote it in this chat at least once. */
  yours: boolean;
  /** From the person's own message when there is one, and from one with words around it when there is one. */
  near: Near | null;
  /** ChatGPT: named only in versions of a message that the chat doesn't show now (an edit, a regenerated reply). */
  branch?: true;
}

/** One address, however many ways it was written. */
export interface Spotted {
  /** As first written. */
  address: string;
  chain: Chain;
  /** Named in one of the person's own messages: asked about in "which are yours?". */
  yours: boolean;
  /** The chats that hold a key first, the ones to act on now; then the newest first. */
  mentions: Mention[];
}

export interface WalletScan {
  files: string[];
  /** Chats read, all of them and per app. */
  chats: number;
  apps: Partial<Record<Source, number>>;
  /** The chats that name any address. */
  named: NamedChat[];
  /** Every distinct address, the most named first. */
  addresses: Spotted[];
  notes: ReadNote[];
}

const SEPARATOR = '\n\n';
// Characters shown either side of an address, in whole words, and read to find them.
const NEAR = 60;
const READ = 400;
// Known limit: a cap on distinct addresses so a pasted airdrop list can't exhaust the tab; past it, new ones are skipped
// with a note. Raise it if real exports come near.
export const MAX_ADDRESSES = 100_000;
const MAX_TEXT = 50 * 1024 * 1024;
/** The name the page gives a chat pasted into it. */
export const PASTED = 'Pasted chat.txt';

/** One spelling per address, to look it up by: sameAddress's rule, so EVM, bech32 and ENS ignore case. */
export const addressKey = (address: string): string =>
  /^0x/i.test(address) || /^(?:bc|tb)1/i.test(address) || /\.eth$/i.test(address)
    ? address.toLowerCase()
    : address;

interface Span {
  start: number;
  end: number;
  preview: string;
}

/** The spans that overlap text[from, to), found by halving: a pasted list holds thousands. Spans: in order, apart. */
function overlapping(spans: readonly Span[], from: number, to: number): Span[] {
  let lo = 0;
  let hi = spans.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((spans[mid]?.end ?? 0) <= from) lo = mid + 1;
    else hi = mid;
  }
  const out: Span[] = [];
  for (let i = lo; i < spans.length && (spans[i] as Span).start < to; i++) out.push(spans[i] as Span);
  return out;
}

/** text[from, to) as words and ' ' between them. A span is shown as its preview, whole, part of the word it sits in. */
function words(text: string, from: number, to: number, spans: readonly Span[]): string[] {
  const items: string[] = [];
  const glue = (bit: string) => {
    if (items.length && items.at(-1) !== ' ') items[items.length - 1] += bit;
    else items.push(bit);
  };
  const plain = (part: string) => {
    for (const bit of part.split(/(\s+)/)) {
      if (!bit) continue;
      if (/^\s/.test(bit)) {
        if (items.at(-1) !== ' ') items.push(' ');
      } else glue(bit);
    }
  };
  let at = from;
  for (const span of overlapping(spans, from, to)) {
    plain(text.slice(at, Math.max(at, span.start)));
    glue(span.preview);
    at = Math.min(to, Math.max(at, span.end));
  }
  plain(text.slice(at, to));
  return items;
}

/** As many of the words (nearest the address first) as fit in NEAR shown characters; cut: words were left out. */
function take(items: readonly string[], more: boolean, keepEnd: boolean): { taken: string[]; cut: boolean } {
  const taken: string[] = [];
  let used = 0;
  for (const item of items) {
    if (used + item.length > NEAR && item !== ' ') {
      // The word next to the address shows even when it is too long, in part, never half a character.
      if (!taken.some((word) => word !== ' ')) {
        // By grapheme, so a Thai vowel mark or an emoji sequence is never cut from its letter.
        const chars = Array.from(new Intl.Segmenter().segment(item), (piece) => piece.segment);
        let part = '';
        for (const char of keepEnd ? chars.reverse() : chars) {
          if (used + part.length + char.length > NEAR) break;
          part = keepEnd ? char + part : part + char;
        }
        taken.push(part);
      }
      return { taken, cut: true };
    }
    taken.push(item);
    used += item.length;
  }
  return { taken, cut: more };
}

/** The words either side of text[start, end) inside its message [first, stop): whole words, every span masked. */
function around(
  text: string,
  start: number,
  end: number,
  [first, stop]: readonly [number, number],
  spans: readonly Span[],
): { before: string; after: string } | null {
  // Read a little more than is shown: a key next to the address shows as a short preview.
  const from = Math.max(first, start - READ);
  const to = Math.min(stop, end + READ);
  const left = take(words(text, from, start, spans).reverse(), from > first, true);
  const right = take(words(text, end, to, spans), to < stop, false);
  const before = left.taken.reverse().join('').trimStart();
  const after = right.taken.join('').trimEnd();
  if (!before && !after) return null;
  return {
    before: left.cut && before ? `…${before}` : before,
    after: right.cut && after ? `${after}…` : after,
  };
}

interface Draft {
  address: string;
  chain: Chain;
  first: number | null;
  last: number | null;
  times: number;
  yours: boolean;
  /** Every message that names it so far is off the chat's current path. */
  branch: boolean;
  near: Near | null;
  /** How good `near` is, by `worth`; -1 before the first. */
  worth: number;
}

interface Entry {
  chat: NamedChat;
  updated: number | null;
  drafts: Map<string, Draft>;
}

// Which words around an address to show: ones that have words at all first, then the person's own message.
const worth = (words: boolean, mine: boolean) => (words ? 2 : 0) + (mine ? 1 : 0);

// Known limit: findSecrets passes over a key it has no rule for, and over 0x and 64 hex with no key word near (a
// transaction hash, it reads). Yet the word next to an address shows, in part, and a title whole: 59 of a key's 66
// characters showed, leaving 7 to guess. So any other run of 45 or more letters and digits, both mixed, shows as a
// key's preview would. No address is that long but a 62-character bech32 one: kept as found in a chat, masked in a
// title.
const RUN = /[0-9A-Za-z]{45,}/g;
const runPreview = (run: string) =>
  /\d/.test(run) && /[A-Za-z]/.test(run) ? maskKey(run, run.startsWith('0x') ? 2 : 0) : null;

const mask = async (words: string) =>
  redact(words, await findSecrets(words)).replace(RUN, (run) => runPreview(run) ?? run);

/** Collects the chats of one run. The same chat dropped twice counts once; its newer copy wins. */
export function createWalletTally() {
  const entries = new Map<string, Entry>();
  const seen = new Set<string>();
  let capped = false;

  async function add(chat: Chat): Promise<void> {
    const id = `${chat.app}:${chat.id}`;
    const known = entries.get(id);
    if (known && (known.updated ?? 0) > (chat.updated ?? 0)) return;
    const entry: Entry = {
      chat: { app: chat.app, id: chat.id, title: chat.title, url: chat.url, keys: [] },
      updated: chat.updated,
      drafts: new Map(),
    };
    if (chat.kind) entry.chat.kind = chat.kind;
    entries.set(id, entry);

    const { messages } = chat;
    const starts: number[] = [];
    let length = 0;
    for (const message of messages) {
      starts.push(length);
      length += message.text.length + SEPARATOR.length;
    }
    // Known limit, as in the Telegram tool: one string per chat.
    const text = messages.map((message) => message.text).join(SEPARATOR);
    const found = await findAddresses(text);
    if (!found.length) return;

    const findings = await findSecrets(text);
    const secrets: Span[] = findings.flatMap((finding) =>
      finding.positions.map(({ start, end }) => ({ start, end, preview: finding.preview })),
    );
    // An "address" inside a key is part of the key: never shown, never listed.
    const hits = found.filter((hit) => !secrets.some((key) => key.start < hit.end && hit.start < key.end));
    if (!hits.length) return;
    const named = [
      ...secrets,
      ...hits.map((hit) => ({ start: hit.start, end: hit.end, preview: shortAddress(hit.value) })),
    ].sort((a, b) => a.start - b.start);
    const runs = [...text.matchAll(RUN)].flatMap(({ 0: run, index: start }) => {
      const shown = runPreview(run);
      const end = start + run.length;
      return shown && !overlapping(named, start, end).length ? [{ start, end, preview: shown }] : [];
    });
    const spans = [...named, ...runs].sort((a, b) => a.start - b.start);
    entry.chat.title = await mask(chat.title);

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
    // As the export tool counts them: a list of words in the app's reply that fails the seed checksum is a poem's
    // words or a spelling list, most likely, not a key. Masked all the same.
    const wordList = (finding: Finding) =>
      finding.type === 'seed-phrase-checksum-fails' &&
      finding.positions.every(({ start }) => messages[indexAt(start)]?.role === 'app');
    // findSecrets lists them by where each first appears
    entry.chat.keys = [
      ...new Set(findings.filter((finding) => !wordList(finding)).map((finding) => finding.label)),
    ];
    for (const hit of hits) {
      const key = addressKey(hit.value);
      if (!seen.has(key)) {
        if (seen.size >= MAX_ADDRESSES) {
          capped = true;
          continue;
        }
        seen.add(key);
      }
      const i = indexAt(hit.start);
      const message = messages[i];
      if (!message) continue;
      const mine = message.role === 'you';
      const draft = entry.drafts.get(key) ?? {
        address: hit.value,
        chain: hit.chain,
        first: null,
        last: null,
        times: 0,
        yours: false,
        branch: true,
        near: null,
        worth: -1,
      };
      entry.drafts.set(key, draft);
      draft.times++;
      draft.yours ||= mine;
      draft.branch &&= message.branch === true;
      if (message.time !== null) {
        draft.first = Math.min(draft.first ?? message.time, message.time);
        draft.last = Math.max(draft.last ?? message.time, message.time);
      }
      // Worked out only while it could still beat the one kept, so a long list costs about one per address.
      if (worth(true, mine) <= draft.worth) continue;
      const start = starts[i] ?? 0;
      const words = around(text, hit.start, hit.end, [start, start + message.text.length], spans);
      const near: Near | null = words && { ...words, by: message.role, address: hit.value };
      if (near && message.role === 'other') near.from = await mask(message.from ?? '');
      if (worth(near !== null, mine) > draft.worth) {
        draft.near = near;
        draft.worth = worth(near !== null, mine);
      }
    }
  }

  function result(notes: readonly ReadNote[], files: string[]): WalletScan {
    const named: NamedChat[] = [];
    const spotted = new Map<string, Spotted>();
    const apps: Partial<Record<Source, number>> = {};
    for (const { chat, drafts } of entries.values()) {
      apps[chat.app] = (apps[chat.app] ?? 0) + 1;
      if (!drafts.size) continue;
      const index = named.push(chat) - 1;
      for (const [key, { address, chain, first, last, times, yours, branch, near }] of drafts) {
        const one = spotted.get(key) ?? { address, chain, yours: false, mentions: [] };
        one.yours ||= yours;
        one.mentions.push({ chat: index, first, last, times, yours, near, ...(branch ? { branch } : {}) });
        spotted.set(key, one);
      }
    }
    const newest = (mention: Mention) => mention.last ?? mention.first ?? 0;
    // "4 hold a key too" must lead to them: in a big export they sat hundreds of rows down.
    const keyed = (mention: Mention) => (named[mention.chat]?.keys.length ? 1 : 0);
    for (const one of spotted.values())
      one.mentions.sort((a, b) => keyed(b) - keyed(a) || newest(b) - newest(a));
    const latest = (one: Spotted) => one.mentions.reduce((max, mention) => Math.max(max, newest(mention)), 0);
    const addresses = [...spotted.values()].sort(
      (a, b) => b.mentions.length - a.mentions.length || latest(b) - latest(a),
    );
    const cap = `These chats name more than ${MAX_ADDRESSES.toLocaleString('en-US')} addresses. The first ${MAX_ADDRESSES.toLocaleString('en-US')} are listed.`;
    return {
      files,
      chats: entries.size,
      apps,
      named,
      addresses,
      notes: capped ? [...notes, { file: '', text: cap, fatal: false }] : [...notes],
    };
  }

  return {
    add,
    result,
    /** Distinct addresses so far. */
    get found() {
      return seen.size;
    },
  };
}

/** A chat that came as text: a .txt or .md file, or one pasted into the page. Not an export, so read whole. */
const isText = (file: File) =>
  !/\.(?:json|zip)$/i.test(file.name) &&
  (/^text\/(?:plain|markdown)/.test(file.type) || /\.(?:txt|md|markdown)$/i.test(file.name));
/**
 * A web page that isn't Telegram's HTML export (messages.html, messages2.html…): ChatGPT's chat.html, a saved
 * chat. The export reader would call any page Telegram's, since this tool reads Telegram too.
 */
const isPage = (file: File) =>
  /\.html?$/i.test(file.name) && !/^(?:messages\d*|export_results)\.html$/i.test(file.name);
export const NOT_DATA =
  "Web pages can't be read here. Drop the export's ZIP or the JSON inside it, or paste the chat as text.";

/**
 * The Worker's job: every chat in the dropped files, indexed by address. Exports of ChatGPT, Claude, Gemini and
 * Telegram are read by the export engine; text files are one chat each, all of it counted as the person's.
 */
export async function scanFiles(
  files: readonly File[],
  { signal, progress }: JobTools<ScanProgress>,
): Promise<WalletScan> {
  const tally = createWalletTally();
  const notes: ReadNote[] = [];
  const exports: File[] = [];
  for (const [i, file] of files.entries()) {
    if (isPage(file)) {
      notes.push({ file: file.name, text: NOT_DATA, fatal: true, skipped: true });
      continue;
    }
    if (!isText(file)) {
      exports.push(file);
      continue;
    }
    signal.throwIfAborted();
    if (file.size > MAX_TEXT) {
      notes.push({
        file: file.name,
        text: 'This text file is over 50 MB, so it was skipped. Drop the export it came from instead.',
        fatal: true,
      });
      continue;
    }
    const text = await file.text();
    // as the export reader says of an empty export file
    if (!text.trim()) notes.push({ file: file.name, text: 'This file is empty.', fatal: true });
    else
      await tally.add({
        app: 'text',
        id: `${i}:${file.name}`,
        title: file.name === PASTED ? 'Pasted chat' : file.name,
        created: null,
        updated: null,
        messages: [{ role: 'you', text, time: null }],
        url: '',
      });
    // A big file takes a second or two: Stop pressed meanwhile still stops, even with no export after it.
    signal.throwIfAborted();
  }
  // Text alone has nothing to count: the reader's closing "0 of 0 chats" would only flash by.
  const chats = readExports(exports, {
    apps: [...AI_APPS, 'telegram'],
    signal,
    onNote: (note) => notes.push(note),
    onProgress: (read) => progress({ ...read, found: tally.found }),
  });
  if (exports.length) for await (const chat of chats) await tally.add(chat);
  return tally.result(
    notes,
    files.map((file) => file.name),
  );
}

// ---- the person's own list ----------------------------------------------------------------------------

export interface Listed {
  /** As the person wrote it. */
  address: string;
  chain: Chain;
  key: string;
}

export interface ListRead {
  addresses: Listed[];
  /** Lines (from 1) that hold text but no address this reads. */
  unread: number[];
  /** Lines that hold a seed phrase or a key: named, never shown. */
  secret: number[];
  /** Addresses past MAX_LISTED, left out. */
  over: number;
}

// Known limit: a cap on how many addresses one run looks for, so a pasted list can't draw thousands of cards.
export const MAX_LISTED = 100;

/** The addresses a person pastes: any number per line, each once, in order. */
export async function readList(text: string): Promise<ListRead> {
  const breaks: number[] = [];
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) breaks.push(i);
  const lineOf = (offset: number) => {
    let lo = 0;
    let hi = breaks.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((breaks[mid] ?? 0) < offset) lo = mid + 1;
      else hi = mid;
    }
    return lo + 1;
  };
  const secret = new Set<number>();
  const keys = (await findSecrets(text)).flatMap((finding) => finding.positions);
  for (const { start, end } of keys)
    for (let line = lineOf(start); line <= lineOf(end - 1); line++) secret.add(line);
  const hits = (await findAddresses(text)).filter(
    (hit) => !keys.some((key) => key.start < hit.end && hit.start < key.end),
  );
  const named = new Set(hits.map((hit) => lineOf(hit.start)));
  const addresses: Listed[] = [];
  const listed = new Set<string>();
  let over = 0;
  for (const hit of hits) {
    const key = addressKey(hit.value);
    if (listed.has(key)) continue;
    listed.add(key);
    if (addresses.length < MAX_LISTED) addresses.push({ address: hit.value, chain: hit.chain, key });
    else over++;
  }
  const unread = text
    .split('\n')
    .flatMap((line, i) => (line.trim() && !named.has(i + 1) && !secret.has(i + 1) ? [i + 1] : []));
  return { addresses, unread, secret: [...secret].sort((a, b) => a - b), over };
}

// ---- the answer for the person's addresses ------------------------------------------------------------

export interface Match {
  listed: Listed;
  /** null: not in these chats. */
  spotted: Spotted | null;
}

export interface Lookup {
  /** In the order asked, the ones found first. */
  matches: Match[];
  found: number;
  /** Chats that name any of them, and how many of those also hold a key. */
  chats: number;
  keys: number;
  first: number | null;
  last: number | null;
}

/** The chats that name each of the person's addresses. */
export function lookup(scan: WalletScan, listed: readonly Listed[]): Lookup {
  const index = new Map(scan.addresses.map((one) => [addressKey(one.address), one]));
  const matches = listed.map((one) => ({ listed: one, spotted: index.get(one.key) ?? null }));
  const mentions = matches.flatMap((match) => match.spotted?.mentions ?? []);
  const chats = new Set(mentions.map((mention) => mention.chat));
  return {
    matches: [...matches.filter((match) => match.spotted), ...matches.filter((match) => !match.spotted)],
    found: matches.filter((match) => match.spotted).length,
    chats: chats.size,
    keys: [...chats].filter((chat) => scan.named[chat]?.keys.length).length,
    first: least(mentions.flatMap((mention) => mention.first ?? [])),
    last: most(mentions.flatMap((mention) => mention.last ?? [])),
  };
}
