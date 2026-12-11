import fixesData from '../../data/fixes.json';
import watchData from '../../data/watch.json';
import changesData from '../../data/watch-changes.json';
import { NOTABLE, type Notable } from './notable';

// ---------- the data, as scripts/watch/build.ts writes it ----------

export type Seg = { op: 'same' | 'removed' | 'added'; text: string } | { op: 'cut' };

export interface Cell {
  question: string;
  label: string;
  status: 'ok' | 'changed' | 'missing';
  quote?: string;
  document?: string;
  vendorUrl?: string;
  vendorLink?: string;
  otaVersionUrl?: string;
  otaFetchedAt?: string;
  changedAt?: string;
  changeUrl?: string;
  state?: 'live' | 'unreachable' | 'unchecked';
  since?: string | null;
}
export interface WatchApp {
  id: string;
  name: string;
  cells: Cell[];
}
export interface Question {
  id: string;
  text: string;
}
export interface Change {
  otaFetchedAt: string;
  commit: string;
  url: string;
  paragraphs: Seg[][];
  moreParagraphs: number;
}
export interface Fix {
  path: string[] | null;
  steps: string[];
  note: string | null;
  url: string;
  readAt: string | null;
}
interface Source {
  credit: string;
  database: string;
  openTermsArchive: string;
  license: string;
}

export const WATCH = watchData as {
  source: Source;
  checkedAt: string;
  questions: Question[];
  apps: WatchApp[];
};
const CHANGES = changesData as {
  window: { from: string; to: string };
  documents: { app: string; document: string; history: string; changes: Change[] }[];
};
export const FIXES = fixesData as {
  tasks: Question[];
  apps: { id: string; name: string; fixes: Record<string, Fix | null>; linkOnly?: string }[];
};
export const WINDOW = CHANGES.window;

export const appName = (id: string) => WATCH.apps.find((app) => app.id === id)?.name ?? id;
/** The documents Open Terms Archive watches for each app. */
export const DOCUMENTS: Record<string, string[]> = Object.fromEntries(
  WATCH.apps.map((app) => [
    app.id,
    CHANGES.documents.filter((doc) => doc.app === app.id).map((doc) => doc.document),
  ]),
);
export const cellOf = (app: WatchApp, question: string) =>
  app.cells.find((cell) => cell.question === question);

// ---------- time ----------

export { clock, day } from './time';

const relative = new Intl.RelativeTimeFormat('en', { numeric: 'always' });
export function ago(iso: string, now = Date.now()): string {
  const minutes = Math.max(1, Math.round((now - Date.parse(iso)) / 60_000));
  if (minutes < 60) return relative.format(-minutes, 'minute');
  const hours = Math.round(minutes / 60);
  if (hours < 48) return relative.format(-hours, 'hour');
  // Whole days only: 61 hours is "2 days ago", not 3.
  return relative.format(-Math.floor(hours / 24), 'day');
}

// A deployed page outlives its build, so freshness is judged when the page is read, not when it was built.
export const STALE_AFTER_HOURS = 48;
export const isStale = (checkedAt: string, now = Date.now()) =>
  now - Date.parse(checkedAt) > STALE_AFTER_HOURS * 3_600_000;

// ---------- one answer chip per label ----------

export type Tone = 'yes' | 'some' | 'no' | 'info' | 'missing' | 'changed';

