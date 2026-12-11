import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  chatgptConversation as chatgptFixture,
  claudeConversation as claudeFixture,
  fakeKey,
  geminiActivity,
  TEST_SEED,
} from '../../../e2e/fixtures/export';
import {
  type Conversation,
  chatgptConversation,
  claudeConversation,
  geminiDays,
  geminiExchange,
} from './formats';
import {
  type ChatFinding,
  cleanupList,
  createTally,
  DELETE_HELP,
  type FlaggedChat,
  QUOTED_TITLE,
  utcDay,
  whereIs,
} from './keys';

afterEach(() => vi.unstubAllEnvs());

const KEY = fakeKey('openai');
const GITHUB = fakeKey('github');
const DAY = 86_400;
const T = 1_741_946_400; // 14 Mar 2025, 10:00 UTC

const gpt = (raw: unknown) => chatgptConversation(raw) as Conversation;

const seedChat = gpt(
  chatgptFixture({
    id: 'seed',
    title: 'Wallet help',
    created: T,
    updated: T + 60,
    turns: [
      {
        role: 'user',
        text: `is this my backup?\n${TEST_SEED}`,
        time: T,
        editedTo: 'is this my backup? (removed)',
      },
      { role: 'assistant', text: 'Never share a recovery phrase.', time: T + 30 },
    ],
  }),
);
const keyChat = gpt(
  chatgptFixture({
    id: 'key',
    title: `Fix ${KEY}`,
    created: T + 2 * DAY,
    updated: T + 2 * DAY,
    turns: [
      { role: 'user', text: `my config\nOPENAI_API_KEY=${KEY}`, time: T + 2 * DAY },
      { role: 'assistant', text: `Set it like this:\nexport OPENAI_API_KEY=${KEY}` },
    ],
  }),
);
const cleanChat = gpt(
  chatgptFixture({
    id: 'clean',
    title: 'Dinner',
    created: T - DAY,
    turns: [{ role: 'user', text: 'pasta?' }],
  }),
);
const envChat = claudeConversation(
  claudeFixture({
    uuid: 'env',
    name: 'Deploy',
    created: '2025-03-20T10:00:00Z',
    turns: [
      {
        sender: 'human',
        text: 'see the file',
        attachments: [{ file_name: '.env', extracted_content: `GH=${GITHUB}` }],
      },
      { sender: 'assistant', text: `And reuse the same key: ${KEY}` },
    ],
  }),
) as Conversation;

async function scan(
  chats: Conversation[],
  notes: Parameters<ReturnType<typeof createTally>['result']>[0] = [],
) {
  const tally = createTally();
  for (const chat of chats) await tally.add(chat);
  return tally.result(notes, ['export.zip']);
}

const firstFinding = (chat: FlaggedChat | undefined) => chat?.findings[0] as ChatFinding;

// Twelve words from the BIP-39 list whose checksum fails: a poem's words, not anyone's seed.
const WORDS = [
  'ocean',
  'river',
  'forest',
  'garden',
  'winter',
  'summer',
  'shadow',
  'silver',
  'bridge',
  'island',
];
const POEM = [...WORDS, 'thunder', 'valley'].map((word, i) => `${i + 1}. ${word}`).join('\n');
const poemChat = (role: 'user' | 'assistant') =>
  gpt(
    chatgptFixture({
      id: `poem-${role}`,
      title: 'Words for a poem',
      created: T + 3 * DAY,
      turns: [
        { role: 'user', text: 'Give me 12 nature words for a poem, numbered.' },
        { role, text: `Here are 12 words for your poem:\n${POEM}` },
      ],
    }),
  );

