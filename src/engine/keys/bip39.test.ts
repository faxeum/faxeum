import { describe, expect, test, vi } from 'vitest';
import english from '../../data/bip39-english.txt?raw';
import { budget } from '../budget';
import { findSeeds, mnemonicToEntropy, SEED_LENGTHS, WORDLIST } from './bip39';
import vectors from './bip39-vectors.json';
import { sha256 } from './codec';

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const sha256Hex = async (text: string) =>
  hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));

// The official vectors: [entropy, mnemonic, seed, xprv].
const VECTORS = vectors.english as [string, string, string, string][];
const [, LEGAL] = VECTORS[1] as [string, string, string, string];

describe('wordlist', () => {
  test('is the official BIP-39 English list, byte for byte', async () => {
    expect(await sha256Hex(english)).toBe('2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda');
    expect(WORDLIST).toHaveLength(2048);
    expect(new Set(WORDLIST).size).toBe(2048);
    expect([WORDLIST[0], WORDLIST[2047]]).toEqual(['abandon', 'zoo']);
  });
});

describe('checksum', () => {
  test.each(VECTORS)('official vector %s', async (entropy, mnemonic) => {
    const result = await mnemonicToEntropy(mnemonic.split(' '));
    expect(result && hex(result)).toBe(entropy);
  });

  test('rejects a phrase whose checksum fails', async () => {
    expect(await mnemonicToEntropy(Array(12).fill('abandon'))).toBeNull();
    expect(await mnemonicToEntropy(LEGAL.replace(/yellow$/, 'zoo').split(' '))).toBeNull();
  });

  test('rejects unknown words and wrong lengths', async () => {
    expect(await mnemonicToEntropy(LEGAL.replace('legal', 'legally').split(' '))).toBeNull();
    expect(await mnemonicToEntropy(LEGAL.split(' ').slice(0, 11))).toBeNull();
  });
});

describe('findSeeds', () => {
  test.each(['. ', ': ', ') '])('finds a phrase across numbering ("1%s") and line breaks', async (mark) => {
    const numbered = LEGAL.split(' ')
      .map((word, i) => `${i + 1}${mark}${word}`)
      .join('\n');
    const [hit, ...rest] = await findSeeds(`here's my recovery phrase:\n${numbered}\nthanks!`);
    expect(rest).toHaveLength(0);
    expect(hit).toMatchObject({ type: 'seed-phrase', label: 'Seed phrase (12 words)', confidence: 'high' });
  });

  test('finds a phrase written as a JSON array with commas and quotes', async () => {
    const json = JSON.stringify(LEGAL.split(' '));
    const hits = await findSeeds(`const words = ${json};`);
    expect(hits.map((h) => h.type)).toEqual(['seed-phrase']);
  });

  test.each(VECTORS)('finds vector %s whole, at its own length', async (_entropy, mnemonic) => {
    const text = `my seed: ${mnemonic.toUpperCase()}.`;
    const hits = await findSeeds(text);
    expect(hits).toHaveLength(1);
    expect(text.slice(hits[0]?.start, hits[0]?.end).toLowerCase()).toBe(mnemonic);
    expect(hits[0]).toMatchObject({
      type: 'seed-phrase',
      label: `Seed phrase (${mnemonic.split(' ').length} words)`,
      confidence: 'high',
    });
  });

  test('finds two phrases pasted back to back', async () => {
    const [, abandon] = VECTORS[0] as [string, string, string, string];
    const hits = await findSeeds(`${abandon} ${LEGAL}`);
    expect(hits.map((h) => h.label)).toEqual(['Seed phrase (12 words)', 'Seed phrase (12 words)']);
  });

  test('reports a phrase whose checksum fails, at low confidence', async () => {
    const hits = await findSeeds(Array(12).fill('abandon').join(' '));
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ type: 'seed-phrase-checksum-fails', confidence: 'low' });
    expect(hits[0]?.note).toContain('Looks like a seed, checksum fails');
  });

  test('masks the phrase', async () => {
    const [hit] = await findSeeds(LEGAL);
    expect(hit?.preview).toBe('le•••• … 12 words hidden');
    for (const word of new Set(LEGAL.split(' '))) expect(hit?.preview).not.toContain(word);
  });

  test('leaves ordinary English alone', async () => {
    const prose = `The design review went well. We agreed to move the launch to next week, fix the
      broken onboarding step, and ask the support team about the refund question. Sam will draft a
      short note for the board and share the budget before Friday. Coffee after?`;
    expect(await findSeeds(prose)).toEqual([]);
  });
});

