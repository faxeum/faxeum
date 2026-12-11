// A made-up Telegram export to try the tool with, in the shape Telegram Desktop writes, read by the same Worker
// as a real one. The seed is the public BIP-39 test vector; the keys are fake and say so. They are put together
// here at run time, so no key-shaped string sits in the source.

const SEED = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const OPENAI = ['sk', 'proj', `FAKE${'aB3xY7kQ9mZ2'.repeat(4)}`].join('-');
const GITHUB = ['ghp', `FAKE${'aB3xY7kQ'.repeat(4)}`].join('_');
const ME = 100200300;

type Line = [from: string | null, text: string | Array<string | { type: string; text: string }>, iso: string];

function chat(id: number, name: string | null, type: string, lines: Line[]) {
  return {
    ...(name === null ? {} : { name }),
    type,
    id,
    messages: lines.map(([from, text, iso], i) => {
      const pieces = typeof text === 'string' ? [text] : text;
      return {
        id: i + 1,
        type: 'message',
        date: iso.slice(0, 19),
        date_unixtime: String(Date.parse(iso) / 1000),
        from: from ?? 'Sample You',
        from_id: from ? `user${id + i + 7}` : `user${ME}`,
        text,
        text_entities: pieces.map((piece) =>
          typeof piece === 'string' ? { type: 'plain', text: piece } : piece,
        ),
      };
    }),
  };
}

export function sampleFiles(): File[] {
  const result = {
    about: 'Here is the data you requested.',
    personal_information: { user_id: ME, first_name: 'Sample', last_name: 'You' },
    chats: {
      about: 'This page lists all chats from this export.',
      list: [
        chat(ME, null, 'saved_messages', [
          [null, 'Wi-Fi at the cabin: the code is on the fridge', '2025-02-11T18:20:00Z'],
          [null, `wallet backup, do not share\n${SEED}`, '2025-03-06T14:02:00Z'],
          [null, 'dentist on Tuesday at 10:30', '2025-06-02T08:15:00Z'],
        ]),
        chat(900001, 'Sample: Alex', 'personal_chat', [
          ['Sample: Alex', 'can you send me the deploy token again?', '2025-05-14T16:40:00Z'],
          [null, ['here: ', { type: 'code', text: `GITHUB_TOKEN=${GITHUB}` }], '2025-05-14T16:41:00Z'],
          ['Sample: Alex', 'got it, thanks', '2025-05-14T16:43:00Z'],
        ]),
        chat(900002, 'Sample: Dev team', 'private_supergroup', [
          ['Sample: Kim', `staging uses ${OPENAI} for now`, '2025-07-09T11:30:00Z'],
          [null, 'ok, I will move it to the secret store', '2025-07-09T11:32:00Z'],
          ['Sample: Lee', 'lunch at one?', '2025-07-09T12:05:00Z'],
        ]),
        chat(900003, 'Sample: Mum', 'personal_chat', [
          ['Sample: Mum', 'dinner on Sunday?', '2025-08-20T08:00:00Z'],
          [null, 'yes, we will bring dessert', '2025-08-20T08:04:00Z'],
        ]),
      ],
    },
    left_chats: { about: '', list: [] },
  };
  return [new File([JSON.stringify(result)], 'sample-result.json', { type: 'application/json' })];
}
