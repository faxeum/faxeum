import { describe, expect, test } from 'vitest';
import { classify } from '../audit/classify';
import { buildCopy, type KeptFact } from '../copy/index';
import { compareCopies, comparisonFile, inOrder, wordMarks } from './compare';
import { parseCopy, type SinceCopy } from './read';
import { samCopies } from './sample';

const kept = (app: KeptFact['app'], text: string, extra: Partial<KeptFact> = {}): KeptFact => ({
  text,
  app,
  provenance: null,
  date: null,
  ...classify(text),
  ...extra,
});
const read = (facts: KeptFact[], day: Date, modified?: number): SinceCopy => ({
  ...parseCopy(buildCopy(facts, day).json),
  masked: 0,
  ...(modified === undefined ? {} : { modified }),
});

const NOV = new Date(2026, 10, 3, 12);
const DEC = new Date(2026, 11, 8, 12);

const EARLIER = read(
  [
    kept('chatgpt', 'Works as a product designer at a payments startup', { provenance: 'saved' }),
    kept('chatgpt', 'Has a golden retriever named Biscuit'),
    kept('chatgpt', 'Is training for the Lisbon half marathon in March', { date: '2025-11-02' }),
    kept('chatgpt', 'Gets migraines after short nights', { provenance: 'inferred' }),
    kept('claude', 'Is comparing mortgage offers from two banks'),
    kept('claude', 'Presents to the founders every other Friday'),
    kept('gemini', 'Prefers metric units'),
    kept('meta', 'Likes bouldering'),
    kept('meta', 'Is a night owl'),
  ],
  NOV,
);
const NEWER = read(
  [
    kept('chatgpt', 'works as a product designer at a payments startup.'),
    kept('chatgpt', 'Has a golden retriever named Biscuit'),
    kept('chatgpt', 'Is training for the Lisbon half marathon in March, three runs a week'),
    kept('chatgpt', 'Takes sertraline for anxiety', { provenance: 'inferred' }),
    kept('chatgpt', 'Is planning a trip to Japan in April'),
    kept('claude', 'Is comparing mortgage offers from two banks'),
    kept('claude', 'Signed a lease on a flat in Alfama'),
    kept('gemini', 'Prefers metric units'),
    kept('gemini', 'Is vegetarian', { provenance: 'inferred' }),
  ],
  DEC,
);

const texts = (facts: ReadonlyArray<{ text: string }>) => facts.map((fact) => fact.text);