// Keyed by the label in scripts/watch/anchors.json, so a new label shows up in the test, not as a wrong chip.
export const CHIPS: Record<string, [string, Tone]> = {
  // Trains on your chats
  'Trains on your chats unless you opt out': ['Yes', 'yes'],
  'Trains on your chat history, depending on your settings': ['Yes', 'yes'],
  'Your AI chats are used to improve AI at Meta': ['Yes', 'yes'],
  'Your data may be used to train AI models': ['May', 'some'],
  'Your content is processed to train models': ['Yes', 'yes'],
  'May use de-identified chats to improve its services': ['May', 'some'],
  'Data is used to improve its AI models': ['Yes', 'yes'],
  'De-identified chats may be used for training': ['May', 'some'],
  // Can you opt out of training
  'You can turn it off for new chats': ['Yes', 'yes'],
  'Opt out in account settings; flagged or reported chats are still used': ['Yes', 'yes'],
  'You control it in Gemini History': ['Yes', 'yes'],
  'Privacy options control some uses of your content': ['Partly', 'some'],
  'Logged in, you choose whether it trains on your content': ['Logged in', 'some'],
  'Turn off “Improve the model for everyone”': ['Yes', 'yes'],
  'Opt out by emailing privacy@qwen.com; feedback is still used': ['By email', 'some'],
  'Opt out from your account': ['Yes', 'yes'],
  // How long chats are kept
  'Kept until you delete them': ['Until deleted', 'info'],
  'For as long as reasonably necessary': ['As needed', 'info'],
  'Auto-deleted after 18 months by default': ['18 months', 'info'],
  'As long as necessary for the services you use': ['As needed', 'info'],
  'While there is an ongoing business need': ['As needed', 'info'],
  'Your inputs are kept as long as you have an account': ['Life of account', 'info'],
  'As long as necessary for its stated purposes': ['As needed', 'info'],
  'As long as necessary for the service': ['As needed', 'info'],
  'Kept until you delete the chat or your account': ['Until deleted', 'info'],
  // Kept after you delete
  'Removed within 30 days, with exceptions': ['Up to 30 days', 'info'],
  'Gone from your history at once, from its back-end within 30 days': ['Up to 30 days', 'info'],
  'Human-reviewed chats kept up to 3 years after you delete': ['Up to 3 years', 'info'],
  "Deleting chats or your account may not delete Meta's copy": ['May keep', 'some'],
  'Deleted within 30 days, with legal and safety exceptions': ['Up to 30 days', 'info'],
  'Some data kept after account deletion, as laws require': ['Some', 'some'],
  'In many cases kept for legal or business reasons': ['Often', 'some'],
  'Some data may be kept after account deletion': ['Some', 'some'],
  'Account data kept 1 year after you delete your account': ['1 year', 'info'],
  // Human review
  'Human review is used to find content that breaks its terms': ['Yes', 'yes'],
  'Some chats are reviewed by humans': ['Yes', 'yes'],
  'Chats may be reviewed, including by humans': ['May', 'some'],
  'Your data may be processed by humans': ['May', 'some'],
  'Staff may review your content': ['May', 'some'],
  'Reviews how you use it by technical means': ['Automated', 'info'],
  'No manual review, except for security, abuse, debugging or law': ['Limited', 'some'],
  'Authorized staff may access it for their jobs': ['May', 'some'],
  // Saved facts and personalization across chats
  'Can remember details between chats; your choice': ['Yes', 'yes'],
  'Can remember facts and preferences across chats': ['Yes', 'yes'],
  'The AIs may keep and use what you tell them': ['May', 'some'],
  'Can use your chat history to personalize, in some markets': ['Some markets', 'some'],
  'Personalized for over-18s who sign in with X': ['Some users', 'some'],
  'Learns your preferences across sessions': ['Yes', 'yes'],
  'Keeps details from your chats for future replies': ['Yes', 'yes'],
  'Personalized answers based on your past chats': ['Yes', 'yes'],
  // Used for ads
  'Past chats shape your ads when ad personalization is on': ['When on', 'some'],
  "Doesn't sell your data as the law defines it; you can opt out of ad sharing": ['Opt-out', 'some'],
  'Not used for ads by default': ['Not by default', 'no'],
  'Prompts are used for relevant advertising': ['Yes', 'yes'],
  'Cookie data may be used for targeted ads': ['Cookies', 'some'],
  'Says it does no targeted advertising': ['No', 'no'],
  'Third parties may use shared data for tailored ads': ['May', 'some'],
  'Device info shared with ad partners to promote Qwen': ['Device info', 'some'],
  'No targeted advertising in the past 12 months, in US-law terms': ['No', 'no'],
  // Shared with third parties
  'Disclosed to vendors and service providers': ['Yes', 'yes'],
  'Disclosed to service providers and business partners': ['Yes', 'yes'],
  'Not shared outside Google, except in listed cases': ['Limited', 'some'],
  'Shared with select partners such as search engines': ['Yes', 'yes'],
  'Shared with affiliates and vendors working for Microsoft': ['Yes', 'yes'],
  'Parts of your input go to Brave for search': ['Yes', 'yes'],
  'Input keywords go to third-party search APIs': ['Yes', 'yes'],
  'Shared with third parties to measure its ads': ['Yes', 'yes'],
  'Chats are sent to Alibaba Cloud (Singapore) for processing': ['Yes', 'yes'],
  'May be shared with service providers': ['May', 'some'],
  // Export your data
  'Export it from your data controls': ['Yes', 'yes'],
  'You can request a copy, with exceptions': ['On request', 'some'],
  'You can export a copy': ['Yes', 'yes'],
  'Portable copy on request, depending on where you live': ['Some places', 'some'],
  'Export or delete activity history in the privacy dashboard': ['Yes', 'yes'],
  'You can request a portable copy': ['On request', 'some'],
  'Copy or delete chat history in settings': ['Yes', 'yes'],
  'Export or delete it in account settings': ['Yes', 'yes'],
  'You can request a copy of your data': ['On request', 'some'],
  'Export your data anytime from your account': ['Yes', 'yes'],
  // Delete your account
  'You can delete chats or your whole account': ['Yes', 'yes'],
  'Close your account by emailing support': ['By email', 'some'],
  'Delete your account anytime in Google Account settings': ['Yes', 'yes'],
  'Read the Privacy Center before deleting your account': ['Yes', 'yes'],
  'Close your account on the Microsoft account website': ['Yes', 'yes'],
  'Close your account anytime': ['Yes', 'yes'],
  "Account deletion can't be undone": ['Yes', 'yes'],
  'Delete it under My Account': ['Yes', 'yes'],
  'Delete your account in Qwen Settings': ['Yes', 'yes'],
  'Delete your account anytime': ['Yes', 'yes'],
  // Where data is stored
  'Outside the EEA, including the United States': ['US and more', 'info'],
  'Transferred to servers in the US and other non-EEA countries': ['US and more', 'info'],
  'May be processed on servers outside your country': ['Worldwide', 'info'],
  'Usually your region or the US, often backed up in another region': ['Region or US', 'info'],
  'All processed in the United States': ['US', 'info'],
  "Stored in the People's Republic of China": ['China', 'info'],
  'May be stored outside your country, including the US': ['US and more', 'info'],
  'Stored in Singapore': ['Singapore', 'info'],
  'Mostly EU providers; non-EU in exceptional cases': ['Mostly EU', 'info'],
  // Minimum age
  "13+; under 18 needs a parent's permission": ['13+', 'info'],
  '18+': ['18+', 'info'],
  "Parent's permission needed if you're under the age to manage your own account": ['Varies', 'info'],
  '13+, higher where your country requires': ['13+', 'info'],
  '13+, older in some countries': ['13+', 'info'],
  "13+; ages 13 to 17 need a parent's permission": ['13+', 'info'],
  "Mainly for adults; under 18 needs a guardian's consent": ['Mainly 18+', 'info'],
  "18+ from 1 Jan 2027, or your country's age of adulthood": ['18+ from 2027', 'info'],
  '18+, or your local minimum if higher': ['18+', 'info'],
  "13+; minors need a guardian's permission where required": ['13+', 'info'],
};

