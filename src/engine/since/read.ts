import {
  classify,
  type LocationPrecision,
  SENSITIVE,
  type Sensitive,
  TOPICS,
  type Topic,
} from '../audit/classify';
import type { Provenance } from '../audit/parse';
import { APPS, type AppId } from '../audit/prompts';
import { COPY_SCHEMA, COPY_VERSION, type CopyFact } from '../copy/index';
import { findSecrets, redact } from '../keys/scan';

/** A Faxeum copy read back from its file (src/engine/copy writes both formats). */
export interface SinceCopy {
  /** The date inside the copy, YYYY-MM-DD. */
  created: string;
  /** Every app the copy holds facts from. */
  apps: AppId[];
  facts: CopyFact[];
  format: 'json' | 'markdown';
  /** When the file was saved (File.lastModified): orders two copies made on the same day. */
  modified?: number;
  /** Keys found inside fact texts and masked. A copy made by the audit has none. */
  masked: number;
}

/** Why a file can't be compared, worded for the person who dropped it. */
export class CopyError extends Error {}

/** Far above any real copy (hundreds of facts are a few hundred kB), and small enough to read in a blink. */
export const MAX_COPY_BYTES = 5_000_000;

export const NOT_A_COPY =
  "This isn't a Faxeum copy. Drop the .json or .md copy you saved in step 4 of the audit.";
const JSON_NOT_A_COPY =
  "This JSON file isn't a Faxeum copy. Drop the .json copy you saved in step 4 of the audit.";
const NEWER = 'This copy was saved by a newer Faxeum. Reload this page and drop it again.';

const damaged = (what: string) =>
  new CopyError(
    `This Faxeum copy can't be read: ${what}. Drop the .md or .json copy you saved with it, or run the audit again.`,
  );
const lineError = (line: number) =>
  new CopyError(
    `Line ${line} isn't written the way Faxeum writes its copies, so this Markdown copy can't be read reliably. Drop the .json copy instead.`,
  );

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const FACT_DATE = /^\d{4}(?:-\d{2}(?:-\d{2})?)?$/;

function isDay(value: unknown): value is string {
  const match = typeof value === 'string' ? DAY.exec(value) : null;
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === value;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const oneOf = <T extends string>(list: readonly T[], value: unknown): value is T => list.includes(value as T);
const APP_IDS = APPS.map((app) => app.id);
const appByName = (name: string) => APPS.find((app) => app.name === name)?.id;
// Nothing from the file is quoted back: whatever it holds would show on the page unmasked.
const UNKNOWN_APP = "This copy names an app this page doesn't know yet. Reload the page and try again.";
// One line per fact, however the file was edited.
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** App ids, each one this page knows. Null when the list is missing or holds something else. */
function readApps(value: unknown): AppId[] | null {
  if (!Array.isArray(value) || value.some((id) => typeof id !== 'string')) return null;
  if (value.some((id) => !oneOf(APP_IDS, id))) throw new CopyError(UNKNOWN_APP);
  return [...new Set(value as AppId[])];
}

function readFact(raw: unknown, index: number): CopyFact {
  const where = `fact ${index + 1}`;
  if (!isObject(raw)) throw damaged(`${where} is empty`);
  const text = typeof raw.text === 'string' ? oneLine(raw.text) : '';
  if (!text) throw damaged(`${where} has no text`);
  const apps = readApps(raw.apps);
  if (!apps?.length) throw damaged(`${where} names no app`);
  // Labels are kept as they were saved; anything this page doesn't know is left out rather than refused.
  const list = (value: unknown) => (Array.isArray(value) ? value : []);
  const topics = list(raw.topics).filter((topic): topic is Topic => oneOf(TOPICS, topic));
  return {
    text,
    apps,
    topics: topics.length ? [...new Set(topics)] : ['other'],
    sensitive: [...new Set(list(raw.sensitive).filter((flag): flag is Sensitive => oneOf(SENSITIVE, flag)))],
    location: oneOf<LocationPrecision>(['city', 'street'], raw.location) ? raw.location : null,
    provenance: oneOf<Provenance>(['saved', 'inferred'], raw.provenance) ? raw.provenance : null,
    date: typeof raw.date === 'string' && FACT_DATE.test(raw.date) ? raw.date : null,
  };
}

function fromJson(text: string): Omit<SinceCopy, 'masked'> {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new CopyError(
      "This JSON file is damaged or cut off, so it can't be read. Drop the .md copy you saved with it, or run the audit again.",
    );
  }
  if (!isObject(data) || data.schema !== COPY_SCHEMA) throw new CopyError(JSON_NOT_A_COPY);
  if (typeof data.version === 'number' && data.version > COPY_VERSION) throw new CopyError(NEWER);
  if (data.version !== COPY_VERSION) throw damaged('its version is missing');
  if (!isDay(data.created)) throw damaged('its date is missing or wrong');
  if (!Array.isArray(data.facts)) throw damaged('its list of facts is missing');
  const facts = data.facts.map(readFact);
  // An app listed with no facts was read and kept nothing, so it still counts as part of this copy.
  const apps = new Set([...(readApps(data.apps) ?? []), ...facts.flatMap((fact) => fact.apps)]);
  return { created: data.created, apps: APP_IDS.filter((id) => apps.has(id)), facts, format: 'json' };
}

