import { type Classification, TOPICS, type Topic } from '../audit/classify';
import { factKey, type Provenance } from '../audit/parse';
import { type AppId, appName } from '../audit/prompts';

/** A fact the person kept checked, from one app's answer. */
export interface KeptFact extends Classification {
  text: string;
  app: AppId;
  provenance: Provenance | null;
  date: string | null;
}

/** One fact in the copy. The same fact kept by several apps appears once, listing each app. */
export interface CopyFact extends Classification {
  text: string;
  apps: AppId[];
  provenance: Provenance | null;
  date: string | null;
}

export const COPY_SCHEMA = 'faxeum-copy';
export const COPY_VERSION = 1;

export interface CopyFile {
  schema: typeof COPY_SCHEMA;
  version: typeof COPY_VERSION;
  /** Local date the copy was made, YYYY-MM-DD. */
  created: string;
  apps: AppId[];
  facts: CopyFact[];
}

const TITLES: Record<Topic, string> = {
  identity: 'Identity',
  health: 'Health',
  money: 'Money',
  people: 'People',
  places: 'Places',
  work: 'Work',
  beliefs: 'Beliefs',
  crypto: 'Crypto',
  habits: 'Habits',
  other: 'Other',
};

const localDate = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** Merges the same fact across apps: every app is listed, "saved" beats "inferred", the earliest date wins. */
export function mergeFacts(facts: readonly KeptFact[]): CopyFact[] {
  const merged = new Map<string, CopyFact>();
  for (const fact of facts) {
    const key = factKey(fact.text);
    const known = merged.get(key);
    if (!known) {
      const { app, ...rest } = fact;
      merged.set(key, { ...rest, topics: [...fact.topics], sensitive: [...fact.sensitive], apps: [app] });
      continue;
    }
    if (!known.apps.includes(fact.app)) known.apps.push(fact.app);
    if (fact.provenance === 'saved' || !known.provenance)
      known.provenance = fact.provenance ?? known.provenance;
    if (fact.date && (!known.date || fact.date < known.date)) known.date = fact.date;
    for (const flag of fact.sensitive) if (!known.sensitive.includes(flag)) known.sensitive.push(flag);
  }
  return [...merged.values()];
}

function byTopic(facts: readonly CopyFact[]): Array<[Topic, CopyFact[]]> {
  return TOPICS.map(
    (topic) => [topic, facts.filter((fact) => fact.topics[0] === topic)] as [Topic, CopyFact[]],
  ).filter(([, group]) => group.length > 0);
}

/** The person's own copy of what the apps keep: faxeum-copy-YYYY-MM-DD.md and .json. */
export function buildCopy(facts: readonly KeptFact[], today = new Date()) {
  const created = localDate(today);
  const merged = mergeFacts(facts);
  const apps = [...new Set(facts.map((fact) => fact.app))];
  const file: CopyFile = { schema: COPY_SCHEMA, version: COPY_VERSION, created, apps, facts: merged };
  // "ChatGPT keeps", "ChatGPT and Claude keep", "ChatGPT, Claude, Gemini and Meta AI keep".
  const list = apps.map(appName);
  const names = list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0];
  const markdown = [
    `# My file, as of ${created}`,
    '',
    `What ${names ?? 'the apps'} ${list.length === 1 ? 'keeps' : 'keep'} about me, as I checked it on ${created}. Made with Faxeum in my browser; nothing was uploaded.`,
    ...byTopic(merged).flatMap(([topic, group]) => [
      '',
      `## ${TITLES[topic]}`,
      '',
      ...group.map((fact) => {
        const notes = [fact.apps.map(appName).join(', '), fact.provenance, fact.date]
          .filter(Boolean)
          .join(', ');
        return `- ${fact.text} (${notes})`;
      }),
    ]),
    '',
  ].join('\n');
  return {
    name: `faxeum-copy-${created}`,
    markdown,
    json: `${JSON.stringify(file, null, 2)}\n`,
  };
}

export type PasteTarget = 'claude' | 'gemini' | 'chatgpt';

export interface PasteBlock {
  target: PasteTarget;
  title: string;
  steps: string[];
  text: string;
  /** Characters the destination accepts, or null when the vendor publishes no limit. */
  limit: number | null;
  included: number;
  omitted: number;
  note: string;
}

/** When the vendor steps and limits below were last checked against their help pages. */
export const PASTE_STEPS_CHECKED = '2026-12-04';

/** ChatGPT custom instructions: 1,500 characters on Free and Go, 5,000 on paid plans. */
export const CHATGPT_LIMITS = { free: 1500, paid: 5000 } as const;

// ChatGPT gets the facts that shape everyday answers first.
const CHATGPT_ORDER: readonly Topic[] = [
  'identity',
  'work',
  'habits',
  'people',
  'places',
  'beliefs',
  'money',
  'crypto',
  'health',
  'other',
];

function pack(lines: readonly string[], head: string, limit: number) {
  let text = head;
  let included = 0;
  for (const line of lines) {
    if (text.length + 1 + line.length > limit) continue;
    text += `\n${line}`;
    included++;
  }
  return { text, included, omitted: lines.length - included };
}

/** Blocks for moving the copy into Claude, Gemini and ChatGPT, each in the shape that app takes. */
export function pasteBlocks(
  facts: readonly CopyFact[],
  chatgptLimit: number = CHATGPT_LIMITS.free,
): PasteBlock[] {
  const claudeLines = facts.map((fact) => (fact.date ? `[${fact.date}] - ${fact.text}` : `- ${fact.text}`));
  const geminiText = byTopic(facts)
    .map(([topic, group]) => [`${TITLES[topic]}:`, ...group.map((fact) => `- ${fact.text}`)].join('\n'))
    .join('\n\n');
  const ordered = CHATGPT_ORDER.flatMap((topic) => facts.filter((fact) => fact.topics[0] === topic));
  const chatgpt = pack(
    ordered.map((fact) => `- ${fact.text}`),
    'Things to know about me:',
    chatgptLimit,
  );
  return [
    {
      target: 'claude',
      title: 'Claude',
      steps: [
        'In Claude, open Settings, then Your Claude, and choose Start import.',
        'Paste the block below and submit it.',
      ],
      text: `\`\`\`\n${claudeLines.join('\n')}\n\`\`\``,
      limit: null,
      included: facts.length,
      omitted: 0,
      note: 'Claude says imports are experimental and focus on work, so personal details may not stick.',
    },
    {
      target: 'gemini',
      title: 'Gemini',
      steps: [
        'On gemini.google.com, open Settings and choose the import option.',
        'Paste the block below and add it.',
      ],
      text: geminiText,
      limit: null,
      included: facts.length,
      omitted: 0,
      note: 'Import needs a personal Google Account (18+) and is not offered in the EEA, Switzerland or the UK.',
    },
    {
      target: 'chatgpt',
      title: 'ChatGPT',
      steps: [
        'In ChatGPT, open Settings, then Personalization, and turn on customization.',
        'Paste the text below into Custom instructions.',
      ],
      ...chatgpt,
      limit: chatgptLimit,
      note: `ChatGPT has no import, so this goes into Custom instructions: ${CHATGPT_LIMITS.free.toLocaleString('en-US')} characters on Free and Go, ${CHATGPT_LIMITS.paid.toLocaleString('en-US')} on paid plans.`,
    },
  ];
}
