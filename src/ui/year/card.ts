import { APP_NAMES } from '../../engine/export/formats';
import { type Clock, YEAR_APPS, type YearStats } from '../../engine/year/count';
import { MARK } from '../mark';

// The card: one canvas, drawn in the site's own fonts and colours, holding counts only. Every string on it is
// built here from numbers, app names and month and day names; nothing from a chat ever reaches this file.

export type CardSize = 'wide' | 'tall';
export const CARD: Record<CardSize, { width: number; height: number }> = {
  wide: { width: 1200, height: 675 },
  tall: { width: 1080, height: 1350 },
};

const MONTHS = 'January February March April May June July August September October November December'.split(
  ' ',
);
const SHORT = MONTHS.map((month) => month.slice(0, 3));
const WEEKDAYS = 'Monday Tuesday Wednesday Thursday Friday Saturday Sunday'.split(' ');

export const count = (n: number) => n.toLocaleString('en-US');
export const monthName = (month: number) => MONTHS[month] ?? '';
/** "3 Dec 2022", the site's way of writing a date. */
export const dateOf = (clock: Pick<Clock, 'year' | 'month' | 'date'>) =>
  `${clock.date} ${SHORT[clock.month]} ${clock.year}`;
/** A day of the year, 0 being 1 January, as "3 Mar". */
export function dayOfYear(year: number, day: number): string {
  const date = new Date(Date.UTC(year, 0, 1 + day));
  return `${date.getUTCDate()} ${SHORT[date.getUTCMonth()]}`;
}

export interface Fact {
  id: 'prompts' | 'words' | 'month' | 'weekday' | 'hour' | 'streak' | 'chat' | 'keys' | 'since';
  label: string;
  /** The number or name, and a word after it. */
  value: string;
  unit?: string;
  /** Worth the accent: keys were found. */
  accent?: boolean;
}

/** The facts each card lists, in order: the tall card has room for three more. */
export const GRID: Record<CardSize, Fact['id'][]> = {
  wide: ['prompts', 'words', 'month', 'hour', 'streak', 'keys'],
  tall: ['prompts', 'words', 'keys', 'month', 'weekday', 'hour', 'streak', 'chat', 'since'],
};

/** What the card and the page both say about a year. first: the first chat in the files, any year. */
export function factsOf(stats: YearStats, first: Clock | null): Record<Fact['id'], Fact> {
  const { busiest, streak } = stats;
  const none = '—';
  return {
    prompts: { id: 'prompts', label: 'Prompts', value: count(stats.yours) },
    words: { id: 'words', label: 'Words written', value: count(stats.words) },
    month: {
      id: 'month',
      label: 'Busiest month',
      value: busiest.month === null ? none : monthName(busiest.month),
    },
    weekday: {
      id: 'weekday',
      label: 'Busiest day',
      value: busiest.weekday === null ? none : (WEEKDAYS[busiest.weekday] ?? none),
    },
    hour: {
      id: 'hour',
      label: 'Busiest hour',
      value: busiest.hour === null ? none : `${String(busiest.hour).padStart(2, '0')}:00`,
    },
    streak: {
      id: 'streak',
      label: 'Longest streak',
      value: count(streak?.days ?? 0),
      unit: streak?.days === 1 ? 'day' : 'days',
    },
    chat: {
      id: 'chat',
      label: 'Longest chat',
      value: count(stats.longestChat),
      unit: stats.longestChat === 1 ? 'message' : 'messages',
    },
    keys: { id: 'keys', label: 'Keys found', value: count(stats.keys), accent: stats.keys > 0 },
    since: { id: 'since', label: 'With AI since', value: first ? dateOf(first) : none },
  };
}

// ---- drawing --------------------------------------------------------------------------------------------

interface Look {
  k: string;
  k2: string;
  c: string;
  p: string;
  p2: string;
  t: string;
  line: string;
  disp: string;
  ui: string;
  mono: string;
}

