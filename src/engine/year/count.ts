import { type Conversation, type ExportApp, least, most } from '../export/formats';
import { createTally } from '../export/keys';
import type { ReadNote } from '../export/read';

// Your year in AI, counted from the chats src/engine/export/ reads. Two halves:
// - In the Worker, createYearTally turns every chat into counts: one row per chat, one per quarter hour of
//   activity, and the keys found, numbered. No title and no text ever leaves it.
// - On the page, yearsOf makes each calendar year out of those counts in the person's own time zone, so a
//   change of year never reads the files again.

/** The apps a year is counted for, in the order the card lists them. */
export const YEAR_APPS = ['chatgpt', 'claude', 'gemini'] as const satisfies readonly ExportApp[];
export type YearApp = (typeof YEAR_APPS)[number];
const isYearApp = (app: ExportApp): app is YearApp => (YEAR_APPS as readonly string[]).includes(app);

// Every time zone in use today sits a whole number of quarter hours from UTC, so each UTC quarter hour is a
// quarter hour on the person's clock too.
export const SLOT_MS = 15 * 60_000;
const DAY_MS = 86_400_000;

// A time outside these years comes from a broken export (0, or 1e20 seconds), and Intl throws on the
// largest: it counts as no time at all.
const EARLIEST = Date.UTC(2000, 0, 1);
const LATEST = Date.UTC(2100, 0, 1);
const usable = (time: number | null | undefined): number | null =>
  typeof time === 'number' && time >= EARLIEST && time < LATEST ? time : null;

/** One app's activity in one quarter hour. */
export interface Slot {
  /** Quarter hours since 1970, UTC. */
  at: number;
  app: YearApp;
  /** Your messages, the app's messages, and the words in yours. */
  yours: number;
  replies: number;
  words: number;
}

export interface YearChat {
  app: YearApp;
  /** When it started, epoch ms; null when the export gives it no time at all. */
  start: number | null;
  messages: number;
}

/** Everything the page gets from the Worker: counts and times, never a title or a word of a chat. */
export interface YearData {
  files: string[];
  /** Each chat once, however many exports hold it. */
  chats: YearChat[];
  slots: Slot[];
  /** Each key found in each chat: the same number for the same key, and when it was written. */
  keys: { key: number; time: number | null }[];
  /** Messages without any time, so in no year. */
  undated: number;
  notes: ReadNote[];
}

const CJK_PUNCTUATION = (c: number) => c >= 0x3000 && c <= 0x303f;
const SPACE = (c: number) =>
  c <= 0x20 ||
  c === 0x85 ||
  c === 0xa0 ||
  c === 0x1680 ||
  (c >= 0x2000 && c <= 0x200a) ||
  c === 0x2028 ||
  c === 0x2029 ||
  c === 0x202f ||
  c === 0x205f ||
  CJK_PUNCTUATION(c);
// Chinese and Japanese are written without spaces: each ideograph or kana counts as a word, as word counts
// in those languages do.
const CJK = (c: number) =>
  (c >= 0x3040 && c <= 0x30ff) ||
  (c >= 0x3400 && c <= 0x4dbf) ||
  (c >= 0x4e00 && c <= 0x9fff) ||
  (c >= 0xf900 && c <= 0xfaff) ||
  (c >= 0xff66 && c <= 0xff9f);
// A run is a word once it holds a letter or a digit, in any script: punctuation, dashes, bullets, arrows and
// emoji alone are not. ASCII is told apart without the regular expression.
const ASCII_MARK = (c: number) =>
  c < 0x80 && !((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122));
const LETTER = /[\p{L}\p{N}]/u;

/**
 * Words in a text: runs between spaces that hold a letter or a digit, plus one per Chinese or Japanese
 * character. One pass over the characters, so a huge paste costs no more than its length.
 */
export function countWords(text: string): number {
  let words = 0;
  let run = false; // inside a run between spaces
  let counted = false; // that run already counted
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (SPACE(c)) {
      run = false;
      continue;
    }
    if (CJK(c)) {
      words++;
      run = false;
      continue;
    }
    if (!run) {
      run = true;
      counted = false;
    }
    if (
      !counted &&
      (c < 0x80 ? !ASCII_MARK(c) : LETTER.test(String.fromCodePoint(text.codePointAt(i) ?? c)))
    ) {
      words++;
      counted = true;
    }
  }
  return words;
}

interface Kept {
  app: YearApp;
  start: number | null;
  updated: number;
  messages: number;
  undated: number;
  /** Per quarter hour: your messages, the app's, your words. A chat spans a few. */
  slots: Map<number, [number, number, number]>;
}