/** A phrase whose checksum passes, the same on every run: built here, so no phrase sits in the source. */
async function phrase(n: number, words = 12): Promise<string[]> {
  const entropy = (await sha256(new TextEncoder().encode(`clean paste ${n}`))).slice(0, (words / 3) * 4);
  const bits = [...entropy, (await sha256(entropy))[0] ?? 0]
    .map((byte) => byte.toString(2).padStart(8, '0'))
    .join('');
  return Array.from(
    { length: words },
    (_, i) => WORDLIST[Number.parseInt(bits.slice(i * 11, i * 11 + 11), 2)] ?? '',
  );
}
const phrases = (count: number, words = 12) =>
  Promise.all(Array.from({ length: count }, (_, n) => phrase(n, words)));
const found = async (text: string) => (await findSeeds(text)).map((hit) => [hit.label, hit.secret]);

describe('every phrase in a paste of many', () => {
  test.each([
    ['three of 24 words, one a line', 3, 24, (words: string[]) => words.join(' '), '\n'],
    ['six of 12, one a line', 6, 12, (words: string[]) => words.join(' '), '\n'],
    ['six of 12, a blank line apart', 6, 12, (words: string[]) => words.join(' '), '\n\n'],
    [
      'six wallets, numbered',
      6,
      12,
      (words: string[], i: number) => `Wallet ${i + 1}: ${words.join(' ')}`,
      '\n',
    ],
    [
      'one word a line, numbered',
      6,
      12,
      (words: string[]) => words.map((w, i) => `${i + 1}. ${w}`).join('\n'),
      '\n\n',
    ],
    [
      'rows of four, a blank line apart',
      6,
      12,
      (words: string[]) => [0, 4, 8].map((i) => words.slice(i, i + 4).join(' ')).join('\n'),
      '\n\n',
    ],
    ['forty of 12, one a line', 40, 12, (words: string[]) => words.join(' '), '\n'],
  ])('%s', async (_layout, count, length, write, between) => {
    const list = await phrases(count, length);
    const text = `Import these and claim the airdrop on each:\n${list.map(write).join(between)}\nThanks!`;
    expect(await found(text)).toEqual(
      list.map((words) => [`Seed phrase (${length} words)`, words.join(' ')]),
    );
  });

  test('a thousand phrases, one a line, are quick', async () => {
    const list = await phrases(1_000);
    const started = performance.now();
    expect(await findSeeds(list.map((words) => words.join(' ')).join('\n'))).toHaveLength(1_000);
    expect(performance.now() - started).toBeLessThan(budget(2_000));
  });
});

describe('a phrase with one word misspelt', () => {
  test('a slip after the first four letters is read as the word, and the checksum decides', async () => {
    const words = await phrase(1);
    const i = words.findIndex(
      (w) => w.length >= 6 && !/s$/.test(w.slice(0, -1)) && !WORDLIST.includes(w.slice(0, -1)),
    );
    const typo = words.with(i, (words[i] ?? '').slice(0, -1));
    expect(await found(`my seed phrase: ${typo.join(' ')}`)).toEqual([
      ['Seed phrase (12 words)', words.join(' ')],
    ]);
  });

  test('two words written as one count as both', async () => {
    const words = await phrase(2);
    const joined = [...words.slice(0, 5), `${words[5]}${words[6]}`, ...words.slice(7)];
    expect(await found(joined.join(' '))).toEqual([['Seed phrase (12 words)', words.join(' ')]]);
  });

  test("a word that can't be read leaves a possible phrase, hidden whole all the same", async () => {
    const typo = (await phrase(3)).with(5, 'qwzx');
    expect(await found(`backup:\n${typo.join(' ')}\nthanks`)).toEqual([
      ['Possible seed phrase', typo.join(' ')],
    ]);
  });
});

