// A made-up year to try the tool with: ChatGPT, Claude and Gemini exports in each app's real shape, read by the
// same Worker as a real export. Its days and hours are drawn by a seeded generator on this computer's clock, so
// every visitor gets the same year. One chat holds the public BIP-39 test phrase and one a key that is plainly
// fake; both are put together here at run time, so no key-shaped string sits in the source.

const SEED = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const OPENAI = ['sk', 'proj', `FAKE${'aB3xY7kQ9mZ2'.repeat(4)}`].join('-');
// Plurals and the like: none of them is a BIP-39 word, so no run of them reads as a seed phrase.
const WORDS =
  'plans emails ideas recipes notes slides week trips budgets poems gardens bikes taxes deploys tests reviews homework invoice spreadsheet python meeting birthday translate rewrite shorter friendly resume packing playlist workout'.split(
    ' ',
  );

/** mulberry32: a small seeded generator, so the sample is the same every time. */
function generator(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Turn = { you: boolean; text: string; at: number };
interface Chat {
  app: 'chatgpt' | 'claude' | 'gemini';
  at: number;
  turns: Turn[];
}

// Evenings first, then the working day: the hours a chat starts at.
const HOURS = [22, 22, 22, 21, 21, 23, 23, 20, 9, 10, 11, 14, 15, 16, 0, 13];

function year(): Chat[] {
  const random = generator(2026);
  const pickOne = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)] as T;
  const words = (n: number) => Array.from({ length: n }, () => pickOne(WORDS)).join(' ');
  const chats: Chat[] = [];
  const add = (day: Date, app: Chat['app']) => {
    const at = new Date(day);
    at.setHours(pickOne(HOURS), Math.floor(random() * 60));
    const turns: Turn[] = [];
    const length = 1 + Math.floor(random() * random() * 14);
    for (let i = 0; i < length; i++) {
      const time = at.getTime() + i * 150_000;
      turns.push({ you: true, text: words(4 + Math.floor(random() * 40)), at: time });
      turns.push({ you: false, text: words(20 + Math.floor(random() * 60)), at: time + 40_000 });
    }
    chats.push({ app, at: at.getTime(), turns });
  };
  // A few chats in late 2024 and in 2025, then a busy 2026 with a long run of days in March.
  for (let day = new Date(2024, 10, 18); day < new Date(2026, 0, 5); day.setDate(day.getDate() + 1)) {
    const odds = day.getFullYear() === 2024 ? 0.08 : 0.16;
    if (random() < odds) add(day, random() < 0.8 ? 'chatgpt' : 'claude');
  }
  for (let day = new Date(2026, 0, 5); day <= new Date(2026, 11, 18); day.setDate(day.getDate() + 1)) {
    const month = day.getMonth();
    const weekend = day.getDay() === 0 || day.getDay() === 6;
    const streak = month === 2 || (month === 3 && day.getDate() <= 6);
    const odds = streak ? 1 : (weekend ? 0.32 : 0.6) * (month >= 9 ? 1.15 : 1);
    if (random() >= odds) continue;
    const many = streak ? 2 + Math.floor(random() * 3) : 1 + Math.floor(random() * random() * 3);
    for (let n = 0; n < many; n++) {
      const roll = random();
      add(day, roll < 0.6 ? 'chatgpt' : roll < 0.86 ? 'claude' : 'gemini');
    }
  }
  return chats;
}

function chatgpt(chat: Chat, id: string, key: string | null) {
  const mapping: Record<string, object> = {
    [`${id}-root`]: { id: `${id}-root`, parent: null, children: [`${id}-0`], message: null },
  };
  chat.turns.forEach((turn, i) => {
    const text = i === 0 && key ? `${turn.text}\nOPENAI_API_KEY=${key}` : turn.text;
    mapping[`${id}-${i}`] = {
      id: `${id}-${i}`,
      parent: i ? `${id}-${i - 1}` : `${id}-root`,
      children: i + 1 < chat.turns.length ? [`${id}-${i + 1}`] : [],
      message: {
        author: { role: turn.you ? 'user' : 'assistant' },
        create_time: turn.at / 1000,
        content: { content_type: 'text', parts: [text] },
      },
    };
  });
  return {
    id,
    conversation_id: id,
    title: `Sample chat ${id.slice(7)}`,
    create_time: chat.at / 1000,
    update_time: (chat.turns.at(-1)?.at ?? chat.at) / 1000,
    current_node: `${id}-${chat.turns.length - 1}`,
    mapping,
  };
}

function claude(chat: Chat, uuid: string, attachment: string | null) {
  return {
    uuid,
    name: `Sample chat ${uuid.slice(7)}`,
    summary: '',
    created_at: new Date(chat.at).toISOString(),
    updated_at: new Date(chat.turns.at(-1)?.at ?? chat.at).toISOString(),
    chat_messages: chat.turns.map((turn, i) => ({
      uuid: `${uuid}-${i}`,
      sender: turn.you ? 'human' : 'assistant',
      text: turn.text,
      content: [{ type: 'text', text: turn.text }],
      created_at: new Date(turn.at).toISOString(),
      attachments: i === 0 && attachment ? [{ file_name: 'notes.txt', extracted_content: attachment }] : [],
      files: [],
    })),
  };
}

const gemini = (chat: Chat) =>
  chat.turns
    .filter((turn) => turn.you)
    .map((turn, i) => ({
      header: 'Gemini Apps',
      title: `Prompted ${turn.text}`,
      time: new Date(turn.at).toISOString(),
      products: ['Gemini Apps'],
      safeHtmlItem: [{ html: `<p>${chat.turns[i * 2 + 1]?.text ?? ''}</p>` }],
    }));

export function sampleFiles(): File[] {
  const chats = year();
  const of = (app: Chat['app']) => chats.filter((chat) => chat.app === app);
  // The fake key sits in a chat in May, the test phrase in an attached note in September.
  const keyAt = of('chatgpt').findIndex((chat) => new Date(chat.at) >= new Date(2026, 4, 12));
  const seedAt = of('claude').findIndex((chat) => new Date(chat.at) >= new Date(2026, 8, 3));
  const json = (data: unknown, name: string) =>
    new File([JSON.stringify(data)], name, { type: 'application/json' });
  return [
    json(
      of('chatgpt').map((chat, i) => chatgpt(chat, `sample-${i}`, i === keyAt ? OPENAI : null)),
      'sample-chatgpt-conversations.json',
    ),
    json(
      of('claude').map((chat, i) => claude(chat, `sample-${i}`, i === seedAt ? SEED : null)),
      'sample-claude-conversations.json',
    ),
    json(of('gemini').flatMap(gemini), 'sample-gemini-activity.json'),
  ];
}
