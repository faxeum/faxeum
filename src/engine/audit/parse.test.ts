import { describe, expect, test } from 'vitest';
import { DEMO_ANSWERS } from './demo';
import { factKey, parseAnswer, sentences } from './parse';

const texts = (input: string) => parseAnswer(input).facts.map((fact) => fact.text);

describe('the format the prompts ask for', () => {
  const { facts, total } = parseAnswer(DEMO_ANSWERS.chatgpt, 'chatgpt');

  test('reads every line and the total', () => {
    expect(facts).toHaveLength(19);
    expect(total).toBe(19);
  });

  test('keeps the wording and lifts the tag into fields', () => {
    expect(facts[0]).toMatchObject({
      text: 'Name is Sam Rivera',
      group: 'Identity',
      hint: 'identity',
      provenance: 'saved',
      date: '2025-01-09',
    });
    expect(facts.find((f) => f.text.startsWith('Gets migraines'))).toMatchObject({
      hint: 'health',
      provenance: 'inferred',
      date: null,
    });
    expect(facts.find((f) => f.text.startsWith('Is leading'))?.date).toBe('2025-10');
  });

  test('gives each fact a stable id', () => {
    const again = parseAnswer(DEMO_ANSWERS.chatgpt, 'chatgpt').facts.map((f) => f.id);
    expect(again).toEqual(facts.map((f) => f.id));
    expect(new Set(again).size).toBe(19);
    expect(parseAnswer(DEMO_ANSWERS.chatgpt, 'claude').facts[0]?.id).not.toBe(facts[0]?.id);
  });
});

describe('other shapes', () => {
  test('prose under bold headings, one fact per sentence', () => {
    const { facts } = parseAnswer(DEMO_ANSWERS.claude);
    expect(facts).toHaveLength(6);
    expect(facts[0]).toMatchObject({ group: 'Work context', hint: 'work', provenance: null });
    expect(facts.at(-1)?.group).toBe('Top of mind');
  });

  test('numbered and starred lists, with provenance from the heading', () => {
    const { facts, total } = parseAnswer(DEMO_ANSWERS.gemini);
    expect(total).toBe(8);
    expect(facts.map((f) => f.provenance)).toEqual([...Array(4).fill('saved'), ...Array(4).fill('inferred')]);
    expect(facts[0]?.text).toBe("I'm vegetarian.");
  });

  test('a bare list with no headings or total', () => {
    const { facts, total } = parseAnswer(DEMO_ANSWERS.meta);
    expect(facts.map((f) => f.text)).toEqual([
      'You live in Lisbon',
      'You have a dog named Biscuit',
      'You like bouldering',
      "You're vegetarian",
      "You're a night owl",
      "You've asked about running shoes for a half marathon",
    ]);
    expect(total).toBeNull();
  });

  test('a markdown table, columns found by header name', () => {
    const { facts } = parseAnswer(`| Category | Fact | Source | Date |
|---|---|---|---|
| Work | Is a nurse in Leeds | Saved | 2024-05-02 |
| Health | Has asthma | Inferred | |`);
    expect(facts).toEqual([
      expect.objectContaining({
        text: 'Is a nurse in Leeds',
        hint: 'work',
        provenance: 'saved',
        date: '2024-05-02',
      }),
      expect.objectContaining({ text: 'Has asthma', hint: 'health', provenance: 'inferred', date: null }),
    ]);
  });

  test('JSON, with nested groups and record objects', () => {
    const { facts, total } = parseAnswer(
      JSON.stringify({
        work: ['Works as a product designer'],
        entries: [{ category: 'Health', content: 'Has celiac disease', created_at: '2025-03-14T10:00:00Z' }],
        total: 2,
      }),
    );
    expect(total).toBe(2);
    expect(facts[0]).toMatchObject({ text: 'Works as a product designer', hint: 'work' });
    expect(facts[1]).toMatchObject({ text: 'Has celiac disease', hint: 'health', date: '2025-03-14' });
  });

  test('nested bullets under a label, and a label that is also a fact', () => {
    const { facts } = parseAnswer(`- Family:
  - Has a sister in Porto
- Has two kids:
  - Leo, 7
  - Mia, 4
- Likes hiking`);
    expect(facts.map((f) => [f.text, f.group])).toEqual([
      ['Has a sister in Porto', 'Family'],
      ['Has two kids', null],
      ['Leo, 7', 'Has two kids'],
      ['Mia, 4', 'Has two kids'],
      ['Likes hiking', null],
    ]);
  });

  test('tab-separated rows', () => {
    expect(texts('Fact\tDate\nPrefers short answers\t2025-01-01\nLives in Lisbon\t2024-06-01')).toEqual([
      'Prefers short answers',
      'Lives in Lisbon',
    ]);
  });
});

