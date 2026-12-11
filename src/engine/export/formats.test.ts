import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  chatgptConversation as chatgptFixture,
  claudeConversation as claudeFixture,
  geminiActivity,
} from '../../../e2e/fixtures/export';
import {
  chatgptConversation,
  claudeConversation,
  detectFormat,
  GEMINI_ACTIVITY,
  geminiDays,
  geminiExchange,
  htmlToText,
  UNTITLED,
} from './formats';

const T = 1_741_946_400; // 14 Mar 2025, 10:00 UTC, in seconds

afterEach(() => vi.unstubAllEnvs());

describe('ChatGPT', () => {
  const raw = chatgptFixture({
    id: 'c-1',
    title: 'Deploy script',
    created: T,
    updated: T + 600.5,
    turns: [
      { role: 'system', text: 'You are ChatGPT.' },
      { role: 'user', text: 'my key is in here', time: T + 1, editedTo: 'never mind' },
      { role: 'assistant', text: 'Here is the fix.', time: T + 2 },
      {
        role: 'tool',
        text: ['python output', { content_type: 'image_asset_pointer', asset_pointer: 'file-1' }],
      },
      {
        role: 'user',
        text: ['see this', { content_type: 'image_asset_pointer' }, { text: 'and this note' }],
      },
    ],
  });

  test('every node of the tree, side branches included, in tree order', () => {
    const chat = chatgptConversation(raw);
    expect(chat).toMatchObject({
      app: 'chatgpt',
      id: 'c-1',
      title: 'Deploy script',
      created: T * 1000,
      updated: (T + 600.5) * 1000,
      url: 'https://chatgpt.com/c/c-1',
    });
    expect(chat?.messages.map((message) => [message.role, message.text])).toEqual([
      ['you', 'my key is in here'],
      ['you', 'never mind'],
      ['app', 'Here is the fix.'],
      ['app', 'python output'],
      ['you', 'see this\n\nand this note'],
    ]);
    expect(chat?.messages[0]?.time).toBe((T + 1) * 1000);
    expect(chat?.messages[3]?.time).toBeNull();
    // Only the edited-away original is off the path to current_node: "Open this chat" shows the edit.
    expect(chat?.messages.map((message) => message.branch ?? false)).toEqual([
      true,
      false,
      false,
      false,
      false,
    ]);
  });

  test('the edited-away message sits on a side branch, off the path to current_node', () => {
    const path = new Set<string>();
    for (let id: string | null = raw.current_node; id; id = raw.mapping[id]?.parent ?? null) path.add(id);
    const original = Object.values(raw.mapping).find((node) =>
      JSON.stringify(node.message ?? '').includes('my key is in here'),
    );
    expect(original && path.has(original.id)).toBe(false);
    expect(chatgptConversation(raw)?.messages.map((message) => message.text)).toContain('my key is in here');
  });

  test('no title, null times, broken links and loops never crash', () => {
    const chat = chatgptConversation({
      id: 'c-2',
      title: null,
      create_time: null,
      update_time: null,
      mapping: {
        a: {
          id: 'a',
          parent: 'b',
          children: ['b'],
          message: { author: { role: 'user' }, content: { parts: ['one'] } },
        },
        b: {
          id: 'b',
          parent: 'a',
          children: ['a'],
          message: { author: { role: 'user' }, content: { parts: ['two'] } },
        },
        c: { id: 'c', parent: 'gone', children: [7, null], message: null },
        d: 'not a node',
      },
    });
    expect(chat?.title).toBe(UNTITLED);
    expect(chat?.created).toBeNull();
    expect(chat?.messages.map((message) => message.text).sort()).toEqual(['one', 'two']);
    // no current_node: no telling which version shows, so none is called another one
    expect(chat?.messages.some((message) => message.branch)).toBe(false);
    expect(chatgptConversation({ title: 'no mapping' })).toBeNull();
    expect(chatgptConversation(null)).toBeNull();
  });
});

describe('Claude', () => {
  test('content first, attachments as yours, tools and thinking as the app', () => {
    const chat = claudeConversation(
      claudeFixture({
        uuid: 'u-1',
        name: '',
        created: '2025-03-14T10:00:00.000000Z',
        turns: [
          {
            sender: 'human',
            text: 'see my env',
            attachments: [{ file_name: '.env', extracted_content: 'API_KEY=abc' }],
            time: '2025-03-14T10:00:01.000000Z',
          },
          {
            sender: 'assistant',
            text: 'flat text is only the fallback',
            content: [
              { type: 'thinking', thinking: 'they pasted a key' },
              { type: 'text', text: 'Rotate it.' },
              {
                type: 'tool_use',
                name: 'artifacts',
                input: { command: 'create', content: 'line one\nline two' },
              },
              { type: 'tool_result', content: [{ type: 'text', text: 'done' }] },
              { type: 'image', source: 'skipped' },
            ],
          },
          { sender: 'assistant', text: 'an older export', content: [] },
        ],
      }),
    );
    expect(chat).toMatchObject({
      app: 'claude',
      id: 'u-1',
      title: UNTITLED,
      url: 'https://claude.ai/chat/u-1',
    });
    expect(chat?.created).toBe(Date.parse('2025-03-14T10:00:00Z'));
    expect(chat?.messages.map((message) => [message.role, message.text])).toEqual([
      ['you', 'see my env\n\nAPI_KEY=abc'],
      ['app', 'they pasted a key\n\nRotate it.\n\ncreate\nline one\nline two\n\ndone'],
      ['app', 'an older export'],
    ]);
    expect(chat?.messages[0]?.time).toBe(Date.parse('2025-03-14T10:00:01Z'));
  });

  test('odd shapes are skipped, not a crash', () => {
    expect(
      claudeConversation({ uuid: 'x', chat_messages: [null, 7, { sender: 'robot', text: 'hi' }] })?.messages,
    ).toEqual([]);
    expect(claudeConversation({ chat_messages: [] })).toBeNull();
  });
});