const HEAD = /^# My file, as of (\d{4}-\d{2}-\d{2})$/;
// "- <fact> (<apps>, <saved|inferred>, <date>)": the notes are the last brackets on the line.
const ITEM = /^- (.+) \(([^()]+)\)$/;

/** One "- fact (ChatGPT, Gemini, saved, 2024-11-30)" line, as buildCopy writes it. */
function readItem(line: string, topic: Topic, number: number): CopyFact {
  const match = ITEM.exec(line);
  if (!match) throw lineError(number);
  const text = oneLine(match[1] ?? '');
  const notes = (match[2] ?? '').split(', ');
  const date = FACT_DATE.test(notes.at(-1) ?? '') ? (notes.pop() ?? null) : null;
  const last = notes.at(-1);
  const provenance = last === 'saved' || last === 'inferred' ? last : null;
  if (provenance) notes.pop();
  const apps = notes.map(appByName);
  if (!text || !apps.length || apps.some((app) => !app)) throw lineError(number);
  // Markdown keeps the topic, not the flags: they are worked out again from the wording, as the audit did.
  const labels =
    topic === 'other' ? { ...classify(text), topics: ['other' as const] } : classify(text, topic, true);
  return { ...labels, text, apps: [...new Set(apps as AppId[])], provenance, date };
}

function fromMarkdown(text: string): Omit<SinceCopy, 'masked'> {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line.trim());
  const created = HEAD.exec((lines[start] ?? '').trim())?.[1];
  if (!created) throw new CopyError(NOT_A_COPY);
  if (!isDay(created)) throw damaged('its date is missing or wrong');
  const facts: CopyFact[] = [];
  let topic: Topic | null = null;
  for (let i = start + 1; i < lines.length; i++) {
    const line = (lines[i] ?? '').trim();
    if (!line) continue;
    if (line.startsWith('## ')) {
      const title = line.slice(3).trim().toLowerCase();
      topic = TOPICS.find((name) => name === title) ?? null;
      if (!topic) throw lineError(i + 1);
    } else if (topic) {
      facts.push(readItem(line, topic, i + 1));
    } else if (line.startsWith('- ') || line.startsWith('#')) {
      throw lineError(i + 1);
    }
    // anything else before the first topic is the copy's opening sentence
  }
  const apps = new Set(facts.flatMap((fact) => fact.apps));
  return { created, apps: APP_IDS.filter((id) => apps.has(id)), facts, format: 'markdown' };
}

/** Reads a copy's text, JSON or Markdown, told apart by what it starts with. Throws a CopyError. */
export function parseCopy(input: string): Omit<SinceCopy, 'masked'> {
  const text = input.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const first = text.trimStart()[0];
  if (first === undefined)
    throw new CopyError('This file is empty. Drop the .json or .md copy you saved in step 4 of the audit.');
  if (first === '{' || first === '[') return fromJson(text);
  return fromMarkdown(text);
}

/** parseCopy, then any key inside a fact is masked, so no key reaches the page or the comparison file. */
export async function readCopy(text: string, modified?: number): Promise<SinceCopy> {
  const copy = parseCopy(text);
  let masked = 0;
  const facts = await Promise.all(
    copy.facts.map(async (fact) => {
      const findings = await findSecrets(fact.text);
      if (!findings.length) return fact;
      masked += findings.length;
      return { ...fact, text: redact(fact.text, findings) };
    }),
  );
  return { ...copy, facts, masked, ...(modified === undefined ? {} : { modified }) };
}