/** base.css's tokens, so the card and the site never drift apart. */
function look(): Look {
  const css = getComputedStyle(document.documentElement);
  const token = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return {
    k: token('--k', '#0d0d0b'),
    k2: token('--k2', '#1b1b18'),
    c: token('--c', '#ffe600'),
    p: token('--p', '#f2f3f0'),
    p2: token('--p2', 'rgba(242, 243, 240, 0.78)'),
    t: token('--t', '#8e908a'),
    line: token('--line', 'rgba(242, 243, 240, 0.14)'),
    disp: token('--disp', 'sans-serif'),
    ui: token('--ui', 'sans-serif'),
    mono: token('--mono', 'monospace'),
  };
}

type Ctx = CanvasRenderingContext2D;
type Align = 'left' | 'right';

/** Mono capitals with the site's letter spacing (where the browser can space canvas text). */
function label(
  ctx: Ctx,
  l: Look,
  text: string,
  x: number,
  y: number,
  size: number,
  colour = l.t,
  align: Align = 'left',
) {
  ctx.font = `500 ${size}px ${l.mono}`;
  ctx.fillStyle = colour;
  ctx.textAlign = align;
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${(size * 0.08).toFixed(1)}px`;
  ctx.fillText(text.toUpperCase(), x, y);
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
}

/** The largest size up to max at which text fits in width. */
function sizeToFit(
  ctx: Ctx,
  font: (size: number) => string,
  text: string,
  width: number,
  max: number,
): number {
  let size = max;
  ctx.font = font(size);
  while (size > 12 && ctx.measureText(text).width > width) {
    size -= 2;
    ctx.font = font(size);
  }
  return size;
}

/** A value set in the display face, a smaller word after it, shrunk together to fit. */
function value(ctx: Ctx, l: Look, fact: Fact, x: number, y: number, max: number, width: number) {
  const unit = fact.unit ? ` ${fact.unit}` : '';
  const disp = (size: number) => `700 ${size}px ${l.disp}`;
  const small = (size: number) => `600 ${Math.round(size * 0.46)}px ${l.ui}`;
  let size = max;
  const measure = () => {
    ctx.font = disp(size);
    const main = ctx.measureText(fact.value).width;
    ctx.font = small(size);
    return main + ctx.measureText(unit).width;
  };
  while (size > 12 && measure() > width) size -= 2;
  ctx.textAlign = 'left';
  ctx.font = disp(size);
  ctx.fillStyle = fact.accent ? l.c : l.p;
  ctx.fillText(fact.value, x, y);
  const after = x + ctx.measureText(fact.value).width;
  if (!unit) return;
  ctx.font = small(size);
  ctx.fillStyle = l.p2;
  ctx.fillText(unit, after, y);
}

/** The FAX mark and the name, ending at x, the mark's foot on the baseline. */
function brand(ctx: Ctx, l: Look, x: number, y: number, size: number) {
  ctx.font = `700 ${size}px ${l.disp}`;
  ctx.textAlign = 'right';
  ctx.fillStyle = l.p;
  ctx.fillText('Faxeum', x, y);
  const name = ctx.measureText('Faxeum').width;
  // The mark's box is 1632 x 1000; its cap height matches the name's.
  const height = size * 0.7;
  const scale = height / 1000;
  ctx.save();
  ctx.translate(x - name - size * 0.42 - 1632 * scale, y - height);
  ctx.scale(scale, scale);
  ctx.translate(0, -316);
  ctx.fillStyle = l.c;
  ctx.fill(new Path2D(MARK), 'evenodd');
  ctx.restore();
}

/** The kicker: a canary dot, then the year's name in canary capitals. */
function kicker(ctx: Ctx, l: Look, text: string, x: number, y: number, size: number) {
  const radius = size * 0.32;
  ctx.fillStyle = l.c;
  ctx.beginPath();
  ctx.arc(x + radius, y - size * 0.36, radius, 0, Math.PI * 2);
  ctx.fill();
  label(ctx, l, text, x + radius * 2 + size * 0.6, y, size, l.c);
}

/** Chats in large type, the words under it. */
function hero(
  ctx: Ctx,
  l: Look,
  stats: YearStats,
  x: number,
  y: number,
  max: number,
  width: number,
  under: number,
) {
  const chats = count(stats.chats);
  const size = sizeToFit(ctx, (s) => `700 ${s}px ${l.disp}`, chats, width, max);
  ctx.textAlign = 'left';
  ctx.fillStyle = l.p;
  ctx.fillText(chats, x - size * 0.04, y);
  // The comma in 1,000 hangs below the line: the words go under its tail, never through it.
  const tail = ctx.measureText(chats).actualBoundingBoxDescent;
  const words = stats.chats === 1 ? 'chat with AI' : 'chats with AI';
  ctx.font = `700 ${Math.round(max * 0.24)}px ${l.disp}`;
  const top = ctx.measureText(words).actualBoundingBoxAscent;
  ctx.fillStyle = l.p2;
  ctx.fillText(words, x, Math.max(y + under, y + tail + max * 0.06 + top));
}

/** One bar per app, as long as its share of the year's chats. */
function bars(
  ctx: Ctx,
  l: Look,
  stats: YearStats,
  x: number,
  y: number,
  o: { pitch: number; size: number; name: number; length: number; thick: number },
) {
  const most = Math.max(1, ...stats.apps.map((app) => app.chats));
  stats.apps.forEach((app, i) => {
    const base = y + i * o.pitch;
    ctx.textAlign = 'left';
    ctx.font = `600 ${o.size}px ${l.ui}`;
    ctx.fillStyle = l.p2;
    ctx.fillText(APP_NAMES[app.app], x, base);
    const length = Math.max(o.thick, (o.length * app.chats) / most);
    ctx.fillStyle = l.c;
    ctx.beginPath();
    ctx.roundRect(x + o.name, base - o.size * 0.36 - o.thick / 2, length, o.thick, o.thick / 4);
    ctx.fill();
    ctx.font = `700 ${Math.round(o.size * 1.1)}px ${l.disp}`;
    ctx.fillStyle = l.p;
    ctx.fillText(count(app.chats), x + o.name + length + o.size * 0.6, base);
  });
}

/** A square for every day of the year, Monday at the top, brighter for the days with more of your prompts. */
function days(
  ctx: Ctx,
  l: Look,
  stats: YearStats,
  x: number,
  y: number,
  width: number,
  gap: number,
  labels: number,
) {
  const lead = (new Date(Date.UTC(stats.year, 0, 1)).getUTCDay() + 6) % 7;
  // as wide as the card's text: 53 weeks, or 54 when a leap year starts on a Sunday
  const pitch = (width + gap) / Math.ceil((lead + stats.days.length) / 7);
  const cell = pitch - gap;
  const active = stats.days.filter((n) => n > 0).sort((a, b) => a - b);
  const quartile = (q: number) => active[Math.min(active.length - 1, Math.floor(active.length * q))] ?? 0;
  const steps = [quartile(0.25), quartile(0.5), quartile(0.75)];
  const shades = ['0.3', '0.52', '0.76', '1'];
  for (const [day, n] of stats.days.entries()) {
    const slot = day + lead;
    ctx.fillStyle = n === 0 ? l.k2 : `rgba(255, 230, 0, ${shades[steps.filter((step) => n > step).length]})`;
    ctx.beginPath();
    ctx.roundRect(x + Math.floor(slot / 7) * pitch, y + (slot % 7) * pitch, cell, cell, cell * 0.18);
    ctx.fill();
  }
  // each month's initial over the week its first day falls in
  ctx.font = `500 ${labels}px ${l.mono}`;
  ctx.fillStyle = l.t;
  ctx.textAlign = 'left';
  for (let month = 0; month < 12; month++) {
    const first = (Date.UTC(stats.year, month, 1) - Date.UTC(stats.year, 0, 1)) / 86_400_000;
    ctx.fillText(
      SHORT[month]?.[0] ?? '',
      x + Math.floor((first + lead) / 7) * pitch,
      y + 7 * pitch + labels + 6,
    );
  }
}

/** Facts in a grid of columns, a label over each value, a hairline between rows. */
function grid(
  ctx: Ctx,
  l: Look,
  list: Fact[],
  o: {
    x: number;
    y: number;
    cols: number;
    /** The whole grid's. */
    width: number;
    pitch: number;
    label: number;
    value: number;
    rule: number;
  },
) {
  const column = o.width / o.cols;
  list.forEach((fact, i) => {
    const x = o.x + (i % o.cols) * column;
    const top = o.y + Math.floor(i / o.cols) * o.pitch;
    if (i % o.cols === 0 && i > 0) {
      ctx.fillStyle = l.line;
      ctx.fillRect(o.x, top - o.rule, o.width, 1);
    }
    label(ctx, l, fact.label, x, top + o.label, o.label);
    value(ctx, l, fact, x, top + o.label + o.value * 1.12, o.value, column * 0.9);
  });
}

/** What the card says around the numbers. A sample's card says it is one, wherever it ends up. */
interface Words {
  kicker: string;
  footer: string;
}

function wide(ctx: Ctx, l: Look, stats: YearStats, facts: Record<Fact['id'], Fact>, words: Words) {
  const { width, height } = CARD.wide;
  const pad = 64;
  kicker(ctx, l, words.kicker, pad, 80, 20);
  brand(ctx, l, width - pad, 82, 30);
  hero(ctx, l, stats, pad, 228, 148, 520, 44);
  bars(ctx, l, stats, pad, 318, { pitch: 34, size: 18, name: 100, length: 300, thick: 12 });
  ctx.fillStyle = l.line;
  ctx.fillRect(640, 122, 1, 270);
  grid(
    ctx,
    l,
    GRID.wide.map((id) => facts[id]),
    { x: 680, y: 120, cols: 2, width: width - pad - 680, pitch: 90, label: 14, value: 40, rule: 16 },
  );
  days(ctx, l, stats, pad, 422, width - pad * 2, 4, 12);
  footer(ctx, l, width, height, pad, 628, 16, words.footer);
}

function tall(ctx: Ctx, l: Look, stats: YearStats, facts: Record<Fact['id'], Fact>, words: Words) {
  const { width, height } = CARD.tall;
  const pad = 72;
  kicker(ctx, l, words.kicker, pad, 112, 24);
  brand(ctx, l, width - pad, 114, 34);
  hero(ctx, l, stats, pad, 380, 250, width - pad * 2, 68);
  // One or two apps sit in the middle of the room three take, so a single bar leaves no empty band under it.
  const room = ((YEAR_APPS.length - stats.apps.length) * 50) / 2;
  bars(ctx, l, stats, pad, 532 + room, { pitch: 50, size: 25, name: 136, length: 520, thick: 16 });
  days(ctx, l, stats, pad, 688, width - pad * 2, 4, 15);
  grid(
    ctx,
    l,
    GRID.tall.map((id) => facts[id]),
    { x: pad, y: 892, cols: 3, width: width - pad * 2, pitch: 124, label: 16, value: 50, rule: 24 },
  );
  footer(ctx, l, width, height, pad, 1282, 19, words.footer);
}

function footer(
  ctx: Ctx,
  l: Look,
  width: number,
  _height: number,
  pad: number,
  y: number,
  size: number,
  text: string,
) {
  ctx.font = `400 ${size}px ${l.ui}`;
  ctx.textAlign = 'left';
  ctx.fillStyle = l.t;
  ctx.fillText(text, pad, y);
  ctx.font = `500 ${size}px ${l.mono}`;
  ctx.textAlign = 'right';
  ctx.fillStyle = l.p;
  ctx.fillText('faxeum.com', width - pad, y);
}

/** Draws the card and hands back its PNG. Waits for the site's fonts, which the page loaded before its meter. */
export async function drawCard(
  stats: YearStats,
  first: Clock | null,
  size: CardSize,
  sample = false,
): Promise<Blob> {
  const { width, height } = CARD[size];
  const l = look();
  await Promise.all(
    [`700 10px ${l.disp}`, `400 10px ${l.ui}`, `600 10px ${l.ui}`, `500 10px ${l.mono}`].map((font) =>
      document.fonts.load(font),
    ),
  );
  await document.fonts.ready;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot draw the card.');
  ctx.fillStyle = l.k;
  ctx.fillRect(0, 0, width, height);
  ctx.textBaseline = 'alphabetic';
  const words: Words = sample
    ? { kicker: `Sample ${stats.year} in AI`, footer: 'A sample card, made from made-up chats.' }
    : { kicker: `My ${stats.year} in AI`, footer: 'Counts only. Made in my browser from my own export.' };
  (size === 'wide' ? wide : tall)(ctx, l, stats, factsOf(stats, first), words);
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('This browser cannot save the card.'))),
      'image/png',
    ),
  );
}