describe('createTally', () => {
  test('who wrote each secret, how often, and a number per distinct secret', async () => {
    const result = await scan([seedChat, keyChat, cleanChat, envChat]);
    expect(result).toMatchObject({ chats: 4, keys: 3, yours: 2 + 1 + 1 + 1 });
    expect(result.apps).toEqual({ chatgpt: { chats: 3, yours: 4 }, claude: { chats: 1, yours: 1 } });
    // newest first
    expect(result.flagged.map((chat) => chat.id)).toEqual(['env', 'key', 'seed']);
    const [env, key, seed] = result.flagged;
    expect(seed?.findings).toMatchObject([{ type: 'seed-phrase', who: 'you', times: 1, time: T * 1000 }]);
    expect(key?.findings).toMatchObject([{ type: 'openai', who: 'both', times: 2 }]);
    expect(env?.findings.map((finding) => [finding.type, finding.who])).toEqual([
      ['github', 'you'],
      ['openai', 'app'],
    ]);
    // The same OpenAI key in two chats is one secret.
    expect(env?.findings[1]?.secret).toBe(key?.findings[0]?.secret);
    expect(result.first).toBe((T - DAY) * 1000);
    expect(result.last).toBe(Date.parse('2025-03-20T10:00:00Z'));
  });

  test('titles are masked, and no secret is anywhere in the result', async () => {
    const result = await scan([seedChat, keyChat, envChat]);
    expect(result.flagged.find((chat) => chat.id === 'key')?.title).toBe('Fix sk-proj-FA…2yU6');
    const all = JSON.stringify(result);
    for (const secret of [KEY, GITHUB, KEY.slice(10, 30), GITHUB.slice(6, 30)])
      expect(all).not.toContain(secret);
    for (const word of ['winner', 'sausage', 'yellow']) expect(all).not.toContain(word);
  });

  test('a title that quotes part of a key or of a seed is hidden, not shown with that part in it', async () => {
    const titled = (id: string, title: string, text: string) =>
      gpt(chatgptFixture({ id, title, created: T, turns: [{ role: 'user', text }] }));
    const seedWords = TEST_SEED.split(' ');
    const result = await scan([
      titled('key-start', `Fix ${KEY.slice(0, 30)}`, `${KEY} fails`),
      titled('key-end', `why ${KEY.slice(-14)}?`, `OPENAI_API_KEY=${KEY}`),
      titled('seed-start', `Recover ${seedWords.slice(0, 8).join(' ')}`, `my words: ${TEST_SEED}`),
      titled('seed-middle', `is "${seedWords.slice(4, 7).join(' ')}" right`, `backup: ${TEST_SEED}`),
      // what the preview shows anyway, or a word or two, is no part worth hiding
      titled('prefix', 'Where do I put my sk-proj- key?', KEY),
      titled('two-words', 'Legal winner, the musical', `seed ${TEST_SEED}`),
    ]);
    const title = (id: string) => result.flagged.find((chat) => chat.id === id)?.title;
    for (const id of ['key-start', 'key-end', 'seed-start', 'seed-middle'])
      expect(title(id)).toBe(QUOTED_TITLE);
    expect(title('prefix')).toBe('Where do I put my sk-proj- key?');
    expect(title('two-words')).toBe('Legal winner, the musical');
    const all = JSON.stringify(result.flagged.filter((chat) => chat.id !== 'two-words'));
    for (const part of [KEY.slice(10, 22), KEY.slice(-14), 'sausage worth useful', 'thank year wave'])
      expect(all).not.toContain(part);
  });

  test('a ChatGPT secret only in another version of a message says so', async () => {
    const result = await scan([seedChat, keyChat]);
    const [key, seed] = result.flagged;
    expect(seed?.findings[0]?.branch).toBe(true);
    expect(key?.findings[0]?.branch).toBeUndefined();
    expect(whereIs(firstFinding(seed), 'chatgpt')).toBe(
      'In another version of your message. ChatGPT keeps every version: in the chat, use the ‹ › arrows under that message to see it.',
    );
    expect(whereIs(firstFinding(key), 'chatgpt')).toBe("In your message and ChatGPT's reply, 2 times.");
  });

  test("a word list in the app's reply that fails the seed checksum is a maybe, not a key", async () => {
    const tally = createTally();
    await tally.add(poemChat('assistant'));
    expect(tally.found).toBe(0);
    const result = tally.result([], ['export.zip']);
    expect(result).toMatchObject({ chats: 1, keys: 0, flagged: [] });
    expect(result.maybe.map((chat) => chat.id)).toEqual(['poem-assistant']);
    expect(result.maybe[0]?.findings.map((finding) => [finding.type, finding.who])).toEqual([
      ['seed-phrase-checksum-fails', 'app'],
    ]);
    // the person's own: it may be their seed with a word wrong, so it counts
    const own = await scan([poemChat('user')]);
    expect(own).toMatchObject({ keys: 1, maybe: [] });
    expect(own.flagged.map((chat) => chat.id)).toEqual(['poem-user']);
    // next to a real key in the same chat, it stays with that chat
    const both = await scan([poemChat('assistant'), keyChat]);
    expect(both.maybe.map((chat) => chat.id)).toEqual(['poem-assistant']);
    expect(both.keys).toBe(1);
  });

  test("a Gemini secret is placed by the time My Activity shows it, in the person's own time zone", async () => {
    vi.stubEnv('TZ', 'Asia/Bangkok');
    const [day] = geminiDays(
      JSON.parse(
        geminiActivity([
          { prompt: 'why 401?', answerHtml: `<p>Use ${KEY}</p>`, time: '2025-11-28T22:00:00.000Z' },
        ]),
      ).map(geminiExchange),
    );
    const result = await scan([day as Conversation]);
    const [chat] = result.flagged;
    expect(chat?.title).toBe('Gemini prompts on 29 Nov 2025');
    expect(whereIs(firstFinding(chat), 'gemini')).toBe("In Gemini's reply, at 05:00 your time.");
    const list = cleanupList(result, Date.parse('2026-12-09T13:00:00Z'));
    expect(list).toContain('Dates are in UTC, Gemini’s in your own time zone.');
    expect(list).toContain('## Gemini prompts on 29 Nov 2025\n\nGemini. Open it:');
    expect(list).toContain("In Gemini's reply, at 05:00 your time. Revoke it:");
    expect(list).toContain(`Delete that prompt: ${DELETE_HELP.gemini}`);
    expect(list).not.toContain('28 Nov 2025');
  });

  test('the same chat from two exports counts once: the newer copy, and every secret either held', async () => {
    const older = gpt(
      chatgptFixture({
        id: 'twice',
        created: T,
        updated: T,
        turns: [{ role: 'user', text: `old key ${GITHUB}` }],
      }),
    );
    const newer = gpt(
      chatgptFixture({
        id: 'twice',
        created: T,
        updated: T + DAY,
        turns: [
          { role: 'user', text: 'old key (deleted)' },
          { role: 'user', text: 'and a second message' },
        ],
      }),
    );
    for (const order of [
      [newer, older],
      [older, newer],
    ]) {
      const result = await scan(order);
      expect(result).toMatchObject({ chats: 1, yours: 2, keys: 1 });
      expect(result.flagged[0]?.findings.map((finding) => finding.type)).toEqual(['github']);
    }
  });
});

