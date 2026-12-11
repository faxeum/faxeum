import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  type ChatGPTChat,
  chatgptExport,
  claudeExport,
  cutOff,
  geminiActivity,
  makeZip,
  TEST_SEED,
  type TelegramChat,
  telegramChat,
  telegramExport,
} from '../../../e2e/fixtures/export';
import type { Conversation } from './formats';
import { type ReadNote, type ReadOptions, type ReadProgress, readExports } from './read';
import {
  TELEGRAM_DROP,
  TELEGRAM_ENDS_EARLY,
  TELEGRAM_HTML,
  TELEGRAM_NO_CHATS,
  TELEGRAM_NO_OWNER,
} from './telegram';
import { INCOMPLETE } from './zip';

afterEach(() => vi.restoreAllMocks());

const file = (bytes: Uint8Array | string, name: string) =>
  new File([typeof bytes === 'string' ? bytes : new Uint8Array(bytes)], name);

async function read(files: File[], signal?: AbortSignal, apps?: ReadOptions['apps']) {
  const chats: Conversation[] = [];
  const notes: ReadNote[] = [];
  const progress: ReadProgress[] = [];
  for await (const chat of readExports(files, {
    signal,
    apps,
    onNote: (note) => notes.push(note),
    onProgress: (step) => progress.push(step),
  }))
    chats.push(chat);
  return { chats, notes, progress };
}

const chatgpt = (n: number, from = 0): ChatGPTChat[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `chat-${from + i}`,
    title: `Chat ${from + i}`,
    created: 1_700_000_000 + (from + i) * 3600,
    turns: [
      { role: 'user', text: `question ${from + i}` },
      { role: 'assistant', text: `answer ${from + i}` },
    ],
  }));

const claude = claudeExport([
  { uuid: 'u-1', name: 'Env help', turns: [{ sender: 'human', text: 'hello' }] },
  { uuid: 'u-2', turns: [{ sender: 'assistant', text: 'hi' }] },
]);

