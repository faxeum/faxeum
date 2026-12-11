import {
  APP_NAMES,
  type Conversation,
  chatgptConversation,
  claudeConversation,
  detectFormat,
  type ExportApp,
  type ExportFormat,
  type GeminiExchange,
  geminiDays,
  geminiExchange,
} from './formats';
import { ArraySplitter, chunks, JsonWalker, parseItem } from './json';
import {
  TELEGRAM_DAMAGED,
  TELEGRAM_DROP,
  TELEGRAM_ENDS_EARLY,
  TELEGRAM_HTML,
  TELEGRAM_NO_CHATS,
  TELEGRAM_NO_OWNER,
  TelegramChats,
  telegramPick,
} from './telegram';
import { ExportError, listZip, openEntry, sliceStream } from './zip';

export interface ReadProgress {
  /** counting: finding the chats and how many there are. reading: handing them over, one by one. */
  phase: 'counting' | 'reading';
  /** What is being read: the dropped file, and the file inside it for a ZIP. */
  source: string;
  /** The dropped file being read: its place in the drop. Two dropped files can share a name. */
  file: number;
  /**
   * Chats handed over so far, and in all (for Gemini, prompts; for Telegram, messages). total stays 0 until
   * counting is over.
   */
  done: number;
  total: number;
  /** The apps found so far. */
  formats: ExportFormat[];
  /** Bytes read in this phase, of all it will read. */
  bytes: number;
  totalBytes: number;
}

export interface ReadNote {
  /** The dropped file it is about: its name, and "(file 2)" when another dropped file has the same one. */
  file: string;
  /** Plain words for the person. Never quotes the file's contents. */
  text: string;
  /** Nothing could be read from that file. */
  fatal: boolean;
  /** Nothing is wrong with the file: it just holds no chats of the apps read here (a user.json, a photo). */
  skipped?: true;
}

export interface ReadOptions {
  signal?: AbortSignal;
  onProgress?: (progress: ReadProgress) => void;
  onNote?: (note: ReadNote) => void;
  /** The apps to read; a file from any other is refused with a note. Leave it out for the AI apps. */
  apps?: readonly ExportApp[];
}

/** What readExports reads unless told otherwise: ChatGPT, Claude and Gemini. */
export const AI_APPS: readonly ExportApp[] = ['chatgpt', 'claude', 'gemini'];

interface Source {
  file: File;
  label: string;
  size: number;
  open: () => Promise<ReadableStream<Uint8Array>>;
  /** The app that made it, accepted or not. */
  format?: ExportFormat;
  items: number;
  /** Telegram: the account it was exported from (null when it doesn't say), and its chats. */
  me?: string | null;
  chats?: number;
  /** Telegram: chats that are not Saved Messages, whose messages need the account to be told apart. */
  others?: number;
}

// Elements looked at before a JSON file counts as not a chat export.
const PEEK = 64;
const EVERY_MS = 100;
const REST_MS = 50;
const TAKEOUT_NO_GEMINI =
  'This Takeout holds no Gemini activity as JSON. In Takeout, choose My Activity, set its format to JSON, and include Gemini Apps.';
const EMPTY = 'This file is empty.';
const UNREADABLE = 'This file could not be read. Check it has finished downloading, then drop it again.';
// What macOS adds to a ZIP it makes: a __MACOSX folder and ._ files, never an export.
const MAC_EXTRAS = /(?:^|\/)(?:__MACOSX\/|\._)/;

const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
/** "ChatGPT, Claude or Gemini" */
const either = (apps: readonly ExportApp[]) => {
  const names = apps.map((app) => APP_NAMES[app]);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : (names[0] ?? '');
};
/** What to drop instead, when only Telegram is read: its export is a folder, never a ZIP or a Takeout. */
const telegramNext = (apps: readonly ExportApp[]) => (apps.join() === 'telegram' ? ` ${TELEGRAM_DROP}` : '');

