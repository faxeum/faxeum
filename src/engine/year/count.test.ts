import { describe, expect, test } from 'vitest';
import {
  chatgptConversation as chatgptFixture,
  claudeConversation as claudeFixture,
  fakeKey,
  geminiActivity,
  TEST_SEED,
} from '../../../e2e/fixtures/export';
import { budget } from '../budget';
import {
  type Conversation,
  chatgptConversation,
  claudeConversation,
  geminiDays,
  geminiExchange,
} from '../export/formats';
import {
  busiest,
  countWords,
  createYearTally,
  defaultYear,
  SLOT_MS,
  wallClock,
  type YearData,
  type YearStats,
  yearsOf,
} from './count';

const KEY = fakeKey('openai');
const s = (iso: string) => Date.parse(iso) / 1000;
const gpt = (raw: unknown) => chatgptConversation(raw) as Conversation;
const claude = (raw: unknown) => claudeConversation(raw) as Conversation;

describe('countWords', () => {
  test('runs between spaces that hold a letter or a digit', () => {
    expect(countWords('Hello, world!')).toBe(2);
    expect(countWords("don't stop me-now 3.5 **bold** (x)")).toBe(6);
    expect(countWords('  \n\t ')).toBe(0);
    expect(countWords('- -- * |')).toBe(0);
    expect(countWords('Café über naïve')).toBe(3);
    expect(countWords('one two three　four')).toBe(4);
    expect(countWords('안녕하세요 세계')).toBe(2);
    expect(countWords('')).toBe(0);
  });

  test('punctuation, dashes, bullets, arrows and emoji alone are no word, in any script', () => {
    expect(countWords('• milk • eggs • bread')).toBe(3);
    expect(countWords('great job 😀 🎉')).toBe(2);
    expect(countWords('I went home — then slept')).toBe(5);
    expect(countWords('login → settings → export')).toBe(3);
    expect(countWords('wait … what')).toBe(2);
    expect(countWords('2020 – 2024')).toBe(2);
    expect(countWords('✅ done')).toBe(1);
    expect(countWords('price: 5 €')).toBe(2);
    expect(countWords('« bonjour »')).toBe(1);
    expect(countWords('नमस्ते दुनिया, ½ cup, 𝒜 math')).toBe(6);
  });

  test('each Chinese or Japanese character is a word', () => {
    expect(countWords('日本語を話します')).toBe(8);
    expect(countWords('AI搭載の、カメラ。')).toBe(1 + 2 + 1 + 3);
    expect(countWords('我爱北京')).toBe(4);
  });

  test('a million characters in well under a second', () => {
    const text = 'lorem ipsum, dolor sit amet. '.repeat(40_000);
    const start = performance.now();
    expect(countWords(text)).toBe(200_000);
    expect(performance.now() - start).toBeLessThan(budget(1000));
  });
});