describe('readExports', () => {
  test('a ChatGPT ZIP split into numbered files, wherever they sit, around files that are not chats', async () => {
    const zip = await makeZip([
      { name: 'export/conversations-000.json', data: chatgptExport(chatgpt(3)) },
      { name: 'export/conversations-1.json', data: chatgptExport(chatgpt(2, 3)) },
      { name: 'export/user.json', data: '{"id":"user-1","email":"someone@example.com"}' },
      {
        name: 'export/message_feedback.json',
        data: '[{"id":"f","conversation_id":"chat-1","rating":"thumbsUp"}]',
      },
      {
        name: 'export/shared_conversations.json',
        data: '[{"id":"s","conversation_id":"chat-2","title":"x"}]',
      },
      { name: 'export/chat.html', data: '<html>the same chats again</html>' },
      { name: '__MACOSX/export/._conversations-000.json', data: new Uint8Array([0, 5, 22, 7]) },
    ]);
    const { chats, notes, progress } = await read([file(zip, 'chatgpt-export.zip')]);
    expect(chats.map((chat) => chat.id)).toEqual(['chat-0', 'chat-1', 'chat-2', 'chat-3', 'chat-4']);
    expect(chats.every((chat) => chat.app === 'chatgpt' && chat.messages.length === 2)).toBe(true);
    expect(notes).toEqual([]);
    // counted first, so every step of reading knows the total
    const reading = progress.filter((step) => step.phase === 'reading');
    expect(progress[0]?.phase).toBe('counting');
    expect(reading.length).toBeGreaterThan(0);
    expect(reading.every((step) => step.total === 5)).toBe(true);
    expect(progress.at(-1)).toMatchObject({ phase: 'reading', done: 5, total: 5, formats: ['chatgpt'] });
    expect(progress.at(-1)?.source).toBe('chatgpt-export.zip › export/conversations-1.json');
  });

  test('Claude, Gemini from a translated Takeout, and a bare JSON, all at once', async () => {
    const takeout = await makeZip([
      { name: 'Takeout/archive_browser.html', data: '<html></html>' },
      { name: 'Takeout/Perfil/Perfil.json', data: '{"name":"x"}' },
      {
        name: 'Takeout/Mi actividad/Búsqueda/MiActividad.json',
        data: '[{"header":"Búsqueda","title":"Buscaste x","time":"2025-01-01T00:00:00Z","products":["Búsqueda"]}]',
      },
      {
        name: 'Takeout/Mi actividad/Apps de Gemini/MiActividad.json',
        data: geminiActivity([
          {
            prompt: 'hola',
            answerHtml: '<p>¡Hola!</p>',
            time: '2025-02-01T10:00:00Z',
            prefix: 'Instrucción: ',
          },
          {
            prompt: 'adiós',
            answerHtml: '<p>Adiós</p>',
            time: '2025-02-02T10:00:00Z',
            prefix: 'Instrucción: ',
          },
        ]),
      },
    ]);
    const claudeZip = await makeZip([
      { name: 'conversations.json', data: claude },
      { name: 'users.json', data: '[{"uuid":"a","full_name":"Someone"}]' },
      { name: 'projects.json', data: '[{"uuid":"p","name":"Project","docs":[]}]' },
    ]);
    const { chats, notes, progress } = await read([
      file(claudeZip, 'data-2025.zip'),
      file(takeout, 'takeout-2025.zip'),
      file(chatgptExport(chatgpt(1)), 'conversations.json'),
    ]);
    // Gemini's days come last, once every Takeout is read.
    expect(chats.map((chat) => `${chat.app}:${chat.id}`)).toEqual([
      'claude:u-1',
      'claude:u-2',
      'chatgpt:chat-0',
      'gemini:2025-02-01',
      'gemini:2025-02-02',
    ]);
    // and while they are scanned, the row lit is the Takeout's, not the last file read
    expect(progress.at(-1)?.file).toBe(1);
    expect(chats[1]?.title).toBe('Untitled chat');
    expect(notes).toEqual([]);
  });

  test('two Takeouts with prompts on the same day add up; the same Takeout twice counts once', async () => {
    // One Takeout's prompts, each at its minute past noon UTC on 1 March 2025.
    const takeout = (...prompts: [prompt: string, minute: number][]) =>
      makeZip([
        {
          name: 'Takeout/My Activity/Gemini Apps/MyActivity.json',
          data: geminiActivity(
            prompts.map(([prompt, minute]) => ({
              prompt,
              answerHtml: `<p>re: ${prompt}</p>`,
              time: new Date(Date.UTC(2025, 2, 1, 12, minute)).toISOString(),
            })),
          ),
        },
      ]);
    // Two Google accounts, one day.
    const a = await takeout(['first of a', 0], ['second of a', 5]);
    const b = await takeout(['only one of b', 2]);
    const yours = ({ chats }: { chats: Conversation[] }) =>
      chats.map((chat) =>
        chat.messages.filter((message) => message.role === 'you').map((message) => message.text),
      );
    expect(yours(await read([file(a, 'takeout-a.zip'), file(b, 'takeout-b.zip')]))).toEqual([
      ['first of a', 'only one of b', 'second of a'],
    ]);
    expect(yours(await read([file(a, 'takeout-a.zip'), file(a, 'takeout-a again.zip')]))).toEqual([
      ['first of a', 'second of a'],
    ]);
  });

  test('files that are not exports, or not whole, are refused in plain words', async () => {
    const whole = await makeZip([{ name: 'conversations.json', data: chatgptExport(chatgpt(40)) }]);
    const locked = await makeZip([
      { name: 'conversations.json', data: chatgptExport(chatgpt(1)) },
      { name: 'secret.json', data: '[]', method: 'store', encrypted: true },
      { name: 'odd.json', data: '[]', method: 12 },
    ]);
    const htmlTakeout = await makeZip([
      { name: 'Takeout/My Activity/Gemini Apps/MyActivity.html', data: '<html>' },
    ]);
    const { chats, notes } = await read([
      file(cutOff(whole), 'chatgpt-export.zip'),
      file(new Uint8Array([0x1f, 0x8b, 8, 0, 0, 0]), 'takeout.tgz'),
      file(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), 'photo.png'),
      file('{"chats":{"list":[]}}', 'result.json'),
      file(htmlTakeout, 'takeout.zip'),
      file(locked, 'locked.zip'),
    ]);
    expect(chats.map((chat) => chat.id)).toEqual(['chat-0']);
    expect(notes).toEqual([
      { file: 'chatgpt-export.zip', text: INCOMPLETE, fatal: true },
      { file: 'takeout.tgz', text: expect.stringContaining('choose .zip'), fatal: true },
      {
        file: 'photo.png',
        text: expect.stringContaining("isn't a ZIP or a JSON file"),
        fatal: true,
        skipped: true,
      },
      { file: 'locked.zip', text: '1 JSON file in it is encrypted, so it was skipped.', fatal: false },
      {
        file: 'locked.zip',
        // no browser can: "this browser" would send them to try another one
        text: "1 JSON file in it uses a compression browsers can't unpack. Unzip it, then drop the JSON inside.",
        fatal: false,
      },
      // Telegram's shape, named even where Telegram isn't read
      {
        file: 'result.json',
        text: 'This is a Telegram export. Only ChatGPT, Claude or Gemini exports are read here.',
        fatal: true,
      },
      { file: 'takeout.zip', text: expect.stringContaining('set its format to JSON'), fatal: true },
    ]);
  });

  test('a ZIP that holds nothing readable says why and what to do; a ZIP in a ZIP and Telegram are named', async () => {
    const chats = chatgptExport(chatgpt(2));
    const locked = await makeZip([
      { name: 'conversations.json', data: chats, method: 'store', encrypted: true },
      { name: 'user.json', data: '{}', method: 'store', encrypted: true },
    ]);
    // Deflate64: what Windows writes when it zips a big export again
    const deflate64 = await makeZip([
      { name: 'conversations.json', data: chats, method: 9 },
      { name: 'user.json', data: '{}', method: 9 },
    ]);
    const nested = await makeZip([
      {
        name: 'Downloads/chatgpt-export.zip',
        data: await makeZip([{ name: 'conversations.json', data: chats }]),
      },
      { name: 'Downloads/notes.txt', data: 'todo' },
      { name: '__MACOSX/Downloads/._chatgpt-export.zip', data: new Uint8Array([0, 5, 22, 7]) },
    ]);
    const telegram = telegramExport({ userId: ME, chats: [saved, group] });
    const { chats: read_, notes } = await read([
      file(locked, 'locked.zip'),
      file(deflate64, 'deflate64.zip'),
      file(nested, 'downloads.zip'),
      file(telegram, 'result.json'),
    ]);
    expect(read_).toEqual([]);
    const generic = { text: 'No ChatGPT, Claude or Gemini chats in this file.', fatal: true, skipped: true };
    expect(notes).toEqual([
      {
        file: 'locked.zip',
        text: 'This ZIP is password-protected. Unzip it with its password, then drop the JSON inside.',
        fatal: false,
      },
      {
        file: 'deflate64.zip',
        text: "This ZIP was packed in a way browsers can't unpack (Deflate64). Unzip it, then drop the JSON inside.",
        fatal: false,
      },
      {
        file: 'downloads.zip',
        text: 'This ZIP holds another ZIP (Downloads/chatgpt-export.zip). Unzip it, then drop the ZIP inside.',
        fatal: true,
      },
      { file: 'locked.zip', ...generic },
      { file: 'deflate64.zip', ...generic },
      {
        file: 'result.json',
        text: 'This is a Telegram export. Only ChatGPT, Claude or Gemini exports are read here.',
        fatal: true,
      },
    ]);
  });

  test('two dropped files with one name are told apart, in notes and in progress', async () => {
    const json = (from: number) => chatgptExport(chatgpt(6, from));
    const cut = (text: string) => text.slice(0, Math.floor(text.length * 0.7));
    const { chats, notes, progress } = await read([
      file(cut(json(0)), 'conversations.json'),
      file(claudeExport([{ uuid: 'c-1', turns: [{ sender: 'human', text: 'hi' }] }]), 'claude.json'),
      file(cut(json(10)), 'conversations.json'),
    ]);
    expect(chats.length).toBeGreaterThan(4);
    expect(notes).toEqual(
      [1, 3].map((n) => ({
        file: `conversations.json (file ${n})`,
        text: `conversations.json (file ${n}) ends early. The chats before the end were read.`,
        fatal: false,
      })),
    );
    // which row of the drop is being read: by its place, since the names say nothing
    const reading = progress.filter((step) => step.phase === 'reading');
    expect([...new Set(reading.map((step) => step.file))]).toEqual([0, 1, 2]);
    expect(reading.find((step) => step.file === 2)?.source).toBe('conversations.json (file 3)');
  });

  test('a ZIP entry damaged midway is called damaged, not cut short', async () => {
    const json = chatgptExport(
      Array.from({ length: 40 }, (_, i) => ({
        id: `c-${i}`,
        title: `Chat ${i}`,
        turns: [{ role: 'user' as const, text: `question ${i} `.repeat(30) }],
      })),
    );
    const zip = await makeZip([{ name: 'conversations.json', data: json }]);
    const view = new DataView(zip.buffer);
    const start = 30 + view.getUint16(26, true);
    const packed = view.getUint32(18, true);
    // Bad bytes in the deflate data: some inflate without an error into a short run of garbage (the case
    // that used to read as a file that merely ends early), some make the unpacking throw.
    const said: string[] = [];
    for (const [from, length] of [
      [0.5, 40],
      [0.7, 2],
      [0.3, 8],
    ] as const) {
      const bad = zip.slice();
      const at = start + Math.floor(packed * from);
      for (let k = at; k < at + length; k++) bad[k] = (bad[k] as number) ^ 0x5a;
      const { chats, notes } = await read([file(bad, 'export.zip')]);
      expect(chats.length).toBeLessThan(40);
      expect(notes.some((note) => note.text.includes('damaged'))).toBe(true);
      expect(notes.some((note) => note.text.includes('ends early'))).toBe(false);
      said.push(...notes.map((note) => note.text));
    }
    expect(said).toContain(
      'export.zip › conversations.json is damaged. The chats before the damage were read.',
    );
  });

  test('a JSON saved with a byte-order mark reads; an empty or unreadable file is refused in plain words', async () => {
    const unreadable = file('[]', 'gone.json');
    vi.spyOn(unreadable, 'slice').mockImplementation(() => {
      throw new DOMException('The file could not be read', 'NotReadableError');
    });
    const { chats, notes } = await read([
      file(`﻿\r\n${chatgptExport(chatgpt(2))}`, 'conversations.json'),
      file('', 'empty.json'),
      unreadable,
    ]);
    expect(chats.map((chat) => chat.id)).toEqual(['chat-0', 'chat-1']);
    expect(notes).toEqual([
      { file: 'empty.json', text: 'This file is empty.', fatal: true },
      { file: 'gone.json', text: expect.stringContaining('could not be read'), fatal: true },
    ]);
  });

  test('a JSON that stops halfway gives the chats before the cut, and says so', async () => {
    const json = chatgptExport(chatgpt(10));
    const { chats, notes } = await read([
      file(json.slice(0, Math.floor(json.length * 0.55)), 'conversations.json'),
    ]);
    expect(chats.length).toBeGreaterThan(3);
    expect(chats.length).toBeLessThan(10);
    expect(notes).toEqual([
      {
        file: 'conversations.json',
        text: 'conversations.json ends early. The chats before the end were read.',
        fatal: false,
      },
    ]);
  });

  test('a chat that is not valid JSON is counted, skipped and reported', async () => {
    const json = chatgptExport(chatgpt(3)).replace('"Chat 1"', '"Chat 1" oops');
    const { chats, notes } = await read([file(json, 'conversations.json')]);
    expect(chats.map((chat) => chat.id)).toEqual(['chat-0', 'chat-2']);
    expect(notes.map((note) => note.text)).toEqual(['1 chat in conversations.json could not be read.']);
  });

  test('never builds one string of a file: each chat is decoded on its own', async () => {
    const decode = vi.spyOn(TextDecoder.prototype, 'decode');
    const big = chatgpt(1500).map((chat) => ({
      ...chat,
      turns: [{ role: 'user' as const, text: 'w '.repeat(1000) }],
    }));
    const json = chatgptExport(big);
    expect(json.length).toBeGreaterThan(3_000_000);
    const { chats } = await read([
      file(await makeZip([{ name: 'conversations.json', data: json }]), 'big.zip'),
    ]);
    expect(chats).toHaveLength(1500);
    const longest = Math.max(
      ...decode.mock.calls.map(([input]) => (input as Uint8Array | undefined)?.byteLength ?? 0),
    );
    expect(longest).toBeLessThan(5_000);
  });

  test('cancelling stops the read', async () => {
    const controller = new AbortController();
    const seen: string[] = [];
    const zip = await makeZip([{ name: 'conversations.json', data: chatgptExport(chatgpt(500)) }]);
    await expect(
      (async () => {
        for await (const chat of readExports([file(zip, 'export.zip')], { signal: controller.signal })) {
          seen.push(chat.id);
          if (seen.length === 3) controller.abort();
        }
      })(),
    ).rejects.toThrow();
    expect(seen).toHaveLength(3);
  });
});

