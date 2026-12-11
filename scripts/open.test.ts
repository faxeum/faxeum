import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hrefs } from '../vite.config.ts';
import { type Board, nextVersion, openTool } from './open.ts';

const board = (): Board =>
  JSON.parse(readFileSync(new URL('../src/data/board.json', import.meta.url), 'utf8'));
// The real board plus one built tool waiting under Soon, so these tests still run once every real tool is open.
const DEMO = {
  id: 'demo',
  title: 'Demo',
  text: 'A demo.',
  href: '/demo/',
  test: 'e2e/demo.spec.ts',
  changelog: 'Demo.',
};
const waiting = (): Board => ({ ...board(), soon: [DEMO, ...board().soon] });

describe('open.ts', () => {
  it('moves a built tool from Soon to Live with the next version, the date and a changelog entry', () => {
    const before = waiting();
    const tool = before.soon.find((item) => item.href);
    if (!tool?.id) throw new Error('board.json has no built tool under Soon');
    const after = openTool(before, tool.id, '2099-12-31');
    expect(after.soon.some((item) => item.id === tool.id)).toBe(false);
    expect(after.live.at(-1)).toMatchObject({
      id: tool.id,
      href: tool.href,
      test: tool.test,
      date: '2099-12-31',
    });
    expect(after.live.at(-1)).not.toHaveProperty('changelog');
    expect(after.changelog[0]).toEqual({
      version: nextVersion(before),
      title: tool.title,
      date: '2099-12-31',
      items: [{ tag: 'New', text: tool.changelog }],
    });
    expect(after.updated).toBe('2099-12-31');
    expect(after.changelog.slice(1)).toEqual(before.changelog);
  });

  it('counts versions up from the newest release', () => {
    const b = board();
    expect(nextVersion({ ...b, changelog: [{ version: 'v1.0', title: '', date: '', items: [] }] })).toBe(
      'v1.1',
    );
    expect(nextVersion({ ...b, changelog: [{ version: 'v1.9', title: '', date: '', items: [] }] })).toBe(
      'v1.10',
    );
  });

  it('refuses what is not built, and a bad date', () => {
    const b = waiting();
    expect(() => openTool(b, 'nope', '2099-12-31')).toThrow(/No built tool "nope"/);
    expect(() => openTool(b, 'demo', '10 Dec')).toThrow(/YYYY-MM-DD/);
  });

  it('refuses a day that does not exist, or one before the newest release', () => {
    const b = waiting();
    expect(() => openTool(b, 'demo', '2026-13-45')).toThrow(/not a real date/);
    expect(() => openTool(b, 'demo', '2026-02-31')).toThrow(/not a real date/);
    expect(() => openTool(b, 'demo', '2026-12-01')).toThrow(/before the last release/);
    // Two tools can open on the same day.
    expect(openTool(b, 'demo', b.changelog[0]?.date ?? '').changelog[0]?.version).toBe(nextVersion(b));
  });

  it('every built tool waiting under Soon has what it needs to open', () => {
    for (const item of board().soon.filter((entry) => entry.href)) {
      expect(item.id).toBeTruthy();
      expect(item.test).toMatch(/^e2e\/.+\.spec\.ts$/);
      expect(item.changelog).toBeTruthy();
      // The board links the test, and opening the tool links the page: both must be in the repo.
      expect(existsSync(new URL(`../${item.test}`, import.meta.url)), `${item.test} is missing`).toBe(true);
      expect(
        existsSync(new URL(`..${item.href}index.html`, import.meta.url)),
        `${item.href} has no page`,
      ).toBe(true);
    }
  });
});

describe('the build after every tool is open', () => {
  it('still lists hrefs from a board list in which no item has one', () => {
    // Shaped like board.json's Soon list once the last tool opens. Passed as a variable, as the build passes the
    // imported JSON: `npm run typecheck` fails on this call if hrefs() takes an all-optional type again.
    const allOpen = [
      { title: 'Watch more', text: 'Burn to add an app.', token: true },
      { title: 'Leak drill', text: 'Found a key?' },
    ];
    expect(hrefs(allOpen)).toEqual([]);
    const live = [
      { title: 'Clean paste', href: '/clean/' },
      { title: 'The 0-bytes meter', href: null },
    ];
    expect(hrefs(live)).toEqual(['/clean/']);
  });
});

// The release workflow's own script, run in a folder that holds a board the way a tag's checkout does.
const workflow = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
const notesScript = /node -e '([^']*)'/.exec(workflow)?.[1] ?? '';
function release(b: Board, tag: string): [string, string] {
  const dir = mkdtempSync(join(tmpdir(), 'faxeum-release-'));
  try {
    mkdirSync(join(dir, 'src/data'), { recursive: true });
    writeFileSync(join(dir, 'src/data/board.json'), JSON.stringify(b));
    execFileSync(process.execPath, ['-e', notesScript], { cwd: dir, env: { GITHUB_REF_NAME: tag } });
    return [readFileSync(join(dir, 'title.txt'), 'utf8'), readFileSync(join(dir, 'notes.md'), 'utf8')];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('the GitHub release a version tag makes', () => {
  it('has the changelog entry as notes, and a link to the page that release opened', () => {
    const opened = openTool(waiting(), 'demo', '2099-12-31');
    const version = nextVersion(waiting());
    expect(release(opened, version)).toEqual([
      `${version}: Demo`,
      '- Demo.\n\nTry it: https://faxeum.com/demo/\n',
    ]);
    // The launch opened several tools at once, so its notes link the site.
    expect(release(opened, 'v1.0')[1]).toMatch(/^- The audit[\s\S]*\n\nTry it: https:\/\/faxeum\.com\/\n$/);
  });
});
