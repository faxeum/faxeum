import { describe, expect, test } from 'vitest';
import { fakeKey, TEST_SEED, telegramChat, telegramExport } from '../../../e2e/fixtures/export';
import type { Conversation } from './formats';
import { JsonWalker } from './json';
import { TelegramChats, telegramPick, telegramText } from './telegram';

const KEY = fakeKey('openai');
const ME = 4242;

/** Reads a Telegram export in pieces of `size` bytes, the way readExports does. */
function read(json: string, { size = Number.POSITIVE_INFINITY, me = null as string | null } = {}) {
  const walker = new JsonWalker(telegramPick(false));
  const chats = new TelegramChats(me);
  const all = new TextEncoder().encode(json);
  const out: Conversation[] = [];
  for (let at = 0; at < all.length; at += Math.min(size, all.length))
    out.push(...chats.push(walker.push(all.subarray(at, at + Math.min(size, all.length)))));
  out.push(...chats.finish());
  return { chats: out, reader: chats, state: walker.state };
}

const FULL = telegramExport({
  userId: ME,
  chats: [
    {
      id: ME,
      type: 'saved_messages',
      messages: [
        { id: 1, date: '2025-03-06T14:02:00', from: 'Sam', fromId: `user${ME}`, text: `backup ${TEST_SEED}` },
        // forwarded into Saved Messages: still the person's own note
        { id: 2, date: '2025-03-07T09:00:00', from: 'Alex', fromId: 'user77', text: 'note to self' },
      ],
    },
    {
      id: 77,
      name: 'Alex',
      type: 'personal_chat',
      messages: [
        { id: 3, date: '2025-04-01T10:00:00', from: 'Alex', fromId: 'user77', text: 'hi' },
        { id: 4, date: '2025-04-01T10:01:00', from: 'Sam', fromId: `user${ME}`, text: 'hello' },
        { id: 5, date: '2025-04-01T10:02:00', from: null, fromId: 'user78', text: 'from a deleted account' },
      ],
    },
    {
      id: 1_999_000_111,
      name: 'Dev team',
      type: 'private_supergroup',
      messages: [
        // the key split across a code entity and plain text, as Telegram writes it
        {
          id: 6,
          date: '2025-05-02T12:00:00',
          from: 'Kim',
          fromId: 'user90',
          text: ['our key: ', { type: 'code', text: KEY.slice(0, 20) }, KEY.slice(20)],
        },
        {
          id: 7,
          type: 'service',
          date: '2025-05-02T12:05:00',
          from: 'Kim',
          fromId: 'user90',
          text: TEST_SEED,
        },
        { id: 8, date: '2025-05-02T12:06:00', from: 'Kim', fromId: 'user90', text: '' },
      ],
    },
  ],
  leftChats: [
    {
      id: 5,
      name: 'Old channel',
      type: 'private_channel',
      messages: [
        { id: 9, date: '2025-01-01T00:00:00', from: 'Old channel', fromId: 'channel5', text: 'bye' },
      ],
    },
  ],
});

describe('telegramText', () => {
  test('joins every entity, falls back to text, and never breaks on odd shapes', () => {
    expect(
      telegramText({
        text_entities: [
          { type: 'plain', text: 'a ' },
          { type: 'bold', text: 'b' },
        ],
      }),
    ).toBe('a b');
    expect(telegramText({ text: ['a ', { type: 'link', text: 'https://x.test' }, ' c'] })).toBe(
      'a https://x.test c',
    );
    expect(telegramText({ text: 'plain', text_entities: [] })).toBe('plain');
    expect(telegramText({ text: 5, text_entities: [null, 7, { text: null }] })).toBe('');
    expect(telegramText({})).toBe('');
  });
});