describe('Gemini', () => {
  const items = JSON.parse(
    geminiActivity([
      {
        prompt: 'what is 2+2',
        answerHtml: '<p>It&#39;s <b>4</b>.</p><ul><li>Sure &amp; certain</li></ul>',
        time: '2025-03-14T22:30:00.000Z',
      },
      { prompt: 'morning', answerHtml: '<p>Hi&nbsp;there &#x1F44B;</p>', time: '2025-03-14T08:00:00.000Z' },
      { prompt: 'next day', answerHtml: '', time: '2025-03-15T09:00:00.000Z', prefix: 'Eingabe: ' },
    ]),
  );

  test('the prompt from the title, the answer from its HTML', () => {
    expect(geminiExchange(items[0])?.messages).toEqual([
      { role: 'you', text: 'what is 2+2', time: Date.parse('2025-03-14T22:30:00Z') },
      { role: 'app', text: "It's 4.\n\nSure & certain", time: Date.parse('2025-03-14T22:30:00Z') },
    ]);
    // an unknown prefix stays: better a longer prompt than a lost one
    expect(geminiExchange(items[2])?.messages).toEqual([
      { role: 'you', text: 'Eingabe: next day', time: Date.parse('2025-03-15T09:00:00Z') },
    ]);
  });

  test('grouped by day, oldest first, linked to My Activity', () => {
    vi.stubEnv('TZ', 'UTC');
    const days = geminiDays(items.map(geminiExchange));
    expect(days.map((day) => [day.id, day.title, day.messages.length])).toEqual([
      ['2025-03-14', 'Gemini prompts on 14 Mar 2025', 4],
      ['2025-03-15', 'Gemini prompts on 15 Mar 2025', 1],
    ]);
    expect(days[0]?.messages[0]?.text).toBe('morning');
    expect(days[0]?.created).toBe(Date.parse('2025-03-14T08:00:00Z'));
    expect(days[0]?.updated).toBe(Date.parse('2025-03-14T22:30:00Z'));
    expect(days[0]?.url).toBe(GEMINI_ACTIVITY);
  });

  test('the day is the one My Activity lists it on: the time zone of the person, not UTC', () => {
    const late = JSON.parse(
      geminiActivity([{ prompt: 'my key', answerHtml: '', time: '2025-11-28T22:00:00.000Z' }]),
    ).map(geminiExchange);
    const day = () => geminiDays(late).map((group) => [group.id, group.title]);
    vi.stubEnv('TZ', 'Asia/Bangkok'); // 05:00 the next morning
    expect(day()).toEqual([['2025-11-29', 'Gemini prompts on 29 Nov 2025']]);
    vi.stubEnv('TZ', 'America/Los_Angeles'); // 14:00 the same day
    expect(day()).toEqual([['2025-11-28', 'Gemini prompts on 28 Nov 2025']]);
  });

  test('htmlToText', () => {
    expect(
      htmlToText('<div>a<br>b</div><script>x()</script><p>c &lt;d&gt; &quot;e&quot; &#0; &bogus;</p>'),
    ).toBe('a\nb\n\nc <d> "e" &#0; &bogus;');
  });
});

describe('detectFormat', () => {
  test('by shape, not by name', () => {
    expect(detectFormat(chatgptFixture({ id: 'a', turns: [] }))).toBe('chatgpt');
    expect(detectFormat(claudeFixture({ uuid: 'b', turns: [] }))).toBe('claude');
    expect(
      detectFormat(
        JSON.parse(geminiActivity([{ prompt: 'p', answerHtml: '', time: '2025-01-01T00:00:00Z' }]))[0],
      ),
    ).toBe('gemini');
    // Search activity has the same frame, without the answer
    expect(
      detectFormat({
        header: 'Search',
        title: 'Searched for x',
        time: '2025-01-01T00:00:00Z',
        products: ['Search'],
      }),
    ).toBe(null);
    for (const other of [
      null,
      7,
      'text',
      [],
      {},
      { id: 'x', title: 'shared link' },
      { uuid: 'u', name: 'project' },
    ])
      expect(detectFormat(other)).toBeNull();
  });
});