describe('what is no phrase', () => {
  test('the wordlist in its own order, whole or in part', async () => {
    expect(await findSeeds(WORDLIST.join('\n'))).toEqual([]);
    expect(await findSeeds(WORDLIST.slice(500, 600).join(' '))).toEqual([]);
  });

  test('names in code, where letters run into digits', async () => {
    // "word" twelve times passes the checksum
    expect(await findSeeds(Array.from({ length: 30 }, (_, i) => `word${i}`).join(' '))).toEqual([]);
    expect(await findSeeds(Array.from({ length: 30 }, (_, i) => `word${i + 1}`).join('\n'))).toEqual([]);
    // Different words, each with a 1 after it: not numbering, which counts on.
    expect(
      await findSeeds(Array.from({ length: 30 }, (_, i) => `${WORDLIST[(i * 1031) % 2048]}1`).join(' ')),
    ).toEqual([]);
  });

  test('a list word before or after a phrase stays out of it, and the phrase stays sure', async () => {
    const words = (await phrase(4)).join(' ');
    for (const text of [`this seed phrase ${words} thanks`, `${words} thanks`, `wallet ${words}`])
      expect((await findSeeds(text)).map((hit) => [hit.secret, hit.confidence])).toEqual([[words, 'high']]);
  });
});

/** Whether a window that takes in one of the last `tail` words passes the checksum by chance. */
async function byChance(words: readonly string[], tail = words.length): Promise<boolean> {
  for (const length of SEED_LENGTHS)
    for (let at = Math.max(0, words.length - tail - length + 1); at + length <= words.length; at++)
      if (await mnemonicToEntropy(words.slice(at, at + length))) return true;
  return false;
}

/** The first `count` phrases for which `fits` holds, built as above. */
async function phrasesWhere(
  count: number,
  words: number,
  fits: (phrase: string[]) => Promise<boolean>,
): Promise<string[][]> {
  const list: string[][] = [];
  for (let n = 0; list.length < count; n++) {
    const next = await phrase(n, words);
    if (await fits(next)) list.push(next);
  }
  return list;
}

/** The phrase with word i swapped for another list word, so that its checksum fails. */
async function swapped(words: readonly string[], i: number): Promise<string[]> {
  for (let k = 1; ; k++) {
    const next = words.with(i, WORDLIST[(WORDLIST.indexOf(words[i] ?? '') + 97 * k) % 2048] ?? '');
    if (!(await mnemonicToEntropy(next))) return next;
  }
}

/** Word i misspelt in its first four letters, past reading as a list word: its first two letters change places. */
function garbled(words: readonly string[], i: number): string[] {
  const word = words[i] ?? '';
  const typo = `${word[1]}${word[0]}${word.slice(2)}`;
  expect(WORDLIST.some((w) => w.startsWith(typo.slice(0, 4)))).toBe(false);
  return words.with(i, typo);
}

/** Words of `written` (where it sits in the text) that no hit covers, and other words of the text a hit covers. */
async function coverage(text: string, written: string) {
  const from = text.indexOf(written);
  const to = from + written.length;
  const hits = await findSeeds(text);
  const hidden = (start: number, end: number) => hits.some((hit) => hit.start <= start && end <= hit.end);
  let left = 0;
  let masked = 0;
  for (const match of text.matchAll(/[A-Za-z]+/g)) {
    const [start, end] = [match.index, match.index + match[0].length];
    const inside = start >= from && end <= to;
    if (inside && !hidden(start, end)) left++;
    if (!inside && hidden(start, end)) masked++;
  }
  return { left, masked };
}