export function chip(cell: Cell): { text: string; tone: Tone } {
  if (cell.status === 'missing') return { text: 'Not stated', tone: 'missing' };
  if (cell.status === 'changed') return { text: 'Changed', tone: 'changed' };
  const [text, tone] = CHIPS[cell.label] ?? ['Quoted', 'info'];
  return { text, tone };
}

// ---------- diffs ----------

const tokens = (text: string) => text.split(/(?<=\s)(?=\S)/);
const wordCount = (text: string) => text.split(/\s+/).filter(Boolean).length;

/** A word diff of two versions of one sentence, in the segments watch-changes.json uses. */
export function wordDiff(before: string, after: string): Seg[] {
  const a = tokens(before);
  const b = tokens(after);
  const same = (i: number, j: number) => a[i].trim() === b[j].trim();
  // lcs[i][j]: longest common run of words in a[i..] and b[j..].
  const lcs = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      lcs[i][j] = same(i, j) ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const out: { op: 'same' | 'removed' | 'added'; text: string }[] = [];
  const push = (op: 'same' | 'removed' | 'added', text: string) => {
    const last = out.at(-1);
    if (last?.op === op) last.text += text;
    else out.push({ op, text });
  };
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && same(i, j)) {
      const word = b[j].trimEnd();
      const [gapA, gapB] = [a[i].slice(word.length), b[j].slice(word.length)];
      push('same', gapA === gapB ? b[j] : word);
      // The last word of one sentence has no space after it while the other sentence goes on.
      if (gapA !== gapB) {
        if (gapA) push('removed', gapA);
        if (gapB) push('added', gapB);
      }
      i++;
      j++;
    } else if (i < a.length && (j === b.length || lcs[i + 1][j] >= lcs[i][j + 1])) {
      push('removed', a[i++]);
    } else {
      push('added', b[j++]);
    }
  }
  return out;
}

// Inline only when most words survive; two unrelated sentences read better as before and after.
function paragraphsOf(before: string | undefined, after: string | undefined): Seg[][] {
  if (before === undefined) return after === undefined ? [] : [[{ op: 'added', text: after }]];
  if (after === undefined) return [[{ op: 'removed', text: before }]];
  const diff = wordDiff(before, after);
  const kept = diff.reduce((n, seg) => n + (seg.op === 'same' ? wordCount(seg.text) : 0), 0);
  if (kept >= 0.5 * Math.max(wordCount(before), wordCount(after))) return [diff];
  return [[{ op: 'removed', text: before }], [{ op: 'added', text: after }]];
}

export function notableDiff(item: Notable): Seg[][] {
  const length = Math.max(item.before.length, item.after.length);
  return Array.from({ length }, (_, k) => paragraphsOf(item.before[k], item.after[k])).flat();
}

