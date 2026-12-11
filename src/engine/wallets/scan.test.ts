import { describe, expect, test } from 'vitest';
import { chatgptExport, fakeKey, TEST_SEED, telegramExport } from '../../../e2e/fixtures/export';
import { budget } from '../budget';
import type { ScanProgress } from '../export/keys';
import { TELEGRAM_HTML } from '../export/telegram';
import { sameAddress } from './address';
import {
  addressKey,
  type Chat,
  createWalletTally,
  lookup,
  MAX_ADDRESSES,
  MAX_LISTED,
  NOT_DATA,
  PASTED,
  type Role,
  readList,
  type Spotted,
  scanFiles,
  type WalletScan,
} from './scan';

// Published test vectors and well-known public addresses only, as in address.test.ts.
const EVM = '0x52908400098527886E0F7030069857D2E4169EE7';
const SEGWIT = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
const SOLANA = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const TAPROOT = 'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0';
const KEY = fakeKey('openai');
const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const T = Date.parse('2025-03-14T10:00:00Z');
const DAY = 86_400_000;

const say = (role: Role, text: string, time: number | null = T, from?: string) => ({
  role,
  text,
  time,
  ...(from === undefined ? {} : { from }),
});

function chat(app: Chat['app'], id: string, messages: Chat['messages'], extra: Partial<Chat> = {}): Chat {
  const times = messages.flatMap((message) => message.time ?? []);
  return {
    app,
    id,
    title: `Chat ${id}`,
    created: times.length ? Math.min(...times) : null,
    updated: times.length ? Math.max(...times) : null,
    messages,
    url: app === 'chatgpt' ? `https://chatgpt.com/c/${id}` : '',
    ...extra,
  };
}

async function scan(...chats: Chat[]): Promise<WalletScan> {
  const tally = createWalletTally();
  for (const one of chats) await tally.add(one);
  return tally.result([], ['export.zip']);
}

/** Everything the page could show of a scan. */
const shown = (result: WalletScan) => JSON.stringify(result);

/** The words kept around an address, for a chat that names it once. */
async function nearOf(text: string, address = EVM) {
  const result = await scan(chat('chatgpt', 'n', [say('you', text)]));
  const one = result.addresses.find((spotted) => sameAddress(spotted.address, address));
  return one?.mentions[0]?.near ?? null;
}