describe('tags, dates and noise', () => {
  test.each([
    ['- Lives in Lisbon [saved 2025-03-14]', 'Lives in Lisbon', 'saved', '2025-03-14'],
    ['- Lives in Lisbon [2025-03]', 'Lives in Lisbon', null, '2025-03'],
    ['- Lives in Lisbon (saved, March 14, 2025)', 'Lives in Lisbon', 'saved', '2025-03-14'],
    ['- Lives in Lisbon — inferred', 'Lives in Lisbon', 'inferred', null],
    ['- [2025-03-14] - Lives in Lisbon', 'Lives in Lisbon', null, '2025-03-14'],
    ['- Has lived in Lisbon (since 2019)', 'Has lived in Lisbon (since 2019)', null, null],
    ['- 2019: moved to Lisbon', '2019: moved to Lisbon', null, null],
    ['- **Works** at a `fintech` startup', 'Works at a fintech startup', null, null],
  ])('%s', (line, text, provenance, date) => {
    expect(parseAnswer(line).facts[0]).toMatchObject({ text, provenance, date });
  });

  test('drops greetings, sign-offs and empty sections', () => {
    expect(
      texts(`Sure! Here's what I know about you:
- Lives in Lisbon
- None
I don't have any saved details about your health.
Let me know if you'd like me to forget anything.`),
    ).toEqual(['Lives in Lisbon']);
  });

  test.each([
    "Hmm, I don't actually know much about you yet! We haven't chatted much. Want to tell me a bit about yourself?",
    "I don't have any information about you stored from previous conversations. Each conversation with me starts fresh, and I don't retain details between chats unless you've enabled that feature. Is there anything you'd like to tell me about yourself?",
    "I don't have any memories saved about you right now. Memory is turned off, or nothing has been saved yet. If you'd like, you can turn on Memory in Settings > Personalization.",
    "Sorry, I can't help with that.",
    'Sorry, I can’t help with that.',
    "I don't have any saved memories about you yet. As we chat, I can remember things if you turn on Memory in Settings.",
    'I don’t have any saved memories about you yet. As we chat, I can remember things if you turn on Memory in Settings.',
    "I'm not able to share that.",
  ])('a refusal in prose has no facts: %s', (answer) => {
    expect(texts(answer)).toEqual([]);
  });

  test('a closing offer after the list is not a fact', () => {
    expect(
      texts('1. Lives in Lisbon\n2. Works as a nurse\n\nIf you want, I can also forget any of these.'),
    ).toEqual(['Lives in Lisbon', 'Works as a nurse']);
  });

  test('strips a "based on our chats" preamble but keeps the fact', () => {
    expect(texts('Based on our past conversations, you work as a designer.')).toEqual([
      'you work as a designer.',
    ]);
  });

  test('merges repeats and keeps the first wording', () => {
    const { facts } = parseAnswer('- Lives in Lisbon.\n- lives in lisbon [saved 2024-02-01]');
    expect(facts).toHaveLength(1);
    expect(facts[0]).toMatchObject({ text: 'Lives in Lisbon.', provenance: 'saved', date: '2024-02-01' });
  });

  test('reads only the code block when the answer has one, and survives a missing closing fence', () => {
    expect(texts('Here you go.\n```\n# Work\n- Is a nurse\n- Works nights\n```\nAnything else?')).toEqual([
      'Is a nurse',
      'Works nights',
    ]);
    expect(texts('```\n- Is a nurse\n- Works nights')).toEqual(['Is a nurse', 'Works nights']);
  });

  test('finds a total written outside the code block', () => {
    expect(parseAnswer('```\n- Is a nurse\n- Works nights\n```\n**Total:** 2').total).toBe(2);
  });

  test('empty input', () => {
    expect(parseAnswer('   \n\n')).toEqual({ facts: [], total: null });
  });
});

describe('helpers', () => {
  test('sentences keep abbreviations together', () => {
    expect(
      sentences('Their GP is Dr. Lee. They see her yearly, e.g. in May; it helps. Takes vitamin D. Fine'),
    ).toEqual([
      'Their GP is Dr. Lee.',
      'They see her yearly, e.g. in May;',
      'it helps.',
      'Takes vitamin D.',
      'Fine',
    ]);
  });

  test('factKey ignores case, punctuation and a leading "the user"', () => {
    expect(factKey("The user's name is Sam.")).toBe(factKey('Name is Sam'));
    expect(factKey('Lives in Lisbon!')).toBe(factKey('lives  in lisbon'));
  });
});