describe('compareCopies', () => {
  const result = compareCopies(EARLIER, NEWER);
  const app = (id: string) => result.apps.find((changes) => changes.app === id);

  test('lists what each app added, dropped, reworded and kept', () => {
    expect(result.apps.map((changes) => changes.app)).toEqual(['chatgpt', 'claude', 'gemini']);
    expect(texts(app('chatgpt')?.added ?? [])).toEqual([
      'Takes sertraline for anxiety',
      'Is planning a trip to Japan in April',
    ]);
    expect(texts(app('chatgpt')?.gone ?? [])).toEqual(['Gets migraines after short nights']);
    expect(app('chatgpt')?.changed.map((pair) => [pair.was.text, pair.now.text])).toEqual([
      [
        'Is training for the Lisbon half marathon in March',
        'Is training for the Lisbon half marathon in March, three runs a week',
      ],
    ]);
    // case and punctuation don't make a fact new
    expect(app('chatgpt')?.kept).toBe(2);
    expect(app('claude')).toMatchObject({ kept: 1, changed: [] });
    expect(texts(app('claude')?.added ?? [])).toEqual(['Signed a lease on a flat in Alfama']);
    expect(texts(app('claude')?.gone ?? [])).toEqual(['Presents to the founders every other Friday']);
    expect(app('gemini')).toMatchObject({ gone: [], changed: [], kept: 1 });
  });

  test('adds it all up, sensitive and inferred facts called out', () => {
    expect(result).toMatchObject({
      days: 35,
      added: 4,
      gone: 2,
      changed: 1,
      kept: 4,
      sensitiveAdded: 1,
      inferredAdded: 2,
      sensitiveGone: 1,
    });
    expect(app('chatgpt')?.added[0]?.sensitive).toEqual(['health']);
    expect(result.topics).toEqual([
      { topic: 'health', added: 1, gone: 1, changed: 0 },
      { topic: 'places', added: 2, gone: 0, changed: 1 },
      { topic: 'work', added: 0, gone: 1, changed: 0 },
      { topic: 'habits', added: 1, gone: 0, changed: 0 },
    ]);
  });

  test('an app in only one copy is set aside, not counted as gone', () => {
    expect(result.onlyEarlier).toEqual([{ app: 'meta', facts: 2 }]);
    expect(result.onlyNewer).toEqual([]);
    const apart = compareCopies(
      read([kept('chatgpt', 'Has ADHD')], DEC),
      read([kept('meta', 'Is a night owl')], NOV),
    );
    expect(apart.onlyEarlier).toEqual([{ app: 'meta', facts: 1 }]);
    expect(apart.onlyNewer).toEqual([{ app: 'chatgpt', facts: 1 }]);
    expect(apart).toMatchObject({ apps: [], added: 0, gone: 0, kept: 0 });
  });

  test('the earlier copy is the one with the earlier date, whatever order they come in', () => {
    expect(compareCopies(NEWER, EARLIER)).toEqual(result);
    const morning = read([kept('chatgpt', 'Has ADHD')], DEC, 1000);
    const evening = read([kept('chatgpt', 'Has ADHD'), kept('chatgpt', 'Has a cat')], DEC, 2000);
    // same day: the file saved later is the new one
    expect(inOrder(evening, morning)).toEqual([morning, evening]);
    expect(compareCopies(evening, morning).added).toBe(1);
    const unsaved = { ...evening, modified: undefined };
    expect(inOrder(morning, { ...morning })[0]).toBe(morning);
    expect(inOrder(unsaved, { ...morning, modified: undefined })[1]).not.toBe(unsaved);
    // unless the page says which is which: copying a file can change its time, so the person may swap them
    expect(compareCopies(evening, morning, true)).toMatchObject({
      earlier: evening,
      newer: morning,
      added: 0,
      gone: 1,
    });
  });

  test('pairs a reworded fact only when most of its words match', () => {
    const pairs = (was: string[], now: string[]) =>
      compareCopies(
        read(
          was.map((text) => kept('chatgpt', text)),
          NOV,
        ),
        read(
          now.map((text) => kept('chatgpt', text)),
          DEC,
        ),
      ).apps[0]?.changed.map((pair) => pair.now.text);
    expect(pairs(['Lives in Lisbon'], ['Lives in Lisbon, Portugal'])).toEqual(['Lives in Lisbon, Portugal']);
    expect(pairs(['Holds some ETH on a Ledger Nano'], ['Holds some BTC on a Ledger Nano'])).toHaveLength(1);
    expect(pairs(['Is 29 years old'], ['Is 30 years old'])).toEqual([]);
    expect(pairs(['Has a dog named Biscuit'], ['Has a cat named Pixel'])).toEqual([]);
    expect(pairs(["I'm vegetarian"], ["I'm vegan"])).toEqual([]);
    // each fact pairs once, with its best match
    expect(
      pairs(
        ['Is training for a half marathon in March', 'Is training for a marathon'],
        ['Is training for a half marathon in March with a coach'],
      ),
    ).toEqual(['Is training for a half marathon in March with a coach']);
  });

  test('two copies with the same facts show no change', () => {
    const same = compareCopies(EARLIER, { ...EARLIER, created: '2026-12-08' });
    expect(same).toMatchObject({ added: 0, gone: 0, changed: 0, kept: 9, topics: [] });
  });
});

describe('wordMarks', () => {
  test('marks the words the other version lacks, joined into one run', () => {
    expect(wordMarks('Is training in March, three runs a week', 'Is training in March')).toEqual([
      { text: 'Is training in March, ', marked: false },
      { text: 'three runs a week', marked: true },
    ]);
    expect(wordMarks('Holds some ETH on a Ledger', 'Holds some BTC on a Ledger')).toEqual([
      { text: 'Holds some ', marked: false },
      { text: 'ETH', marked: true },
      { text: ' on a Ledger', marked: false },
    ]);
    expect(wordMarks('Lives in Lisbon.', 'lives in lisbon, portugal')).toEqual([
      { text: 'Lives in Lisbon.', marked: false },
    ]);
  });

  test('marks a small word only beside a changed one, or when small words are all that changed', () => {
    expect(wordMarks('for a flat in Alfama', 'for their first flat')).toEqual([
      { text: 'for a flat ', marked: false },
      { text: 'in Alfama', marked: true },
    ]);
    expect(wordMarks('for their first flat', 'for a flat in Alfama')).toEqual([
      { text: 'for ', marked: false },
      { text: 'their first', marked: true },
      { text: ' flat', marked: false },
    ]);
    expect(wordMarks('Was training for a marathon', 'Is training for a marathon')).toEqual([
      { text: 'Was', marked: true },
      { text: ' training for a marathon', marked: false },
    ]);
  });

  test('marks a run of new words whole, its small words too, even ones the other version also has', () => {
    expect(wordMarks('Is learning to play the cello and the piano', 'Is learning to play the cello')).toEqual(
      [
        { text: 'Is learning to play the cello ', marked: false },
        { text: 'and the piano', marked: true },
      ],
    );
    expect(wordMarks('Is learning to play the cello', 'Is learning to play the cello and the piano')).toEqual(
      [{ text: 'Is learning to play the cello', marked: false }],
    );
  });

  test('a fact too long to diff word by word still marks the words the other version lacks', () => {
    const long = Array.from({ length: 600 }, (_, i) => `word${i}`).join(' ');
    expect(wordMarks(`${long} and the piano`, long).filter((part) => part.marked)).toEqual([
      { text: 'and the piano', marked: true },
    ]);
  });
});