// Five chats over two years, two of them holding a key, one of them dropped twice.
const MARCH = [
  gpt(
    chatgptFixture({
      id: 'zebra',
      title: 'Zebra migration plan',
      created: s('2025-03-03T01:00:00Z'),
      updated: s('2025-03-03T01:20:00Z'),
      turns: [
        { role: 'system', text: 'You are ChatGPT.' },
        {
          role: 'user',
          text: 'plan the zebra migration',
          time: s('2025-03-03T01:00:00Z'),
          editedTo: 'plan the zebra crossing',
        },
        { role: 'assistant', text: 'Here is a plan.', time: s('2025-03-03T01:00:30Z') },
        { role: 'user', text: 'and the otters?', time: s('2025-03-03T01:20:00Z') },
        { role: 'assistant', text: 'Otters too.', time: null },
      ],
    }),
  ),
  gpt(
    chatgptFixture({
      id: 'deploy',
      title: 'Deploy',
      created: s('2025-03-04T01:10:00Z'),
      turns: [
        { role: 'user', text: `my key ${KEY}`, time: s('2025-03-04T01:10:00Z') },
        { role: 'assistant', text: 'Rotate it.', time: s('2025-03-04T01:11:00Z') },
      ],
    }),
  ),
  gpt(
    chatgptFixture({
      id: 'pasta',
      title: 'Pasta',
      created: s('2025-03-05T12:00:00Z'),
      turns: [{ role: 'user', text: 'pasta for six', time: s('2025-03-05T12:00:00Z') }],
    }),
  ),
];
const WALLET = claude(
  claudeFixture({
    uuid: 'wallet',
    name: 'Wallet',
    created: '2025-07-09T11:30:00Z',
    turns: [
      {
        sender: 'human',
        text: 'is this my backup?',
        time: '2025-07-09T11:30:00Z',
        attachments: [{ file_name: 'notes.txt', extracted_content: TEST_SEED }],
      },
      { sender: 'assistant', text: 'Never share it.', time: '2025-07-09T11:31:00Z' },
    ],
  }),
);
// 20:00 UTC on New Year's Eve: still 2024 in London, already 2025 in Seoul.
const EVE = claude(
  claudeFixture({
    uuid: 'eve',
    name: 'Eve',
    created: '2024-12-31T20:00:00Z',
    turns: [
      { sender: 'human', text: `a toast, and ${KEY} again`, time: '2024-12-31T20:00:00Z' },
      { sender: 'assistant', text: 'Cheers.', time: '2024-12-31T20:00:10Z' },
    ],
  }),
);
const GEMINI = geminiDays(
  (
    JSON.parse(
      geminiActivity([
        { prompt: 'a poem about rain', answerHtml: '<p>Rain.</p>', time: '2025-11-30T10:00:00Z' },
        { prompt: 'shorter', answerHtml: '<p>Drip.</p>', time: '2025-11-30T10:05:00Z' },
      ]),
    ) as unknown[]
  ).flatMap((item) => geminiExchange(item) ?? []),
);
// An older export of the zebra chat: one message, and an older update time. The newer copy wins.
const OLD_ZEBRA = gpt(
  chatgptFixture({
    id: 'zebra',
    title: 'Zebra',
    created: s('2025-03-03T01:00:00Z'),
    updated: s('2025-03-03T01:00:00Z'),
    turns: [{ role: 'user', text: 'plan the zebra migration', time: s('2025-03-03T01:00:00Z') }],
  }),
);

async function tally(chats: Conversation[]): Promise<YearData> {
  const year = createYearTally();
  for (const chat of chats) await year.add(chat);
  return year.result([], ['export.zip']);
}

const ALL = () => tally([...MARCH, OLD_ZEBRA, WALLET, EVE, ...GEMINI]);
const pick = (view: { years: YearStats[] }, year: number) => view.years.find((stats) => stats.year === year);

describe('createYearTally', () => {
  test('counts and times only: nothing from a title or a message survives', async () => {
    const data = await ALL();
    const json = JSON.stringify(data);
    for (const word of ['Zebra', 'zebra', 'otters', 'pasta', 'Wallet', 'backup', 'toast', 'rain', 'poem'])
      expect(json).not.toContain(word);
    expect(json).not.toContain(KEY.slice(8, 20));
    expect(json).not.toContain('winner');
    expect(data.files).toEqual(['export.zip']);
  });

  test('each chat once, the newer copy of one dropped twice', async () => {
    const data = await ALL();
    expect(data.chats).toHaveLength(6);
    expect(data.chats.filter((chat) => chat.app === 'chatgpt').map((chat) => chat.messages)).toEqual([
      5, 2, 1,
    ]);
    // the edited-away message and a reply without its own time both count, in their chat's quarter hours
    const zebra = data.slots.filter(
      (slot) => slot.app === 'chatgpt' && slot.at * SLOT_MS < Date.parse('2025-03-04'),
    );
    expect(zebra.reduce((sum, slot) => sum + slot.yours, 0)).toBe(3);
    expect(zebra.reduce((sum, slot) => sum + slot.replies, 0)).toBe(2);
    expect(zebra.reduce((sum, slot) => sum + slot.words, 0)).toBe(4 + 4 + 3);
    expect(data.undated).toBe(0);
  });

  test('the same key in two chats is one key, written at two times', async () => {
    const data = await ALL();
    const numbers = new Set(data.keys.map((key) => key.key));
    expect(numbers.size).toBe(2);
    expect(data.keys).toHaveLength(3);
    expect(data.keys.map((key) => key.time).sort()).toEqual(
      [
        Date.parse('2024-12-31T20:00:00Z'),
        Date.parse('2025-03-04T01:10:00Z'),
        Date.parse('2025-07-09T11:30:00Z'),
      ].sort(),
    );
  });

  test('a chat with no time anywhere is in no year, and its messages are counted as undated', async () => {
    const data = await tally([
      gpt(
        chatgptFixture({ id: 'x', title: 'No time', created: null, turns: [{ role: 'user', text: 'hi' }] }),
      ),
    ]);
    expect(data.chats).toEqual([{ app: 'chatgpt', start: null, messages: 1 }]);
    expect(data.slots).toEqual([]);
    expect(data.undated).toBe(1);
    expect(yearsOf(data, 'UTC').years).toEqual([]);
  });

  test('a time no real export holds (0, or 1e20 seconds) is no time, and never breaks the years', async () => {
    const data = await tally([
      gpt(
        chatgptFixture({
          id: 'broken',
          title: 'Broken',
          created: 1e20,
          turns: [
            { role: 'user', text: 'hi', time: 1e20 },
            { role: 'user', text: 'there', time: 0 },
          ],
        }),
      ),
      gpt(
        chatgptFixture({
          id: 'fine',
          title: 'Fine',
          created: s('2025-05-01T10:00:00Z'),
          turns: [{ role: 'user', text: `ok ${KEY}`, time: 1e20 }],
        }),
      ),
    ]);
    expect(data.undated).toBe(2);
    expect(data.chats.map((chat) => chat.start)).toEqual([null, Date.parse('2025-05-01T10:00:00Z')]);
    expect(data.keys).toEqual([{ key: 1, time: Date.parse('2025-05-01T10:00:00Z') }]);
    const view = yearsOf(data, 'Asia/Seoul');
    expect(view.years.map((stats) => stats.year)).toEqual([2025]);
    expect(view.years[0]).toMatchObject({ chats: 1, yours: 1, words: 2, keys: 1 });
    expect(view.first).toMatchObject({ year: 2025, month: 4, date: 1, hour: 19 });
  });

  test('Telegram chats are not part of a year in AI', async () => {
    const data = await tally([
      {
        app: 'telegram',
        id: '1',
        title: 'Saved',
        created: 0,
        updated: 0,
        url: '',
        messages: [{ role: 'you', text: 'hi', time: 0 }],
      },
    ]);
    expect(data.chats).toEqual([]);
  });
});

