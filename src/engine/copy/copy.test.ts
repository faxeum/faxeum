import { describe, expect, test } from 'vitest';
import { classify } from '../audit/classify';
import { buildCopy, CHATGPT_LIMITS, type KeptFact, mergeFacts, pasteBlocks } from '.';

const kept = (text: string, app: KeptFact['app'], extra: Partial<KeptFact> = {}): KeptFact => ({
  text,
  app,
  provenance: null,
  date: null,
  ...classify(text),
  ...extra,
});

const FACTS: KeptFact[] = [
  kept('Lives in Lisbon, Portugal.', 'chatgpt', { provenance: 'inferred', date: '2025-02-01' }),
  kept('lives in lisbon portugal', 'gemini', { provenance: 'saved', date: '2024-11-30' }),
  kept('Works as a product designer at a payments startup.', 'claude', { date: '2025-01-09' }),
  kept('Has ADHD.', 'chatgpt', { provenance: 'saved' }),
  kept('Prefers concise answers without emojis.', 'meta'),
];

describe('mergeFacts', () => {
  test('one fact kept by two apps appears once with both apps, saved and the earliest date', () => {
    const merged = mergeFacts(FACTS);
    expect(merged).toHaveLength(4);
    expect(merged[0]).toMatchObject({
      text: 'Lives in Lisbon, Portugal.',
      apps: ['chatgpt', 'gemini'],
      provenance: 'saved',
      date: '2024-11-30',
    });
  });
});

describe('buildCopy', () => {
  const copy = buildCopy(FACTS, new Date(2026, 11, 6, 23, 30));

  test('is named for the local date', () => {
    expect(copy.name).toBe('faxeum-copy-2026-12-06');
  });

  test('JSON carries a versioned schema and round-trips', () => {
    const file = JSON.parse(copy.json);
    expect(file).toMatchObject({ schema: 'faxeum-copy', version: 1, created: '2026-12-06' });
    expect(file.apps).toEqual(['chatgpt', 'gemini', 'claude', 'meta']);
    expect(file.facts).toHaveLength(4);
    expect(file.facts[2]).toMatchObject({ text: 'Has ADHD.', topics: ['health'], sensitive: ['health'] });
  });

  test('Markdown groups by topic and notes where each fact came from', () => {
    expect(copy.markdown).toContain('# My file, as of 2026-12-06');
    expect(copy.markdown).toContain('What ChatGPT, Gemini, Claude and Meta AI keep about me');
    expect(buildCopy(FACTS.slice(0, 1)).markdown).toContain('What ChatGPT keeps about me');
    expect(copy.markdown).toContain(
      '## Places\n\n- Lives in Lisbon, Portugal. (ChatGPT, Gemini, saved, 2024-11-30)',
    );
    expect(copy.markdown.indexOf('## Health')).toBeLessThan(copy.markdown.indexOf('## Places'));
    expect(copy.markdown).not.toMatch(/memory|vault|agent|checkup/i);
  });
});

describe('pasteBlocks', () => {
  const merged = mergeFacts(FACTS);

  test('Claude gets dated entries in one code block', () => {
    const claude = pasteBlocks(merged).find((block) => block.target === 'claude');
    expect(claude?.text).toBe(
      [
        '```',
        '[2024-11-30] - Lives in Lisbon, Portugal.',
        '[2025-01-09] - Works as a product designer at a payments startup.',
        '- Has ADHD.',
        '- Prefers concise answers without emojis.',
        '```',
      ].join('\n'),
    );
  });

  test('Gemini gets facts grouped under topic labels', () => {
    const gemini = pasteBlocks(merged).find((block) => block.target === 'gemini');
    expect(gemini?.text).toContain('Health:\n- Has ADHD.');
  });

  test('ChatGPT stays inside the custom instructions limit and counts what it left out', () => {
    const many = mergeFacts(
      Array.from({ length: 120 }, (_, i) => kept(`Has visited city number ${i} on a long trip.`, 'chatgpt')),
    );
    for (const limit of [CHATGPT_LIMITS.free, CHATGPT_LIMITS.paid]) {
      const block = pasteBlocks(many, limit).find((b) => b.target === 'chatgpt');
      expect(block?.text.length).toBeLessThanOrEqual(limit);
      expect((block?.included ?? 0) + (block?.omitted ?? 0)).toBe(120);
      expect(block?.omitted).toBeGreaterThan(0);
    }
    const small = pasteBlocks(merged).find((b) => b.target === 'chatgpt');
    expect(small).toMatchObject({ included: 4, omitted: 0, limit: 1500 });
    expect(small?.text.split('\n').slice(1, 3)).toEqual([
      '- Works as a product designer at a payments startup.',
      '- Prefers concise answers without emojis.',
    ]);
  });

  test('visible copy avoids the words the product never uses', () => {
    for (const block of pasteBlocks(merged)) {
      expect([block.title, ...block.steps, block.note, block.text].join(' ')).not.toMatch(
        /memory|vault|ai self|agent|checkup/i,
      );
    }
  });
});
