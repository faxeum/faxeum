import { type Topic, topicForHeading } from './classify';
import { PROMPT_HEADINGS } from './prompts';

export type Provenance = 'saved' | 'inferred';

export interface ParsedFact {
  /** Stable for the same wording from the same app. */
  id: string;
  /** The fact as the app worded it, minus list markers, markdown emphasis and the provenance tag. */
  text: string;
  /** The heading it sat under, as written. */
  group: string | null;
  /** The topic that heading (or an inline "Work:" label) names, if any. */
  hint: Topic | null;
  /** The app filed it under one of the headings the prompt asks for, so that heading decides its topic. */
  filed: boolean;
  provenance: Provenance | null;
  /** When the app says it learned the fact: YYYY-MM-DD, YYYY-MM or YYYY. */
  date: string | null;
}

export interface ParsedAnswer {
  facts: ParsedFact[];
  /** The count the app wrote on its "Total:" line, to compare with what was parsed. */
  total: number | null;
}

interface Heading {
  level: number;
  text: string;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DATE = `\\d{4}-\\d{1,2}-\\d{1,2}|\\d{4}/\\d{1,2}/\\d{1,2}|\\d{4}-\\d{1,2}|${MONTH}\\.? \\d{1,2}(?:st|nd|rd|th)?,? \\d{4}|\\d{1,2}(?:st|nd|rd|th)? ${MONTH}\\.?,? \\d{4}|${MONTH}\\.?,? \\d{4}|\\d{4}`;
const PROVENANCE_WORD =
  'saved|stored|told|remembered|explicit|stated|inferred|implicit|implied|assumed|derived|guessed';
// "[saved 2025-03-14]", "[inferred]", "[2025-03]" or "(saved, March 2025)". Parentheses need the word, so
// "(since 2019)" stays part of the fact.
const TRAILING_TAG = new RegExp(
  `\\s*(?:\\[\\s*(?:(${PROVENANCE_WORD})\\b)?[\\s,:;/-]*(?:on\\s+)?(${DATE})?\\s*\\]|\\(\\s*(${PROVENANCE_WORD})\\b[\\s,:;/-]*(?:on\\s+)?(${DATE})?\\s*\\))\\s*\\.?\\s*$`,
  'i',
);
const TRAILING_DASH = new RegExp(
  `\\s+[—–-]{1,2}\\s+(${PROVENANCE_WORD})\\b(?:[\\s,:]+(?:on\\s+)?(${DATE}))?\\s*$`,
  'i',
);
// "[2025-03-14] - fact" or "2025-03-14: fact". A bare year ("2019 - moved to Lisbon") is part of the fact.
const LEADING_DATE = new RegExp(
  `^\\s*(?:\\[(${DATE})\\]\\s*(?:[:|—–-]\\s*)?|(\\d{4}-\\d{2}(?:-\\d{2})?)\\s*[:|—–-]\\s*)`,
  'i',
);

const BULLET = /^(\s*)(?:[-*+•·‣▪◦–—]|\d{1,3}[.)]|[a-zA-Z][.)])\s+(?:\[[ xX]\]\s+)?(.*)$/;
const ATX = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/;
const BOLD_LINE = /^\s*(?:\*\*|__)([^*_]+?)(?:\*\*|__)\s*:?\s*$/;
const COLON_LINE = /^\s*([A-Z][^.!?:]{0,58}):\s*$/;
const LABEL = /^\s*(?:\*\*|__)?([A-Z][A-Za-z &/'-]{1,30}?)(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*\S/;
const TOTAL = /^\W*total\W*(?:facts?|items?|entries)?\W*[:=-]?\s*(\d+)\W*$/i;
const RULE = /^\s*(?:[-*_]\s*){3,}$/;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const NOTHING =
  /^(?:none|n\/a|nothing(?: (?:saved|stored|yet|to (?:list|report)))?|no (?:saved |stored )?(?:facts|info|information|details|items|entries)(?: (?:saved|stored|yet))?)\.?$/i;
const BOILERPLATE =
  /^(?:sure|certainly|of course|absolutely|okay|ok|great|here(?:'s| is| are)\b|below (?:is|are)|the following|these are|this is (?:all|everything|what)|that's (?:all|everything|it)|let me know|hope this helps|i hope|feel free|if you(?:'d| would) like|you can (?:view|manage|delete|edit|turn|ask|update|clear|review|change)|note:|please note|i (?:don't|do not|can't|cannot) (?:have|store|retain|remember|access|see|keep)|i (?:only )?(?:have|keep|store|remember) (?:the following|these|this|limited)|as an ai|is there anything|would you like|want me to|do you want|if you want|want to tell|just let me know|happy to|anything else|i can (?:also )?(?:forget|delete|remove|update|change|help|tell))/i;
// Prose that talks about the assistant, not the person: "Each conversation starts fresh", "Memory is off",
// "I don't actually know much about you yet". Checked anywhere in a sentence, but only in prose: list
// items are where facts live.
const CHATTER =
  /\b(?:i|we) (?:do not|don't|haven't|have not|can't|cannot|didn't|did not) (?:actually |really |yet |currently |personally )?(?:have|know|store|keep|remember|retain|access|see|recall|chat(?:ted)?|talk(?:ed)?|spoken)\b|\bstarts? (?:fresh|from scratch)\b|\bmemory is (?:turned |switched )?off\b|\bnothing (?:has been|is|was) (?:saved|stored)\b|\bno (?:saved )?memories\b|^sorry\b|\bi can(?:'t|not) help\b|\b(?:i'm|i am) (?:not able|unable) to\b|\bas we chat\b|\bif you turn on\b|\bi can (?:remember|save)\b/i;
const PREAMBLE =
  /^(?:based on|from|according to) (?:our|my|your|what you(?:'ve)? (?:told|shared with) me)[^,]{0,60},\s*/i;
const REQUESTED = new RegExp(`^(?:${PROMPT_HEADINGS.join('|')})$`, 'i');
const SAVED_HEADING = /saved|stored|model set context|explicit|you told me|told me/i;
const INFERRED_HEADING =
  /inferred|inference|assum|guess|implied|insights|response preferences|past (?:conversations?|chats?)|conversation topic|chat history|metadata|picked up/i;
const ABBREVIATIONS =
  /(?:^|[\s(])(?:mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|e\.g|i\.e|u\.s|u\.k|a\.m|p\.m|approx|no|inc|ltd|co|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)$/i;
const TEXT_KEYS = /^(?:fact|text|content|memory|value|detail|description|note|statement|item|info|entry)$/i;
const GROUP_KEYS = /^(?:category|topic|type|section|group|area|kind)$/i;
const SOURCE_KEYS = /^(?:source|provenance|origin|how|kind|type)$/i;
const DATE_KEYS =
  /^(?:date|created|created_at|createdat|saved|saved_at|savedat|added|added_at|updated|updated_at|timestamp|when)$/i;

function isoDate(raw: string | undefined): string | null {
  if (!raw) return null;
  const text = raw
    .toLowerCase()
    .replace(/(\d)(?:st|nd|rd|th)/, '$1')
    .replace(/[.,]/g, ' ');
  const pad = (n: number) => String(n).padStart(2, '0');
  const valid = (y: number, m?: number, d?: number) =>
    y >= 1990 &&
    y <= 2100 &&
    (m === undefined || (m >= 1 && m <= 12)) &&
    (d === undefined || (d >= 1 && d <= 31));
  const match = /^(\d{4})[-/](\d{1,2})(?:[-/](\d{1,2}))?$/.exec(text.trim());
  if (match) {
    const [y, m, d] = [Number(match[1]), Number(match[2]), match[3] ? Number(match[3]) : undefined];
    if (!valid(y, m, d)) return null;
    return d === undefined ? `${y}-${pad(m)}` : `${y}-${pad(m)}-${pad(d)}`;
  }
  if (/^\d{4}$/.test(text.trim())) return valid(Number(text)) ? text.trim() : null;
  const month = MONTHS.findIndex((name) => text.includes(name)) + 1;
  const year = Number(/\d{4}/.exec(text)?.[0]);
  const day = Number(/(?:^|\s)(\d{1,2})(?:\s|$)/.exec(text)?.[1]);
  if (!month || !valid(year, month, day || undefined)) return null;
  return day ? `${year}-${pad(month)}-${pad(day)}` : `${year}-${pad(month)}`;
}

function provenanceOf(word: string | undefined): Provenance | null {
  if (!word) return null;
  return /^(?:inferred|implicit|implied|assumed|derived|guessed)$/i.test(word) ? 'inferred' : 'saved';
}

function plain(text: string): string {
  return text
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Splits prose into sentences, keeping "e.g.", "Dr." and initials intact. */
export function sentences(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (const match of text.matchAll(/[.!?;]+["”')\]]*\s+(?=["“(]?[A-Z0-9])|;\s+/g)) {
    const before = text.slice(start, match.index);
    if (match[0].startsWith('.') && ABBREVIATIONS.test(before)) continue;
    out.push(text.slice(start, match.index + match[0].trimEnd().length).trim());
    start = match.index + match[0].length;
  }
  out.push(text.slice(start).trim());
  return out.filter(Boolean);
}

function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/** Lowercased wording without punctuation: how two copies of the same fact are recognized. */
export function factKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/^(?:the user'?s?|user'?s?)\s+/, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

interface Raw {
  text: string;
  headings: Heading[];
  label?: string;
  /** From running text rather than a list, table or JSON. */
  prose?: boolean;
  provenance?: Provenance | null;
  date?: string | null;
}

function collectJson(value: unknown, path: string[], out: Raw[], totals: number[]): void {
  if (typeof value === 'string') {
    out.push({ text: value, headings: path.map((text, level) => ({ level, text })) });
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectJson(item, path, out, totals);
    return;
  }
  if (!value || typeof value !== 'object') return;
  const entries = Object.entries(value as Record<string, unknown>);
  const textEntry = entries.find(([key, v]) => TEXT_KEYS.test(key) && typeof v === 'string');
  if (textEntry) {
    const pick = (re: RegExp) =>
      entries.find(([key, v]) => re.test(key) && typeof v === 'string')?.[1] as string;
    const group = pick(GROUP_KEYS);
    const source = pick(SOURCE_KEYS);
    out.push({
      text: textEntry[1] as string,
      headings: [...path, ...(group ? [group] : [])].map((text, level) => ({ level, text })),
      provenance:
        source && new RegExp(`^(?:${PROVENANCE_WORD})`, 'i').test(source) ? provenanceOf(source) : null,
      date: isoDate(pick(DATE_KEYS)?.slice(0, 10)),
    });
    return;
  }
  for (const [key, v] of entries) {
    if (/^total/i.test(key) && typeof v === 'number') totals.push(v);
    else collectJson(v, [...path, key], out, totals);
  }
}

function tryJson(text: string): unknown {
  const trimmed = text.trim();
  if (!/^[[{]/.test(trimmed)) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

function cells(line: string): string[] {
  return line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((cell) => plain(cell));
}

function collectLines(text: string, out: Raw[], totals: number[]): void {
  const headings: Heading[] = [];
  // Bullets ending in a colon ("- Family:") label the deeper bullets under them.
  const labels: Array<{ indent: number; text: string }> = [];
  let table: { header: string[]; text: number; group: number; source: number; date: number } | null = null;
  const lines = text.split('\n');
  const pushHeading = (level: number, heading: string) => {
    while ((headings.at(-1)?.level ?? -1) >= level) headings.pop();
    headings.push({ level, text: plain(heading) });
    labels.length = 0;
  };
  const scope = () => [...headings, ...labels.map((label) => ({ level: 99, text: label.text }))];

  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] ?? '').trimEnd();
    if (!line.trim() || RULE.test(line)) {
      if (!line.trim()) table = null;
      continue;
    }
    const total = TOTAL.exec(plain(line));
    if (total) {
      totals.push(Number(total[1]));
      continue;
    }
    const atx = ATX.exec(line);
    if (atx) {
      pushHeading((atx[1] ?? '#').length, atx[2] ?? '');
      continue;
    }
    if (line.includes('|') && /^\s*\|/.test(line)) {
      if (TABLE_SEPARATOR.test(line)) continue;
      const row = cells(line);
      if (!table) {
        const header = TABLE_SEPARATOR.test(lines[i + 1] ?? '')
          ? row.map((cell) => cell.toLowerCase())
          : null;
        const find = (re: RegExp) => (header ? header.findIndex((cell) => re.test(cell)) : -1);
        const longest = row.reduce(
          (best, cell, index) => (cell.length > (row[best] ?? '').length ? index : best),
          0,
        );
        table = {
          header: header ?? [],
          text: header
            ? Math.max(0, find(/fact|memory|detail|what|info|content|description|text|item|note/))
            : longest,
          group: find(/categor|topic|section|group|area|type/),
          source: find(/source|saved|inferred|how|provenance|origin/),
          date: find(/date|when|added|created|saved on/),
        };
        if (header) continue;
      }
      const at = (index: number) => (index >= 0 ? row[index] : undefined);
      const fact = at(table.text);
      if (fact && !NOTHING.test(fact)) {
        const group = at(table.group);
        out.push({
          text: fact,
          headings: [...scope(), ...(group ? [{ level: 100, text: group }] : [])],
          provenance: provenanceOf(
            new RegExp(`^(?:${PROVENANCE_WORD})`, 'i').exec(at(table.source) ?? '')?.[0],
          ),
          date: isoDate(at(table.date)),
        });
      }
      continue;
    }
    table = null;
    const bullet = BULLET.exec(line);
    if (bullet) {
      const indent = (bullet[1] ?? '').replace(/\t/g, '    ').length;
      while ((labels.at(-1)?.indent ?? -1) >= indent) labels.pop();
      const body = bullet[2] ?? '';
      const asHeading = plain(body);
      if (/:$/.test(asHeading) && asHeading.length <= 60 && !/[.!?]\s/.test(asHeading)) {
        const label = asHeading.slice(0, -1);
        labels.push({ indent, text: label });
        // "- Has two kids:" is a fact as well as a label; "- Family:" is only a label.
        const named = topicForHeading(label) || SAVED_HEADING.test(label) || INFERRED_HEADING.test(label);
        if (!named && label.split(' ').length >= 3) out.push({ text: label, headings: scope().slice(0, -1) });
        continue;
      }
      out.push({ text: body, headings: scope(), label: LABEL.exec(body)?.[1] });
      continue;
    }
    labels.length = 0;
    const bold = BOLD_LINE.exec(line);
    const colon = COLON_LINE.exec(plain(line));
    if (bold || (colon && !BOILERPLATE.test(plain(line)))) {
      pushHeading(7, bold?.[1] ?? colon?.[1] ?? '');
      continue;
    }
    if (line.includes('\t') && line.split('\t').filter((cell) => cell.trim()).length >= 2) {
      const row = line.split('\t').map((cell) => plain(cell));
      const longest = row.reduce((best, cell) => (cell.length > best.length ? cell : best), '');
      if (!/^(?:fact|memory|detail|text|content)s?$/i.test(longest))
        out.push({ text: longest, headings: scope() });
      continue;
    }
    for (const sentence of sentences(plain(line))) {
      out.push({ text: sentence, headings: scope(), label: LABEL.exec(sentence)?.[1], prose: true });
    }
  }
}

function finish(raw: Raw, seen: Map<string, ParsedFact>, ids: Set<string>, app: string): ParsedFact | null {
  let text = plain(raw.text).replace(PREAMBLE, '');
  let provenance = raw.provenance ?? null;
  let date = raw.date ?? null;
  const tag = TRAILING_TAG.exec(text) ?? TRAILING_DASH.exec(text);
  const word = tag?.[1] ?? tag?.[3];
  const when = tag?.[2] ?? tag?.[4];
  if (tag && (word || when)) {
    provenance ??= provenanceOf(word);
    date ??= isoDate(when);
    text = text.slice(0, tag.index).trim();
  }
  const leading = LEADING_DATE.exec(text);
  const leadingDate = isoDate(leading?.[1] ?? leading?.[2]);
  if (leading && leadingDate) {
    date ??= leadingDate;
    text = text.slice(leading[0].length).trim();
  }
  if (text.length < 3 || NOTHING.test(text) || BOILERPLATE.test(text) || !/\p{L}/u.test(text)) return null;
  // a question back to the person, or the assistant describing itself
  if (raw.prose && (/\?["”')\]]*$/.test(text) || CHATTER.test(text.replace(/’/g, "'")))) return null;
  const key = factKey(text);
  const known = seen.get(key);
  if (known) {
    known.provenance ??= provenance;
    known.date ??= date;
    return null;
  }
  const headings = raw.headings.filter((heading) => heading.text);
  const group = headings.at(-1)?.text ?? null;
  const fromLabel = raw.label ? topicForHeading(raw.label) : null;
  const named = [...headings].reverse().find((heading) => topicForHeading(heading.text));
  const hint = fromLabel ?? (named ? topicForHeading(named.text) : null);
  const filed = !fromLabel && Boolean(named && REQUESTED.test(named.text.trim()));
  for (const heading of [...headings].reverse()) {
    if (provenance) break;
    if (INFERRED_HEADING.test(heading.text)) provenance = 'inferred';
    else if (SAVED_HEADING.test(heading.text)) provenance = 'saved';
  }
  let id = fnv1a(`${app}|${key}`);
  while (ids.has(id)) id = fnv1a(`${id}|${key}`);
  ids.add(id);
  const fact: ParsedFact = { id, text, group, hint, filed, provenance, date };
  seen.set(key, fact);
  return fact;
}

/**
 * Reads an app's answer into facts. Handles the format the prompts ask for (headings, one "- fact [saved
 * 2025-03-14]" per line, "Total: N"), and also plain bullets, numbered lists, tables, JSON and prose.
 */
export function parseAnswer(input: string, app = ''): ParsedAnswer {
  const text = input.replace(/\r\n?/g, '\n').replace(/[​-‍﻿]/g, '').replace(/ /g, ' ');
  const fenced = [...text.matchAll(/^\s*(`{3,}|~{3,})[^\n]*\n([\s\S]*?)^\s*\1\s*$/gm)].map((m) => m[2] ?? '');
  const inside = fenced.join('\n');
  const body =
    inside.split('\n').filter((line) => line.trim()).length >= 2
      ? inside
      : text.replace(/^\s*(?:`{3,}|~{3,}).*$/gm, '');
  const raws: Raw[] = [];
  const totals: number[] = [];
  const json = tryJson(body) ?? tryJson(text);
  if (json !== undefined) collectJson(json, [], raws, totals);
  else collectLines(body, raws, totals);
  // A total written outside the code block still counts.
  if (!totals.length)
    for (const match of text.matchAll(new RegExp(TOTAL.source, 'gim'))) totals.push(Number(match[1]));

  const seen = new Map<string, ParsedFact>();
  const ids = new Set<string>();
  const facts = raws
    .map((raw) => finish(raw, seen, ids, app))
    .filter((fact): fact is ParsedFact => fact !== null);
  return { facts, total: totals.at(-1) ?? null };
}
