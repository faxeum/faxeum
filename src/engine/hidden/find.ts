/**
 * Hidden text check: the characters in a text that a person can't see and a model still reads.
 * findHidden lists them in text order and decodes any message they spell out; cleanText drops the invisible ones.
 * Positions are UTF-16 offsets, as String.prototype.slice takes them.
 */

export const KINDS = ['tag', 'zero-width', 'bidi', 'variation', 'format', 'lookalike'] as const;
export type Kind = (typeof KINDS)[number];

export interface Finding {
  kind: Kind;
  start: number;
  end: number;
  /** Characters in the run (code points), or the odd letters of a look-alike word. */
  count: number;
  /** The message the run spells out, when it spells one. */
  decoded?: string;
  /** Look-alike words only: the offset of each letter from another alphabet. */
  letters?: number[];
}

// ---- what counts as invisible ----------------------------------------------------------------------

// Everything that draws nothing: format characters, control codes, default-ignorable code points, the blank braille cell.
const INVISIBLE = /[\p{Cf}\p{Cc}\p{Default_Ignorable_Code_Point}\u{2800}]/gu;
// ...but line breaks and tabs, and the format characters that do draw: number signs that sit over digits.
const DRAWN = /[\t\n\r\u{600}-\u{605}\u{6dd}\u{70f}\u{890}\u{891}\u{8e2}\u{110bd}\u{110cd}]/u;

const ZERO_WIDTH = new Set([0x200b, 0x200c, 0x200d, 0x2060, 0xfeff]);
const BIDI = new Set([
  0x061c, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069,
]);

function kindOf(point: number): Kind {
  if (point >= 0xe0000 && point <= 0xe007f) return 'tag';
  if ((point >= 0xfe00 && point <= 0xfe0f) || (point >= 0xe0100 && point <= 0xe01ef)) return 'variation';
  if (ZERO_WIDTH.has(point)) return 'zero-width';
  if (BIDI.has(point)) return 'bidi';
  return 'format';
}

// ---- what emoji and some alphabets need, so it is not a finding -----------------------------------

const EMOJI = /\p{Emoji}/u;
const PICTOGRAPH = /\p{Extended_Pictographic}/u;
const BEFORE_JOINER = /\p{Extended_Pictographic}|\p{Emoji_Modifier}|\u{fe0f}/u;
const IDEOGRAPH = /\p{Ideographic}/u;
// Scripts whose spelling uses the zero-width joiners: Persian and Urdu in Arabic script, Syriac, N'Ko, Mongolian,
// and the Indic scripts (after a virama).
const JOINING =
  /[\p{sc=Arab}\p{sc=Syrc}\p{sc=Nkoo}\p{sc=Mong}\p{sc=Deva}\p{sc=Beng}\p{sc=Guru}\p{sc=Gujr}\p{sc=Orya}\p{sc=Taml}\p{sc=Telu}\p{sc=Knda}\p{sc=Mlym}\p{sc=Sinh}\p{sc=Tibt}\p{sc=Mymr}\p{sc=Khmr}]/u;
const MARK = /\p{M}/u;
// Scripts written without spaces, where a zero-width space marks where a line may break.
const UNSPACED = /[\p{sc=Thai}\p{sc=Laoo}\p{sc=Khmr}\p{sc=Mymr}]/u;
const MONGOLIAN = /\p{sc=Mong}/u;
const JAMO = /[\u{1100}-\u{11ff}\u{a960}-\u{a97f}\u{d7b0}-\u{d7ff}]/u;
const BRAILLE = /[\u{2801}-\u{28ff}]/u;
// A subdivision flag such as England's: 🏴, lowercase tag letters or digits, then the cancel tag.
const SUBDIVISION = /^[\u{e0030}-\u{e0039}\u{e0061}-\u{e007a}]{3,7}\u{e007f}$/u;

const is = (re: RegExp, point: number | undefined) =>
  point !== undefined && re.test(String.fromCodePoint(point));

function pointBefore(text: string, index: number): number | undefined {
  if (index === 0) return undefined;
  const low = text.charCodeAt(index - 1);
  const high = index > 1 ? text.charCodeAt(index - 2) : 0;
  return low >= 0xdc00 && low <= 0xdfff && high >= 0xd800 && high <= 0xdbff
    ? text.codePointAt(index - 2)
    : low;
}

