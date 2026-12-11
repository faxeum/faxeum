// A made-up export to try the tool with: ChatGPT, Claude and Telegram chats in each app's real shape, read by the
// same Worker as a real export. The addresses are public test vectors from the Ethereum and Bitcoin specs (EIP-55,
// BIP-173), never anyone's wallet; the seed is the public BIP-39 test vector.

/** The sample's own address: the page picks it once the sample is read. */
export const SAMPLE_ADDRESS = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const BTC = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
const SEED = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const ME = 100200300;

const seconds = (iso: string) => Date.parse(iso) / 1000;

function chatgpt(id: string, title: string, iso: string, ask: string, answer: string) {
  const start = seconds(iso);
  const node = (key: string, parent: string | null, children: string[], message: object | null) => ({
    id: key,
    parent,
    children,
    message,
  });
  const say = (role: string, text: string, time: number) => ({
    author: { role },
    create_time: time,
    content: { content_type: 'text', parts: [text] },
  });
  return {
    id,
    conversation_id: id,
    title,
    create_time: start,
    update_time: start + 60,
    current_node: `${id}-a`,
    mapping: {
      [`${id}-root`]: node(`${id}-root`, null, [`${id}-q`], null),
      [`${id}-q`]: node(`${id}-q`, `${id}-root`, [`${id}-a`], say('user', ask, start)),
      [`${id}-a`]: node(`${id}-a`, `${id}-q`, [], say('assistant', answer, start + 60)),
    },
  };
}

function claude(uuid: string, name: string, iso: string, ask: string, answer: string) {
  const message = (sender: string, text: string) => ({
    uuid: `${uuid}-${sender}`,
    sender,
    text,
    content: [{ type: 'text', text }],
    created_at: iso,
    attachments: [],
    files: [],
  });
  return {
    uuid,
    name,
    summary: '',
    created_at: iso,
    updated_at: iso,
    chat_messages: [message('human', ask), message('assistant', answer)],
  };
}

type Line = [from: string | null, text: string, iso: string];

function telegram(id: number, name: string | null, type: string, lines: Line[]) {
  return {
    ...(name === null ? {} : { name }),
    type,
    id,
    messages: lines.map(([from, text, iso], i) => ({
      id: i + 1,
      type: 'message',
      date: iso.slice(0, 19),
      date_unixtime: String(seconds(iso)),
      from: from ?? 'Sample You',
      from_id: from ? `user${id + i + 7}` : `user${ME}`,
      text,
      text_entities: [{ type: 'plain', text }],
    })),
  };
}

export function sampleFiles(): File[] {
  const chatgptChats = [
    chatgpt(
      'sample-tax',
      'Sample: sort my 2024 trades',
      '2025-02-03T19:20:00Z',
      `I'm Sam Rivera in Lisbon. Sort my 2024 trades from wallet ${SAMPLE_ADDRESS} for my tax return. I sold most of it in March.`,
      `Happy to help, Sam. Export the history of ${SAMPLE_ADDRESS} from your wallet app as a CSV file, then paste it here.`,
    ),
    chatgpt(
      'sample-airdrop',
      'Sample: is this airdrop real?',
      '2025-04-18T08:05:00Z',
      `A DM says ${SAMPLE_ADDRESS} won 5,000 tokens and I have to claim them today. Is it real?`,
      'Almost certainly a scam. Real airdrops never ask you to connect your wallet through a link in a DM.',
    ),
    chatgpt(
      'sample-dinner',
      'Sample: dinner for six',
      '2025-06-01T18:05:00Z',
      'Dinner ideas for six people, one of them vegetarian?',
      'A big tray of roasted vegetable lasagne, a green salad and a lemon tart.',
    ),
  ];
  const claudeChats = [
    claude(
      'sample-sync',
      "Sample: my wallet won't sync",
      '2025-07-09T11:30:00Z',
      `My wallet ${SAMPLE_ADDRESS} won't sync. Is this the right backup?\n${SEED}`,
      'Move your funds to a new wallet first. A recovery phrase pasted into any chat has to be treated as exposed.',
    ),
  ];
  const result = {
    about: 'Here is the data you requested.',
    personal_information: { user_id: ME, first_name: 'Sample', last_name: 'You' },
    chats: {
      about: 'This page lists all chats from this export.',
      list: [
        telegram(ME, null, 'saved_messages', [
          [null, `bitcoin for the freelance invoices: ${BTC}`, '2025-05-20T09:00:00Z'],
          [null, 'dentist on Tuesday at 10:30', '2025-06-02T08:15:00Z'],
        ]),
        telegram(900001, 'Sample: Trading club', 'private_supergroup', [
          [
            'Sample: Kim',
            `Sam is top of the leaderboard again, his wallet is ${SAMPLE_ADDRESS} if you want to copy his trades`,
            '2025-08-12T17:40:00Z',
          ],
          [null, 'please stop posting my address', '2025-08-12T17:42:00Z'],
        ]),
        telegram(900002, 'Sample: Mum', 'personal_chat', [
          ['Sample: Mum', 'dinner on Sunday?', '2025-08-20T08:00:00Z'],
          [null, 'yes, we will bring dessert', '2025-08-20T08:04:00Z'],
        ]),
      ],
    },
  };
  return [
    new File([JSON.stringify(chatgptChats)], 'sample-chatgpt.json', { type: 'application/json' }),
    new File([JSON.stringify(claudeChats)], 'sample-claude.json', { type: 'application/json' }),
    new File([JSON.stringify(result)], 'sample-telegram.json', { type: 'application/json' }),
  ];
}
