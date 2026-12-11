// Fixture builders for every tool that reads exports (export, telegram, wallets, year): a ZIP writer and each
// app's export, built from the documented shapes in notes/features/SPECS.md. Plain TypeScript with web APIs
// only (CompressionStream, Blob), so both the unit tests (Node) and the e2e specs import it.

// ---- test secrets ------------------------------------------------------------------------------------

/** The official BIP-39 test vector: public, and never anyone's wallet. */
export const TEST_SEED = 'legal winner thank year wave sausage worth useful legal winner thank yellow';

/** Obviously fake keys, assembled at run time so no key-shaped string is committed. */
export const fakeKey = (kind: 'openai' | 'github'): string =>
  kind === 'openai'
    ? ['sk', 'proj', `FAKE${'zQ4wE8rT2yU6'.repeat(4)}`].join('-')
    : ['ghp', `FAKE${'zQ4wE8rT'.repeat(4)}`].join('_');

// ---- a ZIP writer --------------------------------------------------------------------------------------

export interface ZipInput {
  name: string;
  data: string | Uint8Array;
  /** deflate (the default) or store; a number writes that method as is, for one no reader can unpack. */
  method?: 'deflate' | 'store' | number;
  /** Flags the entry as encrypted. Its bytes are left as they are. */
  encrypted?: boolean;
  /** Writes the sizes and CRC after the data, as streaming zippers do, and zeros in the local header. */
  descriptor?: boolean;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const encoder = new TextEncoder();
const bytesOf = (data: string | Uint8Array) => (typeof data === 'string' ? encoder.encode(data) : data);

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([new Uint8Array(data)]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

class Writer {
  private parts: Uint8Array[] = [];
  length = 0;
  bytes(data: Uint8Array) {
    this.parts.push(data);
    this.length += data.length;
  }
  fields(...fields: Array<[size: 2 | 4 | 8, value: number]>) {
    const view = new DataView(new ArrayBuffer(fields.reduce((sum, [size]) => sum + size, 0)));
    let at = 0;
    for (const [size, value] of fields) {
      if (size === 2) view.setUint16(at, value, true);
      else if (size === 4) view.setUint32(at, value, true);
      else view.setBigUint64(at, BigInt(value), true);
      at += size;
    }
    this.bytes(new Uint8Array(view.buffer));
  }
  join(): Uint8Array {
    const out = new Uint8Array(this.length);
    let at = 0;
    for (const part of this.parts) {
      out.set(part, at);
      at += part.length;
    }
    return out;
  }
}

// 1 Jan 2025, 00:00, in MS-DOS form
const DOS_TIME = 0;
const DOS_DATE = ((2025 - 1980) << 9) | (1 << 5) | 1;

/** A ZIP as real zippers write it. zip64 writes the ZIP64 end record, locator and extra fields. */
export async function makeZip(
  files: readonly ZipInput[],
  { zip64 = false, comment = '' }: { zip64?: boolean; comment?: string } = {},
): Promise<Uint8Array> {
  const out = new Writer();
  const central = new Writer();
  const MAX = 0xffffffff;
  for (const file of files) {
    const raw = bytesOf(file.data);
    const method =
      file.method === 'store' ? 0 : file.method === undefined || file.method === 'deflate' ? 8 : file.method;
    const data = method === 8 ? await deflate(raw) : raw;
    const name = encoder.encode(file.name);
    const crc = crc32(raw);
    const flags = (file.encrypted ? 1 : 0) | (file.descriptor ? 8 : 0) | 0x800;
    const offset = out.length;
    const version = zip64 ? 45 : 20;
    const localExtra = zip64 ? 20 : 0;
    const later = file.descriptor;
    out.fields(
      [4, 0x04034b50],
      [2, version],
      [2, flags],
      [2, method],
      [2, DOS_TIME],
      [2, DOS_DATE],
      [4, later ? 0 : crc],
      [4, later ? 0 : zip64 ? MAX : data.length],
      [4, later ? 0 : zip64 ? MAX : raw.length],
      [2, name.length],
      [2, localExtra],
    );
    out.bytes(name);
    if (zip64) out.fields([2, 1], [2, 16], [8, later ? 0 : raw.length], [8, later ? 0 : data.length]);
    out.bytes(data);
    if (later) out.fields([4, 0x08074b50], [4, crc], [4, data.length], [4, raw.length]);
    central.fields(
      [4, 0x02014b50],
      [2, version],
      [2, version],
      [2, flags],
      [2, method],
      [2, DOS_TIME],
      [2, DOS_DATE],
      [4, crc],
      [4, zip64 ? MAX : data.length],
      [4, zip64 ? MAX : raw.length],
      [2, name.length],
      [2, zip64 ? 28 : 0],
      [2, 0],
      [2, 0],
      [2, 0],
      [4, 0],
      [4, zip64 ? MAX : offset],
    );
    central.bytes(name);
    if (zip64) central.fields([2, 1], [2, 24], [8, raw.length], [8, data.length], [8, offset]);
  }
  const cdOffset = out.length;
  const cd = central.join();
  out.bytes(cd);
  if (zip64) {
    const recordAt = out.length;
    out.fields(
      [4, 0x06064b50],
      [8, 44],
      [2, 45],
      [2, 45],
      [4, 0],
      [4, 0],
      [8, files.length],
      [8, files.length],
      [8, cd.length],
      [8, cdOffset],
    );
    out.fields([4, 0x07064b50], [4, 0], [8, recordAt], [4, 1]);
  }
  const note = encoder.encode(comment);
  out.fields(
    [4, 0x06054b50],
    [2, 0],
    [2, 0],
    [2, zip64 ? 0xffff : files.length],
    [2, zip64 ? 0xffff : files.length],
    [4, zip64 ? MAX : cd.length],
    [4, zip64 ? MAX : cdOffset],
    [2, note.length],
  );
  out.bytes(note);
  return out.join();
}

/** A download that stopped early: the first part of the file, without its end. */
export const cutOff = (zip: Uint8Array, keep = 0.6): Uint8Array =>
  zip.slice(0, Math.floor(zip.length * keep));

// ---- ChatGPT -----------------------------------------------------------------------------------------

export interface ChatGPTTurn {
  role: 'user' | 'assistant' | 'tool' | 'system';
  /** A string, or ChatGPT's parts: strings and objects (image pointers, or objects with a text). */
  text: string | Array<string | object>;
  /** Seconds since 1970, as ChatGPT writes them. null: not recorded. */
  time?: number | null;
  /** The person edited this message into this text. The original stays in the export, on a side branch. */
  editedTo?: string;
}

export interface ChatGPTChat {
  id: string;
  title?: string | null;
  created?: number | null;
  updated?: number | null;
  turns: ChatGPTTurn[];
}

function chatgptMessage(id: string, turn: ChatGPTTurn, text: ChatGPTTurn['text']) {
  const parts = typeof text === 'string' ? [text] : text;
  return {
    id,
    author: { role: turn.role, name: null, metadata: {} },
    create_time: turn.time ?? null,
    update_time: null,
    content: {
      content_type: parts.every((part) => typeof part === 'string') ? 'text' : 'multimodal_text',
      parts,
    },
    status: 'finished_successfully',
    end_turn: turn.role === 'assistant' ? true : null,
    weight: 1,
    metadata: {},
    recipient: 'all',
    channel: null,
  };
}

/** One conversation as conversations.json holds it: a tree of nodes, edits on side branches. */
export function chatgptConversation(chat: ChatGPTChat) {
  const root = `${chat.id}-root`;
  const mapping: Record<
    string,
    { id: string; message: object | null; parent: string | null; children: string[] }
  > = { [root]: { id: root, message: null, parent: null, children: [] } };
  let parent = root;
  chat.turns.forEach((turn, i) => {
    const id = `${chat.id}-${i}`;
    const node = { id, message: chatgptMessage(id, turn, turn.text), parent, children: [] };
    mapping[id] = node;
    mapping[parent]?.children.push(id);
    if (turn.editedTo === undefined) {
      parent = id;
      return;
    }
    // The edit is a sibling of the original, and the conversation goes on from the edit.
    const edit = `${id}-edit`;
    mapping[edit] = {
      id: edit,
      message: chatgptMessage(edit, turn, turn.editedTo),
      parent: node.parent,
      children: [],
    };
    mapping[node.parent]?.children.push(edit);
    parent = edit;
  });
  return {
    id: chat.id,
    conversation_id: chat.id,
    title: chat.title === undefined ? 'New chat' : chat.title,
    create_time: chat.created ?? null,
    update_time: chat.updated ?? null,
    current_node: parent,
    mapping,
    moderation_results: [],
    is_archived: false,
  };
}

/** conversations.json (or one of its numbered parts). */
export const chatgptExport = (chats: readonly ChatGPTChat[]): string =>
  JSON.stringify(chats.map(chatgptConversation));

// ---- Claude ------------------------------------------------------------------------------------------

export interface ClaudeTurn {
  sender: 'human' | 'assistant';
  text?: string;
  /** Claude's content blocks; one text block is made from text when left out. */
  content?: object[];
  attachments?: Array<{ file_name: string; extracted_content: string }>;
  /** ISO time. */
  time?: string;
}

export interface ClaudeChat {
  uuid: string;
  name?: string;
  created?: string;
  updated?: string;
  turns: ClaudeTurn[];
}

export function claudeConversation(chat: ClaudeChat) {
  return {
    uuid: chat.uuid,
    name: chat.name ?? '',
    summary: '',
    created_at: chat.created ?? '2025-01-01T12:00:00.000000Z',
    updated_at: chat.updated ?? chat.created ?? '2025-01-01T12:00:00.000000Z',
    account: { uuid: 'account-uuid' },
    chat_messages: chat.turns.map((turn, i) => ({
      uuid: `${chat.uuid}-${i}`,
      text: turn.text ?? '',
      content: turn.content ?? [
        {
          start_timestamp: turn.time ?? null,
          stop_timestamp: turn.time ?? null,
          type: 'text',
          text: turn.text ?? '',
          citations: [],
        },
      ],
      sender: turn.sender,
      created_at: turn.time ?? chat.created ?? '2025-01-01T12:00:00.000000Z',
      updated_at: turn.time ?? chat.created ?? '2025-01-01T12:00:00.000000Z',
      attachments: (turn.attachments ?? []).map((file) => ({
        file_name: file.file_name,
        file_size: file.extracted_content.length,
        file_type: 'txt',
        extracted_content: file.extracted_content,
      })),
      files: [],
    })),
  };
}

/** Claude's conversations.json. */
export const claudeExport = (chats: readonly ClaudeChat[]): string =>
  JSON.stringify(chats.map(claudeConversation));

// ---- Gemini (Google Takeout, My Activity as JSON) ----------------------------------------------------------

export interface GeminiPrompt {
  prompt: string;
  /** The answer as Takeout's safe HTML. */
  answerHtml: string;
  /** ISO time. */
  time: string;
  /** The title's prefix in the account's language. */
  prefix?: string;
}

export const geminiActivity = (prompts: readonly GeminiPrompt[]): string =>
  JSON.stringify(
    prompts.map((item) => ({
      header: 'Gemini Apps',
      title: `${item.prefix ?? 'Prompted '}${item.prompt}`,
      time: item.time,
      products: ['Gemini Apps'],
      activityControls: ['Gemini Apps Activity'],
      safeHtmlItem: [{ html: item.answerHtml }],
    })),
  );

// ---- Telegram Desktop (Export Telegram data, machine-readable JSON) ----------------------------------------

export type TelegramText = string | Array<string | { type: string; text: string }>;

export interface TelegramMessage {
  id: number;
  /** Telegram's local time, as it writes it: 2025-03-14T10:00:00. */
  date: string;
  /** The sender's name; null for a deleted account. */
  from: string | null;
  /** 'user' + the sender's id. */
  fromId: string;
  text: TelegramText;
  type?: 'message' | 'service';
}

export interface TelegramChat {
  id: number;
  /** Left out for Saved Messages, as Telegram does. */
  name?: string | null;
  type: string;
  messages: TelegramMessage[];
}

/** One Chat: also what "Export chat history" writes for a single chat. */
export function telegramChat(chat: TelegramChat) {
  return {
    ...(chat.name === undefined ? {} : { name: chat.name }),
    type: chat.type,
    id: chat.id,
    messages: chat.messages.map((message) => {
      const pieces = typeof message.text === 'string' ? [message.text] : message.text;
      return {
        id: message.id,
        type: message.type ?? 'message',
        date: message.date,
        date_unixtime: String(Math.floor(Date.parse(`${message.date}Z`) / 1000)),
        from: message.from,
        from_id: message.fromId,
        text: message.text,
        text_entities: pieces.map((piece) =>
          typeof piece === 'string' ? { type: 'plain', text: piece } : piece,
        ),
      };
    }),
  };
}

/** A full export's result.json. Without userId, an export made with Account information unticked. */
export const telegramExport = ({
  userId,
  chats,
  leftChats = [],
}: {
  userId?: number;
  chats: readonly TelegramChat[];
  leftChats?: readonly TelegramChat[];
}): string =>
  JSON.stringify({
    about: 'Here is the data you requested.',
    ...(userId === undefined
      ? {}
      : {
          personal_information: {
            user_id: userId,
            first_name: 'Test',
            last_name: '',
            phone_number: '',
            bio: '',
          },
        }),
    profile_pictures: [],
    stories: [],
    contacts: { about: '', list: [] },
    frequent_contacts: { about: '', list: [] },
    sessions: { about: '', list: [] },
    web_sessions: { about: '', list: [] },
    other_data: {},
    chats: { about: '', list: chats.map(telegramChat) },
    left_chats: { about: '', list: leftChats.map(telegramChat) },
  });