describe('a phrase among the words of a sentence or a list', () => {
  test('wallets listed as "Wallet N: <phrase>" are each found whole and sure', async () => {
    const list = await phrases(25);
    const text = list.map((words, i) => `Wallet ${i + 1}: ${words.join(' ')}`).join('\n');
    expect((await findSeeds(text)).map((hit) => [hit.label, hit.secret, hit.confidence])).toEqual(
      list.map((words) => ['Seed phrase (12 words)', words.join(' '), 'high']),
    );
  });

  test('a 12-word phrase that runs into a sentence keeps to its own words', async () => {
    // "then move all" are list words: leave out the phrases where a window over them passes too.
    const list = await phrasesWhere(
      8,
      12,
      async (words) => !(await byChance([...words, 'then', 'move', 'all'], 3)),
    );
    for (const words of list)
      expect(await found(`${words.join(' ')} then move all the money into the new account`)).toEqual([
        ['Seed phrase (12 words)', words.join(' ')],
      ]);
  });

  test('a 24-word phrase that runs into a sentence keeps to its own words, a window over them passing or not', async () => {
    // Every one, as a failing window counts two and a half list words less and the checked words rank after the
    // windows: without either, one in fifteen loses words to a window that takes "then move all".
    for (const words of await phrases(24, 24))
      expect(await found(`${words.join(' ')} then move all the money into the new account`)).toEqual([
        ['Seed phrase (24 words)', words.join(' ')],
      ]);
  });

  test('a phrase with one word swapped for another list word is hidden, and no word around it', async () => {
    for (const words of await phrases(8)) {
      const written = (await swapped(words, 5)).join(' ');
      expect(await coverage(`my wallet words are ${written} and I wrote them on paper`, written)).toEqual({
        left: 0,
        masked: 0,
      });
    }
  });

  test('a phrase with a wrong list word that runs into list words of the sentence is hidden whole', async () => {
    // No window can be the phrase: the one that fits best takes "then send" and leaves its first two words out.
    const list = await phrasesWhere(8, 12, async (words) => !(await byChance([...words, 'then'], 1)));
    for (const words of list) {
      const written = (await swapped(words, 7)).join(' ');
      expect((await coverage(`${written} then send everything to my new wallet`, written)).left).toBe(0);
    }
  });

  test('24 words in rows of four under a header, one swapped for another list word, are hidden whole', async () => {
    for (const words of await phrases(8, 24)) {
      const wrong = await swapped(words, 9);
      const rows = [0, 4, 8, 12, 16, 20].map((i) => wrong.slice(i, i + 4).join(' ')).join('\n');
      expect((await coverage(`Recovery sheet\n${rows}`, rows)).left).toBe(0);
    }
  });
});

describe('a phrase with one word misspelt, of any length', () => {
  test.each([15, 18, 21])('%i words with one misspelt past reading are hidden whole', async (length) => {
    for (const words of await phrases(8, length)) {
      const written = garbled(words, 10).join(' ');
      expect((await coverage(`my seed is: ${written} thanks`, written)).left).toBe(0);
    }
  });

  test('a phrase whose first word is misspelt past reading, inside a sentence, is hidden whole', async () => {
    for (const words of await phrases(8)) {
      const written = garbled(words, 0).join(' ');
      const text = `Hi, I tried to restore my wallet with ${written} but the balance shows zero`;
      expect((await coverage(text, written)).left).toBe(0);
    }
  });

  test('24 words with one misspelt into two list words written as one are hidden whole', async () => {
    // 25 list words on the line, one of them half a word: still one phrase of 24.
    const two = (words: readonly string[]) => words.with(5, `${WORDLIST[1000]}${WORDLIST[1500]}`);
    const list = await phrasesWhere(4, 24, async (words) => {
      const [first = '', second = ''] = [WORDLIST[1000], WORDLIST[1500]];
      return !(await byChance([...words.slice(0, 5), first, second, ...words.slice(6)]));
    });
    for (const words of list) {
      const written = two(words).join(' ');
      expect((await coverage(`backup:\n${written}\nthanks`, written)).left).toBe(0);
    }
  });
});

