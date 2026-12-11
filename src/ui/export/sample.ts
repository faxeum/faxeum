// A made-up export to try the tool with: a ChatGPT file and a Claude file in each app's real shape, read by the
// same Worker as a real export. The seed is the public BIP-39 test vector; the keys are fake and say so. They
// are put together here at run time, so no key-shaped string sits in the source.

const SEED = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const OPENAI = ['sk', 'proj', `FAKE${'aB3xY7kQ9mZ2'.repeat(4)}`].join('-');
const GITHUB = ['ghp', `FAKE${'aB3xY7kQ'.repeat(4)}`].join('_');

const at = (iso: string) => Date.parse(iso) / 1000;

type Turn = [role: 'user' | 'assistant', text: string, edited?: string];

/** One ChatGPT conversation: a tree whose edited messages stay on side branches, as in a real export. */
function chatgpt(id: string, title: string, iso: string, turns: Turn[]) {
  const start = at(iso);
  const mapping: Record<
    string,
    { id: string; parent: string | null; children: string[]; message: object | null }
  > = { [`${id}-root`]: { id: `${id}-root`, parent: null, children: [], message: null } };
  let parent = `${id}-root`;
  const add = (node: string, role: string, text: string, time: number) => {
    mapping[node] = {
      id: node,
      parent,
      children: [],
      message: { author: { role }, create_time: time, content: { content_type: 'text', parts: [text] } },
    };
    mapping[parent]?.children.push(node);
  };
  turns.forEach(([role, text, edited], i) => {
    const time = start + i * 40;
    add(`${id}-${i}`, role, text, time);
    if (edited === undefined) parent = `${id}-${i}`;
    else {
      add(`${id}-${i}-edit`, role, edited, time + 20);
      parent = `${id}-${i}-edit`;
    }
  });
  return {
    id,
    conversation_id: id,
    title,
    create_time: start,
    update_time: start + turns.length * 40,
    current_node: parent,
    mapping,
  };
}

function claude(
  uuid: string,
  name: string,
  iso: string,
  human: string,
  attachment: string | null,
  reply: string,
) {
  const message = (sender: string, text: string, files: object[]) => ({
    uuid: `${uuid}-${sender}`,
    sender,
    text,
    content: [{ type: 'text', text }],
    created_at: iso,
    attachments: files,
    files: [],
  });
  return {
    uuid,
    name,
    summary: '',
    created_at: iso,
    updated_at: iso,
    chat_messages: [
      message('human', human, attachment ? [{ file_name: '.env', extracted_content: attachment }] : []),
      message('assistant', reply, []),
    ],
  };
}

export function sampleFiles(): File[] {
  const chatgptChats = [
    chatgpt('sample-wallet', "Sample: my wallet won't sync", '2025-03-02T09:12:00Z', [
      [
        'user',
        `My wallet app won't sync. Is this the right backup?\n${SEED}`,
        "My wallet app won't sync. Is the backup the problem?",
      ],
      [
        'assistant',
        "Please don't share a recovery phrase with anyone, including me. Let's check the sync settings.",
      ],
    ]),
    chatgpt('sample-deploy', 'Sample: fix my deploy script', '2025-05-14T16:40:00Z', [
      ['user', `My script fails with a 401. Here is my config:\nOPENAI_API_KEY=${OPENAI}`],
      [
        'assistant',
        `The key looks fine. Export it before you run the script:\nexport OPENAI_API_KEY=${OPENAI}`,
      ],
    ]),
    chatgpt('sample-dinner', 'Sample: dinner ideas for six', '2025-06-01T18:05:00Z', [
      ['user', 'Dinner ideas for six people, one of them vegetarian?'],
      ['assistant', 'A big tray of roasted vegetable lasagne, a green salad and lemon tart.'],
    ]),
  ];
  const claudeChats = [
    claude(
      'sample-ci',
      'Sample: why does CI fail?',
      '2025-07-09T11:30:00Z',
      'CI fails on the publish step. My .env is attached.',
      `GITHUB_TOKEN=${GITHUB}\nNODE_ENV=production`,
      'The publish step needs the token as a repository secret, not in a file.',
    ),
    claude(
      'sample-poem',
      'Sample: a birthday poem',
      '2025-08-20T08:00:00Z',
      'A short birthday poem for my sister, who loves the sea?',
      null,
      'Salt in your hair and a year at your back, the tide brings it all home.',
    ),
  ];
  return [
    new File([JSON.stringify(chatgptChats)], 'sample-chatgpt.json', { type: 'application/json' }),
    new File([JSON.stringify(claudeChats)], 'sample-claude.json', { type: 'application/json' }),
  ];
}