async function sniff(file: File): Promise<'zip' | 'gzip' | 'json' | 'html' | 'empty' | null> {
  let head: Uint8Array;
  try {
    head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  } catch {
    // a file still downloading, moved since it was dropped, or a folder from an older browser
    throw new ExportError('unreadable', UNREADABLE);
  }
  if (!head.length) return 'empty';
  if (head[0] === 0x50 && head[1] === 0x4b) return 'zip';
  if (head[0] === 0x1f && head[1] === 0x8b) return 'gzip';
  // the first byte after a byte-order mark and whitespace
  const bom = head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf ? 3 : 0;
  const first = head.subarray(bom).find((b) => b !== 0x20 && b !== 0x0a && b !== 0x0d && b !== 0x09);
  if (first === 0x5b || first === 0x7b) return 'json';
  return first === 0x3c ? 'html' : null;
}

/** The JSON files to look at in one dropped file, named label. Problems with it become notes. */
async function sourcesOf(
  file: File,
  label: string,
  apps: readonly ExportApp[],
  note: (text: string, fatal: boolean, skipped?: boolean) => void,
): Promise<{ sources: Source[]; takeout: boolean }> {
  const kind = await sniff(file);
  if (kind === 'json') {
    const open = async () => sliceStream(file);
    return { sources: [{ file, label, size: file.size, open, items: 0 }], takeout: false };
  }
  const next = telegramNext(apps);
  if (kind === 'empty') note(EMPTY + next, true);
  else if (kind === 'gzip')
    note(
      `This is a .tgz file.${next || ' In Takeout, choose .zip as the file type, then drop the .zip.'}`,
      true,
    );
  // Telegram's HTML export names its pages messages.html, messages2.html…; ChatGPT's export holds a chat.html.
  else if (
    kind === 'html' &&
    apps.includes('telegram') &&
    /^(?:messages\d*|export_results)\.html$/i.test(file.name)
  )
    note(TELEGRAM_HTML, true);
  else if (kind !== 'zip')
    note(
      next
        ? `This isn’t a ZIP or a JSON file.${next}`
        : "This isn't a ZIP or a JSON file. Drop the export's ZIP, or the JSON inside it.",
      true,
      true,
    );
  if (kind !== 'zip') return { sources: [], takeout: false };

  const entries = await listZip(file);
  const json = entries.filter((entry) => /\.json$/i.test(entry.name) && !MAC_EXTRAS.test(entry.name));
  // Someone zipped the folder their export downloaded to: the export is a ZIP inside this one.
  const zips = json.length
    ? []
    : entries.filter((entry) => /\.zip$/i.test(entry.name) && !MAC_EXTRAS.test(entry.name));
  if (zips.length)
    note(
      zips.length === 1
        ? `This ZIP holds another ZIP (${zips[0]?.name}). Unzip it, then drop the ZIP inside.`
        : `This ZIP holds ${zips.length} other ZIPs (${zips[0]?.name} and more). Unzip it, then drop the ZIPs inside.`,
      true,
    );
  // Telegram's HTML export, zipped: its first page has this name.
  if (
    !json.length &&
    apps.includes('telegram') &&
    entries.some((entry) => /(?:^|\/)export_results\.html$/.test(entry.name))
  )
    note(TELEGRAM_HTML, true);
  const readable = json.filter((entry) => !entry.encrypted && (entry.method === 0 || entry.method === 8));
  const locked = json.filter((entry) => entry.encrypted).length;
  const packed = json.length - readable.length - locked;
  // Windows packs a big file this way when it zips an export again; no browser unpacks it.
  const deflate64 = json.some((entry) => !entry.encrypted && entry.method === 9) ? ' (Deflate64)' : '';
  // When nothing in it can be read, that is the whole story, and it comes with what to do.
  if (locked)
    note(
      locked === json.length
        ? 'This ZIP is password-protected. Unzip it with its password, then drop the JSON inside.'
        : `${plural(locked, 'JSON file in it is', 'JSON files in it are')} encrypted, so ${locked === 1 ? 'it was' : 'they were'} skipped.`,
      false,
    );
  if (packed)
    note(
      packed === json.length
        ? `This ZIP was packed in a way browsers can't unpack${deflate64}. Unzip it, then drop the JSON inside.`
        : `${plural(packed, 'JSON file in it uses', 'JSON files in it use')} a compression browsers can't unpack${deflate64}. Unzip it, then drop the JSON inside.`,
      false,
    );
  return {
    sources: readable.map((entry) => ({
      file,
      label: `${label} › ${entry.name}`,
      size: entry.size,
      open: () => openEntry(file, entry),
      items: 0,
    })),
    // Takeout's folder names are translated; its top folder is the one that isn't.
    takeout: entries.some((entry) => entry.name.startsWith('Takeout/')),
  };
}

