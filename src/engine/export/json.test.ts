import { describe, expect, test } from 'vitest';
import { ArraySplitter, chunks, JsonWalker, type Pick, parseItem, type Step, type Walked } from './json';

const bytes = (text: string) => new TextEncoder().encode(text);

/** Feeds the text in pieces of `size` bytes and returns the parsed elements and the end state. */
function split(text: string, size = Number.POSITIVE_INFINITY) {
  const splitter = new ArraySplitter();
  const all = bytes(text);
  const items: unknown[] = [];
  for (let at = 0; at < all.length; at += Math.min(size, all.length))
    for (const item of splitter.push(all.subarray(at, at + Math.min(size, all.length))))
      items.push(parseItem(item));
  return { items, state: splitter.state, count: splitter.count };
}

const TRICKY = [
  { s: 'a "quoted" ] word }' },
  { s: 'backslash at the end \\' },
  { s: '\\"]},[{' },
  { nested: [[1, [2, { deep: '[[[' }]], {}], e: '' },
  { emoji: 'keys 🔑 and ünïcödé, 日本語' },
  { escapes: 'line\nbreak\ttab \u0000 ]' },
  'a bare string, with a comma',
  12.5e3,
  -7,
  true,
  null,
  [],
  {},
];

describe('ArraySplitter', () => {
  test('cuts a top-level array into its elements', () => {
    expect(split(JSON.stringify(TRICKY)).items).toEqual(TRICKY);
  });

  test('every chunk size gives the same elements, even mid-escape and mid-character', () => {
    const text = JSON.stringify(TRICKY, null, 2);
    const whole = split(text);
    for (let size = 1; size <= 40; size++) {
      const pieces = split(text, size);
      expect(pieces.items).toEqual(whole.items);
      expect(pieces.state).toBe('end');
    }
  });

  test('brackets, quotes and commas inside strings never end an element', () => {
    const items = [{ text: '], [ }, { ", \\" ]' }, { text: '\\\\' }, { text: '\\\\\\"' }];
    expect(split(JSON.stringify(items), 3).items).toEqual(items);
  });

  test('whitespace, a byte-order mark and an empty array', () => {
    expect(split('﻿ \n [ \n {"a":1} ,\r\n\t{"b":2} \n] \n')).toEqual({
      items: [{ a: 1 }, { b: 2 }],
      state: 'end',
      count: 2,
    });
    expect(split('[]')).toEqual({ items: [], state: 'end', count: 0 });
    expect(split('  [  ]  ')).toEqual({ items: [], state: 'end', count: 0 });
  });

  test('tells an object, a broken file and a cut-off file apart', () => {
    expect(split('{"chats": {"list": []}}').state).toBe('other');
    expect(split('not json').state).toBe('other');
    expect(split('[{"a": 1}}, {"b": 2}]').state).toBe('broken');
    const cut = split('[{"a": 1}, {"b": "cut her');
    expect(cut.state).toBe('items');
    expect(cut.items).toEqual([{ a: 1 }]);
  });

  test('counts without keeping bytes, and can stop keeping halfway', () => {
    const splitter = new ArraySplitter();
    const text = bytes(JSON.stringify([{ a: 1 }, { b: 2 }, { c: 3 }, { d: 4 }]));
    expect(splitter.push(text.subarray(0, 12)).map(parseItem)).toEqual([{ a: 1 }]);
    splitter.keep = false;
    expect(splitter.push(text.subarray(12))).toEqual([]);
    expect(splitter.count).toBe(4);
    expect(splitter.state).toBe('end');
  });

  test('a bad element parses to undefined and the rest still read', () => {
    const splitter = new ArraySplitter();
    const parsed = splitter.push(bytes('[{"a": 1}, {"b": tru}, {"c": 3}]')).map(parseItem);
    expect(parsed).toEqual([{ a: 1 }, undefined, { c: 3 }]);
  });
});

describe('chunks', () => {
  test('reads a stream to the end, and stops it when the signal aborts', async () => {
    const read: number[] = [];
    for await (const chunk of chunks(new Blob(['abc', 'def']).stream())) read.push(chunk.length);
    expect(read.reduce((a, b) => a + b)).toBe(6);

    const controller = new AbortController();
    let cancelled = false;
    const endless = new ReadableStream<Uint8Array>({
      pull: (control) => control.enqueue(new Uint8Array(8)),
      cancel: () => {
        cancelled = true;
      },
    });
    let seen = 0;
    await expect(
      (async () => {
        for await (const _ of chunks(endless, controller.signal)) if (++seen === 3) controller.abort();
      })(),
    ).rejects.toThrow();
    expect(seen).toBe(3);
    expect(cancelled).toBe(true);
  });
});

