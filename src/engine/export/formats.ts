// Each app's export, read by its shape (never by file or folder names, which change and get translated) and
// normalised into one Conversation type. Anything that doesn't fit is skipped, never a crash.

export type ExportApp = 'chatgpt' | 'claude' | 'gemini' | 'telegram';

export interface Message {
  /**
   * you: what the person wrote or attached. app: the app's replies, tool calls and tool results. other:
   * someone else in a Telegram chat, or anyone at all when the Telegram export doesn't say whose account it is.
   */
  role: 'you' | 'app' | 'other';
  text: string;
  /** Epoch milliseconds, or null when the export doesn't say. */
  time: number | null;
  /** Telegram only: the sender's name as Telegram shows it, '' for a deleted account. */
  from?: string;
  /**
   * ChatGPT only: off the path the chat shows now. Another version of a message (an edit, or a regenerated
   * reply) that the chat's ‹ › arrows bring back.
   */
  branch?: true;
}

/** One chat, the same shape from every app. Titles and texts are raw: mask secrets before showing any of it. */
export interface Conversation {
  app: ExportApp;
  /**
   * The app's own id. Gemini has no chats: its exchanges are grouped by day in the person's own time zone (as
   * My Activity lists them), and the id is that day.
   */
  id: string;
  title: string;
  created: number | null;
  updated: number | null;
  messages: Message[];
  /** Where the person opens it (and deletes it) in the app. Empty for Telegram, which has no link to a chat. */
  url: string;
  /** Telegram only: the chat's type as the export names it (saved_messages, personal_chat, private_group…). */
  kind?: string;
}

export const APP_NAMES: Record<ExportApp, string> = {
  chatgpt: 'ChatGPT',
  claude: 'Claude',
  gemini: 'Gemini',
  telegram: 'Telegram',
};
export const UNTITLED = 'Untitled chat';
export const GEMINI_ACTIVITY = 'https://myactivity.google.com/product/gemini';

type Json = Record<string, unknown>;
export const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
export const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const seconds = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? Math.round(value * 1000) : null;
/** An ISO time; one without a zone (Telegram's) is read as this computer's local time. */
export function isoTime(value: unknown): number | null {
  const ms = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isFinite(ms) ? ms : null;
}
const joined = (parts: readonly string[]) => parts.filter((part) => part.trim()).join('\n\n');
// Not Math.min(...list): a long chat has more messages than a call can take arguments.
export const least = (list: readonly number[]) =>
  list.length ? list.reduce((a, b) => Math.min(a, b)) : null;
export const most = (list: readonly number[]) => (list.length ? list.reduce((a, b) => Math.max(a, b)) : null);

/** Every string inside a value (a tool's input or result), one per line. JSON.stringify would glue "\n" to words. */
function strings(value: unknown, out: string[] = [], depth = 0): string[] {
  if (typeof value === 'string') out.push(value);
  else if (depth < 12 && (Array.isArray(value) || isRecord(value)))
    for (const inner of Object.values(value)) strings(inner, out, depth + 1);
  return out;
}

// ---- ChatGPT ------------------------------------------------------------------------------------

function chatgptText(content: unknown): string {
  if (!isRecord(content)) return '';
  const parts = Array.isArray(content.parts)
    ? content.parts.map((part) => (typeof part === 'string' ? part : isRecord(part) ? text(part.text) : ''))
    : [];
  // asset pointers (images, files) have no text and drop out here
  return joined([...parts, text(content.text)]);
}

