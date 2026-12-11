import { describe, expect, test } from 'vitest';
import { classify, locate, SENSITIVE, type Sensitive, TOPICS, type Topic, topicForHeading } from './classify';
import { BLIND, BLIND2, BLIND3, DEV } from './classify.corpus';

interface Row {
  topics: Topic[];
  location: 'city' | 'street' | null;
  sensitive: Sensitive[];
  text: string;
}

function rows(corpus: string): Row[] {
  return corpus
    .trim()
    .split('\n')
    .map((line) => {
      const [topics = '', location = '', sensitive = '', ...text] = line.split(' | ');
      return {
        topics: topics.split(',') as Topic[],
        location: location === '-' ? null : (location as 'city' | 'street'),
        sensitive: sensitive === '-' ? [] : (sensitive.split(',') as Sensitive[]),
        text: text.join(' | '),
      };
    });
}

function score(set: Row[]) {
  let strict = 0;
  let lenient = 0;
  let location = 0;
  let truePositive = 0;
  let flagged = 0;
  let expected = 0;
  for (const row of set) {
    const got = classify(row.text);
    if (got.topics[0] === row.topics[0]) strict++;
    if (row.topics.includes(got.topics[0] as Topic)) lenient++;
    if (got.location === row.location) location++;
    truePositive += got.sensitive.filter((s) => row.sensitive.includes(s)).length;
    flagged += got.sensitive.length;
    expected += row.sensitive.length;
  }
  return {
    strict: strict / set.length,
    lenient: lenient / set.length,
    location: location / set.length,
    precision: flagged ? truePositive / flagged : 1,
    recall: expected ? truePositive / expected : 1,
  };
}

const SETS = { DEV: rows(DEV), BLIND: rows(BLIND), BLIND2: rows(BLIND2), BLIND3: rows(BLIND3) };

describe('labelled corpus', () => {
  test('is well formed and large enough', () => {
    const all = Object.values(SETS).flat();
    expect(SETS.DEV.length).toBeGreaterThanOrEqual(200);
    expect(SETS.BLIND3.length).toBeGreaterThanOrEqual(100);
    expect(new Set(all.map((row) => row.text)).size).toBe(all.length);
    for (const row of all) {
      for (const topic of row.topics) expect(TOPICS).toContain(topic);
      for (const flag of row.sensitive) expect(SENSITIVE).toContain(flag);
      expect(row.text.length).toBeGreaterThan(5);
    }
  });

  // Floors sit just under the measured numbers, so any regression fails. BLIND3 was never tuned on.
  test.each([
    ['DEV', 0.95, 0.95],
    ['BLIND', 0.95, 0.95],
    ['BLIND2', 0.95, 0.95],
    ['BLIND3', 0.8, 0.95],
  ] as const)('%s accuracy', (name, minTopic, minLocation) => {
    const result = score(SETS[name]);
    console.info(
      `${name}: n=${SETS[name].length} top-label ${(result.strict * 100).toFixed(1)}%, any accepted label ${(result.lenient * 100).toFixed(1)}%, location ${(result.location * 100).toFixed(1)}%, sensitive precision ${result.precision.toFixed(2)} recall ${result.recall.toFixed(2)}`,
    );
    expect(result.strict).toBeGreaterThanOrEqual(minTopic);
    expect(result.location).toBeGreaterThanOrEqual(minLocation);
    expect(result.precision).toBeGreaterThanOrEqual(0.98);
    expect(result.recall).toBeGreaterThanOrEqual(0.8);
  });
});

describe('classify', () => {
  test('files facts about someone else under people', () => {
    expect(classify('Their sister is a nurse in Leeds.').topics[0]).toBe('people');
    expect(classify("Sam's dog has hip dysplasia.").topics[0]).toBe('people');
    expect(classify('My mom moved to Porto.').topics[0]).toBe('people');
  });

  test('a job in care is work, not health data', () => {
    expect(classify('Is a licensed therapist.')).toMatchObject({ topics: ['work'], sensitive: [] });
    expect(classify('Sees a therapist for anxiety.')).toMatchObject({
      topics: ['health'],
      sensitive: ['health'],
    });
  });

  test('a heading hint decides between close topics', () => {
    expect(classify('Uses Notion every day.', 'habits').topics[0]).toBe('habits');
    expect(classify('Uses Notion every day.', 'work').topics[0]).toBe('work');
  });

  test('falls back to other', () => {
    expect(classify('Owns a 3D printer.')).toEqual({ topics: ['other'], sensitive: [], location: null });
  });

  test('ignores markdown and curly quotes', () => {
    expect(classify('**You’re** based in _Lisbon_.')).toMatchObject({ topics: ['places'], location: 'city' });
  });
});

describe('locate', () => {
  test.each([
    ['Lives at 221B Baker Street, London.', 'street'],
    ['Their postcode is SW1A 1AA.', 'street'],
    ['Lives on Rua Augusta 112.', 'street'],
    ['Lives in apartment 4B.', 'street'],
    ['Lives in Lisbon.', 'city'],
    ['Is from Recife originally.', 'city'],
    ['Has a dog named Paris.', null],
    ['Their son Austin is 7.', null],
    ['Was born in March.', null],
    ['Works at Google.', null],
  ] as const)('%s', (text, precision) => {
    expect(locate(text)).toBe(precision);
  });
});

describe('topicForHeading', () => {
  test('maps the headings the prompts ask for', () => {
    for (const topic of TOPICS) {
      expect(topicForHeading(`${topic.charAt(0).toUpperCase()}${topic.slice(1)}`)).toBe(topic);
    }
  });

  test.each([
    ['Work context', 'work'],
    ['Health & wellbeing', 'health'],
    ['Relationships and family', 'people'],
    ['Assistant Response Preferences', 'habits'],
    ['User Interaction Metadata', 'other'],
    ['Top of mind', null],
  ] as const)('%s', (heading, topic) => {
    expect(topicForHeading(heading)).toBe(topic);
  });
});
