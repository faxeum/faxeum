// Builds the watch from the GenAI Governance Archive that Open Terms Archive records (ODC-By 1.0):
//   src/data/watch.json          one vendor quote per app and question, checked against the latest version
//   src/data/watch-changes.json  word diffs of the changes recorded in the 90 days before the latest record
// It reads local clones only (see .github/workflows/watch.yml) and the output depends on nothing else,
// so a run without a new record leaves both files unchanged. The one exception is the staleness rule:
// if Open Terms Archive itself stops running, every document turns "unchecked".
//
// Usage, from web/: node scripts/watch/build.ts   (clones are read from ../.cache, or from $OTA_DIR)

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

type Op = '=' | '-' | '+';
// A paragraph of watch-changes.json: runs of unchanged, removed and added words, and cuts.
export type Seg = { op: 'same' | 'removed' | 'added'; text: string } | { op: 'cut' };
const OP_NAMES = { '=': 'same', '-': 'removed', '+': 'added' } as const;
export type Freshness = { state: 'live' | 'unreachable' | 'unchecked'; since: string | null };
type Anchor = { doc: string; url?: string; quote: string; label: string };
type Anchors = {
  questions: { id: string; text: string }[];
  // `formerly`: names Open Terms Archive filed the same app under before; their versions still count.
  apps: {
    id: string;
    name: string;
    service: string;
    formerly?: string[];
    cells: Record<string, Anchor | null>;
  }[];
};
type Version = { sha: string; date: string; path: string };
type Doc = { path: string; sources: string[]; versions: Version[]; freshness: Freshness };

const HERE = fileURLToPath(new URL('.', import.meta.url));
const WEB = resolve(HERE, '../..');
const CACHE = resolve(process.env.OTA_DIR ?? join(WEB, '../.cache'));
const VERSIONS = join(CACHE, 'genai-eu-versions');
const TRACKING = join(CACHE, 'genai-eu-tracking-results');
const DECLARATIONS = join(CACHE, 'genai-eu-declarations');
const VERSIONS_URL = 'https://github.com/OpenTermsArchive/genai-eu-versions';
const DAY = 86_400_000;
const WINDOW_DAYS = 90;
const NOT_STATED = 'Not stated in the documents watched';
// User or system git config (diff.algorithm, wordRegex, log.date...) must not change the output.
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };

export const SOURCE = {
  credit:
    'Contains information from the GenAI Governance Archive (Platform Governance Archive, ZeMKI, University of Bremen), collected with Open Terms Archive, which is made available under the ODC Attribution License.',
  database: VERSIONS_URL,
  openTermsArchive: 'https://opentermsarchive.org',
  license: 'https://opendatacommons.org/licenses/by/1-0/',
};

