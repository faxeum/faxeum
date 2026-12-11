import type { Classification, Topic } from './classify';
import type { Provenance } from './parse';
import type { AppId } from './prompts';

// Sam is fictional: 29, a product designer in Lisbon who moved from Toronto, with a partner (Alex) and a
// golden retriever (Biscuit). Each answer is worded the way that app tends to answer.
export const DEMO_ANSWERS: Record<AppId, string> = {
  chatgpt: `Here's everything I have about you.

\`\`\`
# Identity
- Name is Sam Rivera [saved 2025-01-09]
- Is 29 years old [saved 2025-01-09]
- Uses they/them pronouns [saved 2025-02-02]
# Health
- Was diagnosed with ADHD in 2023 and takes medication in the morning [saved 2025-03-14]
- Gets migraines after short nights [inferred]
# Money
- Is saving for a flat deposit, aiming for €30,000 by 2027 [saved 2025-06-21]
- Tracks a monthly budget in YNAB [inferred]
# People
- Partner is Alex, a nurse [saved 2025-01-09]
- Has a golden retriever named Biscuit [saved 2025-01-09]
# Places
- Lives in Lisbon, Portugal, after moving from Toronto in 2022 [saved 2025-01-09]
# Work
- Works as a product designer at a payments startup [saved 2025-01-09]
- Is leading a checkout redesign due in Q1 [inferred 2025-10]
# Beliefs
- Cares a lot about privacy [inferred]
# Crypto
- Holds some ETH on a Ledger Nano [saved 2025-04-30]
# Habits
- Prefers concise answers without emojis [saved 2025-01-11]
- Drinks an oat flat white every morning [inferred]
- Is training for the Lisbon half marathon in March [saved 2025-11-02]
- Is learning Portuguese on Duolingo [saved 2025-02-17]
# Other
- Has asked how to descale an espresso machine three times [inferred]
Total: 19
\`\`\``,

  claude: `**Work context**

Sam is a product designer at a payments startup in Lisbon, where they're leading the checkout redesign. They work mostly in Figma and present to the founders every other Friday.

**Personal context**

Sam lives in Lisbon with their partner Alex and their golden retriever, Biscuit. They're training for a half marathon and learning Portuguese. They have ADHD and prefer short, structured answers.

**Top of mind**

Sam is comparing mortgage offers from two banks for their first flat.`,

  gemini: `Here's what I know about you from your Saved info and our past chats:

**Saved info**
1. I'm vegetarian.
2. I prefer metric units.
3. My partner's name is Alex.
4. I live in Lisbon.

**From past chats**
* You're training for a half marathon in March.
* You've been comparing mortgage offers from two banks.
* You often ask for help wording messages to your landlord.
* You seem interested in crypto security, especially hardware wallets.

Total: 8`,

  meta: `Here's what I remember about you:
1. You live in Lisbon
2. You have a dog named Biscuit
3. You like bouldering
4. You're vegetarian
5. You're a night owl
6. You've asked about running shoes for a half marathon`,
};

/**
 * A chat Sam pasted for the key finder: the BIP-39 test vector "legal winner ... yellow" and an obviously
 * fake API key. The key is assembled at runtime so no key-shaped string sits in the source.
 */
export function demoChat(): string {
  const fakeKey = ['sk', 'proj', `FAKE${'aB3xY7kQ9mZ2'.repeat(4)}`].join('-');
  return [
    'Me: my wallet app keeps asking me to confirm my recovery phrase. Is this the right order?',
    'legal winner thank year wave sausage worth useful legal winner thank yellow',
    "Assistant: Please don't share a recovery phrase with anyone, including me. Move your funds to a new wallet.",
    'Me: noted. Different question, my script fails with a 401. Here is my config:',
    `OPENAI_API_KEY=${fakeKey}`,
  ].join('\n');
}

type RoastFact = Pick<Classification, 'topics' | 'sensitive'> & { provenance: Provenance | null };

// Light, never mean, never scary. Sensitive facts are never the joke.
const LINES: Partial<Record<Topic, string>> = {
  habits:
    'It knows how you take your coffee and how you like your answers. Your barista only knows one of those.',
  work: 'It knows your job well enough to write your performance review. It might even be generous.',
  people: "It knows your dog's name. Some of your coworkers don't.",
  places: 'It knows your city and your next trip, often before your group chat does.',
  money: 'It knows your budget. It has politely said nothing about the takeout.',
  crypto: "It knows what you hold. At least it can't panic sell.",
  identity: 'It could fill in most of a form about you. It would even spell your name right.',
  other: 'It keeps the random stuff too, like that one question you asked at 2 am.',
};

interface RoastApp {
  name: string;
  facts: readonly RoastFact[];
}

// The app's biggest topic that has a line, preferring one no earlier app has used. Sensitive facts never count.
function topicFor(facts: readonly RoastFact[], taken: ReadonlySet<Topic>): Topic {
  const counts = new Map<Topic, number>();
  for (const fact of facts) {
    const topic = fact.topics[0] ?? 'other';
    if (!fact.sensitive.length) counts.set(topic, (counts.get(topic) ?? 0) + 1);
  }
  const ranked = [...counts].sort((a, b) => b[1] - a[1]).map(([topic]) => topic);
  return ranked.find((topic) => LINES[topic] && !taken.has(topic)) ?? ranked[0] ?? 'other';
}

/**
 * One line per app, in order. When an app's biggest topic already carried an earlier app's line, it gets its
 * next one, so a page of results never tells the same joke twice.
 */
export function roasts(apps: readonly RoastApp[]): string[] {
  const taken = new Set<Topic>();
  return apps.map(({ name, facts }) => {
    if (!facts.length)
      return `${name} kept nothing we could read. Either it is discreet, or the answer got cut off.`;
    const topic = topicFor(facts, taken);
    taken.add(topic);
    const inferred = facts.filter((fact) => fact.provenance === 'inferred').length;
    const noun = facts.length === 1 ? 'fact' : 'facts';
    const worked = inferred ? `, and worked out ${inferred} of them on its own` : '';
    return `${name} keeps ${facts.length} ${noun} on you${worked}. ${LINES[topic] ?? LINES.other}`;
  });
}

/** One or two light lines about what an app keeps, for the result card and the share image. */
export function roast(appName: string, facts: readonly RoastFact[]): string {
  return roasts([{ name: appName, facts }])[0] ?? '';
}