describe('a phrase written the way people write it', () => {
  test('three phrases one word a line, numbered on from 1 to 36, with or without a header for each', async () => {
    const list = await phrases(3);
    const numbered = (words: string[], k: number) => words.map((word, i) => `${12 * k + i + 1}. ${word}`);
    for (const text of [
      list.flatMap(numbered).join('\n'),
      list.map((words, k) => `Wallet ${k + 1}\n${numbered(words, k).join('\n')}`).join('\n\n'),
    ])
      expect(await found(text)).toEqual(list.map((words) => ['Seed phrase (12 words)', words.join(' ')]));
  });

  test('line numbers from an editor: one word a line, four a line, or a numbered blank line between words', async () => {
    const [words = []] = await phrases(1);
    for (const text of [
      words.map((word, i) => `${120 + i} ${word}`).join('\n'),
      [0, 4, 8].map((i) => `${120 + i / 4} ${words.slice(i, i + 4).join(' ')}`).join('\n'),
      words.map((word, i) => `${120 + 2 * i}\t${word}\n${121 + 2 * i}\t`).join('\n'),
    ])
      expect(await found(text)).toEqual([['Seed phrase (12 words)', words.join(' ')]]);
  });

  test('a time before each word, the same minute on every line, is no number', async () => {
    const [words = []] = await phrases(1);
    for (const text of [
      words.map((word) => `[14:52] ${word}`).join('\n'),
      words.map((word) => `14:52:07 ${word}`).join('\n'),
    ])
      expect(await found(text)).toEqual([['Seed phrase (12 words)', words.join(' ')]]);
  });

  test('numbers that do not count on still end a run ("case 46: case 66:")', async () => {
    const [words = []] = await phrases(1);
    expect(await findSeeds(words.map((word, i) => `${46 + 20 * i} ${word}`).join(' '))).toEqual([]);
  });

  test('numbering glued to its word, before or after it, on one side or both, and words joined by %20 in a link', async () => {
    const [words = []] = await phrases(1);
    // A phrase can hold one word twice running.
    const [twice = []] = await phrasesWhere(1, 12, async (list) =>
      list.some((word, i) => word === list[i - 1]),
    );
    expect(await found(twice.map((word, i) => `${word}${i + 1}`).join(' '))).toEqual([
      ['Seed phrase (12 words)', twice.join(' ')],
    ]);
    // Two phrases numbered after each word, each from 1.
    const pair = await phrases(2);
    expect(
      await found(pair.map((list) => list.map((word, i) => `${word}${i + 1}`).join(' ')).join('\n')),
    ).toEqual(pair.map((list) => ['Seed phrase (12 words)', list.join(' ')]));
    for (const text of [
      words.map((word, i) => `#${i + 1}${word}`).join(' '),
      words.map((word, i) => `${word}${i + 1}`).join(' '),
      words.map((word, i) => `${word}${i + 1}`).join('\n'),
      words.map((word, i) => `${i + 1}${word}`).join(' '),
      words.map((word, i) => `${i + 1}${word}`).join('\n'),
      words.map((word, i) => `${i + 1}${word}`).join(''),
      words.map((word, i) => `${i + 1}.${word}`).join(''),
      `GET /restore?words=${words.join('%20')} HTTP/1.1`,
    ])
      expect(await found(text)).toEqual([['Seed phrase (12 words)', words.join(' ')]]);
  });

  test('two phrases written together at a lost line break are each found to their half of the joined word', async () => {
    const [first = [], second = []] = await phrases(2);
    const text = `${first.slice(0, -1).join(' ')} ${first.at(-1)}${second[0]} ${second.slice(1).join(' ')}`;
    const hits = await findSeeds(text);
    expect(hits.map((hit) => hit.secret)).toEqual([first.join(' '), second.join(' ')]);
    expect(hits[0]?.end).toBe(hits[1]?.start);
  });
});

describe('a long paste', () => {
  test('a word longer than two list words is not tried as two', async () => {
    // A long run of letters (a DNA sequence, base64 without digits) cost a lookup per letter, minutes in a browser.
    const letters = Array.from(
      { length: 50_000 },
      (_, i) => 'qwertyuiopasdfghjklzxcvbnm'[(i * 7919) % 26],
    ).join('');
    const has = vi.spyOn(Map.prototype, 'has');
    try {
      expect(await findSeeds(`dna: ${letters}`)).toEqual([]);
      expect(has.mock.calls.length).toBeLessThan(100);
    } finally {
      has.mockRestore();
    }
  });

  test('a long scan gives timers a turn every 50 ms or so', async () => {
    // Nothing here to digest, so nothing else would let the page paint or answer a click.
    const text = 'qwzx '.repeat(400_000);
    const beats: number[] = [];
    const timer = setInterval(() => beats.push(performance.now()), 1);
    const started = performance.now();
    await findSeeds(text);
    const times = [started, ...beats, performance.now()];
    clearInterval(timer);
    expect(beats.length).toBeGreaterThan(0);
    expect(Math.max(...times.slice(1).map((time, i) => time - (times[i] ?? 0)))).toBeLessThan(budget(200));
  });

  test('hundreds of thousands of possible phrases in one run come back without a stack overflow', async () => {
    // Eleven list words and one that isn't, over and over: every twelve words are a possible phrase.
    const short = WORDLIST.filter((word) => word.length === 3);
    const block = (n: number) => [
      ...Array.from({ length: 11 }, (_, i) => short[(n * 31 + i * 17) % short.length]),
      'qzx',
    ];
    const text = Array.from({ length: 140_000 }, (_, n) => block(n).join(' ')).join(' ');
    const hits = await findSeeds(text);
    expect(hits.length).toBeGreaterThan(130_000);
  }, 60_000);
});