/** Walks the text in pieces of `size` bytes: every event, values parsed, paths joined with dots. */
function walk(text: string, pick: (path: readonly Step[]) => Pick, size = Number.POSITIVE_INFINITY) {
  const walker = new JsonWalker(pick);
  const all = bytes(text);
  const events: Walked[] = [];
  for (let at = 0; at < all.length; at += Math.min(size, all.length))
    events.push(...walker.push(all.subarray(at, at + Math.min(size, all.length))));
  return {
    state: walker.state,
    events: events.map(({ path, bytes: value, end }) =>
      end
        ? `end ${path.join('.')}`
        : `${path.join('.')} = ${value ? JSON.stringify(parseItem(value)) : 'counted'}`,
    ),
  };
}

// A Telegram-like file: the chats deep inside one object, with plenty around them to pass by.
const NESTED = {
  about: 'a "quoted" } ] word, then \\ and \\"',
  personal_information: { user_id: 42, bio: '{[' },
  contacts: { list: [{ name: 'x', 'key "with" quotes': [1, 2, { deep: ']]' }] }] },
  chats: {
    about: 'chats',
    list: [
      {
        name: 'Saved',
        type: 'saved_messages',
        id: 42,
        messages: [
          { id: 1, text: 'one' },
          { id: 2, text: ['t', { type: 'code', text: 'w' }] },
        ],
      },
      { name: null, type: 'personal_chat', id: -7.5e2, messages: [], extra: true },
    ],
  },
  'k\u00e9y': false,
};

const chatPick = (path: readonly Step[]): Pick => {
  if (path.length === 0) return 'enter';
  if (path[0] === 'personal_information') return path.length === 1 ? 'take' : 'skip';
  if (path[0] !== 'chats') return path.length === 1 && path[0] === 'k\u00e9y' ? 'take' : 'skip';
  if (path.length < 4) return path.length === 2 && path[1] !== 'list' ? 'skip' : 'enter';
  if (path[4] === undefined)
    return path[3] === 'messages' ? 'enter' : path[3] === 'name' || path[3] === 'id' ? 'take' : 'skip';
  return path.length === 5 ? 'take' : 'skip';
};

describe('JsonWalker', () => {
  test('hands over the picked values by path and passes everything else by', () => {
    const { state, events } = walk(JSON.stringify(NESTED), chatPick);
    expect(state).toBe('end');
    expect(events).toEqual([
      'personal_information = {"user_id":42,"bio":"{["}',
      'chats.list.0.name = "Saved"',
      'chats.list.0.id = 42',
      'chats.list.0.messages.0 = {"id":1,"text":"one"}',
      'chats.list.0.messages.1 = {"id":2,"text":["t",{"type":"code","text":"w"}]}',
      'end chats.list.0.messages',
      'end chats.list.0',
      'chats.list.1.name = null',
      'chats.list.1.id = -750',
      'end chats.list.1.messages',
      'end chats.list.1',
      'end chats.list',
      'end chats',
      'k\u00e9y = false',
      'end ',
    ]);
  });

  test('every chunk size and any whitespace give the same events', () => {
    const whole = walk(JSON.stringify(NESTED), chatPick).events;
    const pretty = JSON.stringify(NESTED, null, 2).replaceAll('\n', '\r\n');
    for (let size = 1; size <= 40; size++) {
      const pieces = walk(pretty, chatPick, size);
      expect(pieces.events).toEqual(whole);
      expect(pieces.state).toBe('end');
    }
  });

  test('count says a value was there without keeping it', () => {
    const counted = walk(JSON.stringify({ messages: [{ a: '}' }, 7, 'x', null, [[]]] }), (path) =>
      path.length === 0 || path.length === 1 ? 'enter' : 'count',
    );
    expect(counted.events).toEqual([
      'messages.0 = counted',
      'messages.1 = counted',
      'messages.2 = counted',
      'messages.3 = counted',
      'messages.4 = counted',
      'end messages',
      'end ',
    ]);
  });

  test('a byte-order mark, a cut-off file, a broken one and something else', () => {
    const enter = () => 'enter' as const;
    expect(walk('\ufeff {"a": [1, 2]} ', (path) => (path.length < 2 ? 'enter' : 'take'))).toEqual({
      state: 'end',
      events: ['a.0 = 1', 'a.1 = 2', 'end a', 'end '],
    });
    const cut = walk('{"chats": {"list": [{"messages": [{"id": 1}, {"id": 2, "te', (path) =>
      path.length === 5 ? 'take' : 'enter',
    );
    expect(cut).toEqual({ state: 'inside', events: ['chats.list.0.messages.0 = {"id":1}'] });
    expect(walk('{"a": 1 "b": 2}', enter).state).toBe('broken');
    expect(walk('{"a": , "b": 2}', enter).state).toBe('broken');
    expect(walk('{"a": [1, 2}', enter).state).toBe('broken');
    expect(walk('<!doctype html>', enter).state).toBe('broken');
    expect(walk('', enter).state).toBe('start');
    // an entered array at the top works as well, and empty containers close at once
    expect(walk('[{}, []]', enter).events).toEqual(['end 0', 'end 1', 'end ']);
  });
});