const ME = 4242;
const message = (id: number, text: string, fromId = `user${ME}`, from = 'Sam') => ({
  id,
  date: `2025-03-0${(id % 9) + 1}T10:00:00`,
  from,
  fromId,
  text,
});
const saved: TelegramChat = {
  id: ME,
  type: 'saved_messages',
  messages: [message(1, `seed ${TEST_SEED}`), message(2, 'groceries')],
};
const group: TelegramChat = {
  id: 1_999_000_111,
  name: 'Dev team',
  type: 'private_supergroup',
  messages: [message(3, 'hi all', 'user90', 'Kim'), message(4, 'hi Kim')],
};
const TELEGRAM = ['telegram'] as const;

describe('readExports with Telegram', () => {
  test('result.json, bare or in the zipped export folder, message by message', async () => {
    const json = telegramExport({ userId: ME, chats: [saved, group] });
    const folder = await makeZip([
      { name: 'DataExport_2025-12-01/result.json', data: json },
      { name: 'DataExport_2025-12-01/chats/chat_001/photos/photo_1.jpg', data: new Uint8Array(64) },
      { name: '__MACOSX/DataExport_2025-12-01/._result.json', data: new Uint8Array([0, 5, 22, 7]) },
    ]);
    for (const dropped of [file(json, 'result.json'), file(folder, 'DataExport_2025-12-01.zip')]) {
      const { chats, notes, progress } = await read([dropped], undefined, TELEGRAM);
      expect(notes).toEqual([]);
      expect(chats.map((chat) => [chat.app, chat.title, chat.messages.map((m) => m.role).join(' ')])).toEqual(
        [
          ['telegram', 'Saved Messages', 'you you'],
          ['telegram', 'Dev team', 'other you'],
        ],
      );
      // counted first, in messages
      expect(progress.filter((step) => step.phase === 'reading').every((step) => step.total === 4)).toBe(
        true,
      );
      expect(progress.at(-1)).toMatchObject({ done: 4, total: 4, formats: ['telegram'] });
    }
  });

  test('Telegram is read only when asked for, next to the AI apps', async () => {
    const json = telegramExport({ userId: ME, chats: [saved] });
    const chatgpt = chatgptExport(chatgpt3);
    const both = await read([file(json, 'result.json'), file(chatgpt, 'conversations.json')], undefined, [
      'chatgpt',
      'telegram',
    ]);
    expect(both.chats.map((chat) => chat.app)).toEqual(['telegram', 'chatgpt', 'chatgpt', 'chatgpt']);
    expect(both.notes).toEqual([]);

    const telegramOnly = await read([file(chatgpt, 'conversations.json')], undefined, TELEGRAM);
    expect(telegramOnly.chats).toEqual([]);
    expect(telegramOnly.notes).toEqual([
      {
        file: 'conversations.json',
        text: 'This is a ChatGPT export. Only Telegram exports are read here.',
        fatal: true,
      },
    ]);
  });

  test('the HTML export, an export without chats and files that are not Telegram, in plain words', async () => {
    const htmlFolder = await makeZip([
      { name: 'DataExport_2025-12-01/export_results.html', data: '<!DOCTYPE html><html></html>' },
      { name: 'DataExport_2025-12-01/css/style.css', data: 'body{}' },
    ]);
    const { chats, notes } = await read(
      [
        file('<!DOCTYPE html>\n<html><head><title>Exported Data</title></head></html>', 'messages.html'),
        file(htmlFolder, 'DataExport.zip'),
        file(telegramExport({ userId: ME, chats: [] }), 'result.json'),
        file('{"id":"user-1","email":"someone@example.com"}', 'user.json'),
        file('[1, 2, 3]', 'array.json'),
        // Other apps' chat exports, each an object with a list of messages: not Telegram's for lack of a type
        file(
          JSON.stringify({
            guild: { id: '1', name: 'Friends' },
            channel: { id: '2', type: 'GuildTextChat', name: 'general' },
            messages: [{ id: '3', type: 'Default', content: `seed ${TEST_SEED}`, author: { name: 'Kim' } }],
          }),
          'discord.json',
        ),
        file(
          JSON.stringify({
            participants: [{ name: 'Kim' }, { name: 'Sam' }],
            messages: [{ sender_name: 'Kim', timestamp_ms: 1_748_772_000_000, content: 'hi' }],
            title: 'Kim',
          }),
          'message_1.json',
        ),
        file('just some notes\n', 'notes.txt'),
        file(new Uint8Array([0x1f, 0x8b, 8, 0, 0, 0]), 'export.tgz'),
        file('', 'empty.json'),
      ],
      undefined,
      TELEGRAM,
    );
    expect(chats).toEqual([]);
    // Telegram's export is a folder, never a ZIP or a Takeout: each one says to drop its result.json
    const none = `No Telegram chats in this file. ${TELEGRAM_DROP}`;
    expect(notes).toEqual([
      { file: 'messages.html', text: TELEGRAM_HTML, fatal: true },
      { file: 'DataExport.zip', text: TELEGRAM_HTML, fatal: true },
      {
        file: 'notes.txt',
        text: `This isn’t a ZIP or a JSON file. ${TELEGRAM_DROP}`,
        fatal: true,
        skipped: true,
      },
      { file: 'export.tgz', text: `This is a .tgz file. ${TELEGRAM_DROP}`, fatal: true },
      { file: 'empty.json', text: `This file is empty. ${TELEGRAM_DROP}`, fatal: true },
      { file: 'result.json', text: TELEGRAM_NO_CHATS, fatal: true },
      { file: 'user.json', text: none, fatal: true, skipped: true },
      { file: 'array.json', text: none, fatal: true, skipped: true },
      { file: 'discord.json', text: none, fatal: true, skipped: true },
      { file: 'message_1.json', text: none, fatal: true, skipped: true },
    ]);
  });

  test('a page that is not Telegram’s, like ChatGPT’s chat.html, is never called its HTML export', async () => {
    const page = '<!DOCTYPE html><html><head><title>ChatGPT Data Export</title></head></html>';
    const { notes } = await read([file(page, 'chat.html'), file(page, 'messages2.html')], undefined, [
      'chatgpt',
      'telegram',
    ]);
    expect(notes).toEqual([
      {
        file: 'chat.html',
        text: "This isn't a ZIP or a JSON file. Drop the export's ZIP, or the JSON inside it.",
        fatal: true,
        skipped: true,
      },
      { file: 'messages2.html', text: TELEGRAM_HTML, fatal: true },
    ]);
  });

  test("one chat's export says it can't tell whose messages are whose, unless a full export says", async () => {
    const one = JSON.stringify(telegramChat(group));
    const alone = await read([file(one, 'result.json')], undefined, TELEGRAM);
    expect(alone.chats[0]?.messages.map((m) => m.role)).toEqual(['other', 'other']);
    expect(alone.notes).toEqual([{ file: 'result.json', text: TELEGRAM_NO_OWNER, fatal: false }]);

    // Saved Messages on its own are the person's whatever the export says
    const notes = (await read([file(JSON.stringify(telegramChat(saved)), 'saved.json')], undefined, TELEGRAM))
      .notes;
    expect(notes).toEqual([]);

    const withFull = await read(
      [file(one, 'chat.json'), file(telegramExport({ userId: ME, chats: [saved] }), 'result.json')],
      undefined,
      TELEGRAM,
    );
    expect(withFull.notes).toEqual([]);
    expect(withFull.chats[0]?.messages.map((m) => m.role)).toEqual(['other', 'you']);

    // Account information unticked: Saved Messages, the chat with yourself, still says whose account it is,
    // wherever it sits in the file
    const noAccount = await read(
      [file(telegramExport({ chats: [group, saved] }), 'result.json')],
      undefined,
      TELEGRAM,
    );
    expect(noAccount.notes).toEqual([]);
    expect(noAccount.chats.map((chat) => chat.messages.map((m) => m.role).join(' '))).toEqual([
      'other you',
      'you you',
    ]);
  });

  test('the account is known before any chat is read, wherever the file says it', async () => {
    const json = telegramExport({ userId: ME, chats: [group] });
    const accountLast = JSON.stringify(
      Object.fromEntries(
        Object.entries(JSON.parse(json)).sort(([a]) => (a === 'personal_information' ? 1 : -1)),
      ),
    );
    expect(accountLast.indexOf('personal_information')).toBeGreaterThan(accountLast.indexOf('Dev team'));
    const { chats } = await read([file(accountLast, 'result.json')], undefined, TELEGRAM);
    expect(chats[0]?.messages.map((m) => m.role)).toEqual(['other', 'you']);
  });

  test('a cut-off result.json gives the messages before the cut, and says so', async () => {
    const json = telegramExport({ userId: ME, chats: [saved, group] });
    const { chats, notes } = await read(
      [file(json.slice(0, json.indexOf('hi Kim')), 'result.json')],
      undefined,
      TELEGRAM,
    );
    expect(chats.map((chat) => [chat.title, chat.messages.length])).toEqual([
      ['Saved Messages', 2],
      ['Dev team', 1],
    ]);
    // said under the file's name, so the text doesn't name it again
    expect(notes).toEqual([{ file: 'result.json', text: TELEGRAM_ENDS_EARLY, fatal: false }]);
  });

  test('a big chat is never decoded whole, and cancelling stops the read', async () => {
    const decode = vi.spyOn(TextDecoder.prototype, 'decode');
    const big: TelegramChat = {
      ...group,
      messages: Array.from({ length: 6000 }, (_, i) => message(i, `w${i} `.repeat(100), 'user90', 'Kim')),
    };
    const json = telegramExport({ userId: ME, chats: [big] });
    expect(json.length).toBeGreaterThan(3_000_000);
    const { chats } = await read([file(json, 'result.json')], undefined, TELEGRAM);
    expect(chats[0]?.messages).toHaveLength(6000);
    const longest = Math.max(
      ...decode.mock.calls.map(([input]) => (input as Uint8Array | undefined)?.byteLength ?? 0),
    );
    expect(longest).toBeLessThan(5_000);

    const controller = new AbortController();
    const many = telegramExport({
      userId: ME,
      chats: Array.from({ length: 300 }, (_, i) => ({ ...group, id: i, messages: group.messages })),
    });
    let seen = 0;
    await expect(
      (async () => {
        for await (const _ of readExports([file(many, 'result.json')], {
          signal: controller.signal,
          apps: TELEGRAM,
        }))
          if (++seen === 3) controller.abort();
      })(),
    ).rejects.toThrow();
    expect(seen).toBe(3);
  });
});

const chatgpt3 = chatgpt(3);