describe('cleanupList', () => {
  test('every flagged chat with its link, masked previews, how to delete it, and what to do', async () => {
    const result = await scan([seedChat, keyChat, cleanChat, envChat]);
    const env = result.flagged.find((chat) => chat.id === 'env');
    if (env) env.title = 'Deploy\nfrom CI';
    const list = cleanupList(result, Date.parse('2026-12-09T13:00:00Z'));
    expect(list).toContain('# Cleanup list');
    // only what the page says it holds: no file names
    expect(list).toContain('Made by Faxeum on 9 Dec 2026. Dates are in UTC.');
    expect(list).not.toContain('export.zip');
    expect(list).toContain('3 chats held a key.');
    expect(list).toContain('## Wallet help');
    expect(list).toContain('## Deploy from CI\n');
    expect(list).toContain('ChatGPT, 14 Mar 2025. Open it: https://chatgpt.com/c/seed');
    expect(list).toContain('Claude, 20 Mar 2025. Open it: https://claude.ai/chat/env');
    // the same words as the page's cards
    expect(list).toContain(
      '- Seed phrase (12 words) `le•••• … 12 words hidden`. In another version of your message. ChatGPT keeps every version',
    );
    expect(list).toContain(
      "In your message and ChatGPT's reply, 2 times. Revoke it: https://platform.openai.com/api-keys",
    );
    expect(list).toContain(`Delete it: ${DELETE_HELP.claude}`);
    expect(list).not.toContain('Not read');
    expect(list).toContain('### Seed phrase (12 words)');
    expect(list).toContain('No keys in 1 other chat.');
    for (const secret of [KEY, GITHUB, KEY.slice(10, 30)]) expect(list).not.toContain(secret);
    for (const word of ['winner', 'sausage', 'yellow']) expect(list).not.toContain(word);
  });

  test('a clean export says so', async () => {
    const list = cleanupList(await scan([cleanChat]), 0);
    expect(list).toContain('No chat held a key.');
    expect(list).not.toContain('##');
  });

  test('what could not be read comes first, and the clean count says it covers only what was read', async () => {
    const result = await scan(
      [keyChat, cleanChat],
      [
        { file: 'cut.zip', text: 'This ZIP is incomplete. Download it again.', fatal: true },
        {
          file: 'conversations.json',
          text: 'conversations.json ends early. The chats before the end were read.',
          fatal: false,
        },
        {
          file: 'user.json',
          text: 'No ChatGPT, Claude or Gemini chats in this file.',
          fatal: true,
          skipped: true,
        },
      ],
    );
    const list = cleanupList(result, 0);
    expect(list).toContain(
      'Not read:\n\n- cut.zip: This ZIP is incomplete. Download it again.\n- conversations.json ends early.',
    );
    expect(list.indexOf('Not read:')).toBeLessThan(list.indexOf('held a key'));
    // a file with no chats in it was read: nothing was missed there
    expect(list).not.toContain('user.json');
    expect(list).toContain('No keys in 1 other chat, in what could be read.');
  });

  test("the sample's chats are made up: no link to a chat that doesn't exist", async () => {
    const list = cleanupList(await scan([seedChat, keyChat]), 0, true);
    expect(list).toContain('ChatGPT, 14 Mar 2025. Open it: (made-up chat)');
    expect(list).not.toContain('https://chatgpt.com/c/');
  });

  test('a word list that is likely no seed has its own short section', async () => {
    const list = cleanupList(await scan([poemChat('assistant'), cleanChat]), 0);
    expect(list).toContain('No chat held a key.');
    expect(list).toContain(
      "## Maybe not a key\n\n- Words for a poem: a list of words in ChatGPT's reply looks like a seed, but its checksum fails. Open it: https://chatgpt.com/c/poem-assistant",
    );
  });

  test('utcDay is the same on every machine', () => {
    expect(utcDay(Date.parse('2025-03-14T23:59:59Z'))).toBe('14 Mar 2025');
    expect(utcDay(Date.parse('2025-03-15T00:00:00Z'))).toBe('15 Mar 2025');
  });
});
