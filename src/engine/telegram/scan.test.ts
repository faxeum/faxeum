import { describe, expect, test } from 'vitest';
import { fakeKey, TEST_SEED } from '../../../e2e/fixtures/export';
import type { Conversation, Message } from '../export/formats';
import { createTelegramTally, type TelegramScan } from './scan';

const KEY = fakeKey('openai');
const GITHUB = fakeKey('github');
const T = Date.parse('2025-03-14T10:00:00Z');
const DAY = 86_400_000;

const you = (text: string, time: number): Message => ({ role: 'you', text, time, from: 'Sam' });
const other = (from: string, text: string, time: number): Message => ({ role: 'other', text, time, from });

function chat(id: string, kind: string, title: string, messages: Message[]): Conversation {
  const times = messages.flatMap((message) => message.time ?? []);
  return {
    app: 'telegram',
    id,
    title,
    created: Math.min(...times),
    updated: Math.max(...times),
    messages,
    url: '',
    kind,
  };
}

async function scan(...chats: Conversation[]): Promise<TelegramScan> {
  const tally = createTelegramTally();
  for (const one of chats) await tally.add(one);
  return tally.result([], ['result.json']);
}

/** Everything the page could show of a scan. */
const shown = (result: TelegramScan) => JSON.stringify(result);

const saved = chat('42', 'saved_messages', 'Saved Messages', [
  you('groceries: milk, eggs', T - 3 * DAY),
  you(`my metamask backup words, keep them safe\n${TEST_SEED}\ndo not lose this note`, T - 2 * DAY),
  you('call the bank', T - DAY),
]);
const team = chat('-100', 'private_supergroup', 'Dev team', [
  other('Kim', `the deploy uses OPENAI_API_KEY=${KEY} for now`, T),
  you('thanks, it works', T + 1000),
  other('Lee', `same key here: ${KEY}`, T + 2000),
]);
const alex = chat('77', 'personal_chat', 'Alex', [
  other('Alex', 'can you send me the token?', T + DAY),
  you(`here it is ${GITHUB}`, T + DAY + 1000),
  other('Alex', `got it, ${GITHUB}`, T + DAY + 2000),
]);
const quiet = chat('78', 'personal_chat', 'Mum', [other('Mum', 'dinner on sunday?', T), you('yes!', T + 1)]);