// Format characters (soft hyphens, zero-width spaces, word joiners) are invisible on the page.
export function squash(text: string): string {
  return text
    .replace(/\p{Cf}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// One line of OTA markdown -> the words a reader sees on the vendor's page.
export function plainLine(line: string): string {
  if (/^[\s|:=*_-]*$/.test(line)) return '';
  // A table row reads as its cells side by side.
  const text = /^\s*\|/.test(line) ? line.replace(/(?<!\\)\|/g, ' ') : line;
  return squash(
    text
      .replace(/^\s*(?:[*+-]|\d+\.)\s+/, '')
      .replace(/^\s*#{1,6}\s+/, '')
      .replace(/^\s*>\s?/, '')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, '')
      .replace(/(?<!\\)[*_]+/g, '')
      .replace(/\\(.)/g, '$1'),
  );
}

export function plain(markdown: string): string[] {
  return markdown.split('\n').map(plainLine).filter(Boolean);
}

// Paragraphs are joined with a space, so a quote may run across a list or table boundary.
export function contains(paragraphs: string[], quote: string): boolean {
  return paragraphs.join(' ').includes(squash(quote));
}

// `git diff --word-diff=porcelain` output -> changed paragraphs, each a list of [op, text].
export function parsePorcelain(output: string): [Op, string][][] {
  const paragraphs: [Op, string][][] = [];
  let paragraph: [Op, string][] = [];
  let inHunk = false;
  // Porcelain keeps the after-text's spacing, so a deleted word can lose the space that separated
  // it from its neighbour; give it back so the before-text doesn't glue words together.
  const flush = () => {
    paragraph.forEach((segment, i) => {
      const [prev, next] = [paragraph[i - 1], paragraph[i + 1]];
      if (segment[0] !== '-') return;
      if (prev && !/\s$/.test(prev[1])) segment[1] = ` ${segment[1]}`;
      else if (next?.[0] === '=' && !/^\s/.test(next[1])) segment[1] = `${segment[1]} `;
    });
    if (paragraph.some(([op]) => op !== '=')) paragraphs.push(paragraph);
    paragraph = [];
  };
  for (const line of output.split('\n')) {
    if (line.startsWith('@@')) inHunk = true;
    if (!inHunk || line.startsWith('@@') || line === '~') {
      flush();
    } else if (line[0] === ' ' || line[0] === '-' || line[0] === '+') {
      const op: Op = line[0] === ' ' ? '=' : (line[0] as Op);
      const last = paragraph.at(-1);
      if (last?.[0] === op) last[1] += line.slice(1);
      else paragraph.push([op, line.slice(1)]);
    }
  }
  flush();
  return paragraphs;
}

const words = (text: string) => text.split(/(?<=\s)(?=\S)/);

// Keeps `context` words of unchanged text around each change and the first `maxChange` words of
// each change; a cut marks what was left out.
export function trimParagraph(segments: [Op, string][], context = 12, maxChange = 60): Seg[] {
  const out: Seg[] = [];
  const cut: Seg = { op: 'cut' };
  segments.forEach(([op, text], i) => {
    const w = words(text);
    const run = (part: string): Seg => ({ op: OP_NAMES[op], text: part });
    const head = (n: number) => run(w.slice(0, n).join(''));
    const tail = (n: number) => run(w.slice(-n).join(''));
    if (op !== '=') {
      out.push(head(maxChange));
      if (w.length > maxChange) out.push(cut);
    } else if (i === 0 && w.length > context) {
      out.push(cut, tail(context));
    } else if (i === segments.length - 1 && w.length > context) {
      out.push(head(context), cut);
    } else if (i > 0 && i < segments.length - 1 && w.length > 2 * context) {
      out.push(head(context), cut, tail(context));
    } else {
      out.push(run(text));
    }
  });
  return out;
}

export function wordDiff(before: string[], after: string[]): [Op, string][][] {
  const dir = mkdtempSync(join(tmpdir(), 'watch-'));
  try {
    writeFileSync(join(dir, 'a'), `${before.join('\n')}\n`);
    writeFileSync(join(dir, 'b'), `${after.join('\n')}\n`);
    const diff = spawnSync(
      'git',
      ['diff', '--no-index', '--no-color', '--no-ext-diff', '--word-diff=porcelain', '-U0', 'a', 'b'],
      { cwd: dir, encoding: 'utf8', env: GIT_ENV, maxBuffer: 1 << 28 },
    );
    if (diff.status !== 0 && diff.status !== 1) throw new Error(`git diff failed: ${diff.stderr}`);
    return parsePorcelain(diff.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Nothing stale is ever "live": a document is live only while Open Terms Archive is running and
// its latest run fetched the document.
export function freshness(input: {
  declared: boolean;
  status?: string;
  failingSince?: string | null;
  endedAt?: string | null;
  lastRun: string;
  now: number;
}): Freshness {
  if (!input.declared) return { state: 'unchecked', since: input.endedAt ?? null };
  if (input.status === 'failed') return { state: 'unreachable', since: input.failingSince ?? null };
  if (input.status !== 'ok') return { state: 'unchecked', since: null };
  if (input.now - Date.parse(input.lastRun) > 2 * DAY) return { state: 'unchecked', since: input.lastRun };
  return { state: 'live', since: null };
}

// A link that opens the vendor's page scrolled to the quote, where the browser supports it.
export function textFragment(url: string, quote: string): string {
  const enc = (text: string) => encodeURIComponent(text).replace(/-/g, '%2D');
  const w = squash(quote).split(' ');
  const text =
    w.length > 10 ? `${enc(w.slice(0, 5).join(' '))},${enc(w.slice(-5).join(' '))}` : enc(w.join(' '));
  return `${url}${url.includes('#') ? '' : '#'}:~:text=${text}`;
}

const utc = (date: string) => new Date(date).toISOString().replace(/\.\d+Z$/, 'Z');
const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');
const blobUrl = (sha: string, path: string) => `${VERSIONS_URL}/blob/${sha}/${encodePath(path)}`;
const commitUrl = (sha: string) => `${VERSIONS_URL}/commit/${sha}`;
const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const writeJson = (path: string, data: unknown) => writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);

function git(repo: string, ...args: string[]): string {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', env: GIT_ENV, maxBuffer: 1 << 28 });
}

// A partial clone fetches each missing blob on first read, one request each; ask for them all at once.
function prefetch(repo: string, oids: string[]) {
  const check = spawnSync('git', ['-C', repo, 'cat-file', '--batch-check'], {
    input: `${oids.join('\n')}\n`,
    encoding: 'utf8',
    env: { ...GIT_ENV, GIT_NO_LAZY_FETCH: '1' },
  });
  const missing = check.stdout
    .split('\n')
    .filter((line) => line.endsWith(' missing'))
    .map((line) => line.split(' ')[0]);
  for (let i = 0; i < missing.length; i += 500) {
    git(
      repo,
      '-c',
      'fetch.negotiationAlgorithm=noop',
      'fetch',
      '--quiet',
      '--no-tags',
      '--no-write-fetch-head',
      '--recurse-submodules=no',
      '--filter=blob:none',
      'origin',
      ...missing.slice(i, i + 500),
    );
  }
}

function loadDoc(service: string, formerly: string[], name: string, lastRun: string, now: number): Doc {
  const path = `${service}/${name}.md`;
  // Newest first, across every name the service has had.
  const versions = [service, ...formerly]
    .flatMap((owner) => {
      const at = `${owner}/${name}.md`;
      return git(VERSIONS, 'log', '--format=%H%x09%aI', '--', at)
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          const [sha, date] = line.split('\t');
          return { sha, date: utc(date), path: at };
        });
    })
    .sort((a, b) => b.date.localeCompare(a.date));
  if (!versions.length) throw new Error(`No OTA versions for ${path}`);
  const declaration = readJson(join(DECLARATIONS, 'declarations', `${service}.json`)).terms[name];
  let sources: string[] = [];
  let endedAt: string | null = null;
  let tracking: { status?: string } = {};
  let failingSince: string | null = null;
  if (declaration) {
    sources = declaration.combine
      ? declaration.combine.map((part: { fetch: string }) => part.fetch)
      : [declaration.fetch];
    const trackingFile = join(TRACKING, service, `${name}.json`);
    if (existsSync(trackingFile)) tracking = readJson(trackingFile);
    if (tracking.status === 'failed') {
      const start = git(
        TRACKING,
        'log',
        '-1',
        '--format=%aI',
        '--grep=^Record tracking failure of',
        '--',
        `${service}/${name}.json`,
      );
      failingSince = start.trim() ? utc(start.trim()) : null;
    }
  } else {
    const historyFile = join(DECLARATIONS, 'declarations', `${service}.history.json`);
    const history: { validUntil?: string; fetch?: string; combine?: { fetch: string }[] }[] = existsSync(
      historyFile,
    )
      ? (readJson(historyFile)[name] ?? [])
      : [];
    const last = history.at(-1);
    if (last) sources = last.combine ? last.combine.map((part) => part.fetch) : [last.fetch ?? ''];
    const ends = history.map((entry) => entry.validUntil).filter((date): date is string => Boolean(date));
    endedAt = ends.length ? utc(ends.sort().at(-1) as string) : versions[0].date;
  }
  const state = freshness({
    declared: Boolean(declaration),
    status: tracking.status,
    failingSince,
    endedAt,
    lastRun,
    now,
  });
  return { path, sources, versions, freshness: state };
}

function buildWatch(anchors: Anchors, lastRun: string, now: number) {
  const docs = new Map<string, Doc>();
  const texts = new Map<string, string[]>();
  const textOf = (version: Version) => {
    const key = `${version.sha}:${version.path}`;
    if (!texts.has(key)) texts.set(key, plain(git(VERSIONS, 'show', key)));
    return texts.get(key) as string[];
  };
  const errors: string[] = [];
  const apps = anchors.apps.map((app) => ({
    id: app.id,
    name: app.name,
    cells: anchors.questions.map((question) => {
      const anchor = app.cells[question.id];
      if (anchor === undefined) {
        errors.push(`${app.id}/${question.id}: no entry (use null for "not stated")`);
        return null;
      }
      if (anchor === null) return { question: question.id, label: NOT_STATED, status: 'missing' };
      const key = `${app.service}/${anchor.doc}`;
      if (!docs.has(key)) docs.set(key, loadDoc(app.service, app.formerly ?? [], anchor.doc, lastRun, now));
      const doc = docs.get(key) as Doc;
      const url = anchor.url ?? (doc.sources.length === 1 ? doc.sources[0] : '');
      if (!doc.sources.includes(url)) {
        errors.push(`${app.id}/${question.id}: url must be one of ${doc.sources.join(' ')}`);
        return null;
      }
      const index = doc.versions.findIndex((version) => contains(textOf(version), anchor.quote));
      if (index < 0) {
        errors.push(`${app.id}/${question.id}: quote not found in any version of ${doc.path}`);
        return null;
      }
      const found = doc.versions[index];
      const removedIn = index > 0 ? doc.versions[index - 1] : null;
      return {
        question: question.id,
        label: anchor.label,
        status: removedIn ? 'changed' : 'ok',
        quote: squash(anchor.quote),
        document: anchor.doc,
        vendorUrl: url,
        vendorLink: textFragment(url, anchor.quote),
        otaVersionUrl: blobUrl(found.sha, found.path),
        otaFetchedAt: found.date,
        ...(removedIn && { changedAt: removedIn.date, changeUrl: commitUrl(removedIn.sha) }),
        ...doc.freshness,
      };
    }),
  }));
  if (errors.length) throw new Error(`anchors.json:\n  ${errors.join('\n  ')}`);
  // A deployed page outlives its build: it should stop showing "live" once checkedAt is 48 hours old.
  return { source: SOURCE, checkedAt: lastRun, questions: anchors.questions, apps };
}

function buildChanges(anchors: Anchors) {
  const services = anchors.apps.flatMap((app) =>
    [app.service, ...(app.formerly ?? [])].map((name) => `${name}/`),
  );
  const to = utc(git(VERSIONS, 'log', '-1', '--format=%aI', '--', ...services).trim());
  const from = utc(new Date(Date.parse(to) - WINDOW_DAYS * DAY).toISOString());
  const log = git(
    VERSIONS,
    'log',
    '--format=%x01%H%x09%aI%x09%s',
    '--raw',
    '--no-abbrev',
    '--no-renames',
    '--',
    ...services,
  );
  const byPath = new Map<string, { sha: string; date: string; before: string; after: string }[]>();
  for (const block of log.split('\x01').slice(1)) {
    const [head, ...lines] = block.split('\n');
    const [sha, rawDate, subject] = head.split('\t');
    const date = utc(rawDate);
    if (!subject.startsWith('Record new changes of ') || date < from) continue;
    for (const line of lines) {
      if (!line.startsWith(':')) continue;
      const [meta, path] = line.split('\t');
      const [, , before, after] = meta.split(' ');
      if (/^0+$/.test(before)) continue;
      byPath.set(path, [...(byPath.get(path) ?? []), { sha, date, before, after }]);
    }
  }
  prefetch(
    VERSIONS,
    [...byPath.values()].flat().flatMap((change) => [change.before, change.after]),
  );
  const documents = anchors.apps.flatMap((app) => {
    // One entry per document; its files under the current name come first, then under former names.
    const files = new Map<string, string[]>();
    for (const owner of [app.service, ...(app.formerly ?? [])])
      for (const path of git(VERSIONS, 'ls-tree', '--name-only', 'HEAD', '--', `${owner}/`)
        .trim()
        .split('\n'))
        if (path.endsWith('.md')) {
          const name = path.slice(owner.length + 1, -3);
          files.set(name, [...(files.get(name) ?? []), path]);
        }
    return [...files.keys()].sort().map((document) => {
      const paths = files.get(document) as string[];
      return {
        app: app.id,
        document,
        history: `${VERSIONS_URL}/commits/main/${encodePath(paths[0] as string)}`,
        changes: paths
          .flatMap((path) => byPath.get(path) ?? [])
          .flatMap((change) => {
            const paragraphs = wordDiff(
              plain(git(VERSIONS, 'cat-file', 'blob', change.before)),
              plain(git(VERSIONS, 'cat-file', 'blob', change.after)),
            );
            if (!paragraphs.length) return [];
            return [
              {
                otaFetchedAt: change.date,
                commit: change.sha,
                url: commitUrl(change.sha),
                paragraphs: paragraphs.slice(0, 8).map((paragraph) => trimParagraph(paragraph)),
                moreParagraphs: Math.max(0, paragraphs.length - 8),
              },
            ];
          }),
      };
    });
  });
  return { source: SOURCE, window: { from, to }, documents };
}

function main() {
  const anchors: Anchors = readJson(join(HERE, 'anchors.json'));
  const run = readJson(join(TRACKING, 'run.json')).lastRun;
  const lastRun = utc(run.endDate ?? run.startDate);
  const watch = buildWatch(anchors, lastRun, Date.now());
  const changes = buildChanges(anchors);
  writeJson(join(WEB, 'src/data/watch.json'), watch);
  writeJson(join(WEB, 'src/data/watch-changes.json'), changes);
  const cells = watch.apps.flatMap((app) => app.cells);
  const count = (status: string) => cells.filter((cell) => cell?.status === status).length;
  const notLive = cells.filter((cell) => cell && 'state' in cell && cell.state !== 'live');
  const recorded = changes.documents.reduce((sum, doc) => sum + doc.changes.length, 0);
  console.log(
    `watch: ${count('ok')} ok, ${count('changed')} changed, ${count('missing')} not stated, ${notLive.length} not live`,
  );
  console.log(`changes: ${recorded} from ${changes.window.from} to ${changes.window.to}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
