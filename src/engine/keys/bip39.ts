import english from '../../data/bip39-english.txt?raw';
import { type Bytes, sha256 } from './codec';
import { type Confidence, type Hit, MOVE_FUNDS } from './detect';

/** The BIP-39 English wordlist, fetched from github.com/bitcoin/bips (bip-0039/english.txt). */
export const WORDLIST: readonly string[] = english.trim().split('\n');
const INDEX = new Map(WORDLIST.map((word, i) => [word, i]));

export const SEED_LENGTHS = [24, 21, 18, 15, 12] as const;

/** The entropy behind a BIP-39 English mnemonic, or null when a word is unknown or the checksum fails. */
export async function mnemonicToEntropy(words: readonly string[]): Promise<Bytes | null> {
  const count = words.length;
  if (count % 3 !== 0 || count < 12 || count > 24) return null;
  const totalBits = count * 11;
  const checksumBits = totalBits / 33;
  const entropyBytes = (totalBits - checksumBits) / 8;
  const bytes = new Uint8Array(Math.ceil(totalBits / 8));
  let acc = 0;
  let accBits = 0;
  let pos = 0;
  for (const word of words) {
    const index = INDEX.get(word);
    if (index === undefined) return null;
    acc = (acc << 11) | index;
    accBits += 11;
    while (accBits >= 8) {
      accBits -= 8;
      bytes[pos++] = (acc >> accBits) & 0xff;
    }
    acc &= (1 << accBits) - 1;
  }
  if (accBits > 0) bytes[pos] = (acc << (8 - accBits)) & 0xff;
  const entropy = bytes.slice(0, entropyBytes);
  const hash = await sha256(entropy);
  const expected = (hash[0] ?? 0) >> (8 - checksumBits);
  const actual = (bytes[entropyBytes] ?? 0) >> (8 - checksumBits);
  return expected === actual ? entropy : null;
}

interface Token {
  word: string;
  start: number;
  end: number;
  /** Misspelt, or read as a list word it may not be: corrected, or cut from two written as one. */
  unsure?: boolean;
  /** The second of two list words written as one. */
  joined?: boolean;
}

// Numbering, commas, quotes and line breaks may sit between the words of one phrase.
const WORD = /[A-Za-z]+/g;
const MAX_GAP = 24;
const SEED_WORDS =
  /\bseed\b|mnemonic|recovery|secret (?:recovery )?phrase|\bphrase\b|backup|\b(?:12|24) words\b|wallet|metamask|phantom|ledger|trezor|rabby/i;

// Every list word is fixed by its first four letters, so one slip after them still names a single word ("sausag"
// is "sausage") and the checksum decides, as for any phrase. A plural ("actions") and a word of four letters
// ("part", "hear") are English words of their own.
const BY_PREFIX = new Map(WORDLIST.map((word) => [word.slice(0, 4), word]));

/** One letter changed, added or dropped. */
function oneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i);
}

function listWord(word: string): string | undefined {
  if (INDEX.has(word)) return word;
  const near = word.length > 4 && !word.endsWith('s') ? BY_PREFIX.get(word.slice(0, 4)) : undefined;
  return near && oneEdit(word, near) ? near : undefined;
}

// A list word with an English ending ("thanks", "liked", "worked") is a word of its own, not a misspelt one
// ("chaoss" and "madd" are).
const inflected = (word: string) =>
  ['s', 'es', 'd', 'ed', 'ing', 'ly'].some((end) => {
    const stem = word.slice(0, -end.length);
    return (
      word.endsWith(end) &&
      INDEX.has(stem) &&
      !(end === 's' && stem.endsWith('s')) &&
      (end !== 'd' || stem.endsWith('e'))
    );
  });