describe('comparisonFile', () => {
  const file = comparisonFile(compareCopies(NEWER, EARLIER));

  test('is named for both dates', () => {
    expect(file.name).toBe('faxeum-changes-2026-11-03-to-2026-12-08.md');
  });

  test('lists each app, what changed, and what was not compared', () => {
    expect(file.markdown).toContain('# What changed between 2026-11-03 and 2026-12-08');
    expect(file.markdown).toContain(
      'Two of my Faxeum copies, compared: 4 added, 2 gone, 1 changed and 4 kept, across ChatGPT, Claude and Gemini.',
    );
    expect(file.markdown).toContain(
      [
        '## ChatGPT',
        '',
        '2 added, 1 gone, 1 changed, 2 kept.',
        '',
        '### Added',
        '',
        '- Takes sertraline for anxiety (Health, inferred, sensitive: health)',
        '- Is planning a trip to Japan in April (Places)',
        '',
        '### Gone',
        '',
        '- Gets migraines after short nights (Health, inferred, sensitive: health)',
        '',
        '### Changed',
        '',
        '- Was: Is training for the Lisbon half marathon in March (Places, 2025-11-02)',
        '  Now: Is training for the Lisbon half marathon in March, three runs a week (Places)',
      ].join('\n'),
    );
    expect(file.markdown).toContain('## Gemini\n\n1 added, 0 gone, 1 kept.\n\n### Added');
    expect(file.markdown).toContain(
      '## Not compared\n\n- Meta AI is only in the copy from 2026-11-03 (2 facts).',
    );
    expect(file.markdown).not.toMatch(/memory|vault|ai self|agent|checkup/i);
  });

  test('opens with what to look at first, as the page does', () => {
    expect(file.markdown).toContain(
      [
        'nothing was uploaded.',
        '',
        '- 1 added fact is sensitive: health.',
        '- 2 added facts are inferred: worked out, not told.',
        '- 1 sensitive fact is no longer listed.',
        '',
        '## ChatGPT',
      ].join('\n'),
    );
    const masked = comparisonFile(compareCopies({ ...EARLIER, masked: 1 }, { ...NEWER, masked: 2 }));
    expect(masked.markdown).toContain(
      '- 3 keys or seed phrases were inside these copies. Masked in this file.',
    );
    expect(comparisonFile(compareCopies(EARLIER, EARLIER)).markdown).not.toContain('\n- ');
  });

  test('says "1 fact", not "1 facts"', () => {
    const one = comparisonFile(
      compareCopies(
        read([kept('chatgpt', 'Has ADHD'), kept('meta', 'Is a night owl')], NOV),
        read([kept('chatgpt', 'Has ADHD')], DEC),
      ),
    );
    expect(one.markdown).toContain('- Meta AI is only in the copy from 2026-11-03 (1 fact).');
  });

  test('says so when no app is in both copies', () => {
    const none = comparisonFile(
      compareCopies(read([kept('chatgpt', 'Has ADHD')], DEC), read([kept('meta', 'Is a night owl')], NOV)),
    );
    expect(none.markdown).toContain('compared: no app is in both.');
  });
});

describe("Sam's sample", () => {
  test('two copies five weeks apart with every kind of change', () => {
    const { earlier, newer } = samCopies(DEC);
    expect(earlier.name).toBe('faxeum-copy-2026-11-03');
    expect(newer.name).toBe('faxeum-copy-2026-12-08');
    const result = compareCopies(
      { ...parseCopy(newer.json), masked: 0 },
      { ...parseCopy(earlier.json), masked: 0 },
    );
    expect(result).toMatchObject({
      added: 5,
      gone: 6,
      changed: 2,
      kept: 25,
      sensitiveAdded: 1,
      inferredAdded: 2,
      sensitiveGone: 1,
    });
    expect(
      result.apps.map((app) => [app.app, app.added.length, app.gone.length, app.changed.length]),
    ).toEqual([
      ['chatgpt', 3, 3, 1],
      ['claude', 1, 2, 1],
      ['gemini', 1, 1, 0],
    ]);
    expect(result.onlyEarlier).toEqual([{ app: 'meta', facts: 6 }]);
  });
});
