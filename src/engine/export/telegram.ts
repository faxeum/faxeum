import { type Conversation, isoTime, isRecord, least, type Message, most, text } from './formats';
import { type Pick, parseItem, type Step, type Walked } from './json';

// Telegram Desktop's export, read message by message, so a chat of any size is never one string. Two shapes:
// - Export Telegram data (Settings > Advanced), machine-readable JSON: one object with personal_information
//   (the account), chats.list and left_chats.list (the chats), and contacts, sessions and the rest, never read.
// - Export chat history (a chat's own menu): that one chat, with no word on whose account it is.
// A chat is { name, type, id, messages: [{ id, type: 'message' | 'service', date, date_unixtime, from, from_id,
// text, text_entities }] }; the export writes Saved Messages without a name.

export const TELEGRAM_HTML =
  'This is Telegram’s HTML export. Export again with the format set to Machine-readable JSON, then drop result.json.';
export const TELEGRAM_NO_CHATS =
  'This Telegram export holds no chats. Export again with Personal chats, Bot chats and Private groups ticked.';
export const TELEGRAM_NO_OWNER =
  'This export doesn’t say which account is yours, so each finding names who wrote it. Every message was read.';
/** The next step after a file that isn't Telegram's export. */
export const TELEGRAM_DROP = 'Drop result.json from the folder Telegram Desktop’s export made.';
// Said under the file's name, so they don't name it again.
export const TELEGRAM_ENDS_EARLY = 'This file ends early. The chats before the end were read.';
export const TELEGRAM_DAMAGED = 'This file is damaged. The chats before the damage were read.';

const CHAT_FIELDS = new Set<Step>(['name', 'type', 'id']);
const NAMELESS: Record<string, string> = {
  saved_messages: 'Saved Messages',
  replies: 'Replies',
  verification_codes: 'Verification Codes',
  personal_chat: 'Deleted Account',
};

/** How deep a chat sits: in the lists of a full export, or at the top in one chat's export. */
const depthOf = (path: readonly Step[]) => (path[0] === 'chats' || path[0] === 'left_chats' ? 3 : 0);

/** Which values of a Telegram export to read: the account, and each chat's name, type, id and messages. */
export function telegramPick(counting: boolean): (path: readonly Step[]) => Pick {
  return (path) => {
    if (path.length === 1 && path[0] === 'personal_information') return 'take';
    const depth = depthOf(path);
    if (depth && path.length > 1 && path[1] !== 'list') return 'skip';
    if (path.length <= depth) return 'enter';
    const [field, index, inner] = path.slice(depth);
    if (field === 'messages')
      return index === undefined ? 'enter' : inner === undefined ? (counting ? 'count' : 'take') : 'skip';
    return index === undefined && CHAT_FIELDS.has(field as Step) ? 'take' : 'skip';
  };
}

/** A user id, from personal_information.user_id (a number) or a message's from_id ("user" + the number). */
const idOf = (value: unknown): string | null =>
  typeof value === 'number' && Number.isFinite(value)
    ? String(value)
    : typeof value === 'string' && value
      ? value.replace(/^user/, '')
      : null;

/** One message's text: every entity's text joined, so a key split across a code entity and plain text reads whole. */
export function telegramText(message: Record<string, unknown>): string {
  const { text_entities: entities, text: body } = message;
  const pieces = Array.isArray(entities) && entities.length ? entities : Array.isArray(body) ? body : [body];
  return pieces.map((piece) => (isRecord(piece) ? text(piece.text) : text(piece))).join('');
}

interface Chat {
  /** Where it sits in the file, to tell one chat from the next. */
  at: string;
  name: string | null;
  type: string;
  id: string;
  messages: Message[];
  /** Who sent each message, by user id. */
  senders: Array<string | null>;
  /** It has a list of messages and a type (null for a kind Telegram can't name): a chat, not a Discord export. */
  listed: boolean;
  typed: boolean;
}

