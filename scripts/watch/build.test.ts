import { describe, expect, test } from 'vitest';
import {
  contains,
  freshness,
  parsePorcelain,
  plain,
  plainLine,
  textFragment,
  trimParagraph,
  wordDiff,
} from './build.ts';

const WORD_JOINER = String.fromCodePoint(0x2060);
const SOFT_HYPHEN = String.fromCodePoint(0xad);

describe('plain text', () => {
  test('keeps the words a reader sees', () => {
    expect(plainLine('*   [1\\. Personal Data](https://example.com/#data)')).toBe('1. Personal Data');
    expect(plainLine('## **Retention**')).toBe('Retention');
    expect(plainLine('    *   We process _User Content_')).toBe('We process User Content');
    expect(plainLine(`follow [our FAQ](https://example.com/faq)${WORD_JOINER}.`)).toBe('follow our FAQ.');
    expect(plainLine(`opt${SOFT_HYPHEN}out`)).toBe('optout');
    expect(plainLine('| Account Data | for 1 year |')).toBe('Account Data for 1 year');
  });

  test('drops lines that only draw a table or a rule', () => {
    expect(plain('A\n| --- | --- |\n|     |     |\n* * *\n\nB')).toEqual(['A', 'B']);
  });
});

describe('contains', () => {
  const page = plain('We keep your data.\n\n*   Until you delete it.\n\nYou don’t have to.');

  test('ignores whitespace differences and paragraph breaks', () => {
    expect(contains(page, 'We keep\n  your data.')).toBe(true);
    expect(contains(page, 'your data. Until you delete it.')).toBe(true);
  });

  test('is exact about case and punctuation', () => {
    expect(contains(page, 'we keep your data.')).toBe(false);
    expect(contains(page, "You don't have to.")).toBe(false);
    expect(contains(page, 'We keep your data')).toBe(true);
  });
});

describe('parsePorcelain', () => {
  const output = [
    'diff --git a/a b/b',
    'index 1111111..2222222 100644',
    '--- a/a',
    '+++ b/b',
    '@@ -1 +1 @@',
    ' Alpha one ',
    '-two',
    '+TWO',
    '  three.',
    '~',
    '@@ -3,2 +3,2 @@ Beta stays the same here.',
    '-Gamma will be removed entirely.',
    ' Delta four five six ',
    '-seven.',
    '+eight.',
    '~',
    '+Epsilon is brand new.',
    '~',
  ].join('\n');

  test('splits changed paragraphs into runs', () => {
    expect(parsePorcelain(output)).toEqual([
      [
        ['=', 'Alpha one '],
        ['-', 'two'],
        ['+', 'TWO'],
        ['=', ' three.'],
      ],
      [
        ['-', 'Gamma will be removed entirely. '],
        ['=', 'Delta four five six '],
        ['-', 'seven.'],
        ['+', 'eight.'],
      ],
      [['+', 'Epsilon is brand new.']],
    ]);
  });

  test('gives a deleted word back the space porcelain left out', () => {
    const [paragraph] = parsePorcelain(
      ['@@ -1 +1 @@', ' Gemini Apps', '-information', '  so that', '~'].join('\n'),
    );
    const before = paragraph
      .filter(([op]) => op !== '+')
      .map(([, text]) => text)
      .join('');
    expect(before).toBe('Gemini Apps information so that');
  });

  test('matches what git produces', () => {
    expect(wordDiff(['Alpha one two three.', 'Same.'], ['Alpha one TWO three.', 'Same.'])).toEqual([
      [
        ['=', 'Alpha one '],
        ['-', 'two'],
        ['+', 'TWO'],
        ['=', ' three.'],
      ],
    ]);
  });
});

describe('trimParagraph', () => {
  test('keeps a little context around each change', () => {
    const segments: ['=' | '-' | '+', string][] = [
      ['=', 'one two three four five six'],
      ['-', 'old'],
      ['+', 'new'],
      ['=', ' seven eight nine ten'],
    ];
    expect(trimParagraph(segments, 2)).toEqual([
      { op: 'cut' },
      { op: 'same', text: 'five six' },
      { op: 'removed', text: 'old' },
      { op: 'added', text: 'new' },
      { op: 'same', text: ' seven ' },
      { op: 'cut' },
    ]);
  });

  test('shortens long unchanged runs between changes and long changes', () => {
    const segments: ['=' | '-' | '+', string][] = [
      ['-', 'x'],
      ['=', ' a b c d e f '],
      ['+', 'p q r s'],
    ];
    expect(trimParagraph(segments, 2, 3)).toEqual([
      { op: 'removed', text: 'x' },
      { op: 'same', text: ' a ' },
      { op: 'cut' },
      { op: 'same', text: 'e f ' },
      { op: 'added', text: 'p q r ' },
      { op: 'cut' },
    ]);
  });
});

describe('freshness', () => {
  const now = Date.parse('2026-12-04T06:00:00Z');
  const lastRun = '2026-12-03T23:35:47Z';

  test('live only while the archive runs and fetched the page', () => {
    expect(freshness({ declared: true, status: 'ok', lastRun, now })).toEqual({ state: 'live', since: null });
  });

  test('a failed fetch is unreachable since the failure', () => {
    expect(
      freshness({ declared: true, status: 'failed', failingSince: '2026-11-23T11:35:43Z', lastRun, now }),
    ).toEqual({ state: 'unreachable', since: '2026-11-23T11:35:43Z' });
  });

  test('nothing is live once the archive stops running for 48 hours', () => {
    const later = Date.parse(lastRun) + 49 * 3_600_000;
    expect(freshness({ declared: true, status: 'ok', lastRun, now: later })).toEqual({
      state: 'unchecked',
      since: lastRun,
    });
    const sooner = Date.parse(lastRun) + 47 * 3_600_000;
    expect(freshness({ declared: true, status: 'ok', lastRun, now: sooner }).state).toBe('live');
  });

  test('a document no longer tracked, or not yet tracked, is unchecked', () => {
    expect(freshness({ declared: false, endedAt: '2026-11-28T00:00:00Z', lastRun, now })).toEqual({
      state: 'unchecked',
      since: '2026-11-28T00:00:00Z',
    });
    expect(freshness({ declared: true, lastRun, now })).toEqual({ state: 'unchecked', since: null });
  });
});

describe('textFragment', () => {
  test('quotes of up to ten words are matched whole', () => {
    expect(textFragment('https://example.com/p', 'You must be at least 18.')).toBe(
      'https://example.com/p#:~:text=You%20must%20be%20at%20least%2018.',
    );
  });

  test('longer quotes are matched by their first and last five words', () => {
    expect(
      textFragment('https://example.com/p#top', 'one two three four five six seven eight nine ten opt-out'),
    ).toBe(
      'https://example.com/p#top:~:text=one%20two%20three%20four%20five,seven%20eight%20nine%20ten%20opt%2Dout',
    );
  });
});
