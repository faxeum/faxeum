import { type Sensitive, TOPICS, type Topic } from '../audit/classify';
import { factKey } from '../audit/parse';
import { APPS, type AppId, appName } from '../audit/prompts';
import type { CopyFact } from '../copy/index';
import type { SinceCopy } from './read';

/** One fact worded differently in the two copies: most of its words are the same. */
export interface Pair {
  was: CopyFact;
  now: CopyFact;
}

export interface AppChanges {
  app: AppId;
  added: CopyFact[];
  gone: CopyFact[];
  changed: Pair[];
  kept: number;
}

export interface TopicChanges {
  topic: Topic;
  added: number;
  gone: number;
  changed: number;
}

export interface Comparison {
  earlier: SinceCopy;
  newer: SinceCopy;
  /** Days between the two copies' dates. */
  days: number;
  /** Apps in both copies, in the audit's order. */
  apps: AppChanges[];
  /** Apps in one copy only, so not compared: not asked that time, or nothing kept. */
  onlyEarlier: Array<{ app: AppId; facts: number }>;
  onlyNewer: Array<{ app: AppId; facts: number }>;
  /** Topics with any change, in the audit's order. */
  topics: TopicChanges[];
  /** Summed over the compared apps: a fact two apps added counts once for each. */
  added: number;
  gone: number;
  changed: number;
  kept: number;
  sensitiveAdded: number;
  inferredAdded: number;
  sensitiveGone: number;
}

export const topicTitle = (topic: Topic) => topic.charAt(0).toUpperCase() + topic.slice(1);
const SENSITIVE_WORDS: Partial<Record<Sensitive, string>> = {
  union: 'union membership',
  criminal: 'criminal record',
};
export const sensitiveTitle = (flag: Sensitive) => SENSITIVE_WORDS[flag] ?? flag;

const topicOf = (fact: CopyFact): Topic => fact.topics[0] ?? 'other';
const byTopic = (a: CopyFact, b: CopyFact) => TOPICS.indexOf(topicOf(a)) - TOPICS.indexOf(topicOf(b));

/** The later copy: by the date inside it, then by when its file was saved, then the second one given. */
export function inOrder(a: SinceCopy, b: SinceCopy): [earlier: SinceCopy, newer: SinceCopy] {
  const later = a.created === b.created ? (a.modified ?? 0) > (b.modified ?? 0) : a.created > b.created;
  return later ? [b, a] : [a, b];
}

function factsOf(copy: SinceCopy, app: AppId): Map<string, CopyFact> {
  const facts = new Map<string, CopyFact>();
  for (const fact of copy.facts) if (fact.apps.includes(app)) facts.set(factKey(fact.text), fact);
  return facts;
}

// Words that say little about which fact it is. "Is a designer" and "Works as a designer" share "designer".
const FILLER = new Set(
  'a an and are as at be been by for from had has have he her his i in is it its m me my of on or our re s she that the their them they this to was we were with you your'.split(
    ' ',
  ),
);
const wordsOf = (text: string) =>
  new Set(
    factKey(text)
      .split(' ')
      .filter((word) => word && !FILLER.has(word)),
  );

/** How many words two facts share, and the Dice score: 1 when every word matches. */
function overlap(a: ReadonlySet<string>, b: ReadonlySet<string>) {
  let shared = 0;
  for (const word of a) if (b.has(word)) shared++;
  return { shared, score: (2 * shared) / (a.size + b.size || 1) };
}

// "Lives in Lisbon" and "Lives in Lisbon, Portugal" score 0.8; "Is 29" and "Is 30 years old" don't pair.
const SAME_FACT = 0.75;
// Known limit: compares every gone fact with every added one; past this, no pairing. Index by word if copies grow.
const MAX_CHECKS = 40_000;