describe('the wallet tally', () => {
  test('one address in two chats: both listed, newest first, with the words from the person’s own message', async () => {
    const result = await scan(
      chat('chatgpt', 'tax', [
        say('you', `I'm Sam Rivera in Lisbon. Sort the trades from my wallet ${EVM.toLowerCase()} please.`),
        say('app', `Sure. Export the history of ${EVM} first, then send the file.`, T + 1000),
      ]),
      chat('chatgpt', 'dinner', [say('you', 'Dinner for six?', T + DAY)]),
      chat(
        'claude',
        'airdrop',
        [
          say('you', `Is this airdrop to ${EVM} real?`, T + 3 * DAY),
          say('app', 'Likely a scam.', T + 3 * DAY),
        ],
        { url: 'https://claude.ai/chat/airdrop' },
      ),
    );
    expect(result).toMatchObject({ chats: 3, apps: { chatgpt: 2, claude: 1 } });
    expect(result.named.map((one) => one.title)).toEqual(['Chat tax', 'Chat airdrop']);
    expect(result.addresses).toHaveLength(1);
    const [spotted] = result.addresses;
    expect(spotted).toMatchObject({ address: EVM.toLowerCase(), chain: 'evm', yours: true });
    // newest first: the Claude chat, then the ChatGPT one that names it twice; each quote spells it as written
    expect(spotted?.mentions).toEqual([
      {
        chat: 1,
        first: T + 3 * DAY,
        last: T + 3 * DAY,
        times: 1,
        yours: true,
        near: { before: 'Is this airdrop to ', after: ' real?', by: 'you', address: EVM },
      },
      {
        chat: 0,
        first: T,
        last: T + 1000,
        times: 2,
        yours: true,
        near: {
          before: "I'm Sam Rivera in Lisbon. Sort the trades from my wallet ",
          after: ' please.',
          by: 'you',
          address: EVM.toLowerCase(),
        },
      },
    ]);
  });

  test('the words around it: cut at whole words, keys masked, other addresses shortened', async () => {
    const long = await nearOf(
      `${'filler '.repeat(20)}send the rent to ${EVM} and stash ${TEST_SEED}${' xyzzy'.repeat(30)}`,
    );
    expect(long?.before).toMatch(/^…(?:filler )+send the rent to $/);
    // a seed shows as its preview and counts as that much, whole
    expect(long?.after).toBe(' and stash le•••• … 12 words hidden xyzzy xyzzy xyzzy xyzzy…');

    const pair = await nearOf(`my two wallets: ${EVM} and ${SOLANA}, both empty`);
    expect(pair).toEqual({
      before: 'my two wallets: ',
      after: ' and EPjFWd…Dt1v, both empty',
      by: 'you',
      address: EVM,
    });
    expect((await nearOf(`old ${SOLANA} and new ${EVM}`))?.before).toBe('old EPjFWd…Dt1v and new ');
    expect((await nearOf(`${KEY} goes with ${EVM}`))?.before).toBe('sk-proj-FA…2yU6 goes with ');

    // a message that is only the address has nothing around it
    expect(await nearOf(EVM)).toBeNull();
    expect(await nearOf(`  ${EVM}\n`)).toBeNull();
  });

  test('CRLF and emoji: line breaks read as spaces, and the cut never splits a character', async () => {
    expect(await nearOf(`line one\r\nwallet:\r\n${EVM}\r\nline three`)).toMatchObject({
      before: 'line one wallet: ',
      after: ' line three',
    });
    const emoji = await nearOf(`${'🙂'.repeat(40)}:${EVM}:${'🙂'.repeat(40)}`);
    expect(emoji?.before).toBe(`…${'🙂'.repeat(29)}:`);
    expect(emoji?.after).toBe(`:${'🙂'.repeat(29)}…`);
    expect(emoji?.before.isWellFormed() && emoji.after.isWellFormed()).toBe(true);
  });

  test('a long word next to the address is cut between letters, never inside one', async () => {
    // Thai writes no spaces, and its vowel marks sit on the letter before them; a family emoji is five code points.
    const thai = 'สวัสดีครับ'.repeat(12);
    const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'.repeat(12);
    const near = await nearOf(`${thai}${EVM}${family}`);
    const before = near?.before.replace(/^…/, '') ?? '';
    const after = near?.after.replace(/…$/, '') ?? '';
    expect(thai.endsWith(before) && !/^\p{M}/u.test(before)).toBe(true);
    expect(after).toBe('\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'.repeat(7));
  });

  test('a key the key finder passes over never shows in part: beside an address, in a title, as a name', async () => {
    // Built at run time, like every key-shaped value here. 0x and 64 hex with no key word near reads as a
    // transaction hash to the key finder; 128 hex is an Ed25519 pair written out; 88 base58, a Solana key.
    const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
    const hex = Array.from(random(64), (byte) => byte.toString(16).padStart(2, '0')).join('');
    const base58 = Array.from(random(88), (byte) => BASE58[byte % 58]).join('');
    const key = `0x${hex.slice(0, 64)}`;
    /** The most characters of the secret in a row that show. */
    const longest = (shown: string, secret: string) => {
      for (let n = secret.length; n > 0; n--)
        for (let i = 0; i + n <= secret.length; i++) if (shown.includes(secret.slice(i, i + n))) return n;
      return 0;
    };
    const cases: Array<[text: string, secret: string]> = [
      [`${EVM}\n${key}`, key],
      [`${key}\n${EVM}`, key],
      [`${EVM},${key}`, key],
      [`(${key}) ${EVM}`, key],
      [`${EVM} 秘密鍵は${key}`, key],
      [`${EVM}\n${hex}`, hex],
      [`send to ${EVM} ${base58}`, base58],
    ];
    for (const [i, [text, secret]] of cases.entries()) {
      const near = await nearOf(text);
      expect(longest(`${near?.before}|${near?.after}`, secret), `case ${i}`).toBeLessThanOrEqual(6);
    }
    const result = await scan(
      chat('claude', 't', [say('you', `is this the key for ${EVM}?`)], { title: key }),
      chat('telegram', 'g', [say('other', `pay me at ${EVM}`, T, `Sam ${base58}`)]),
    );
    expect(longest(result.named[0]?.title ?? key, key)).toBeLessThanOrEqual(6);
    expect(longest(shown(result), key)).toBeLessThanOrEqual(6);
    expect(longest(shown(result), base58)).toBeLessThanOrEqual(6);
    // a long word with no digit in it, or no letter, is a word or a number: it shows as it is
    expect((await nearOf(`pay ${EVM},${'y'.repeat(50)}`))?.after).toBe(`,${'y'.repeat(50)}`);
  });

  test('a list of words in the app’s reply that fails the seed checksum is no key, as on the export page', async () => {
    const words = `${TEST_SEED.split(' ').slice(0, 11).join(' ')} zoo`;
    const result = await scan(
      chat('chatgpt', 'poem', [say('you', `a poem about my wallet ${EVM}`), say('app', `Okay:\n${words}\n`)]),
      chat('chatgpt', 'mine', [say('you', `my wallet ${EVM}`), say('you', words)]),
    );
    expect(result.named.find((one) => one.id === 'poem')?.keys).toEqual([]);
    expect(result.named.find((one) => one.id === 'mine')?.keys).toEqual(['Possible seed phrase']);
    // masked all the same
    expect(shown(result)).not.toContain('winner thank');
  });

  test('the chats that hold a key come first, then the newest; an address goes by its newest chat', async () => {
    const result = await scan(
      chat('chatgpt', 'new', [say('you', `${EVM} again`, T + 9 * DAY)]),
      chat('chatgpt', 'key', [say('you', `${EVM} and ${TEST_SEED}`, T)]),
      chat('chatgpt', 'b1', [say('you', `${SEGWIT} once`, T + 5 * DAY)]),
      chat('chatgpt', 'b2', [say('you', `${SEGWIT} twice`, T + 4 * DAY)]),
    );
    const ids = (one?: Spotted) => one?.mentions.map((mention) => result.named[mention.chat]?.id);
    // two chats each: the EVM one was named last on day 9, after the Bitcoin one's day 5
    expect(result.addresses.map((one) => one.address)).toEqual([EVM, SEGWIT]);
    expect(ids(result.addresses[0])).toEqual(['key', 'new']);
    expect(ids(result.addresses[1])).toEqual(['b1', 'b2']);
  });

  test('an address named only in another version of a message says so', async () => {
    const result = await scan(
      chat('chatgpt', 'edited', [
        { role: 'you', text: `send it to ${TAPROOT}`, time: T, branch: true },
        say('you', 'send it to my cold wallet', T),
      ]),
      chat('chatgpt', 'kept', [
        { role: 'you', text: `send it to ${TAPROOT}`, time: T + DAY, branch: true },
        say('you', `no, to ${TAPROOT} please`, T + DAY),
      ]),
    );
    expect(
      result.addresses[0]?.mentions.map((mention) => [result.named[mention.chat]?.id, mention.branch]),
    ).toEqual([
      ['kept', undefined],
      ['edited', true],
    ]);
  });

  test('which are yours: only addresses the person wrote are asked about; the rest are still found', async () => {
    const result = await scan(
      chat('chatgpt', 'a', [
        say('you', `is ${EVM} safe to share?`),
        say('app', `Yes. The USDC mint, ${SOLANA}, is public too.`),
      ]),
      chat('telegram', '-100', [say('other', `pay me at ${SEGWIT} please`, T, 'Kim')], {
        kind: 'private_group',
      }),
    );
    const by = (address: string) => result.addresses.find((one) => sameAddress(one.address, address));
    expect(by(EVM)?.yours).toBe(true);
    expect(by(SOLANA)).toMatchObject({ yours: false, mentions: [{ yours: false, near: { by: 'app' } }] });
    expect(by(SEGWIT)?.mentions[0]).toMatchObject({
      yours: false,
      near: { before: 'pay me at ', after: ' please', by: 'other', from: 'Kim' },
    });
    expect(result.named[1]).toMatchObject({ app: 'telegram', kind: 'private_group', url: '' });
  });

  test('the person’s own words win over a reply’s, and words win over a bare address', async () => {
    const result = await scan(
      chat('chatgpt', 'a', [
        say('app', `Your address ${EVM} is on the list.`),
        say('you', EVM, T + 1),
        say('you', `ok so ${EVM} is mine, Sam from Porto`, T + 2),
        say('app', `noted: ${EVM}`, T + 3),
      ]),
    );
    expect(result.addresses[0]?.mentions[0]).toMatchObject({
      times: 4,
      yours: true,
      near: { before: 'ok so ', after: ' is mine, Sam from Porto', by: 'you' },
    });
  });

  test('a chat that also holds keys names their kinds, never the keys; a title with a key is masked', async () => {
    const result = await scan(
      chat(
        'chatgpt',
        'k',
        [say('you', `wallet ${EVM} and OPENAI_API_KEY=${KEY}`), say('you', `backup:\n${TEST_SEED}`, T + 1)],
        { title: `deploy with ${KEY}` },
      ),
      chat('chatgpt', 'plain', [say('you', `just ${SEGWIT}`)]),
    );
    const [held, plain] = result.named;
    expect(held?.keys).toHaveLength(2);
    expect(held?.keys).toContain('Seed phrase (12 words)');
    expect(held?.title).toBe('deploy with sk-proj-FA…2yU6');
    expect(plain?.keys).toEqual([]);
    for (const secret of [KEY, KEY.slice(12, 28)]) expect(shown(result)).not.toContain(secret);
    for (const word of ['winner', 'sausage', 'yellow']) expect(shown(result)).not.toContain(word);
  });

  test('the same chat twice counts once, and its newer copy wins whichever comes first', async () => {
    const older = chat('chatgpt', 'same', [say('you', `old ${EVM}`, T)]);
    const newer = chat('chatgpt', 'same', [say('you', `new ${SEGWIT}`, T + DAY)]);
    for (const order of [
      [older, newer],
      [newer, older],
    ]) {
      const result = await scan(...order);
      expect(result.chats).toBe(1);
      expect(result.addresses.map((one) => one.address)).toEqual([SEGWIT]);
    }
  });

  test('more chats first, then the newest; dates may be missing', async () => {
    const result = await scan(
      chat('chatgpt', 'a', [say('you', `${SEGWIT}`, T)]),
      chat('chatgpt', 'b', [say('you', `${SEGWIT} again`, T + DAY)]),
      chat('chatgpt', 'c', [say('you', `${EVM} once`, T + 9 * DAY)]),
      chat('chatgpt', 'd', [say('you', `${SOLANA} with no date`, null)]),
    );
    expect(result.addresses.map((one) => one.address)).toEqual([SEGWIT, EVM, SOLANA]);
    expect(result.addresses[2]?.mentions[0]).toMatchObject({ first: null, last: null });
  });

  test(`past ${MAX_ADDRESSES.toLocaleString('en-US')} addresses, new ones are skipped with a note`, async () => {
    const list = Array.from({ length: MAX_ADDRESSES + 2 }, (_, i) => `0x${i.toString(16).padStart(40, '0')}`);
    const result = await scan(chat('chatgpt', 'list', [say('you', list.join(' '))]));
    expect(result.addresses).toHaveLength(MAX_ADDRESSES);
    expect(result.notes.map((note) => note.text)).toEqual([
      'These chats name more than 100,000 addresses. The first 100,000 are listed.',
    ]);
  }, 20_000);

  test('a big export stays quick', async () => {
    const words = 'lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor ';
    const tally = createWalletTally();
    const started = performance.now();
    for (let i = 0; i < 10_000; i++)
      await tally.add(
        chat(
          'chatgpt',
          `c${i}`,
          Array.from({ length: 6 }, (_, m) =>
            say(m % 2 ? 'app' : 'you', `${words.repeat(3)}${i % 10 === 0 && m === 2 ? EVM : ''}`, T + m),
          ),
        ),
      );
    const result = tally.result([], []);
    expect(performance.now() - started).toBeLessThan(budget(3000));
    expect(result.chats).toBe(10_000);
    expect(result.addresses[0]?.mentions).toHaveLength(1000);
  });
});

