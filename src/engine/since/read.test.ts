import { describe, expect, test } from 'vitest';
import { classify } from '../audit/classify';
import { buildCopy, type CopyFact, type KeptFact, mergeFacts } from '../copy/index';
import { NOT_A_COPY, parseCopy, readCopy } from './read';
import { samCopies } from './sample';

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
  kept('Has ADHD.', 'chatgpt', { provenance: 'saved' }),
  kept('Uses two apps (ChatGPT and Claude), often side by side', 'claude', { date: '2025' }),
  kept('Moved to São Paulo in 2019, then back (briefly)', 'meta', { date: '2025-03' }),
  kept('Prefers concise answers without emojis.', 'meta'),
];
const COPY = buildCopy(FACTS, new Date(2026, 10, 3, 12));

// Markdown keeps the topic, not every label, so these are the fields both formats must agree on.
const core = (fact: CopyFact) => ({
  text: fact.text,
  apps: fact.apps,
  provenance: fact.provenance,
  date: fact.date,
  topic: fact.topics[0],
  sensitive: fact.sensitive,
});
const byText = (facts: readonly CopyFact[]) => [...facts].sort((a, b) => a.text.localeCompare(b.text));

describe('parseCopy', () => {
  test('reads the JSON copy exactly as it was saved', () => {
    const copy = parseCopy(COPY.json);
    expect(copy).toMatchObject({ created: '2026-11-03', format: 'json' });
    expect(copy.apps).toEqual(['chatgpt', 'claude', 'gemini', 'meta']);
    expect(copy.facts).toEqual(mergeFacts(FACTS));
  });

  test('reads the Markdown copy back to the same facts, brackets and accents included', () => {
    const copy = parseCopy(COPY.markdown);
    expect(copy).toMatchObject({ created: '2026-11-03', format: 'markdown' });
    expect(byText(copy.facts).map(core)).toEqual(byText(mergeFacts(FACTS)).map(core));
    expect(copy.facts.find((fact) => fact.text.startsWith('Uses two apps'))?.text).toBe(
      'Uses two apps (ChatGPT and Claude), often side by side',
    );
  });

  test("both formats of Sam's whole copy agree on every fact", () => {
    const { earlier } = samCopies(new Date(2026, 11, 8, 12));
    const json = parseCopy(earlier.json);
    const markdown = parseCopy(earlier.markdown);
    expect(json.facts).toHaveLength(39);
    expect(markdown.apps).toEqual(json.apps);
    expect(byText(markdown.facts).map(core)).toEqual(byText(json.facts).map(core));
  });

  test('takes Windows line breaks and a byte order mark', () => {
    const copy = parseCopy(`﻿${COPY.markdown.replace(/\n/g, '\r\n')}`);
    expect(copy.facts).toHaveLength(5);
  });

  test('keeps what it knows of a label and leaves the rest out', () => {
    const file = {
      schema: 'faxeum-copy',
      version: 1,
      created: '2026-12-08',
      facts: [
        {
          text: 'Has a\nnew   job',
          apps: ['claude'],
          topics: ['astrology', 'work'],
          sensitive: ['mood'],
          provenance: 'guessed',
          date: 'last week',
        },
        { text: 'Keeps a diary', apps: ['gemini'], topics: [] },
      ],
    };
    const copy = parseCopy(JSON.stringify(file));
    expect(copy.apps).toEqual(['claude', 'gemini']);
    expect(copy.facts[0]).toEqual({
      text: 'Has a new job',
      apps: ['claude'],
      topics: ['work'],
      sensitive: [],
      location: null,
      provenance: null,
      date: null,
    });
    expect(copy.facts[1]?.topics).toEqual(['other']);
  });

  test('an app listed with no facts still belongs to the copy', () => {
    const file = { schema: 'faxeum-copy', version: 1, created: '2026-12-08', apps: ['meta'], facts: [] };
    expect(parseCopy(JSON.stringify(file)).apps).toEqual(['meta']);
  });

  const file = (change: Record<string, unknown>) => JSON.stringify({ ...JSON.parse(COPY.json), ...change });

  test.each([
    ['', 'This file is empty. Drop the .json or .md copy you saved in step 4 of the audit.'],
    ['   \n', 'This file is empty. Drop the .json or .md copy'],
    ['PNG\u0000\u0001binary', NOT_A_COPY],
    ['# Notes\n\n- buy milk', NOT_A_COPY],
    ['[{"title":"Trip ideas","mapping":{}}]', "This JSON file isn't a Faxeum copy."],
    ['{"name":"faxeum","version":"0.1.0"}', "This JSON file isn't a Faxeum copy."],
    [
      '{"schema":"faxeum-copy","version":1,"created":"2026-',
      "damaged or cut off, so it can't be read. Drop the .md copy you saved with it, or run the audit again.",
    ],
    [file({ version: 2 }), 'saved by a newer Faxeum'],
    [
      file({ version: '1' }),
      'its version is missing. Drop the .md or .json copy you saved with it, or run the audit again.',
    ],
    [file({ created: '2026-02-30' }), 'its date is missing or wrong'],
    [file({ facts: 'none' }), 'its list of facts is missing'],
    [file({ facts: [{ text: 'Has a dog', apps: ['claude'] }, { apps: ['claude'] }] }), 'fact 2 has no text'],
    [file({ facts: [{ text: 'Has a dog', apps: [] }] }), 'fact 1 names no app'],
    [file({ facts: [{ text: 'Has a dog', apps: ['copilot'] }] }), "names an app this page doesn't know yet"],
  ])('refuses %j in plain words', (text, message) => {
    expect(() => parseCopy(text)).toThrow(message);
  });

  test('never quotes the file back in an error: it would show on the page unmasked', () => {
    // A key-shaped app id, built here so none is committed.
    const key = ['ghp', 'FAKE'.repeat(9)].join('_');
    expect(() => parseCopy(file({ apps: [key] }))).toThrow(
      /^This copy names an app this page doesn't know yet\. Reload the page and try again\.$/,
    );
  });

  test('refuses an edited Markdown line, naming it, rather than guess', () => {
    const lines = COPY.markdown.split('\n');
    const at = lines.findIndex((line) => line.startsWith('- Has ADHD.'));
    lines[at] = '- Has ADHD, says my doctor';
    expect(() => parseCopy(lines.join('\n'))).toThrow(`Line ${at + 1} isn't written the way Faxeum writes`);
    const unknown = COPY.markdown.replace('## Health', '## Wellbeing');
    expect(() => parseCopy(unknown)).toThrow("can't be read reliably. Drop the .json copy instead.");
    const app = COPY.markdown.replace('(ChatGPT, saved)', '(Copilot, saved)');
    expect(() => parseCopy(app)).toThrow('Line');
  });
});

describe('readCopy', () => {
  // An obviously fake key, assembled here so no key-shaped string is committed.
  const FAKE_KEY = ['sk', 'proj', `FAKE${'zQ4wE8rT2yU6'.repeat(4)}`].join('-');

  test('masks a key inside a fact, so it never reaches the page', async () => {
    const copy = buildCopy([kept(`Keeps OPENAI_API_KEY=${FAKE_KEY} in a note`, 'claude')]);
    for (const text of [copy.json, copy.markdown]) {
      const read = await readCopy(text, 1234);
      expect(read.masked).toBe(1);
      expect(read.modified).toBe(1234);
      expect(read.facts[0]?.text).toContain('Keeps OPENAI_API_KEY=sk-proj-');
      expect(read.facts[0]?.text).not.toContain(FAKE_KEY.slice(12, 28));
    }
  });

  test('leaves a copy without keys as it was', async () => {
    const read = await readCopy(COPY.json);
    expect(read.masked).toBe(0);
    expect(read.facts).toEqual(mergeFacts(FACTS));
    expect('modified' in read).toBe(false);
  });
});