function seedHit(text: string, run: Token[], from: number, count: number, valid: boolean): Hit {
  const first = run[from] as Token;
  const last = run[from + count - 1] as Token;
  // The phrase stands alone: no other list word right before or after it.
  const exact = !INDEX.has(run[from - 1]?.word ?? '') && !INDEX.has(run[from + count]?.word ?? '');
  const context = SEED_WORDS.test(
    `${text.slice(Math.max(0, first.start - 160), first.start)} ${text.slice(last.end, last.end + 80)}`,
  );
  let confidence: Confidence = valid ? (exact ? 'high' : 'medium') : 'low';
  if (context && confidence !== 'high') confidence = confidence === 'medium' ? 'high' : 'medium';
  return {
    type: valid ? 'seed-phrase' : 'seed-phrase-checksum-fails',
    label: valid ? `Seed phrase (${count} words)` : 'Possible seed phrase',
    start: first.start,
    end: last.end,
    secret: run
      .slice(from, from + count)
      .map((token) => token.word)
      .join(' '),
    preview: `${first.word.slice(0, 2)}•••• … ${count} words hidden`,
    confidence,
    note: valid ? null : 'Looks like a seed, checksum fails. Treat it as one if it is yours.',
    fix: MOVE_FUNDS,
  };
}

let paused = 0;
/**
 * Lets the page paint and answer input every 50 ms of a long scan: Chromium settles a digest without giving the
 * event loop a turn, so a big paste held the page for seconds. A message comes back as the next task, where a timer
 * waits 4 ms or more and far longer in a background tab.
 */
async function pause(): Promise<void> {
  if (performance.now() - paused < 50) return;
  await new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });
  paused = performance.now();
}

interface Plan {
  /** Windows whose checksum fails. */
  failing: number;
  /** List words as written in the windows. */
  sure: number;
  /** List words in the windows, corrected ones too. */
  list: number;
  /** Words in windows whose checksum passes and that end where a line or the list words end. */
  checked: number;
  /** Words in windows that are a line of their own. */
  lined: number;
  /** Windows with a blank line inside. */
  blank: number;
  windows: number;
  edges: number;
  /** The window that starts here (0: none), then the plan goes on after it. */
  take: number;
  valid: boolean;
}

// A window whose checksum fails counts two and a half list words less.
const better = (a: Plan, b: Plan) =>
  2 * (a.sure - b.sure) - 5 * (a.failing - b.failing) ||
  a.list - b.list ||
  a.lined - b.lined ||
  b.blank - a.blank ||
  b.windows - a.windows ||
  a.checked - b.checked ||
  a.edges - b.edges;

type Window = [from: number, count: number, valid: boolean];