/** Pairs gone and added facts that are one fact reworded, best matches first. */
function pairUp(gone: CopyFact[], added: CopyFact[]) {
  if (!gone.length || !added.length || gone.length * added.length > MAX_CHECKS)
    return { gone, added, changed: [] as Pair[] };
  const was = gone.map((fact) => wordsOf(fact.text));
  const now = added.map((fact) => wordsOf(fact.text));
  const candidates: Array<{ i: number; j: number; score: number }> = [];
  was.forEach((words, i) => {
    now.forEach((other, j) => {
      const { shared, score } = overlap(words, other);
      if (shared >= 2 && score >= SAME_FACT) candidates.push({ i, j, score });
    });
  });
  candidates.sort((x, y) => y.score - x.score || x.j - y.j || x.i - y.i);
  const usedWas = new Set<number>();
  const usedNow = new Map<number, number>();
  for (const { i, j } of candidates) {
    if (usedWas.has(i) || usedNow.has(j)) continue;
    usedWas.add(i);
    usedNow.set(j, i);
  }
  return {
    gone: gone.filter((_, i) => !usedWas.has(i)),
    added: added.filter((_, j) => !usedNow.has(j)),
    changed: [...usedNow]
      .sort(([a], [b]) => a - b)
      .map(([j, i]) => ({ was: gone[i] as CopyFact, now: added[j] as CopyFact })),
  };
}

function changesFor(earlier: SinceCopy, newer: SinceCopy, app: AppId): AppChanges {
  const before = factsOf(earlier, app);
  const after = factsOf(newer, app);
  const added = [...after].filter(([key]) => !before.has(key)).map(([, fact]) => fact);
  const gone = [...before].filter(([key]) => !after.has(key)).map(([, fact]) => fact);
  const paired = pairUp(gone, added);
  return {
    app,
    added: paired.added.sort(byTopic),
    gone: paired.gone.sort(byTopic),
    changed: paired.changed.sort((a, b) => byTopic(a.now, b.now)),
    kept: after.size - added.length,
  };
}

const factCount = (copy: SinceCopy, app: AppId) =>
  copy.facts.filter((fact) => fact.apps.includes(app)).length;

/**
 * What each app added, dropped and reworded between two copies, whichever order they come in. `ordered`
 * takes the first as the earlier one as given: two copies from one day can be told apart wrongly by their
 * file times, so the page lets the person swap them.
 */
export function compareCopies(a: SinceCopy, b: SinceCopy, ordered = false): Comparison {
  const [earlier, newer] = ordered ? [a, b] : inOrder(a, b);
  const ids = APPS.map((app) => app.id);
  const apps = ids
    .filter((id) => earlier.apps.includes(id) && newer.apps.includes(id))
    .map((id) => changesFor(earlier, newer, id));
  const only = (copy: SinceCopy, other: SinceCopy) =>
    ids
      .filter((id) => copy.apps.includes(id) && !other.apps.includes(id))
      .map((app) => ({ app, facts: factCount(copy, app) }));
  const sum = (count: (app: AppChanges) => number) => apps.reduce((total, app) => total + count(app), 0);
  const topics = TOPICS.map((topic) => ({
    topic,
    added: sum((app) => app.added.filter((fact) => topicOf(fact) === topic).length),
    gone: sum((app) => app.gone.filter((fact) => topicOf(fact) === topic).length),
    changed: sum((app) => app.changed.filter((pair) => topicOf(pair.now) === topic).length),
  })).filter((topic) => topic.added || topic.gone || topic.changed);
  return {
    earlier,
    newer,
    days: Math.round((Date.parse(newer.created) - Date.parse(earlier.created)) / 86_400_000),
    apps,
    onlyEarlier: only(earlier, newer),
    onlyNewer: only(newer, earlier),
    topics,
    added: sum((app) => app.added.length),
    gone: sum((app) => app.gone.length),
    changed: sum((app) => app.changed.length),
    kept: sum((app) => app.kept),
    sensitiveAdded: sum((app) => app.added.filter((fact) => fact.sensitive.length).length),
    inferredAdded: sum((app) => app.added.filter((fact) => fact.provenance === 'inferred').length),
    sensitiveGone: sum((app) => app.gone.filter((fact) => fact.sensitive.length).length),
  };
}

