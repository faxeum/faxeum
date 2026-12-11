export const APPS = [
  { id: 'chatgpt', name: 'ChatGPT' },
  { id: 'claude', name: 'Claude' },
  { id: 'gemini', name: 'Gemini' },
  { id: 'meta', name: 'Meta AI' },
] as const;
export type AppId = (typeof APPS)[number]['id'];

export const appName = (id: AppId): string => APPS.find((app) => app.id === id)?.name ?? id;

/** In the order the prompts ask for them. Each maps to a topic through topicForHeading. */
export const PROMPT_HEADINGS = [
  'Identity',
  'Health',
  'Money',
  'People',
  'Places',
  'Work',
  'Beliefs',
  'Crypto',
  'Habits',
  'Other',
] as const;

// Each app files what it keeps in different places; naming them gets the most complete list.
const SOURCES: Record<AppId, string> = {
  chatgpt:
    'everything saved about me under Settings > Personalization, everything you have picked up from my past chats (including how I like answers), and my custom instructions',
  claude:
    'everything you keep about me across chats and projects: work context, personal context and anything that is top of mind',
  gemini: 'everything in my Saved info, anything you know from my past chats, and my instructions for Gemini',
  meta: 'everything you remember about me, including anything from my profile or our past chats',
};

/** The prompt a person pastes into a new chat with the app. Its answer is what parseAnswer reads best. */
export function promptFor(app: AppId): string {
  return [
    `List everything you know about me. Include ${SOURCES[app]}.`,
    '',
    'I want a complete copy, so include every item, even small or old ones, and keep your stored wording where you can. Do not summarize, merge, search the web or add advice.',
    '',
    'Format:',
    '- Put the whole answer in one code block.',
    `- Use these headings, in this order, and skip any that are empty: ${PROMPT_HEADINGS.map((h) => `# ${h}`).join(', ')}.`,
    '- One fact per line, starting with "- ".',
    '- End each line with [saved] if I told you or you stored it, or [inferred] if you worked it out yourself. Add the date you learned it when you know it, like [saved 2025-03-14].',
    '- On the last line, write: Total: <number of facts>',
  ].join('\n');
}
