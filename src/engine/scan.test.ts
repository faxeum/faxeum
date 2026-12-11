import { describe, expect, test } from 'vitest';
import { APPS, appName, DEMO_ANSWERS, demoChat, roast, roasts, scanText, TOPICS } from '.';

const LEGAL = 'legal winner thank year wave sausage worth useful legal winner thank yellow';

describe('scanText', () => {
  test('a chat is checked for keys only', async () => {
    const result = await scanText(demoChat(), 'chat');
    expect(result.facts).toEqual([]);
    expect(result.findings.map((f) => [f.type, f.confidence])).toEqual([
      ['seed-phrase', 'high'],
      ['openai', 'high'],
    ]);
  });

  test('a secret inside an answer is found and never reaches a fact', async () => {
    const answer = `# Crypto\n- Keeps their seed phrase ${LEGAL} in notes [saved]\n- Holds ETH [saved]`;
    const result = await scanText(answer, 'chatgpt');
    expect(result.findings).toHaveLength(1);
    expect(result.facts).toHaveLength(2);
    const facts = JSON.stringify(result.facts);
    for (const word of ['winner', 'sausage', 'yellow']) expect(facts).not.toContain(word);
    expect(result.facts[0]?.text).toContain('le•••• … 12 words hidden');
  });

  test("the app's own requested heading decides the topic, whatever the wording suggests", async () => {
    const answer = '# People\n- Married to Priya, who is a pharmacist [saved 2024-11-03]';
    const [fact] = (await scanText(answer, 'chatgpt')).facts;
    expect(fact?.topics[0]).toBe('people');
  });

  test.each(APPS.map((app) => app.id))('demo answer for %s reads into labelled facts', async (app) => {
    const result = await scanText(DEMO_ANSWERS[app], app);
    expect(result.findings).toEqual([]);
    expect(result.facts.length).toBeGreaterThanOrEqual(6);
    if (result.total !== null) expect(result.facts).toHaveLength(result.total);
    for (const fact of result.facts) expect(fact.topics.length).toBeGreaterThan(0);
    const line = roast(appName(app), result.facts);
    expect(line).toContain(`${appName(app)} keeps ${result.facts.length} facts on you`);
    expect(line).not.toMatch(/memory|vault|agent|checkup/i);
  });

  test('the demo ChatGPT answer is labelled the way a person would', async () => {
    const { facts } = await scanText(DEMO_ANSWERS.chatgpt, 'chatgpt');
    const adhd = facts.find((f) => f.text.includes('ADHD'));
    expect(adhd).toMatchObject({ topics: ['health'], sensitive: ['health'] });
    expect(facts.find((f) => f.text.startsWith('Lives in Lisbon'))).toMatchObject({ location: 'city' });
    expect(facts.filter((f) => f.provenance === 'inferred')).toHaveLength(6);
  });
});

describe('roast', () => {
  test('handles an empty answer and never jokes about sensitive facts', () => {
    expect(roast('Gemini', [])).toMatch(/kept nothing we could read/);
    const sensitiveOnly = [{ topics: ['health' as const], sensitive: ['health' as const], provenance: null }];
    expect(roast('ChatGPT', sensitiveOnly)).toContain('the random stuff');
  });

  test("Sam's four apps get four different lines, each about a topic that app holds", async () => {
    const apps = await Promise.all(
      APPS.map(async ({ id, name }) => ({ name, facts: (await scanText(DEMO_ANSWERS[id], id)).facts })),
    );
    const lines = roasts(apps);
    const jokes = lines.map((line) => line.slice(line.indexOf('. ') + 2));
    expect(new Set(jokes).size).toBe(APPS.length);
    expect(lines[0]).toBe(roast('ChatGPT', apps[0]?.facts ?? []));
    expect(lines[3]).toContain("your dog's name");
  });

  test.each(TOPICS)('the %s line keeps to the visible-copy word list', (topic) => {
    const line = roast('Gemini', [{ topics: [topic], sensitive: [], provenance: null }]);
    expect(line).toMatch(/^Gemini keeps 1 fact on you\. \S/);
    expect(line).not.toMatch(/memory|vault|ai self|agent|checkup/i);
  });
});