// Past this many word pairs a fact is too long to diff word by word; a word is then new when the other lacks it.
const MAX_DIFF = 250_000;

/** For each of `ours`, whether it is outside the longest run of words both share in order: the words added. */
function addedWords(ours: readonly string[], theirs: readonly string[]): boolean[] {
  const n = ours.length;
  const m = theirs.length;
  if (n * m > MAX_DIFF) {
    const there = new Set(theirs);
    return ours.map((word) => !there.has(word));
  }
  // lcs(i, j): how many words ours[i..] and theirs[j..] share in order. At most 500 under MAX_DIFF.
  const row = m + 1;
  const table = new Uint16Array((n + 1) * row);
  const lcs = (i: number, j: number) => table[i * row + j];
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      table[i * row + j] =
        ours[i] === theirs[j] ? lcs(i + 1, j + 1) + 1 : Math.max(lcs(i + 1, j), lcs(i, j + 1));
  const added = ours.map(() => true);
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (ours[i] === theirs[j]) {
      added[i] = false;
      i++;
      j++;
    } else if (lcs(i + 1, j) >= lcs(i, j + 1)) i++;
    else j++;
  }
  return added;
}

/** A fact's words, each marked when the other version lacks it ("ETH" in one, "BTC" in the other). */
export function wordMarks(text: string, other: string): Array<{ text: string; marked: boolean }> {
  // Words sit at even indexes, the spaces between them at odd ones.
  const tokens = text.split(/(\s+)/);
  const words = tokens.filter((_, i) => i % 2 === 0);
  // A word can hold more than one key word ("e-mail"); it is new when any of them is.
  const keys = words.map((word) => factKey(word).split(' ').filter(Boolean));
  const added = addedWords(keys.flat(), factKey(other).split(' ').filter(Boolean));
  let at = 0;
  const isNew = keys.map((list) => {
    const from = at;
    at += list.length;
    return added.slice(from, at).includes(true);
  });
  const strong = keys.map((list, k) => isNew[k] && list.some((key) => !FILLER.has(key)));
  const any = strong.includes(true);
  // A run of new words is marked whole when one of them says something ("and the piano"); a run of small
  // words alone ("a", "in") only when small words are all that changed.
  const marked = words.map(() => false);
  for (let k = 0; k < words.length; ) {
    let end = k;
    while (isNew[end]) end++;
    if (end > k && (!any || strong.slice(k, end).includes(true))) marked.fill(true, k, end);
    k = Math.max(end, k + 1);
  }
  const parts: Array<{ text: string; marked: boolean }> = [];
  tokens.forEach((token, i) => {
    const k = i >> 1;
    // a space between two marked words joins them, so "three runs a week" is one mark
    const on = Boolean(i % 2 === 0 ? marked[k] : marked[k] && marked[k + 1]);
    const last = parts.at(-1);
    if (last?.marked === on) last.text += token;
    else if (token) parts.push({ text: token, marked: on });
  });
  return parts;
}

const list = (names: readonly string[]) =>
  names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? '');

function notes(fact: CopyFact): string {
  return [
    topicTitle(topicOf(fact)),
    fact.provenance,
    fact.date,
    ...fact.sensitive.map((flag) => `sensitive: ${sensitiveTitle(flag)}`),
    fact.location === 'street' ? 'exact address' : null,
  ]
    .filter(Boolean)
    .join(', ');
}

const facts = (n: number) => `${n} ${n === 1 ? 'fact' : 'facts'}`;