/**
 * Every chat in the dropped files, normalised. ZIPs (ChatGPT, Claude, Google Takeout, a zipped Telegram
 * export) and bare JSON files, several at once; what each holds is decided by its shape, and only the apps
 * asked for are read. Two passes: the first finds the chats and counts them, so progress can say "n of N";
 * the second reads them. Neither ever holds a whole file in memory.
 * The same chat can come twice when two exports are dropped: key by app + id.
 */
export async function* readExports(
  files: readonly File[],
  { signal, onProgress, onNote, apps = AI_APPS }: ReadOptions = {},
): AsyncGenerator<Conversation> {
  const progress: ReadProgress = {
    phase: 'counting',
    source: '',
    file: 0,
    done: 0,
    total: 0,
    formats: [],
    bytes: 0,
    totalBytes: 0,
  };
  let reported = 0;
  const report = (force = false) => {
    const now = Date.now();
    if (!onProgress || (!force && now - reported < EVERY_MS)) return;
    reported = now;
    onProgress({ ...progress, formats: [...progress.formats] });
  };
  // A Worker hears "cancel" only between tasks, and a file held in memory can be read for seconds on promises
  // alone: so step out to the event loop now and then.
  let rested = Date.now();
  const rest = async () => {
    signal?.throwIfAborted();
    if (Date.now() - rested < REST_MS) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
    rested = Date.now();
    signal?.throwIfAborted();
  };
  // ChatGPT and Claude both name their file conversations.json: two dropped files with one name are numbered.
  const names = new Map<string, number>();
  for (const file of files) names.set(file.name, (names.get(file.name) ?? 0) + 1);
  const labelOf = (file: File) =>
    (names.get(file.name) ?? 0) > 1 ? `${file.name} (file ${files.indexOf(file) + 1})` : file.name;
  const failed = new Set<File>();
  const said = new Set<string>();
  const note = (file: File, text: string, fatal: boolean, skipped = false) => {
    if (fatal) failed.add(file);
    const label = labelOf(file);
    if (said.has(`${label}\u0000${text}`)) return;
    said.add(`${label}\u0000${text}`);
    onNote?.(skipped ? { file: label, text, fatal, skipped } : { file: label, text, fatal });
  };
  // A damaged file, or part of one, costs only that part. Cancelling stops everything.
  const attempt = async (file: File, fatal: boolean, task: () => Promise<void>) => {
    try {
      await task();
    } catch (error) {
      if (signal?.aborted) throw error;
      note(
        file,
        error instanceof ExportError ? error.message : 'Part of this file is damaged and was skipped.',
        fatal,
      );
    }
  };

  const sources: Source[] = [];
  const takeouts = new Set<File>();
  for (const [i, file] of files.entries()) {
    signal?.throwIfAborted();
    progress.source = labelOf(file);
    progress.file = i;
    report(true);
    await attempt(file, true, async () => {
      const found = await sourcesOf(file, labelOf(file), apps, (text, fatal, skipped) =>
        note(file, text, fatal, skipped),
      );
      if (found.takeout) takeouts.add(file);
      sources.push(...found.sources);
    });
  }

  // Telegram's export is one object, not an array: walked to the end, counting its messages. When Telegram
  // isn't read here, only far enough to name it.
  const countTelegram = async (source: Source) => {
    const walker = new JsonWalker(telegramPick(true));
    const count = new TelegramChats();
    for await (const chunk of chunks(await source.open(), signal)) {
      progress.bytes += chunk.length;
      count.push(walker.push(chunk));
      if (walker.state === 'end' || walker.state === 'broken') break;
      if (count.found && !apps.includes('telegram')) break;
      report();
      await rest();
    }
    count.finish();
    if (!count.found) return;
    source.format = 'telegram';
    source.items = count.seen;
    source.me = count.me;
    source.chats = count.chats;
    source.others = count.others;
  };

  // Pass 1: which app made each JSON file, and how many chats it holds. Only the first elements are parsed.
  progress.totalBytes = sources.reduce((sum, source) => sum + source.size, 0);
  for (const source of sources) {
    progress.source = source.label;
    progress.file = files.indexOf(source.file);
    const before = progress.bytes;
    await attempt(source.file, false, async () => {
      const splitter = new ArraySplitter();
      let peeked = 0;
      for await (const chunk of chunks(await source.open(), signal)) {
        progress.bytes += chunk.length;
        for (const item of splitter.push(chunk)) {
          source.format = detectFormat(parseItem(item)) ?? undefined;
          if (source.format) {
            splitter.keep = false;
            break;
          }
          peeked++;
        }
        if (splitter.state !== 'start' && splitter.state !== 'items') break;
        // a file from an app not asked for is named, not read
        if (source.format ? !apps.includes(source.format) : peeked >= PEEK) break;
        report();
        await rest();
      }
      source.items = splitter.count;
      // an object: Telegram's, read or only named
      if (splitter.state === 'other') {
        progress.bytes = before;
        await countTelegram(source);
      }
    });
    // a file left early still moves the bar its whole length
    progress.bytes = before + source.size;
    if (wanted(source)) {
      progress.total += source.items;
      if (!progress.formats.includes(source.format)) progress.formats.push(source.format);
    }
    report();
  }
  function wanted(source: Source): source is Source & { format: ExportFormat } {
    if (!source.format || !apps.includes(source.format)) return false;
    return source.format !== 'telegram' || Boolean(source.chats);
  }
  for (const file of files) {
    const mine = sources.filter((source) => source.file === file);
    if (failed.has(file) || mine.some(wanted)) continue;
    const other = mine.find((source) => source.format)?.format;
    const takeout = takeouts.has(file) && apps.includes('gemini');
    note(
      file,
      other === 'telegram' && apps.includes('telegram')
        ? TELEGRAM_NO_CHATS
        : other
          ? `This is a ${APP_NAMES[other]} export. Only ${either(apps)} exports are read here.`
          : takeout
            ? TAKEOUT_NO_GEMINI
            : `No ${either(apps)} chats in this file.${telegramNext(apps)}`,
      true,
      !other && !takeout,
    );
  }
  const chats = sources.filter(wanted);
  // A single chat's export doesn't say whose account it is; a full export from the same account does.
  const known = chats.find((source) => source.me)?.me ?? null;
  for (const source of chats)
    if (source.others && !source.me && !known) note(source.file, TELEGRAM_NO_OWNER, false);

  // A ZIP entry that unpacks to fewer bytes than its ZIP says is damaged, not cut off: a few bad bytes can
  // inflate without an error into a short stream of garbage, and every chat after them is lost.
  const cut = (source: Source) => `${source.label} ends early. The chats before the end were read.`;
  const broken = (source: Source) => `${source.label} is damaged. The chats before the damage were read.`;

  async function* readTelegram(source: Source): AsyncGenerator<Conversation> {
    const walker = new JsonWalker(telegramPick(false));
    const reader = new TelegramChats(source.me ?? known);
    const start = progress.done;
    let damaged = false;
    let read = 0;
    try {
      for await (const chunk of chunks(await source.open(), signal)) {
        progress.bytes += chunk.length;
        read += chunk.length;
        const done = reader.push(walker.push(chunk));
        progress.done = start + reader.seen;
        report();
        await rest();
        // Handed over chunk by chunk: the stream waits while the caller works on these.
        for (const conversation of done) {
          yield conversation;
          await rest();
        }
        if (walker.state === 'end' || walker.state === 'broken') break;
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      damaged = true;
    }
    yield* reader.finish();
    // Said under the dropped file's name. A Telegram export holds one result.json, so where it sits in a ZIP
    // adds nothing.
    if (reader.unreadable)
      note(source.file, `${plural(reader.unreadable, 'message', 'messages')} could not be read.`, false);
    // At the end of its top value the read stops, so the bytes after it are never counted: only a file that
    // stops short is measured.
    if (damaged || walker.state === 'broken' || (walker.state !== 'end' && read !== source.size))
      note(source.file, TELEGRAM_DAMAGED, false);
    else if (walker.state !== 'end') note(source.file, TELEGRAM_ENDS_EARLY, false);
  }

  // Pass 2: every chat, one element at a time.
  progress.phase = 'reading';
  progress.bytes = 0;
  progress.totalBytes = chats.reduce((sum, source) => sum + source.size, 0);
  // Gemini's exchanges from every Takeout in the drop, grouped into days once all are read: two Google
  // accounts can each hold prompts on the same day. Times are to the millisecond, so a key is shared only by
  // one exchange in two Takeouts of the same account, and it counts once.
  const exchanges = new Map<string, GeminiExchange>();
  for (const source of chats) {
    progress.source = source.label;
    progress.file = files.indexOf(source.file);
    report(true);
    if (source.format === 'telegram') {
      yield* readTelegram(source);
      continue;
    }
    const splitter = new ArraySplitter();
    const found: Conversation[] = [];
    let unreadable = 0;
    let damaged = false;
    let read = 0;
    try {
      for await (const chunk of chunks(await source.open(), signal)) {
        progress.bytes += chunk.length;
        read += chunk.length;
        for (const item of splitter.push(chunk)) {
          const raw = parseItem(item);
          if (source.format === 'gemini') {
            const exchange = geminiExchange(raw);
            if (exchange)
              exchanges.set(`${exchange.time}\u0000${exchange.messages[0]?.text ?? ''}`, exchange);
            else unreadable++;
            continue;
          }
          const conversation =
            source.format === 'chatgpt' ? chatgptConversation(raw) : claudeConversation(raw);
          if (conversation) found.push(conversation);
          else unreadable++;
        }
        report();
        await rest();
        // Handed over chunk by chunk: the stream waits while the caller works on these.
        for (const conversation of found.splice(0)) {
          progress.done++;
          yield conversation;
          await rest();
          report();
        }
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      damaged = true;
    }
    progress.done += unreadable;
    if (unreadable)
      note(
        source.file,
        `${plural(unreadable, 'chat', 'chats')} in ${source.label} could not be read.`,
        false,
      );
    if (damaged || splitter.state === 'broken' || read !== source.size)
      note(source.file, broken(source), false);
    else if (splitter.state === 'items') note(source.file, cut(source), false);
  }
  // The days are scanned last: the row lit while they are is a Takeout's, not the last file read.
  const takeout = chats.filter((source) => source.format === 'gemini').at(-1);
  if (takeout) {
    progress.source = takeout.label;
    progress.file = files.indexOf(takeout.file);
    report(true);
  }
  for (const day of geminiDays([...exchanges.values()])) {
    yield day;
    await rest();
    progress.done += day.messages.filter((message) => message.role === 'you').length || 1;
    report();
  }
  progress.done = progress.total;
  report(true);
}