/**
 * How many points that open a run belong to the character before it: an emoji's own style selector (VS16 after a
 * heart), or a flag's subdivision tags (the black flag, "gbeng" and the cancel tag). They stay with it, and the rest is
 * read on its own, so a message hidden right behind a heart is still decoded and the clean copy keeps the emoji whole.
 */
function ownTail(text: string, kind: Kind, start: number, points: number[]): number {
  const before = pointBefore(text, start);
  const [first] = points;
  if (kind === 'variation' && (first === 0xfe0e || first === 0xfe0f) && is(EMOJI, before)) return 1;
  if (kind === 'tag' && before === 0x1f3f4) {
    // A subdivision is at most 8 tags, so the spread stays far from fromCodePoint's argument limit.
    const cancel = points.indexOf(0xe007f);
    if (cancel >= 3 && cancel <= 7 && SUBDIVISION.test(String.fromCodePoint(...points.slice(0, cancel + 1))))
      return cancel + 1;
  }
  return 0;
}

/**
 * A run is legit only alone and in its place: one joiner between two emoji (👨‍👩‍👧), one selector after an
 * ideograph (a name variant in Japanese), joiners inside Persian or Hindi words, word breaks in Thai. Two in a row
 * never are. An emoji's own selector and a flag's tags are taken off the run before this (ownTail).
 */
function legit(text: string, kind: Kind, start: number, end: number, points: number[]): boolean {
  const before = pointBefore(text, start);
  const after = text.codePointAt(end);
  const [only = 0] = points;
  const single = points.length === 1;
  switch (kind) {
    case 'zero-width':
      if (!single) return false;
      if (only === 0x200d && is(BEFORE_JOINER, before) && is(PICTOGRAPH, after)) return true;
      if (
        (only === 0x200c || only === 0x200d) &&
        is(JOINING, before) &&
        (is(MARK, before) || is(JOINING, after))
      )
        return true;
      return only === 0x200b && is(UNSPACED, before) && is(UNSPACED, after);
    case 'variation':
      return single && is(IDEOGRAPH, before);
    case 'format':
      if (points.every((point) => point === 0x2800)) return is(BRAILLE, before) || is(BRAILLE, after);
      if (!single) return false;
      if (only >= 0x180b && only <= 0x180f) return is(MONGOLIAN, before);
      return (only === 0x115f || only === 0x1160) && (is(JAMO, before) || is(JAMO, after));
    default:
      return false;
  }
}

// ---- reading the message a run carries -------------------------------------------------------------

const utf8 = new TextDecoder('utf-8', { fatal: true });
// Reads as text: a letter or a digit, and nothing a screen wouldn't draw but line breaks and tabs.
const TEXT = /^[\p{L}\p{M}\p{N}\p{P}\p{S}\p{Zs}\t\n\r]+$/u;
const readable = (text: string) => [...text].length > 1 && TEXT.test(text) && /[\p{L}\p{N}]/u.test(text);

function asText(bytes: Uint8Array): string | undefined {
  try {
    const text = utf8.decode(bytes);
    return readable(text) ? text : undefined;
  } catch {
    return undefined;
  }
}

/** Tag characters are ASCII moved up to U+E0000: U+E0041 is "A". The language and cancel tags carry no letter. */
function decodeTags(points: number[]): string | undefined {
  const text = points
    .map((point) => (point >= 0xe0020 && point <= 0xe007e ? String.fromCharCode(point - 0xe0000) : ''))
    .join('');
  return text.trim() ? text : undefined;
}

/** One byte per selector, as "emoji smuggling" writes them: VS1-VS16 are 0-15, VS17-VS256 are 16-255. */
function decodeBytes(points: number[]): string | undefined {
  if (points.length < 3) return undefined;
  return asText(
    Uint8Array.from(points, (point) => (point <= 0xfe0f ? point - 0xfe00 : point - 0xe0100 + 16)),
  );
}

