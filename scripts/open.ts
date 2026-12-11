// Opens a built tool: moves it from Soon to Live on the board with the next version and a UTC date, and writes its
// changelog entry. The next build links it in the nav, footer and 404 page, drops its noindex and lists it in the
// sitemap; the Shell drops its preview bar.
//   node scripts/open.ts clean               today, UTC
//   node scripts/open.ts clean 2026-12-10    a given date
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

interface Item {
  id?: string;
  title: string;
  text: string;
  href?: string | null;
  test?: string;
  changelog?: string;
  [key: string]: unknown;
}
interface Release {
  version: string;
  title: string;
  date: string;
  items: { tag: string; text: string }[];
}
export interface Board {
  updated: string;
  live: Item[];
  soon: Item[];
  changelog: Release[];
  [key: string]: unknown;
}

/** The next minor version after the newest release: v1.0 -> v1.1, v1.9 -> v1.10. */
export function nextVersion(board: Board): string {
  const [major = 1, minor = 0] = (board.changelog[0]?.version ?? 'v1.0').slice(1).split('.').map(Number);
  return `v${major}.${minor + 1}`;
}

export function openTool(board: Board, id: string, date: string): Board {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`The date must be YYYY-MM-DD, not "${date}".`);
  // A day that doesn't exist (2026-02-31) would show as another one, and a day before the newest release would put
  // the changelog out of order.
  const real = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(real.getTime()) || real.toISOString().slice(0, 10) !== date)
    throw new Error(`"${date}" is not a real date.`);
  const last = board.changelog[0]?.date;
  if (last && date < last) throw new Error(`${date} is before the last release (${last}).`);
  const at = board.soon.findIndex((item) => item.id === id);
  const built = board.soon.filter((item) => item.href).map((item) => item.id);
  if (at < 0)
    throw new Error(`No built tool "${id}" under Soon. Built and waiting: ${built.join(', ') || 'none'}.`);
  const { changelog, ...item } = board.soon[at] as Item;
  if (!item.href || !item.test || !changelog)
    throw new Error(`"${id}" needs an href, a test and a changelog line before it can open.`);
  const version = nextVersion(board);
  return {
    ...board,
    updated: date,
    live: [...board.live, { ...item, version, date }],
    soon: board.soon.filter((_, index) => index !== at),
    changelog: [
      { version, title: item.title, date, items: [{ tag: 'New', text: changelog }] },
      ...board.changelog,
    ],
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [id, date = new Date().toISOString().slice(0, 10)] = process.argv.slice(2);
  if (!id) throw new Error('Usage: node scripts/open.ts <id> [YYYY-MM-DD]');
  const file = new URL('../src/data/board.json', import.meta.url);
  const board = openTool(JSON.parse(readFileSync(file, 'utf8')), id, date);
  writeFileSync(file, `${JSON.stringify(board, null, 2)}\n`);
  const live = board.live.at(-1);
  console.log(`Opened ${live?.title} as ${live?.version} on ${date}. Next: lint, test, e2e, deploy.`);
}
