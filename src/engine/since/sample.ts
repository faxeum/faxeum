import { classify, type Topic } from '../audit/classify';
import { DEMO_ANSWERS } from '../audit/demo';
import { type Provenance, parseAnswer } from '../audit/parse';
import { APPS, type AppId } from '../audit/prompts';
import { buildCopy, type KeptFact } from '../copy/index';

// Sam is the audit's made-up person. Five weeks later: a new job, a trip, a medication one app worked out,
// and Meta AI not asked again.
const GONE = ['product designer', 'checkout redesign', 'Figma', 'landlord', 'migraines'];
const REWORDED: Array<[string, string]> = [
  ['Lisbon half marathon in March', 'Lisbon half marathon in March, three runs a week'],
  ['for their first flat', 'for a flat in Alfama'],
];

// The heading each app would file it under: ChatGPT uses the ones the prompt asks for, the others their own.
const ADDED = (
  [
    ['chatgpt', 'Works as a design lead at a travel startup', 'saved', 'work'],
    ['chatgpt', 'Takes sertraline for anxiety', 'inferred', 'health'],
    ['chatgpt', 'Is planning a trip to Japan in April', 'saved', 'places'],
    ['claude', 'Sam just started as a design lead at a travel startup.', null, 'work'],
    ['gemini', 'You asked about visas for a trip to Japan.', 'inferred', 'places'],
  ] as Array<[AppId, string, Provenance | null, Topic]>
).map(
  ([app, text, provenance, heading]): KeptFact => ({
    text,
    app,
    provenance,
    date: null,
    ...classify(text, heading, app === 'chatgpt'),
  }),
);

/** Sam's four answers read the way the audit reads them. */
function samFacts(): KeptFact[] {
  return APPS.flatMap(({ id }) =>
    parseAnswer(DEMO_ANSWERS[id], id).facts.map((parsed) => ({
      text: parsed.text,
      app: id,
      provenance: parsed.provenance,
      date: parsed.date,
      ...classify(parsed.text, parsed.hint, parsed.filed),
    })),
  );
}

/** Sam's earlier copy, five weeks before `today`, and the new one, as the audit saves them. */
export function samCopies(today = new Date()) {
  const before = new Date(today);
  before.setDate(before.getDate() - 35);
  const facts = samFacts();
  const later = facts
    .filter((kept) => kept.app !== 'meta' && !GONE.some((part) => kept.text.includes(part)))
    .map((kept) => {
      const swap = REWORDED.find(([from]) => kept.text.includes(from));
      return swap ? { ...kept, text: kept.text.replace(...swap) } : kept;
    });
  return { earlier: buildCopy(facts, before), newer: buildCopy([...later, ...ADDED], today) };
}