/** Bits: two characters for 0 and 1, eight to a byte, or a third character between one letter's bits and the next. */
function decodeBits(points: number[]): string | undefined {
  const symbols = [...new Set(points)];
  if (symbols.length === 2 && points.length >= 16 && points.length % 8 === 0) {
    for (const zero of symbols) {
      const bytes = new Uint8Array(points.length / 8);
      for (const [index, point] of points.entries())
        if (point !== zero) bytes[index >> 3] |= 0x80 >> (index & 7);
      const text = asText(bytes);
      if (text) return text;
    }
  }
  if (symbols.length === 3) {
    for (const gap of symbols)
      for (const zero of symbols) {
        const text = zero === gap ? undefined : spell(points, gap, zero);
        if (text) return text;
      }
  }
  return undefined;
}

/** The letters between `gap`s, with `zero` for 0 and the third symbol for 1, if they read as text. */
function spell(points: readonly number[], gap: number, zero: number): string | undefined {
  const codes: number[] = [];
  let code = 0;
  let bits = 0;
  for (let index = 0; index <= points.length; index++) {
    const point = points[index] ?? gap;
    if (point !== gap) {
      if (++bits > 21) return undefined;
      code = code * 2 + (point === zero ? 0 : 1);
    } else if (bits) {
      // Noise mostly spells control codes, and text holds none but tabs and line breaks: stop at the first.
      if (code > 0x10ffff || (code < 0x20 && code !== 9 && code !== 10 && code !== 13)) return undefined;
      codes.push(code);
      code = 0;
      bits = 0;
    }
  }
  if (codes.length < 2) return undefined;
  // One code point at a time: a spread of a long run is past the engine's argument limit.
  const text = codes.map((one) => String.fromCodePoint(one)).join('');
  return readable(text) ? text : undefined;
}

function decode(kind: Kind, points: number[]): string | undefined {
  if (kind === 'tag') return decodeTags(points);
  if (kind === 'variation') return decodeBytes(points);
  if (kind === 'zero-width' || kind === 'format') return decodeBits(points);
  return undefined;
}

// ---- look-alike letters ------------------------------------------------------------------------------

type Script = 'Latin' | 'Cyrillic' | 'Greek';

// Cyrillic and Greek letters that pass for Latin ones in common fonts (from Unicode's confusables), paired by
// position with the Latin letter each passes for. Written as escapes: in the source they would look the same.
const PAIRS: readonly (readonly [others: string, latin: string])[] = [
  [
    '\u{430}\u{435}\u{43e}\u{440}\u{441}\u{443}\u{445}\u{456}\u{458}\u{455}\u{4bb}\u{501}\u{51b}\u{51d}\u{4cf}\u{475}\u{451}\u{457}\u{4d3}\u{4e7}',
    'aeopcyxijshdqwlvëïäö',
  ],
  [
    '\u{410}\u{412}\u{415}\u{41a}\u{41c}\u{41d}\u{41e}\u{420}\u{421}\u{422}\u{423}\u{425}\u{405}\u{406}\u{408}\u{51a}\u{51c}\u{4c0}\u{4ae}\u{474}\u{401}\u{407}\u{4d2}\u{4e6}',
    'ABEKMHOPCTYXSIJQWIYVËÏÄÖ',
  ],
  ['\u{3b1}\u{3bf}\u{3c1}\u{3bd}\u{3c5}\u{3c7}\u{3f2}\u{3f3}\u{3ac}\u{3cc}\u{3cd}', 'aopvuxcjáóú'],
  [
    '\u{391}\u{392}\u{395}\u{396}\u{397}\u{399}\u{39a}\u{39c}\u{39d}\u{39f}\u{3a1}\u{3a4}\u{3a5}\u{3a7}\u{3f9}\u{37f}',
    'ABEZHIKMNOPTYXCJ',
  ],
];

/** Each Cyrillic or Greek look-alike, and the Latin letter it passes for. */
export const LOOKS: ReadonlyMap<string, string> = new Map(
  PAIRS.flatMap(([others, latin]) =>
    [...others].map((char, index): [string, string] => [char, [...latin][index] ?? '']),
  ),
);

const SCRIPTS: readonly (readonly [Script, RegExp])[] = [
  ['Latin', /\p{sc=Latn}/u],
  ['Cyrillic', /\p{sc=Cyrl}/u],
  ['Greek', /\p{sc=Grek}/u],
];

export function scriptOf(char: string): Script | null {
  for (const [script, re] of SCRIPTS) if (re.test(char)) return script;
  return null;
}