/** Every node of the tree, with its id, parents first: edited messages live on side branches, and count. */
function treeOrder(mapping: Json): Array<[string, Json]> {
  const nodes = new Map<string, Json>();
  for (const [id, node] of Object.entries(mapping)) if (isRecord(node)) nodes.set(id, node);
  const ordered: Array<[string, Json]> = [];
  const seen = new Set<string>();
  const parentOf = (node: Json) => (typeof node.parent === 'string' ? node.parent : '');
  const stack = [...nodes.keys()].filter((id) => !nodes.has(parentOf(nodes.get(id) as Json))).reverse();
  while (stack.length) {
    const id = stack.pop() as string;
    const node = nodes.get(id);
    if (!node || seen.has(id)) continue;
    seen.add(id);
    ordered.push([id, node]);
    const children = Array.isArray(node.children) ? node.children.filter((c) => typeof c === 'string') : [];
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i] as string);
  }
  // nodes no root leads to (a broken parent link, a loop) still count
  for (const [id, node] of nodes) if (!seen.has(id)) ordered.push([id, node]);
  return ordered;
}

export function chatgptConversation(raw: unknown): Conversation | null {
  if (!isRecord(raw) || !isRecord(raw.mapping)) return null;
  const { mapping } = raw;
  const id = text(raw.conversation_id) || text(raw.id);
  if (!id) return null;
  // current_node and its parents are the version the chat shows now; any other node is another version.
  const shown = new Set<string>();
  for (let node = text(raw.current_node); isRecord(mapping[node]) && !shown.has(node); ) {
    shown.add(node);
    node = text((mapping[node] as Json).parent);
  }
  const messages: Message[] = [];
  for (const [nodeId, node] of treeOrder(mapping)) {
    const message = node.message;
    if (!isRecord(message)) continue;
    const role = isRecord(message.author) ? message.author.role : null;
    if (role !== 'user' && role !== 'assistant' && role !== 'tool') continue;
    const body = chatgptText(message.content);
    if (!body) continue;
    const said: Message = {
      role: role === 'user' ? 'you' : 'app',
      text: body,
      time: seconds(message.create_time),
    };
    if (shown.size && !shown.has(nodeId)) said.branch = true;
    messages.push(said);
  }
  return {
    app: 'chatgpt',
    id,
    title: text(raw.title).trim() || UNTITLED,
    created: seconds(raw.create_time),
    updated: seconds(raw.update_time),
    messages,
    url: `https://chatgpt.com/c/${encodeURIComponent(id)}`,
  };
}

// ---- Claude -------------------------------------------------------------------------------------

function claudeBlock(block: unknown): { role: 'you' | 'app' | null; text: string } {
  if (!isRecord(block)) return { role: null, text: '' };
  switch (block.type) {
    case 'text':
      return { role: null, text: text(block.text) };
    case 'thinking':
      return { role: 'app', text: text(block.thinking) };
    case 'tool_use':
      return { role: 'app', text: strings(block.input).join('\n') };
    case 'tool_result':
      return {
        role: 'app',
        text: Array.isArray(block.content)
          ? joined(block.content.map((inner) => (isRecord(inner) ? text(inner.text) : text(inner))))
          : strings(block.content).join('\n'),
      };
    default:
      return { role: null, text: '' };
  }
}

export function claudeConversation(raw: unknown): Conversation | null {
  if (!isRecord(raw) || !Array.isArray(raw.chat_messages)) return null;
  const id = text(raw.uuid);
  if (!id) return null;
  const messages: Message[] = [];
  for (const entry of raw.chat_messages) {
    if (!isRecord(entry) || (entry.sender !== 'human' && entry.sender !== 'assistant')) continue;
    const sender = entry.sender === 'human' ? 'you' : 'app';
    const time = isoTime(entry.created_at);
    const said: Record<'you' | 'app', string[]> = { you: [], app: [] };
    // content[] first; the flat text is the fallback for older exports
    const blocks = Array.isArray(entry.content) ? entry.content.map(claudeBlock) : [];
    for (const block of blocks) said[block.role ?? sender].push(block.text);
    if (!blocks.some((block) => block.text.trim())) said[sender].push(text(entry.text));
    // An attached file's text is what the person pasted in: a .env file lives here.
    if (Array.isArray(entry.attachments))
      for (const file of entry.attachments) if (isRecord(file)) said.you.push(text(file.extracted_content));
    for (const role of ['you', 'app'] as const) {
      const body = joined(said[role]);
      if (body) messages.push({ role, text: body, time });
    }
  }
  return {
    app: 'claude',
    id,
    title: text(raw.name).trim() || UNTITLED,
    created: isoTime(raw.created_at),
    updated: isoTime(raw.updated_at),
    messages,
    url: `https://claude.ai/chat/${encodeURIComponent(id)}`,
  };
}