async function seedsInRun(text: string, run: Token[]): Promise<Hit[]> {
  const words = run.map((token) => token.word);
  const n = words.length;
  // Before word i: how many are unsure, how many aren't list words at all, how many climb the list from the word
  // before them, how many start a line, how many follow a blank line, how many are the second of two written as one.
  const unsure = [0];
  const strange = [0];
  const climbs = [0];
  const lines = [0];
  const blanks = [0];
  const joins = [0];
  for (let i = 0; i < n; i++) {
    if (i % 8192 === 0) await pause();
    const [word = '', before = ''] = [words[i], words[i - 1]];
    const gap = i > 0 ? text.slice(run[i - 1]?.end, run[i]?.start) : '';
    unsure.push((unsure[i] ?? 0) + Number(run[i]?.unsure ?? false));
    strange.push((strange[i] ?? 0) + Number(!INDEX.has(word)));
    climbs.push((climbs[i] ?? 0) + Number(i > 0 && (INDEX.get(word) ?? -1) > (INDEX.get(before) ?? -1)));
    lines.push((lines[i] ?? 0) + Number(gap.includes('\n')));
    blanks.push((blanks[i] ?? 0) + Number(/\n\s*\n/.test(gap)));
    joins.push((joins[i] ?? 0) + Number(run[i]?.joined ?? false));
  }
  const slips = (from: number, count: number) => (unsure[from + count] ?? 0) - (unsure[from] ?? 0);
  // A line that holds exactly these words: one phrase on a line of its own, as people list them.
  const starts = (i: number) => i === 0 || i === n || (lines[i + 1] ?? 0) > (lines[i] ?? 0);
  const ownLine = (from: number, count: number) =>
    starts(from) && starts(from + count) && lines[from + count] === lines[from + 1];
  // The wordlist pasted in its own order ("abandon ability able …") is no phrase: a real one almost never climbs
  // the list at 9 of every 10 steps.
  const inOrder = (from: number, count: number) =>
    (climbs[from + count] ?? 0) - (climbs[from + 1] ?? 0) > 0.9 * (count - 1);
  const loose = (i: number) => !INDEX.has(words[i] ?? '');
  // Between words that aren't list words (or the ends of the run), or a line of its own.
  const alone = (from: number, count: number) =>
    ownLine(from, count) || (loose(from - 1) && loose(from + count));
  // Every checksum first, a few thousand at a time: one digest after another is slow in Safari (a second for
  // 50,000, against 30 ms side by side).
  const checks: number[] = [];
  for (let from = 0; from < n; from++) {
    if (from % 8192 === 0) await pause();
    for (const count of SEED_LENGTHS)
      if (from + count <= n && strange[from + count] === strange[from] && !inOrder(from, count))
        checks.push(from * 32 + count);
  }
  const passed = new Set<number>();
  for (let i = 0; i < checks.length; i += 4096) {
    const batch = checks.slice(i, i + 4096);
    const entropies = await Promise.all(
      batch.map((key) => mnemonicToEntropy(words.slice(key >> 5, (key >> 5) + (key & 31)))),
    );
    entropies.forEach((entropy, j) => {
      if (entropy) passed.add(batch[j] ?? -1);
    });
    await pause();
  }
  const passes = (from: number, count: number) => passed.has(from * 32 + count);
  // A window whose checksum fails is a possible phrase when it holds one unsure word (misspelt, or corrected and
  // failing) and is 12 or 24 words long, or stands alone with no shorter window passing at either end. With no
  // unsure word it must stand alone, and be 12 or 24 words long or hold no window that passes: a phrase with one
  // word swapped for another list word fails every window, and a valid one inside it is the better guess.
  // Known limit: so a valid 18- or 21-word phrase with list words around it that make 24 is masked as 24 words.
  // Letting the valid window win instead leaves words of 24-word phrases with a wrong list word visible, more of
  // them than it saves ordinary words.
  const possible = (from: number, count: number, slip: number) => {
    if (slip > 1) return false;
    if (slip === 1 && count % 12 === 0) return true;
    if (!alone(from, count)) return false;
    if (slip === 1)
      return !SEED_LENGTHS.some(
        (length) => length < count && (passes(from, length) || passes(from + count - length, length)),
      );
    if (count % 12 === 0) return true;
    for (const length of SEED_LENGTHS)
      for (let at = from; at + length <= from + count; at++) if (passes(at, length)) return false;
    return true;
  };
  // Any window passes the checksum by chance (12 words: 1 in 16, 24 words: 1 in 256), so choose the set of
  // non-overlapping windows that holds the most list words as written, each window whose checksum fails counting
  // two and a half words less. So the words of a sentence that read as list words, as written ("then move all") or
  // corrected ("given" for "give"), don't pull a phrase off its own words, and a 24-word phrase stays whole rather
  // than turn into a 12-word window that passes by chance plus a failing one. Then the most list words, corrected
  // ones too; the most on lines of their own; the fewest windows across a blank line (two phrases listed one a line
  // can pass as one of 24 words); the fewest windows; the most checked words (in windows that pass and end where a
  // line or the list words end); and windows that end where the list words end: list words such as "seed" and
  // "secret" tend to lead in.
  const best: Plan[] = [];
  best[n] = {
    failing: 0,
    sure: 0,
    list: 0,
    checked: 0,
    lined: 0,
    blank: 0,
    windows: 0,
    edges: 0,
    take: 0,
    valid: false,
  };
  for (let from = n - 1; from >= 0; from--) {
    if (from % 8192 === 0) await pause();
    let plan: Plan = { ...(best[from + 1] as Plan), take: 0, valid: false };
    for (const count of SEED_LENGTHS) {
      const rest = best[from + count];
      if (!rest || inOrder(from, count)) continue;
      const valid = passes(from, count);
      const slip = slips(from, count);
      if (!valid && !possible(from, count, slip)) continue;
      const bounded = starts(from + count) || loose(from + count);
      const candidate: Plan = {
        failing: rest.failing + Number(!valid),
        sure: rest.sure + count - slip,
        list: rest.list + count - ((strange[from + count] ?? 0) - (strange[from] ?? 0)),
        checked: rest.checked + (valid && bounded ? count : 0),
        lined: rest.lined + (ownLine(from, count) ? count : 0),
        blank: rest.blank + Number((blanks[from + count] ?? 0) > (blanks[from + 1] ?? 0)),
        windows: rest.windows + 1,
        edges: rest.edges + 2 * Number(loose(from + count)) + Number(loose(from - 1)),
        take: count,
        valid,
      };
      if (better(candidate, plan) > 0) plan = candidate;
    }
    best[from] = plan;
  }
  const windows: Window[] = [];
  for (let from = 0; from < n; ) {
    const { take = 0, valid = false } = best[from] ?? {};
    if (take) windows.push([from, take, valid]);
    from += take || 1;
  }
  // A stretch of 12 to 24 list words between words that aren't, that the windows cover only in part and no valid one
  // touches, is one possible phrase together with the windows over it: a phrase with one word swapped for another
  // list word fails every window, and the window that fits best may take list words of the sentence and leave some
  // of its own out. Two list words written as one count as one word here. One pass, as the windows are in order.
  const merged: Window[] = [];
  let k = 0;
  for (let a = 0, b = 0; a < n; a = b + 1) {
    for (b = a; b < n && !loose(b); b++);
    while (k < windows.length && (windows[k]?.[0] ?? 0) + (windows[k]?.[1] ?? 0) <= a)
      merged.push(windows[k++] as Window);
    const length = b - a - ((joins[b] ?? 0) - (joins[a] ?? 0));
    if (length < 12 || length > 24 || inOrder(a, b - a)) continue;
    const over: Window[] = [];
    const last = merged.at(-1);
    if (last && last[0] + last[1] > a) over.push(last);
    for (let j = k; j < windows.length && (windows[j]?.[0] ?? n) < b; j++) over.push(windows[j] as Window);
    if (over.some(([, , valid]) => valid)) continue;
    let inside = 0;
    for (const [from, count] of over) inside += Math.min(b, from + count) - Math.max(a, from);
    if (inside === b - a) continue;
    const first = over[0];
    const end = over.at(-1);
    const from = Math.min(a, first?.[0] ?? a);
    const to = Math.max(b, end ? end[0] + end[1] : b);
    if (first && first === last) merged.pop();
    k += over.length - (first && first === last ? 1 : 0);
    merged.push([from, to - from, false]);
  }
  while (k < windows.length) merged.push(windows[k++] as Window);
  // A possible phrase that ends (starts) on a word that isn't a list word may have slid off a misspelt word at its
  // other end: take that word too when it isn't a list word either and no window has it.
  const hits: Hit[] = [];
  let taken = -1;
  for (const [i, [from, count, valid]] of merged.entries()) {
    let [f, c] = [from, count];
    if (!valid) {
      if (loose(from + count - 1) && from > 0 && loose(from - 1) && taken < from - 1)
        [f, c] = [from - 1, count + 1];
      if (loose(from) && f + c < (merged[i + 1]?.[0] ?? n) && loose(f + c)) c += 1;
    }
    taken = f + c - 1;
    hits.push(seedHit(text, run, f, c, valid));
  }
  return hits;
}