/** Counts the chats of one run. The same chat dropped twice counts once; its newer copy wins. */
export function createYearTally() {
  // The export tool's key scan, so a key counts here exactly as it does there.
  const keys = createTally();
  const chats = new Map<string, Kept>();

  async function add(conversation: Conversation): Promise<void> {
    const { app } = conversation;
    if (!isYearApp(app)) return;
    await keys.add(conversation);
    // A message without a time of its own was written in its chat.
    const fallback = usable(conversation.created) ?? usable(conversation.updated);
    const slots = new Map<number, [number, number, number]>();
    const times: number[] = [];
    let undated = 0;
    for (const message of conversation.messages) {
      const time = usable(message.time) ?? fallback;
      if (time === null) {
        undated++;
        continue;
      }
      times.push(time);
      const at = Math.floor(time / SLOT_MS);
      const cell = slots.get(at) ?? [0, 0, 0];
      if (message.role === 'you') {
        cell[0]++;
        cell[2] += countWords(message.text);
      } else cell[1]++;
      slots.set(at, cell);
    }
    const kept: Kept = {
      app,
      start: usable(conversation.created) ?? least(times),
      updated: conversation.updated ?? most(times) ?? 0,
      messages: conversation.messages.length,
      undated,
      slots,
    };
    const key = `${app}:${conversation.id}`;
    const known = chats.get(key);
    if (!known || kept.updated >= known.updated) chats.set(key, kept);
  }

  function result(notes: ReadNote[], files: string[]): YearData {
    const slots = new Map<number, Slot>();
    let undated = 0;
    for (const chat of chats.values()) {
      undated += chat.undated;
      for (const [at, [yours, replies, words]] of chat.slots) {
        const id = at * YEAR_APPS.length + YEAR_APPS.indexOf(chat.app);
        const slot = slots.get(id) ?? { at, app: chat.app, yours: 0, replies: 0, words: 0 };
        slot.yours += yours;
        slot.replies += replies;
        slot.words += words;
        slots.set(id, slot);
      }
    }
    const found = keys.result([], []).flagged.flatMap((chat) =>
      chat.findings.map((finding) => ({
        key: finding.secret,
        time: usable(finding.time) ?? usable(chat.created),
      })),
    );
    return {
      files,
      chats: [...chats.values()].map(({ app, start, messages }) => ({ app, start, messages })),
      slots: [...slots.values()],
      keys: found,
      undated,
      notes,
    };
  }

  return {
    add,
    result,
    /** Distinct keys so far. */
    get found() {
      return keys.found;
    },
  };
}

// ---- on the page: the years, on the person's own clock -------------------------------------------------

/** A moment on the person's clock. weekday: 0 is Monday. day: 0 is 1 January. */
export interface Clock {
  year: number;
  month: number;
  date: number;
  weekday: number;
  hour: number;
  day: number;
}

/** Epoch ms to the wall clock of a time zone (an IANA name; UTC if the browser doesn't know it). */
export function wallClock(timeZone: string): (ms: number) => Clock {
  const options: Intl.DateTimeFormatOptions = {
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  };
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat('en-US', { ...options, timeZone });
  } catch {
    format = new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' });
  }
  // Known limit: one Intl lookup per quarter hour seen; cache per day if a huge export makes this slow.
  const offsets = new Map<number, number>();
  const offset = (at: number) => {
    let known = offsets.get(at);
    if (known === undefined) {
      const ms = at * SLOT_MS;
      const part: Record<string, number> = {};
      for (const { type, value } of format.formatToParts(ms)) part[type] = Number(value);
      const { year = 1970, month = 1, day = 1, hour = 0, minute = 0 } = part;
      known = Date.UTC(year, month - 1, day, hour % 24, minute) - ms;
      offsets.set(at, known);
    }
    return known;
  };
  return (ms) => {
    const local = new Date(ms + offset(Math.floor(ms / SLOT_MS)));
    const year = local.getUTCFullYear();
    return {
      year,
      month: local.getUTCMonth(),
      date: local.getUTCDate(),
      weekday: (local.getUTCDay() + 6) % 7,
      hour: local.getUTCHours(),
      day: Math.floor((local.getTime() - Date.UTC(year, 0, 1)) / DAY_MS),
    };
  };
}

export interface AppYear {
  app: YearApp;
  chats: number;
  /** Yours and the app's. */
  messages: number;
  yours: number;
  words: number;
}

/** One calendar year. Busiest and streak count your own messages; a chat counts in the year it started. */
export interface YearStats {
  year: number;
  chats: number;
  messages: number;
  yours: number;
  words: number;
  /** The apps used that year, in YEAR_APPS order. */
  apps: AppYear[];
  /** Your messages per day, 1 January first. */
  days: number[];
  /** Your messages per month, per weekday (Monday first) and per hour. */
  months: number[];
  weekdays: number[];
  hours: number[];
  busiest: { month: number | null; weekday: number | null; hour: number | null };
  /** The longest run of days with a message of yours: its length and first and last day. */
  streak: { days: number; first: number; last: number } | null;
  /** The most messages in one chat. */
  longestChat: number;
  /** Distinct keys written that year. */
  keys: number;
}