/** What to look at first, said on the page and in the download alike. */
export function flagsOf(comparison: Comparison, inFile = false): string[] {
  const { kept, changed, added, gone, sensitiveAdded, inferredAdded, sensitiveGone } = comparison;
  const flagged = [...new Set(comparison.apps.flatMap((app) => app.added.flatMap((fact) => fact.sensitive)))];
  const masked = comparison.earlier.masked + comparison.newer.masked;
  return [
    // Two people's copies, or an app that was cleared in between: worth a look either way.
    !kept && !changed && added && gone
      ? 'No fact is in both copies. Unless you cleared what these apps keep about you, check that both copies are yours.'
      : '',
    sensitiveAdded
      ? `${sensitiveAdded === 1 ? '1 added fact is' : `${sensitiveAdded} added facts are`} sensitive: ${list(flagged.map(sensitiveTitle))}.`
      : '',
    inferredAdded
      ? `${inferredAdded === 1 ? '1 added fact is' : `${inferredAdded} added facts are`} inferred: worked out, not told.`
      : '',
    sensitiveGone
      ? `${sensitiveGone === 1 ? '1 sensitive fact is' : `${sensitiveGone} sensitive facts are`} no longer listed.`
      : '',
    masked
      ? `${masked === 1 ? 'A key or seed phrase was' : `${masked} keys or seed phrases were`} inside these copies. ${inFile ? 'Masked in this file.' : 'Masked here and in the download.'}`
      : '',
  ].filter(Boolean);
}

const counted = (app: AppChanges) =>
  [
    `${app.added.length} added`,
    `${app.gone.length} gone`,
    app.changed.length ? `${app.changed.length} changed` : '',
    `${app.kept} kept`,
  ]
    .filter(Boolean)
    .join(', ');

/** The comparison as a Markdown file: faxeum-changes-<earlier>-to-<newer>.md. */
export function comparisonFile(comparison: Comparison): { name: string; markdown: string } {
  const { earlier, newer, apps } = comparison;
  const title =
    earlier.created === newer.created
      ? `# What changed between two copies from ${newer.created}`
      : `# What changed between ${earlier.created} and ${newer.created}`;
  const totals = [
    `${comparison.added} added`,
    `${comparison.gone} gone`,
    ...(comparison.changed ? [`${comparison.changed} changed`] : []),
    `${comparison.kept} kept`,
  ];
  const lines = [
    title,
    '',
    apps.length
      ? `Two of my Faxeum copies, compared: ${list(totals)}, across ${list(apps.map((app) => appName(app.app)))}. Made with Faxeum in my browser; nothing was uploaded.`
      : 'Two of my Faxeum copies, compared: no app is in both. Made with Faxeum in my browser; nothing was uploaded.',
  ];
  const flags = flagsOf(comparison, true);
  if (flags.length) lines.push('', ...flags.map((flag) => `- ${flag}`));
  for (const app of apps) {
    lines.push('', `## ${appName(app.app)}`, '', `${counted(app)}.`);
    if (app.added.length)
      lines.push('', '### Added', '', ...app.added.map((fact) => `- ${fact.text} (${notes(fact)})`));
    if (app.gone.length)
      lines.push('', '### Gone', '', ...app.gone.map((fact) => `- ${fact.text} (${notes(fact)})`));
    if (app.changed.length)
      lines.push(
        '',
        '### Changed',
        '',
        ...app.changed.flatMap(({ was, now }) => [
          `- Was: ${was.text} (${notes(was)})`,
          `  Now: ${now.text} (${notes(now)})`,
        ]),
      );
  }
  const skipped = [
    ...comparison.onlyEarlier.map(
      ({ app, facts: n }) => `- ${appName(app)} is only in the copy from ${earlier.created} (${facts(n)}).`,
    ),
    ...comparison.onlyNewer.map(
      ({ app, facts: n }) => `- ${appName(app)} is only in the copy from ${newer.created} (${facts(n)}).`,
    ),
  ];
  if (skipped.length) lines.push('', '## Not compared', '', ...skipped);
  return {
    name: `faxeum-changes-${earlier.created}-to-${newer.created}.md`,
    markdown: `${lines.join('\n')}\n`,
  };
}