/** Turns a JsonWalker's output into chats. Feed it everything telegramPick picked, in order. */
export class TelegramChats {
  /** The account's user id: its messages are the person's. null while the export hasn't said. */
  me: string | null;
  /** Telegram's shape was seen: the account, a list of chats, or a chat (a type and its messages). */
  found = false;
  /** Chats closed so far, and how many of them are not Saved Messages. */
  chats = 0;
  others = 0;
  /** Message elements seen: service messages, ones without text and unreadable ones too. */
  seen = 0;
  /** Message elements that were not valid JSON. */
  unreadable = 0;
  private open: Chat | null = null;

  constructor(me: string | null = null) {
    this.me = me;
  }

  /** Returns the chats this part of the file completed. */
  push(walked: readonly Walked[]): Conversation[] {
    const done: Conversation[] = [];
    for (const { path, bytes, end } of walked) {
      if (path.length === 1 && path[0] === 'personal_information') {
        const info = bytes ? parseItem(bytes) : undefined;
        this.me = (isRecord(info) && idOf(info.user_id)) || this.me;
        this.found ||= this.me !== null;
        continue;
      }
      const depth = depthOf(path);
      // a list of chats: the chats are inside
      if (path.length < depth) {
        this.found ||= end === true && path.length === 2;
        continue;
      }
      const at = path.slice(0, depth).join('.');
      const [field] = path.slice(depth);
      if (end) {
        if (field === 'messages' && this.open?.at === at) this.open.listed = true;
        else if (field === undefined && this.open?.at === at) done.push(...this.close());
        continue;
      }
      if (this.open?.at !== at) {
        done.push(...this.close());
        this.open = {
          at,
          name: null,
          type: '',
          id: '',
          messages: [],
          senders: [],
          listed: false,
          typed: false,
        };
      }
      const chat = this.open as Chat;
      if (field === 'messages') {
        this.seen++;
        chat.listed = true;
        if (bytes) this.add(chat, bytes);
        continue;
      }
      const value = bytes ? parseItem(bytes) : undefined;
      if (field === 'name') chat.name = typeof value === 'string' ? value : null;
      else if (field === 'type') {
        chat.type = text(value);
        chat.typed = true;
      } else if (field === 'id') chat.id = idOf(value) ?? '';
    }
    return done;
  }

  /** The chat a cut-off file stopped in, with the messages before the cut. */
  finish(): Conversation[] {
    return this.close();
  }

  private add(chat: Chat, bytes: Uint8Array) {
    const raw = parseItem(bytes);
    if (raw === undefined) this.unreadable++;
    if (!isRecord(raw) || raw.type === 'service') return;
    const body = telegramText(raw);
    if (!body.trim()) return;
    const unix = Number(raw.date_unixtime);
    chat.messages.push({
      role: 'other',
      text: body,
      time: unix > 0 ? unix * 1000 : isoTime(raw.date),
      from: text(raw.from),
    });
    chat.senders.push(idOf(raw.from_id));
  }

  private close(): Conversation[] {
    const chat = this.open;
    this.open = null;
    if (!chat?.listed || !chat.typed) return [];
    this.found = true;
    this.chats++;
    const saved = chat.type === 'saved_messages';
    if (!saved) this.others++;
    // Saved Messages is the chat with yourself: its id is the account's.
    else if (this.me === null && chat.id) this.me = chat.id;
    // Decided at the end, so the order of the keys in the file never matters.
    chat.messages.forEach((message, i) => {
      if (saved || (this.me !== null && chat.senders[i] === this.me)) message.role = 'you';
    });
    const times = chat.messages.flatMap((message) => message.time ?? []);
    return [
      {
        app: 'telegram',
        id: chat.id || chat.at || 'chat',
        title: (!saved && chat.name?.trim()) || NAMELESS[chat.type] || 'Unnamed chat',
        created: least(times),
        updated: most(times),
        messages: chat.messages,
        url: '',
        kind: chat.type || 'chat',
      },
    ];
  }
}