export interface YearsView {
  /** Oldest first. */
  years: YearStats[];
  /** The first chat in the files, any year. */
  first: Clock | null;
}

const isLeap = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

/** The index of the largest count; the earliest wins a tie. null when every count is 0. */
export function busiest(counts: readonly number[]): number | null {
  let best: number | null = null;
  for (const [index, count] of counts.entries())
    if (count > 0 && (best === null || count > (counts[best] ?? 0))) best = index;
  return best;
}

function longestRun(days: readonly number[]): YearStats['streak'] {
  let best: YearStats['streak'] = null;
  let first = -1;
  for (let day = 0; day <= days.length; day++) {
    if ((days[day] ?? 0) > 0) {
      if (first < 0) first = day;
      continue;
    }
    if (first >= 0 && (!best || day - first > best.days)) best = { days: day - first, first, last: day - 1 };
    first = -1;
  }
  return best;
}

/** Every year in the data, on the clock of timeZone. */
export function yearsOf(data: YearData, timeZone: string): YearsView {
  const clock = wallClock(timeZone);
  const years = new Map<number, { stats: YearStats; apps: Map<YearApp, AppYear>; keys: Set<number> }>();
  const yearOf = (year: number) => {
    let known = years.get(year);
    if (!known) {
      const zeros = (n: number) => Array.from({ length: n }, () => 0);
      known = {
        stats: {
          year,
          chats: 0,
          messages: 0,
          yours: 0,
          words: 0,
          apps: [],
          days: zeros(isLeap(year) ? 366 : 365),
          months: zeros(12),
          weekdays: zeros(7),
          hours: zeros(24),
          busiest: { month: null, weekday: null, hour: null },
          streak: null,
          longestChat: 0,
          keys: 0,
        },
        apps: new Map(),
        keys: new Set(),
      };
      years.set(year, known);
    }
    return known;
  };
  const appOf = (year: ReturnType<typeof yearOf>, app: YearApp) => {
    const known = year.apps.get(app) ?? { app, chats: 0, messages: 0, yours: 0, words: 0 };
    year.apps.set(app, known);
    return known;
  };

  for (const slot of data.slots) {
    const when = clock(slot.at * SLOT_MS);
    const year = yearOf(when.year);
    const { stats } = year;
    const app = appOf(year, slot.app);
    app.messages += slot.yours + slot.replies;
    app.yours += slot.yours;
    app.words += slot.words;
    stats.messages += slot.yours + slot.replies;
    stats.yours += slot.yours;
    stats.words += slot.words;
    stats.days[when.day] = (stats.days[when.day] ?? 0) + slot.yours;
    stats.months[when.month] = (stats.months[when.month] ?? 0) + slot.yours;
    stats.weekdays[when.weekday] = (stats.weekdays[when.weekday] ?? 0) + slot.yours;
    stats.hours[when.hour] = (stats.hours[when.hour] ?? 0) + slot.yours;
  }
  let first: number | null = null;
  for (const chat of data.chats) {
    // An empty chat (no message with any text) is no chat: it adds no year and moves no first date.
    if (chat.start === null || chat.messages === 0) continue;
    if (first === null || chat.start < first) first = chat.start;
    const year = yearOf(clock(chat.start).year);
    appOf(year, chat.app).chats++;
    year.stats.chats++;
    year.stats.longestChat = Math.max(year.stats.longestChat, chat.messages);
  }
  for (const key of data.keys) if (key.time !== null) yearOf(clock(key.time).year).keys.add(key.key);

  const list = [...years.values()].map(({ stats, apps, keys }) => ({
    ...stats,
    apps: YEAR_APPS.flatMap((app) => apps.get(app) ?? []),
    busiest: { month: busiest(stats.months), weekday: busiest(stats.weekdays), hour: busiest(stats.hours) },
    streak: longestRun(stats.days),
    keys: keys.size,
  }));
  return { years: list.sort((a, b) => a.year - b.year), first: first === null ? null : clock(first) };
}

/** The year to open on: the latest, unless it has only just begun and the year before it is there. */
export function defaultYear(years: readonly YearStats[]): YearStats | undefined {
  const latest = years.at(-1);
  const before = years.at(-2);
  // Known limit: "just begun" means nothing of yours after 31 January; a person can still pick any year.
  if (latest && before?.year === latest.year - 1 && latest.days.findLastIndex((n) => n > 0) < 31)
    return before;
  return latest;
}