describe('scanFiles', () => {
  const tools = (progress: ScanProgress[] = []) => ({
    signal: new AbortController().signal,
    progress: (step: ScanProgress) => progress.push(step),
  });

  test('exports and text are read together: a pasted chat and a .md file are one chat each, all of it yours', async () => {
    const progress: ScanProgress[] = [];
    const result = await scanFiles(
      [
        new File([`my wallet is ${EVM}, rent goes there`], PASTED, { type: 'text/plain' }),
        new File([`# notes\nsend to ${SOLANA}`], 'chat.md'),
        new File(
          [
            chatgptExport([
              {
                id: 'g1',
                title: 'Wallet',
                created: T / 1000,
                turns: [{ role: 'user', text: `is ${EVM} mine?`, time: T / 1000 }],
              },
            ]),
          ],
          'conversations.json',
        ),
        new File(
          [
            telegramExport({
              userId: 7,
              chats: [
                {
                  id: 7,
                  type: 'saved_messages',
                  messages: [
                    {
                      id: 1,
                      date: '2025-03-01T10:00:00',
                      from: 'Me',
                      fromId: 'user7',
                      text: `btc ${SEGWIT}`,
                    },
                  ],
                },
              ],
            }),
          ],
          'result.json',
        ),
        new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'photo.png', { type: 'image/png' }),
      ],
      tools(progress),
    );
    expect(result.apps).toEqual({ text: 2, chatgpt: 1, telegram: 1 });
    expect(result.named.map((one) => one.title)).toEqual([
      'Pasted chat',
      'chat.md',
      'Wallet',
      'Saved Messages',
    ]);
    // most chats first, then the newest: the text file's has no date
    expect(result.addresses.map((one) => [one.address, one.yours, one.mentions.length])).toEqual([
      [EVM, true, 2],
      [SEGWIT, true, 1],
      [SOLANA, true, 1],
    ]);
    expect(result.notes).toMatchObject([{ file: 'photo.png', skipped: true }]);
    expect(progress.at(-1)).toMatchObject({ phase: 'reading', found: 3 });
  });

  test('a web page is named as one, not taken for Telegram’s HTML export; text alone reports no progress', async () => {
    const page = (name: string) =>
      new File(['<!DOCTYPE html><html><body>chats</body></html>'], name, { type: 'text/html' });
    const pasted = () => new File([`pay ${EVM}`], PASTED, { type: 'text/plain' });
    const result = await scanFiles([page('chat.html'), page('messages.html'), pasted()], tools());
    expect(result.notes).toEqual([
      { file: 'chat.html', text: NOT_DATA, fatal: true, skipped: true },
      { file: 'messages.html', text: TELEGRAM_HTML, fatal: true },
    ]);
    expect(result.chats).toBe(1);

    const quiet: ScanProgress[] = [];
    await scanFiles([pasted()], tools(quiet));
    expect(quiet).toEqual([]);

    // an empty text file is named as one, like an empty export file, not read as a chat with nothing in it
    const empty = await scanFiles([new File([' \n'], 'notes.txt', { type: 'text/plain' })], tools());
    expect(empty).toMatchObject({
      chats: 0,
      notes: [{ file: 'notes.txt', text: 'This file is empty.', fatal: true }],
    });
  });

  test('a cancelled run stops, also when Stop comes while a text file is read', async () => {
    const run = (controller: AbortController) =>
      scanFiles([new File([`a ${EVM}`], PASTED, { type: 'text/plain' })], {
        signal: controller.signal,
        progress: () => {},
      });
    const before = new AbortController();
    before.abort();
    await expect(run(before)).rejects.toThrow();
    const during = new AbortController();
    const running = run(during);
    during.abort();
    await expect(running).rejects.toThrow();
  });
});