describe('yearsOf', () => {
  test('a year in UTC: chats by the day they started, the rest by your messages', async () => {
    const view = yearsOf(await ALL(), 'UTC');
    expect(view.years.map((stats) => stats.year)).toEqual([2024, 2025]);
    expect(view.first).toMatchObject({ year: 2024, month: 11, date: 31, hour: 20 });

    const y2025 = pick(view, 2025) as YearStats;
    expect(y2025).toMatchObject({ chats: 5, yours: 3 + 1 + 1 + 1 + 2, messages: 5 + 2 + 1 + 2 + 4 });
    expect(y2025.words).toBe(11 + 3 + 3 + 4 + 12 + 4 + 1);
    expect(y2025.apps.map((app) => [app.app, app.chats, app.messages, app.yours])).toEqual([
      ['chatgpt', 3, 8, 5],
      ['claude', 1, 2, 1],
      ['gemini', 1, 4, 2],
    ]);
    expect(y2025.busiest).toEqual({ month: 2, weekday: 0, hour: 1 });
    expect(y2025.streak).toEqual({ days: 3, first: 61, last: 63 });
    expect(y2025.longestChat).toBe(5);
    expect(y2025.keys).toBe(2);
    expect(y2025.days).toHaveLength(365);
    expect(y2025.months[2]).toBe(5);

    const y2024 = pick(view, 2024) as YearStats;
    expect(y2024).toMatchObject({ chats: 1, yours: 1, keys: 1, longestChat: 2 });
    expect(y2024.days).toHaveLength(366);
    expect(y2024.days[365]).toBe(1);
    expect(y2024.busiest).toEqual({ month: 11, weekday: 1, hour: 20 });
  });

  test('the same data on a Seoul clock: New Year’s Eve moves into 2025, hours move by nine', async () => {
    const view = yearsOf(await ALL(), 'Asia/Seoul');
    expect(view.years.map((stats) => stats.year)).toEqual([2025]);
    expect(view.first).toMatchObject({ year: 2025, month: 0, date: 1, hour: 5, weekday: 2 });
    const y2025 = view.years[0] as YearStats;
    expect(y2025.chats).toBe(6);
    expect(y2025.keys).toBe(2);
    expect(y2025.busiest).toEqual({ month: 2, weekday: 0, hour: 10 });
    expect(y2025.days[0]).toBe(1);
    expect(y2025.streak).toEqual({ days: 3, first: 61, last: 63 });
  });

  test('an empty chat is no chat: it adds no year and moves no first date', async () => {
    const empty = (uuid: string, created: string, turns: { sender: 'human'; text: string }[] = []) =>
      claude(claudeFixture({ uuid, name: 'Empty', created, turns }));
    const view = yearsOf(
      await tally([
        empty('before', '2024-03-03T03:00:00Z'),
        // a photo and no words: the export holds no message to count
        empty('photo', '2025-06-01T10:00:00Z', [{ sender: 'human', text: '' }]),
        ...MARCH.slice(2),
      ]),
      'UTC',
    );
    expect(view.years.map((stats) => stats.year)).toEqual([2025]);
    expect(view.years[0]).toMatchObject({ chats: 1, longestChat: 1 });
    expect(view.first).toMatchObject({ year: 2025, month: 2, date: 5 });
  });

  test('Gemini has no chats: each day you used it counts as one', async () => {
    const view = yearsOf(await tally(GEMINI), 'UTC');
    expect(view.years[0]).toMatchObject({ year: 2025, chats: 1, yours: 2, messages: 4, words: 4 + 1 });
    expect(view.years[0]?.busiest).toEqual({ month: 10, weekday: 6, hour: 10 });
  });
});

