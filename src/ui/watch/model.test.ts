import { describe, expect, test } from 'vitest';
import {
  ago,
  BY_APP,
  CHANGE_COUNT,
  CHIPS,
  chip,
  isNotable,
  isStale,
  latest,
  netChange,
  notableDiff,
  type Seg,
  WATCH,
  weight,
  wordDiff,
} from './model';
import { NOTABLE } from './notable';

const join = (segs: Seg[], keep: 'removed' | 'added') =>
  segs.map((seg) => (seg.op === 'same' || seg.op === keep ? seg.text : '')).join('');

describe('the matrix', () => {
  test('covers 10 apps and 12 questions, each answered once', () => {
    expect(WATCH.apps).toHaveLength(10);
    expect(WATCH.questions).toHaveLength(12);
    for (const app of WATCH.apps)
      expect(app.cells.map((cell) => cell.question)).toEqual(WATCH.questions.map((q) => q.id));
  });

  test('every quoted label has its own chip', () => {
    const labels = WATCH.apps.flatMap((app) =>
      app.cells.filter((c) => c.status !== 'missing').map((c) => c.label),
    );
    expect(labels.filter((label) => !(label in CHIPS))).toEqual([]);
  });

  test('a changed or missing cell never shows its old answer', () => {
    const cell = WATCH.apps[0].cells[0];
    expect(chip({ ...cell, status: 'changed' })).toEqual({ text: 'Changed', tone: 'changed' });
    expect(chip({ question: 'ads', label: 'x', status: 'missing' })).toEqual({
      text: 'Not stated',
      tone: 'missing',
    });
  });

  test('data goes stale 48 hours after the last check', () => {
    const checked = '2026-12-03T23:35:47Z';
    const at = (hours: number) => Date.parse(checked) + hours * 3_600_000;
    expect(isStale(checked, at(47.9))).toBe(false);
    expect(isStale(checked, at(48.1))).toBe(true);
    expect(ago(checked, at(8))).toBe('8 hours ago');
    expect(ago(checked, at(72))).toBe('3 days ago');
  });
});

describe('diffs', () => {
  test('a word diff rebuilds both sentences', () => {
    const [before, after] = [NOTABLE[0].before[0], NOTABLE[0].after[0]];
    const segs = wordDiff(before, after);
    expect(join(segs, 'removed')).toBe(before);
    expect(join(segs, 'added')).toBe(after);
    expect(segs).toContainEqual({ op: 'removed', text: '72 hours ' });
    expect(segs).toContainEqual({ op: 'added', text: 'around two months ' });
  });

  test('every notable change keeps its quotes whole', () => {
    for (const item of NOTABLE) {
      expect(WATCH.apps.some((app) => app.id === item.app)).toBe(true);
      expect(item.commit).toMatch(/^[0-9a-f]{40}$/);
      const paragraphs = notableDiff(item);
      expect(paragraphs.map((p) => join(p, 'removed')).filter((text) => text.trim())).toEqual(item.before);
      expect(paragraphs.map((p) => join(p, 'added')).filter((text) => text.trim())).toEqual(item.after);
    }
  });

  test('the lead quotes the words it puts in big type', () => {
    const lead = NOTABLE[0].lead;
    expect(lead).toBeDefined();
    expect(NOTABLE[0].before[0]).toContain(lead?.from);
    expect(NOTABLE[0].after[0]).toContain(lead?.to);
  });

  test('a date bump weighs nothing', () => {
    const bump: Seg[] = [
      { op: 'same', text: 'Last updated: ' },
      { op: 'removed', text: 'October 26,' },
      { op: 'added', text: 'November 16,' },
      { op: 'same', text: ' 2026' },
    ];
    expect(weight({ otaFetchedAt: '', commit: '', url: '', paragraphs: [bump], moreParagraphs: 0 })).toBe(0);
  });

  test('a change of case or of place changes nothing', () => {
    const recased: Seg[][] = [
      [{ op: 'removed', text: 'PLEASE READ THE ARBITRATION CLAUSE.' }],
      [{ op: 'added', text: 'Please read the arbitration clause.' }],
    ];
    expect(netChange(recased)).toBe(0);
    expect(netChange([wordDiff('kept for 72 hours and', 'kept for around two months and')])).toBe(5);
  });

  test('each app lists its own changes, and they add up', () => {
    expect(BY_APP.map((entry) => entry.app.id)).toEqual(WATCH.apps.map((app) => app.id));
    for (const entry of BY_APP) for (const change of entry.changes) expect(change.app).toBe(entry.app.id);
    expect(BY_APP.reduce((sum, entry) => sum + entry.changes.length, 0)).toBe(CHANGE_COUNT);
    for (const change of latest(6)) expect(isNotable(change.commit)).toBe(false);
  });
});