describe('readList', () => {
  test('any number per line, each once in order, case aside; lines without one and lines with a key named', async () => {
    const read = await readList(
      [
        EVM,
        '',
        `  ${EVM.toLowerCase()}  `,
        `my btc: ${SEGWIT}, sol ${SOLANA}`,
        'hello there',
        'name.eth',
        TEST_SEED.split(' ').slice(0, 6).join(' '),
        TEST_SEED.split(' ').slice(6).join(' '),
        `https://etherscan.io/address/${SEGWIT.toUpperCase()}`,
      ].join('\n'),
    );
    expect(read.addresses.map((one) => [one.address, one.chain])).toEqual([
      [EVM, 'evm'],
      [SEGWIT, 'bitcoin'],
      [SOLANA, 'solana'],
      ['name.eth', 'ens'],
    ]);
    expect(read).toMatchObject({ unread: [5], secret: [7, 8], over: 0 });
    // Windows line ends
    expect(await readList(`${EVM}\r\nhello\r\n${SEGWIT}\r\n`)).toMatchObject({
      addresses: [{ address: EVM }, { address: SEGWIT }],
      unread: [2],
      secret: [],
    });
    expect(await readList('')).toEqual({ addresses: [], unread: [], secret: [], over: 0 });
  });

  test(`looks for the first ${MAX_LISTED} and says how many more`, async () => {
    const list = Array.from(
      { length: MAX_LISTED + 3 },
      (_, i) => `0x${(i + 1).toString(16).padStart(40, '0')}`,
    );
    const read = await readList(list.join('\n'));
    expect(read.addresses).toHaveLength(MAX_LISTED);
    expect(read.over).toBe(3);
  });
});