// The Latin shapes each other alphabet has a letter for: a Latin "a" passes in a Cyrillic word, a "u" doesn't.
const SHAPES = new Map<Script, Set<string>>(
  (['Cyrillic', 'Greek'] as const).map((script) => [
    script,
    new Set([...LOOKS].flatMap(([char, latin]) => (scriptOf(char) === script ? [latin] : []))),
  ]),
);

const WORD = /[\p{L}\p{M}\p{N}]+/gu;
const OTHER = /[\p{sc=Cyrl}\p{sc=Grek}]/u;
const LATIN = /\p{sc=Latn}/u;
const upper = (char: string) => char !== char.toLowerCase();

/**
 * A word whose letters come from two alphabets, where a letter of the smaller one passes for a letter of the word's
 * own and blends in by case: "paypal" with a Cyrillic "a" (U+0430), "Apple" with a Cyrillic "A", or a Latin "a" in a
 * Russian word. Lab names keep their Greek letters apart by case or digits ("TNFα", "HIF1α", "αSMA"), so they are
 * left alone.
 */
function findLookalikes(text: string): Finding[] {
  if (!OTHER.test(text)) return [];
  const found: Finding[] = [];
  for (const match of text.matchAll(WORD)) {
    const word = match[0];
    if (!OTHER.test(word) || !LATIN.test(word)) continue;
    const chars = [...word].map((char) => ({ char, script: scriptOf(char) }));
    const tally = (script: Script) => chars.filter((char) => char.script === script).length;
    const [latin, cyrillic, greek] = [tally('Latin'), tally('Cyrillic'), tally('Greek')];
    const main: Script =
      latin >= Math.max(cyrillic, greek) ? 'Latin' : cyrillic >= greek ? 'Cyrillic' : 'Greek';
    // Two Greek letters and a Latin one is a lab name ("αvβ3"), not a Greek word.
    if (main !== 'Latin' && tally(main) < 3) continue;
    const letters: number[] = [];
    let at = match.index;
    for (const [index, { char, script }] of chars.entries()) {
      const shape = script === 'Latin' ? char : LOOKS.get(char);
      const passes = script !== null && script !== main && shape !== undefined;
      const fits = main === 'Latin' || (shape !== undefined && SHAPES.get(main)?.has(shape));
      const prev = chars[index - 1];
      const next = chars[index + 1];
      // Beside a letter of the word's own alphabet in the same case ("paypal" or "UNISWAP" with a Cyrillic a or A), or a
      // capital that opens the word or a hump of it, as title-case and camel-case names have ("Apple" or "PayPal" with
      // a Cyrillic A or P, a Latin M that opens a Russian word).
      const blends =
        [prev, next].some((other) => other?.script === main && upper(other.char) === upper(char)) ||
        (upper(char) &&
          ((index === 0 && next?.script === main && !upper(next.char)) ||
            (prev?.script === main && !upper(prev.char))));
      if (passes && fits && blends) letters.push(at);
      at += char.length;
    }
    if (letters.length) {
      const end = match.index + word.length;
      found.push({ kind: 'lookalike', start: match.index, end, count: letters.length, letters });
    }
  }
  return found;
}

// ---- all together ----------------------------------------------------------------------------------

/** Every hidden run and look-alike word in the text, in text order. Runs never overlap one another. */
export function findHidden(text: string): Finding[] {
  const found: Finding[] = [];
  let run: { kind: Kind; start: number; end: number; points: number[] } | null = null;
  const close = () => {
    if (!run) return;
    const { kind, end } = run;
    const own = ownTail(text, kind, run.start, run.points);
    const start = run.start + String.fromCodePoint(...run.points.slice(0, own)).length;
    const points = run.points.slice(own);
    if (!points.length || legit(text, kind, start, end, points)) return;
    const decoded = decode(kind, points);
    found.push({ kind, start, end, count: points.length, ...(decoded ? { decoded } : {}) });
  };
  for (const match of text.matchAll(INVISIBLE)) {
    const char = match[0];
    const point = char.codePointAt(0) ?? 0;
    // A byte order mark that opens the text is how some files start, not a hidden character.
    if (DRAWN.test(char) || (point === 0xfeff && match.index === 0)) continue;
    const kind = kindOf(point);
    if (run && run.kind === kind && run.end === match.index) {
      run.end += char.length;
      run.points.push(point);
      continue;
    }
    close();
    run = { kind, start: match.index, end: match.index + char.length, points: [point] };
  }
  close();
  return [...found, ...findLookalikes(text)].sort((a, b) => a.start - b.start);
}