describe('TelegramChats', () => {
  test('a full export: every chat, the account told apart, service messages and empty ones skipped', () => {
    const { chats, reader, state } = read(FULL);
    expect(state).toBe('end');
    expect(reader.me).toBe(String(ME));
    expect(chats.map((chat) => [chat.id, chat.title, chat.kind])).toEqual([
      [String(ME), 'Saved Messages', 'saved_messages'],
      ['77', 'Alex', 'personal_chat'],
      ['1999000111', 'Dev team', 'private_supergroup'],
      ['5', 'Old channel', 'private_channel'],
    ]);
    const [saved, alex, group] = chats as [Conversation, Conversation, Conversation];
    expect(saved.messages.map((message) => message.role)).toEqual(['you', 'you']);
    expect(saved.messages[0]?.text).toBe(`backup ${TEST_SEED}`);
    expect(saved.messages[0]?.time).toBe(Date.parse('2025-03-06T14:02:00Z'));
    expect(alex.messages.map((message) => [message.role, message.from])).toEqual([
      ['other', 'Alex'],
      ['you', 'Sam'],
      ['other', ''],
    ]);
    expect(group.messages).toEqual([
      { role: 'other', text: `our key: ${KEY}`, time: Date.parse('2025-05-02T12:00:00Z'), from: 'Kim' },
    ]);
    expect(group.created).toBe(Date.parse('2025-05-02T12:00:00Z'));
    expect(alex.updated).toBe(Date.parse('2025-04-01T10:02:00Z'));
    expect(chats.every((chat) => chat.app === 'telegram' && chat.url === '')).toBe(true);
    expect(reader.seen).toBe(9);
    expect([reader.chats, reader.others]).toEqual([4, 3]);
  });

  test('every chunk size reads the same chats', () => {
    const whole = read(FULL).chats;
    for (const size of [1, 2, 3, 7, 64, 333]) expect(read(FULL, { size }).chats).toEqual(whole);
  });

  test("one chat's export has no account: only Saved Messages count as yours", () => {
    const one = (type: string) =>
      JSON.stringify(
        telegramChat({
          id: 9,
          name: 'Kim',
          type,
          messages: [{ id: 1, date: '2025-01-01T10:00:00', from: 'Sam', fromId: `user${ME}`, text: 'hi' }],
        }),
      );
    expect(read(one('personal_chat')).chats[0]?.messages[0]?.role).toBe('other');
    expect(read(one('saved_messages')).chats[0]?.title).toBe('Saved Messages');
    expect(read(one('saved_messages')).chats[0]?.messages[0]?.role).toBe('you');
    // told whose account it is (by another file of the same account), it marks the person's messages
    expect(read(one('personal_chat'), { me: String(ME) }).chats[0]?.messages[0]?.role).toBe('you');
    // a kind of chat Telegram can't name is written with "type": null, and is still a chat
    const unnamed = read(one('personal_chat').replace('"type":"personal_chat"', '"type":null'));
    expect(unnamed.chats.map((chat) => [chat.title, chat.kind])).toEqual([['Kim', 'chat']]);
  });

  test('without the account, Saved Messages says whose it is: the chat with yourself has your id', () => {
    // Account information unticked: no personal_information
    const json = JSON.stringify({ ...JSON.parse(FULL), personal_information: undefined });
    const { chats, reader } = read(json);
    expect(reader.me).toBe(String(ME));
    expect(chats[1]?.messages.map((message) => message.role)).toEqual(['other', 'you', 'other']);
  });

  test("a chat's keys in any order, and older exports with numeric ids and no unix time", () => {
    const json = JSON.stringify({
      personal_information: { user_id: ME },
      chats: {
        list: [
          {
            messages: [
              { id: 1, type: 'message', date: '2019-06-01T08:30:00', from: 'Sam', from_id: ME, text: 'mine' },
            ],
            id: 3,
            type: 'personal_chat',
          },
          {
            messages: [{ id: 2, type: 'message', date: '2019-06-02T08:30:00', from: 'X', text: 'kept' }],
            type: 'saved_messages',
            id: ME,
          },
        ],
      },
    });
    const [chat, saved] = read(json).chats;
    expect(chat?.title).toBe('Deleted Account');
    expect(chat?.messages[0]?.role).toBe('you');
    expect(saved?.messages[0]?.role).toBe('you');
    // no zone in the file: Telegram's local time, read as this computer's
    expect(chat?.messages[0]?.time).toBe(new Date(2019, 5, 1, 8, 30).getTime());
  });

  test('a cut-off file gives the chat it stopped in, with the messages before the cut', () => {
    const cut = FULL.slice(0, FULL.indexOf('"id":4,'));
    const { chats, state } = read(cut);
    expect(state).toBe('inside');
    expect(chats.map((chat) => [chat.title, chat.messages.length])).toEqual([
      ['Saved Messages', 2],
      ['Alex', 1],
    ]);
  });

  test('counting reads no message, and anything else is not Telegram', () => {
    const walker = new JsonWalker(telegramPick(true));
    const count = new TelegramChats();
    const chats = count.push(walker.push(new TextEncoder().encode(FULL)));
    expect(chats.every((chat) => chat.messages.length === 0)).toBe(true);
    expect([count.found, count.seen, count.me]).toEqual([true, 9, String(ME)]);

    for (const other of [
      '{"id":"user-1","email":"a@b.test"}',
      '{"name":"x","type":"y","id":1}',
      '{"a":[1]}',
      // DiscordChatExporter and Meta's message_1.json: a list of messages, but no type of chat
      '{"guild":{"id":"1"},"channel":{"id":"2","type":"GuildTextChat"},"messages":[{"id":"3","type":"Default","content":"hi"}]}',
      '{"participants":[{"name":"Kim"}],"messages":[{"sender_name":"Kim","content":"hi"}],"title":"Kim"}',
    ]) {
      const reader = new TelegramChats();
      reader.push(new JsonWalker(telegramPick(true)).push(new TextEncoder().encode(other)));
      reader.finish();
      expect(reader.found).toBe(false);
    }
  });
});