describe('wallClock', () => {
  test('daylight saving time, half and quarter hours', () => {
    const newYork = wallClock('America/New_York');
    expect(newYork(Date.parse('2025-03-09T06:59:00Z'))).toMatchObject({ date: 9, hour: 1 });
    expect(newYork(Date.parse('2025-03-09T07:00:00Z'))).toMatchObject({ date: 9, hour: 3 });
    expect(newYork(Date.parse('2025-11-02T05:30:00Z'))).toMatchObject({ hour: 1 });
    expect(newYork(Date.parse('2025-11-02T06:30:00Z'))).toMatchObject({ hour: 1 });
    // St John's moves at 05:30 UTC, inside an hour: a quarter hour each side of it is right
    const stJohns = wallClock('America/St_Johns');
    expect(stJohns(Date.parse('2025-03-09T05:15:00Z'))).toMatchObject({ hour: 1, date: 9 });
    expect(stJohns(Date.parse('2025-03-09T05:45:00Z'))).toMatchObject({ hour: 3, date: 9 });
    expect(wallClock('Asia/Kolkata')(Date.parse('2025-06-01T18:30:00Z'))).toMatchObject({ date: 2, hour: 0 });
    expect(wallClock('Asia/Kathmandu')(Date.parse('2025-06-01T18:14:00Z'))).toMatchObject({
      date: 1,
      hour: 23,
    });
    expect(wallClock('Asia/Kathmandu')(Date.parse('2025-06-01T18:15:00Z'))).toMatchObject({
      date: 2,
      hour: 0,
    });
  });

  test('day of the year, weekday from Monday, and UTC for a zone the browser does not know', () => {
    const utc = wallClock('UTC');
    expect(utc(Date.parse('2024-12-31T12:00:00Z'))).toMatchObject({ year: 2024, day: 365, weekday: 1 });
    expect(utc(Date.parse('2025-01-05T23:59:00Z'))).toMatchObject({ day: 4, weekday: 6 });
    expect(wallClock('Not/AZone')(Date.parse('2025-01-01T00:00:00Z'))).toMatchObject({ year: 2025, hour: 0 });
  });
});

describe('picking', () => {
  const year = (n: number, lastDay: number) =>
    ({ year: n, days: Array.from({ length: 365 }, (_, day) => (day === lastDay ? 1 : 0)) }) as YearStats;

  test('the latest year, or the one just ended while the new one is under a month old', () => {
    expect(defaultYear([year(2025, 200), year(2026, 300)])?.year).toBe(2026);
    expect(defaultYear([year(2025, 200), year(2026, 12)])?.year).toBe(2025);
    expect(defaultYear([year(2024, 200), year(2026, 12)])?.year).toBe(2026);
    expect(defaultYear([year(2026, 3)])?.year).toBe(2026);
    expect(defaultYear([])).toBeUndefined();
  });

  test('busiest: the earliest of a tie, nothing when all are zero', () => {
    expect(busiest([0, 3, 1, 3])).toBe(1);
    expect(busiest([0, 0])).toBeNull();
  });
});