/** BIP-39 seed phrases of 12 to 24 words, across line breaks, numbering and commas, and with one word misspelt. */
export async function findSeeds(text: string): Promise<Hit[]> {
  // The search starts and ends on a task of its own, so the detectors that run before and after it on the page
  // don't add to its slices.
  await pause();
  const hits: Hit[] = [];
  let run: Token[] = [];
  const flush = async () => {
    // One at a time: spreading a few hundred thousand hits into push() overflows the call stack.
    if (run.length >= 12) for (const hit of await seedsInRun(text, run)) hits.push(hit);
    run = [];
  };
  let lastEnd = 0;
  let numbered: number | undefined;
  let seen = 0;
  let prior = '';
  let before = '';
  for (const match of text.matchAll(WORD)) {
    if (++seen % 8192 === 0) await pause();
    const word = match[0].toLowerCase();
    // The same word three times running is a name in code ("word1 word2 word3"); a phrase can hold one twice.
    const repeated = word === prior && word === before;
    before = prior;
    prior = word;
    const start = match.index;
    const end = start + word.length;
    const previous = run.at(-1);
    const gap = previous ? text.slice(previous.end, start) : '';
    // Numbering that counts on from the last number before ("25 … 26 …", line numbers with a few words a line or a
    // numbered blank line between, "Wallet 3" over "25.") is numbering however high it gets.
    const numbers = text.slice(lastEnd, start).match(/\d+/g)?.map(Number) ?? [];
    const own = numbers.at(-1);
    const counting =
      own !== undefined &&
      (own === (numbered ?? Number.NaN) + 1 || own === (numbers.at(-2) ?? Number.NaN) + 1);
    if (own !== undefined) numbered = own;
    lastEnd = end;
    // A colon or a full stop that isn't numbering ("2." or "2:") ends a phrase: "my seed: legal winner …". So do
    // code ("a = b", "{ x }") and a number no phrase is numbered with ("case 46: case 66:"), but not a time of day
    // ("[14:52] abandon").
    if (
      gap.length > MAX_GAP ||
      /[;!?={}$]|(?<!\d)[.:]/.test(gap) ||
      (!counting &&
        /\d{3}|[3-9]\d|2[5-9]/.test(gap.replace(/(?<![\d:])\d{1,2}:\d\d(?::\d\d)?(?![\d:])/g, '')))
    )
      await flush();
    // Letters run into digits ("word0", "2fa") are a name in code, not a word, unless the digits are numbering
    // glued to the word ("1abandon 2ability", "#1abandon", "1abandon2ability", "abandon1 ability2") or the %20
    // between the words of a link.
    const lead = /(?:^|[\s(#])(\d{1,2})$/.exec(text.slice(Math.max(0, start - 4), start));
    const glued =
      (lead !== null && Number(lead[1]) <= 24) ||
      counting ||
      /%[0-9a-f]{2}$/i.test(text.slice(Math.max(0, start - 3), start));
    // Digits after the word are the next word's number glued on, or this word's own number written after it,
    // counting on or starting at 1 (at the start or after a phrase's worth: "word1 other1" is no numbering).
    const after = /^(\d{1,2})(?:([.)]?[A-Za-z])|(?!\d))/.exec(text.slice(end, end + 4));
    const countsOn = after !== null && Number(after[1]) === (own ?? Number.NaN) + 1;
    const starts = after?.[1] === '1' && (own === undefined || own >= 12);
    const numberedOn = after !== null && (after[2] ? countsOn : !repeated && (countsOn || starts));
    if ((/\d/.test(text[end] ?? '') && !numberedOn) || (/\d/.test(text[start - 1] ?? '') && !glued)) {
      await flush();
      continue;
    }
    const known = listWord(word);
    // Two list words written as one ("sausageworth") count as both, each over its own letters, so the checksum
    // still decides. Not in camel case: "positionWorld" is code. No list word is longer than 8 letters.
    const cut =
      known || word.length > 16 || /[a-z][A-Z]/.test(match[0])
        ? -1
        : [...word].findIndex((_, i) => i >= 3 && INDEX.has(word.slice(0, i)) && INDEX.has(word.slice(i)));
    if (known) run.push({ word: known, start, end, unsure: known !== word });
    else if (cut > 0)
      run.push(
        { word: word.slice(0, cut), start, end: start + cut, unsure: true },
        { word: word.slice(cut), start: start + cut, end, joined: true },
      );
    // Any other word as long as a list word may be one misspelt ("sasuage"): it stays in the run.
    else if (word.length >= 3 && word.length <= 9 && !inflected(word))
      run.push({ word, start, end, unsure: true });
    else await flush();
  }
  await flush();
  await pause();
  return hits;
}