// ---- Gemini (Google Takeout, My Activity) ---------------------------------------------------------

// The title holds the prompt after a prefix in the account's language. Only the English one is known.
const PROMPT_PREFIXES = ['Prompted '];

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Text from Takeout's safe HTML: block tags become line breaks, other tags go, entities are decoded. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<\/?(?:p|div|br|li|ul|ol|h[1-6]|pre|tr|table|blockquote|hr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, name: string) => {
      if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? entity;
      const code =
        name[1] === 'x' || name[1] === 'X' ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface GeminiExchange {
  time: number | null;
  messages: Message[];
}

/** One My Activity item: the prompt in its title, the answer in its HTML. */
export function geminiExchange(raw: unknown): GeminiExchange | null {
  if (!isRecord(raw) || typeof raw.header !== 'string' || !Array.isArray(raw.products)) return null;
  const time = isoTime(raw.time);
  const title = text(raw.title);
  const prefix = PROMPT_PREFIXES.find((candidate) => title.startsWith(candidate));
  const prompt = prefix ? title.slice(prefix.length) : title;
  const html = Array.isArray(raw.safeHtmlItem)
    ? raw.safeHtmlItem.map((item) => (isRecord(item) ? text(item.html) : '')).join('\n')
    : '';
  const messages: Message[] = [];
  if (prompt.trim()) messages.push({ role: 'you', text: prompt, time });
  const answer = htmlToText(html);
  if (answer) messages.push({ role: 'app', text: answer, time });
  return { time, messages };
}

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Gemini exports have no chats: one Conversation per day, oldest exchange first. The day is the person's
 * own, as My Activity lists it (a Worker runs in their time zone): a UTC day would send them to the wrong one.
 */
export function geminiDays(exchanges: readonly GeminiExchange[]): Conversation[] {
  const days = new Map<string, GeminiExchange[]>();
  for (const exchange of exchanges) {
    if (!exchange.messages.length) continue;
    const at = exchange.time === null ? null : new Date(exchange.time);
    const key = at ? `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}` : 'undated';
    const day = days.get(key);
    if (day) day.push(exchange);
    else days.set(key, [exchange]);
  }
  return [...days].map(([key, group]) => {
    group.sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
    const times = group.flatMap((exchange) => exchange.time ?? []);
    const [year, month, date] = key.split('-').map(Number);
    return {
      app: 'gemini',
      id: key,
      title:
        key === 'undated'
          ? 'Gemini prompts without a date'
          : `Gemini prompts on ${date} ${MONTHS[(month ?? 1) - 1]} ${year}`,
      created: times[0] ?? null,
      updated: times.at(-1) ?? null,
      messages: group.flatMap((exchange) => exchange.messages),
      url: GEMINI_ACTIVITY,
    };
  });
}

// ---- telling them apart -------------------------------------------------------------------------

export type ExportFormat = ExportApp;

/** Which app made this array element, by its shape. null: not a chat this reader knows. Telegram's export is
 * an object, not an array: telegram.ts reads it. */
export function detectFormat(item: unknown): ExportFormat | null {
  if (!isRecord(item)) return null;
  if (isRecord(item.mapping) && (typeof item.id === 'string' || typeof item.conversation_id === 'string'))
    return 'chatgpt';
  if (Array.isArray(item.chat_messages) && typeof item.uuid === 'string') return 'claude';
  if (
    typeof item.header === 'string' &&
    typeof item.time === 'string' &&
    Array.isArray(item.products) &&
    (Array.isArray(item.safeHtmlItem) || item.products.some((product) => /gemini|bard/i.test(text(product))))
  )
    return 'gemini';
  return null;
}