describe('lookup', () => {
  test('the chats that name each address, found ones first, with what they hold and when', async () => {
    const result = await scan(
      chat('chatgpt', 'a', [say('you', `${EVM} and ${TEST_SEED}`, T)]),
      chat('chatgpt', 'b', [say('you', `${EVM} and ${SEGWIT}`, T + 5 * DAY)]),
    );
    const { addresses } = await readList([TAPROOT, SEGWIT, EVM].join('\n'));
    const answer = lookup(result, addresses);
    expect(
      answer.matches.map((match) => [match.listed.address, match.spotted?.mentions.length ?? 0]),
    ).toEqual([
      [SEGWIT, 1],
      [EVM, 2],
      [TAPROOT, 0],
    ]);
    expect(answer).toMatchObject({ found: 2, chats: 2, keys: 1, first: T, last: T + 5 * DAY });
    expect(lookup(result, [])).toMatchObject({ matches: [], found: 0, chats: 0, first: null, last: null });
  });

  test('addressKey agrees with sameAddress', () => {
    const forms = [
      EVM,
      EVM.toLowerCase(),
      SEGWIT,
      SEGWIT.toUpperCase(),
      SOLANA,
      SOLANA.toLowerCase(),
      'Name.eth',
    ];
    for (const a of forms)
      for (const b of [...forms, 'name.eth'])
        expect(addressKey(a) === addressKey(b), `${a} / ${b}`).toBe(sameAddress(a, b));
  });
});