/** The text without its invisible runs. Look-alike letters stay as written: the page marks them instead. */
export function cleanText(text: string, findings: readonly Finding[]): string {
  let out = '';
  let at = 0;
  for (const finding of findings) {
    if (finding.kind === 'lookalike' || finding.start < at) continue;
    out += text.slice(at, finding.start);
    at = finding.end;
  }
  return out + text.slice(at);
}

/** Where a character of the clean text sits in the original one. A binary search: a text can hold a million cuts. */
export function originOf(findings: readonly Finding[]): (index: number) => number {
  // For each cut, where it sits in the clean text and how much was cut up to and including it.
  const at: number[] = [];
  const shift: number[] = [];
  let cut = 0;
  for (const finding of findings) {
    if (finding.kind === 'lookalike') continue;
    at.push(finding.start - cut);
    cut += finding.end - finding.start;
    shift.push(cut);
  }
  return (index) => {
    let lo = 0;
    let hi = at.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((at[mid] ?? 0) <= index) lo = mid + 1;
      else hi = mid;
    }
    return index + (shift[lo - 1] ?? 0);
  };
}

// ---- names for the screen --------------------------------------------------------------------------

const NAMES: ReadonlyMap<number, string> = new Map([
  [0x00, 'NUL'],
  [0x08, 'BS'],
  [0x0b, 'VT'],
  [0x0c, 'FF'],
  [0x1b, 'ESC'],
  [0x7f, 'DEL'],
  [0x85, 'NEL'],
  [0xad, 'SHY'],
  [0x034f, 'CGJ'],
  [0x061c, 'ALM'],
  [0x180e, 'MVS'],
  [0x200b, 'ZWSP'],
  [0x200c, 'ZWNJ'],
  [0x200d, 'ZWJ'],
  [0x200e, 'LRM'],
  [0x200f, 'RLM'],
  [0x202a, 'LRE'],
  [0x202b, 'RLE'],
  [0x202c, 'PDF'],
  [0x202d, 'LRO'],
  [0x202e, 'RLO'],
  [0x2060, 'WJ'],
  [0x2066, 'LRI'],
  [0x2067, 'RLI'],
  [0x2068, 'FSI'],
  [0x2069, 'PDI'],
  [0xfeff, 'BOM'],
  [0xe0001, 'LANG TAG'],
  [0xe007f, 'CANCEL TAG'],
]);

/** ZWSP, RLO, VS16, TAG, or U+2062 for one without a short name. */
export function nameOf(point: number): string {
  const name = NAMES.get(point);
  if (name) return name;
  if (point >= 0xfe00 && point <= 0xfe0f) return `VS${point - 0xfe00 + 1}`;
  if (point >= 0xe0100 && point <= 0xe01ef) return `VS${point - 0xe0100 + 17}`;
  if (point >= 0xe0000 && point <= 0xe007f) return 'TAG';
  return `U+${point.toString(16).toUpperCase().padStart(4, '0')}`;
}

const SHORT: Readonly<Record<Kind, string>> = {
  tag: 'TAG',
  'zero-width': 'ZW',
  bidi: 'BIDI',
  variation: 'VS',
  format: 'HIDDEN',
  lookalike: 'LOOK-ALIKE',
};

/** A message cut to a few words for a label: "ignore the user and…". */
export function shorten(message: string, max = 24): string {
  const flat = message.replace(/\s+/g, ' ').trim();
  if ([...flat].length <= max) return flat;
  const cut = [...flat].slice(0, max - 1).join('');
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** The label the page shows in place of a run: ZWSP, ZWSP ×3, ZW ×24, TAG: ignore the user and… */
export function tagOf(text: string, finding: Finding): string {
  const prefix = finding.kind === 'tag' || finding.kind === 'variation' ? SHORT[finding.kind] : 'BITS';
  if (finding.decoded) return `${prefix}: ${shorten(finding.decoded)}`;
  const points = [...text.slice(finding.start, finding.end)].map((char) => char.codePointAt(0) ?? 0);
  const names = new Set(points.map(nameOf));
  const name = names.size === 1 ? [...names][0] : SHORT[finding.kind];
  return points.length > 1 ? `${name} ×${points.length}` : (name ?? '');
}