describe('the Telegram tally', () => {
  test('Saved Messages first, then the newest; each secret attributed, dated and masked', async () => {
    const result = await scan(team, saved, alex, quiet);
    expect(result).toMatchObject({
      chats: 4,
      messages: 11,
      yours: 6,
      savedChat: true,
      keys: 3,
      saved: 1,
      first: T - 3 * DAY,
      last: T + DAY + 2000,
    });
    expect(result.flagged.map((one) => one.name)).toEqual(['Saved Messages', 'Alex', 'Dev team']);
    const [mine, dm, group] = result.flagged;
    expect(mine?.findings).toMatchObject([
      {
        type: 'seed-phrase',
        preview: 'le•••• … 12 words hidden',
        who: 'you',
        others: [],
        times: [T - 2 * DAY],
      },
    ]);
    expect(dm?.findings).toMatchObject([{ type: 'github', who: 'both', others: ['Alex'] }]);
    expect(dm?.findings[0]?.times).toEqual([T + DAY + 2000, T + DAY + 1000]);
    expect(group?.findings).toMatchObject([{ type: 'openai', who: 'other', others: ['Kim', 'Lee'] }]);
    for (const secret of [KEY, GITHUB, KEY.slice(12, 28), GITHUB.slice(8, 24)])
      expect(shown(result)).not.toContain(secret);
    for (const word of ['winner', 'sausage', 'yellow']) expect(shown(result)).not.toContain(word);
  });

  test('the words around a secret come from its own message, cut at whole words, every secret masked', async () => {
    const [mine] = (await scan(saved)).flagged;
    expect(mine?.findings[0]?.near).toEqual({
      before: 'my metamask backup words, keep them safe ',
      after: ' do not lose this note',
    });

    const close = chat('1', 'personal_chat', 'X', [
      you(`old ${GITHUB} and the new one ${KEY} are both in the repo, please rotate both today`, T),
    ]);
    const finds = (await scan(close)).flagged[0]?.findings ?? [];
    const near = finds.find((finding) => finding.type === 'openai')?.near;
    // the other key's preview can't be split across two lines
    expect(near?.before).toBe('…ghp_FA…\u2060E8rT and the new one ');
    expect(near?.after).toBe(' are both in the repo, please rotate both today');
    const long = chat('4', 'personal_chat', 'Y', [
      you(
        `${'xyzzy '.repeat(20)}the key ${KEY} goes in the deploy settings tonight, then we test everything again`,
        T,
      ),
    ]);
    expect((await scan(long)).flagged[0]?.findings[0]?.near).toEqual({
      before: '…xyzzy xyzzy xyzzy xyzzy xyzzy xyzzy xyzzy xyzzy the key ',
      after: ' goes in the deploy settings tonight, then we test…',
    });

    // a message that is only the secret has nothing around it
    const bare = chat('2', 'saved_messages', 'Saved Messages', [you(TEST_SEED, T)]);
    expect((await scan(bare)).flagged[0]?.findings[0]?.near).toBeNull();
  });

  test('CRLF and emoji: the seed is found across Windows line breaks, and the words around never split a character', async () => {
    const crlf = chat('5', 'saved_messages', 'Saved Messages', [
      you(`🦊🦊 seed for the 🔐 wallet:\r\n${TEST_SEED.split(' ').join('\r\n')}\r\n— don't lose 🙂`, T),
      you(`${'🙂'.repeat(40)} ключ:\r\n${KEY}\r\n${'é'.repeat(3)} ${'🙂'.repeat(40)}`, T + 1000),
    ]);
    const result = await scan(crlf);
    const found = result.flagged[0]?.findings ?? [];
    const seed = found.find((finding) => finding.type === 'seed-phrase');
    const key = found.find((finding) => finding.type === 'openai');
    expect(seed?.near).toEqual({ before: '🦊🦊 seed for the 🔐 wallet: ', after: " — don't lose 🙂" });
    expect(key?.near).toEqual({ before: '…ключ: ', after: ' ééé…' });
    // no half of a surrogate pair anywhere the page could show
    expect(shown(result)).not.toMatch(
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/,
    );
    for (const word of ['winner', 'sausage', 'yellow']) expect(shown(result)).not.toContain(word);
  });

  test('a seed split across two messages is found, and no word of it shows around anything', async () => {
    const words = TEST_SEED.split(' ');
    const split = chat('3', 'saved_messages', 'Saved Messages', [
      you(`wallet part one: ${words.slice(0, 6).join(' ')}`, T),
      you(`${words.slice(6).join(' ')} and a key ${KEY}`, T + 1000),
    ]);
    const result = await scan(split);
    expect(result.flagged[0]?.findings.map((finding) => finding.type).sort()).toEqual([
      'openai',
      'seed-phrase',
    ]);
    for (const word of ['winner', 'sausage', 'yellow', 'worth', 'useful'])
      expect(shown(result)).not.toContain(word);
  });

  test('the same chat in two exports counts once: the newer copy, with every secret either held', async () => {
    const older = chat('42', 'saved_messages', 'Saved Messages', [you(`old note ${GITHUB}`, T)]);
    const newer = chat('42', 'saved_messages', 'Saved Messages', [
      you('old note, cleaned', T),
      you(TEST_SEED, T + DAY),
    ]);
    for (const order of [
      [older, newer],
      [newer, older],
    ]) {
      const result = await scan(...order);
      expect(result).toMatchObject({ chats: 1, messages: 2, keys: 2, saved: 2 });
      expect(result.flagged[0]?.findings.map((finding) => finding.type)).toEqual(['seed-phrase', 'github']);
    }
  });

  test('the words around come from the newest copy, the one dated first', async () => {
    const twice = chat('6', 'saved_messages', 'Saved Messages', [
      you(`first place ${KEY}`, T),
      you(`newer place ${KEY} today`, T + DAY),
    ]);
    const result = await scan(twice);
    expect(result.flagged[0]?.findings[0]).toMatchObject({
      times: [T + DAY, T],
      near: { before: 'newer place ', after: ' today' },
    });
    expect((await scan(team)).savedChat).toBe(false);
  });

  test('what the key finder has no pattern for never shows around a key', async () => {
    // Built at run time, like every test secret: a password, a passphrase, a database password, a JWT secret,
    // a PIN, and an AWS key pair (the ID is found; its secret, without the word "secret" near it, is not).
    const password = ['Hunter', 400 + 2, '-Bravo!'].join('');
    const words = ['tulip', 'garden'].join('');
    const database = ['PgPass', 'x7Q2m9Lk'].join('-');
    const jwt = Array.from({ length: 48 }, (_, i) => ((i * 7 + 3) % 16).toString(16)).join('');
    const pin = String(4000 + 20);
    const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    const B64 = `${B32}abcdefghijklmnopqrstuvwxyz01+/`;
    const awsId = `AKIA${Array.from({ length: 16 }, (_, i) => B32[(i * 11 + 5) % 32]).join('')}`;
    const awsSecret = Array.from({ length: 40 }, (_, i) => B64[(i * 13 + 7) % 64]).join('');
    // BIP-39's public all-zero and all-one test vectors, and a 24-word seed saved with a typo: it fails its
    // checksum, and the finder takes only a window of it that passes by chance.
    const zero = [...Array(11).fill('abandon'), 'about'].join(' ');
    const ones = [...Array(11).fill('zoo'), 'wrong'].join(' ');
    const ahead = ['absorb', 'abstract'];
    const behind = [
      'cactus',
      'canal',
      'canoe',
      'canvas',
      'carbon',
      'cargo',
      'carpet',
      'casino',
      'castle',
      'catalog',
    ];
    const notes = chat('7', 'saved_messages', 'Saved Messages', [
      you(`metamask password: ${password}\nseed: ${zero}`, T),
      you(`ledger pin is ${pin}, passphrase ${words} seed ${ones}`, T + 1),
      you(
        `.env for prod\nDATABASE_URL=postgres://admin:${database}@db.internal:5432/app\nOPENAI_API_KEY=${KEY}\nJWT_SECRET=${jwt}\n`,
        T + 2,
      ),
      you(`aws prod\n${awsId}\n${awsSecret}`, T + 3),
      you(`wallet backup (24 words):\n${[...ahead, TEST_SEED, ...behind].join(' ')}`, T + 4),
    ]);
    const found = (await scan(notes)).flagged[0]?.findings ?? [];
    expect(found.filter((finding) => finding.type.startsWith('seed')).length).toBeGreaterThanOrEqual(3);
    expect(found.some((finding) => finding.type === 'aws-access-key' && finding.near)).toBe(true);
    const around = JSON.stringify(found.map((finding) => finding.near));
    for (const secret of [password, words, database, jwt, pin, awsSecret, awsSecret.slice(8, 24)])
      expect(around).not.toContain(secret);
    for (const word of [...ahead, ...behind, ...TEST_SEED.split(' ')]) expect(around).not.toContain(word);
    // what is no secret still reads: the colon of "password:", "seed" before a seed, each name in the .env
    expect(around).toContain('metamask password: ••• seed: ');
    expect(around).toContain('ledger pin is ••• passphrase ••• seed ');
    expect(around).toContain('OPENAI_API_KEY=');
    expect(around).toContain('JWT_SECRET=•••');
    // nor the punctuation around a key, hidden with the rest of its token
    const comma = chat('8', 'personal_chat', 'Alex', [other('Alex', `got it: (${GITHUB}), careful`, T)]);
    expect((await scan(comma)).flagged[0]?.findings[0]?.near).toEqual({
      before: 'got it: (',
      after: '), careful',
    });
    // one list word next to a seed is no seed: it stays
    expect((await scan(saved)).flagged[0]?.findings[0]?.near?.before).toBe(
      'my metamask backup words, keep them safe ',
    );
  });

  test('one secret keeps one number in every chat, and a name holding a key is masked', async () => {
    const named = chat('5', 'private_group', `Keys ${KEY}`, [other('Kim', `again ${KEY}`, T + 5 * DAY)]);
    const result = await scan(team, named);
    const numbers = result.flagged.flatMap((one) => one.findings.map((finding) => finding.secret));
    expect(new Set(numbers).size).toBe(1);
    expect(result.keys).toBe(1);
    expect(result.flagged[0]?.name).toBe('Keys sk-proj-FA…2yU6');
  });
});