// ---------- the change feed ----------

export interface FeedItem extends Change {
  app: string;
  document: string;
}

const ALL: FeedItem[] = CHANGES.documents
  .flatMap((doc) => doc.changes.map((change) => ({ ...change, app: doc.app, document: doc.document })))
  .sort((x, y) => y.otaFetchedAt.localeCompare(x.otaFetchedAt));
export const CHANGE_COUNT = ALL.length;
export const LEAD = NOTABLE[0];
export const NOTABLE_BY_DATE = [...NOTABLE].sort((x, y) => y.date.localeCompare(x.date));
const NOTABLE_COMMITS = new Set(NOTABLE.map((item) => item.commit));

const textOf = (paragraph: Seg[]) => paragraph.map((seg) => (seg.op === 'cut' ? ' ' : seg.text)).join('');
// Most edits bump a "Last updated" line, which says nothing about what changed.
const DATE_LINE = /^(?:last\s+)?(?:updated|modified|effective)\b/i;
export const telling = (change: Change) =>
  change.paragraphs.filter((paragraph) => !DATE_LINE.test(textOf(paragraph).trim()));

/** Words really added or removed: a word removed in one place and added in another (a new case, a move) cancels out. */
export function netChange(paragraphs: Seg[][]): number {
  const tally = new Map<string, number>();
  for (const seg of paragraphs.flat()) {
    if (seg.op !== 'removed' && seg.op !== 'added') continue;
    for (const word of seg.text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
      tally.set(word, (tally.get(word) ?? 0) + (seg.op === 'added' ? 1 : -1));
  }
  return [...tally.values()].reduce((n, count) => n + Math.abs(count), 0);
}

/** Changed words outside date lines, plus the paragraphs the build left out. */
export const weight = (change: Change) => netChange(telling(change)) + 10 * change.moreParagraphs;

const changedChars = (paragraph: Seg[]) =>
  paragraph.reduce((n, seg) => n + (seg.op === 'removed' || seg.op === 'added' ? seg.text.length : 0), 0);
/** The two paragraphs that change the most, in reading order. */
export function excerpt(change: Change): Seg[][] {
  const paragraphs = telling(change);
  const top = new Set([...paragraphs].sort((x, y) => changedChars(y) - changedChars(x)).slice(0, 2));
  return paragraphs.filter((paragraph) => top.has(paragraph));
}

// The latest real edits to the documents the matrix quotes, one per app and day, leaving out the ten above.
const QUOTED = new Set(
  WATCH.apps.flatMap((app) =>
    app.cells.flatMap((cell) => (cell.document ? [`${app.id}:${cell.document}`] : [])),
  ),
);
export function latest(count: number): FeedItem[] {
  const seen = new Set<string>();
  return ALL.filter((change) => {
    const key = `${change.app}:${change.otaFetchedAt.slice(0, 10)}`;
    const keep =
      !NOTABLE_COMMITS.has(change.commit) &&
      QUOTED.has(`${change.app}:${change.document}`) &&
      weight(change) >= 12 &&
      netChange(excerpt(change)) >= 3 &&
      !seen.has(key);
    if (keep) seen.add(key);
    return keep;
  }).slice(0, count);
}

export interface AppChanges {
  app: WatchApp;
  /** Every change in the window, newest first. */
  changes: FeedItem[];
  /** The history of every document of the app on Open Terms Archive. */
  history: string;
  /** The newest version on record of any document quoted in the matrix. */
  newest: string | null;
}

export const BY_APP: AppChanges[] = WATCH.apps.map((app) => {
  const doc = CHANGES.documents.find((entry) => entry.app === app.id);
  const dates = app.cells.flatMap((cell) => (cell.otaFetchedAt ? [cell.otaFetchedAt] : [])).sort();
  return {
    app,
    changes: ALL.filter((change) => change.app === app.id),
    // .../commits/main/<service>/<document>.md -> .../commits/main/<service>
    history: (doc ?? CHANGES.documents[0]).history.replace(/\/[^/]+$/, ''),
    newest: dates.at(-1) ?? null,
  };
});
export const isNotable = (commit: string) => NOTABLE_COMMITS.has(commit);

/** Where a date falls in the window, from 0 to 1. */
export const position = (iso: string) =>
  (Date.parse(iso) - Date.parse(WINDOW.from)) / (Date.parse(WINDOW.to) - Date.parse(WINDOW.from));

// ---------- fixes ----------

/** Which fix answers which question, for the four apps that have fixes. */
export const FIX_FOR: Record<string, string> = {
  training: 'training',
  opt_out: 'training',
  personalization: 'saved_facts',
  retention: 'delete_chats',
  after_delete: 'delete_chats',
  export: 'export',
};

export const host = (url: string) => new URL(url).hostname.replace(/^www\./, '');
