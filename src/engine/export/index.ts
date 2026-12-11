/**
 * Reading chat exports in the browser: ChatGPT and Claude data exports, Google Takeout (Gemini) and Telegram
 * Desktop's export, as ZIPs or bare JSON, several files at once, any size. Shared by the export, telegram,
 * wallets and year tools.
 *
 * How a tool uses it:
 *
 * 1. Write a Worker (heavy work never runs on the page) that reads the dropped files with readExports and
 *    does its own work per chat, inside serve(), which brings progress, cancel and the network meter:
 *
 *      serve<MyResult, ReadProgress>(async (files, { signal, progress }) => {
 *        for await (const chat of readExports(files, { apps, signal, onProgress: progress, onNote })) { ... }
 *        return result;
 *      });
 *
 *    apps picks what is read: left out, the AI apps (AI_APPS: ChatGPT, Claude, Gemini); ['telegram'] for the
 *    Telegram tool; [...AI_APPS, 'telegram'] for a tool that reads both, like wallets. A file from an app not
 *    asked for gets a note that names it.
 *
 * 2. On the page, start that Worker at load and drive it with connect(); see client.ts for the export tool:
 *
 *      const runner = connect<MyResult, ReadProgress>(
 *        new Worker(new URL('./my-worker.ts', import.meta.url), { type: 'module' }),
 *        (counts) => meter.absorb('worker', counts),
 *      );
 *      const job = runner.run(files, setProgress);   // job.cancel() stops it
 *      const outcome = await job.done;               // { status: 'done' | 'cancelled' | 'failed' }
 *
 * What readExports gives:
 * - Conversation: { app, id, title, created, updated, messages: { role, text, time, from?, branch? }[], url,
 *   kind? }, times in epoch milliseconds or null. Gemini has no chats, so its exchanges come grouped by day,
 *   in the person's own time zone (as My Activity lists them). ChatGPT messages off the path the chat shows
 *   now (an edit, a regenerated reply) carry branch: true.
 * - role: 'you' (the person), 'app' (an AI app's replies and tools) or 'other' (someone else in a Telegram
 *   chat, or anyone at all when the Telegram export doesn't say whose account it is; a note then says so).
 * - Telegram: one Conversation per chat, messages in order, each with from (the sender's name); kind is the
 *   chat's type (saved_messages, personal_chat, private_group…); url is '' (Telegram has no link to a chat).
 *   Saved Messages are always the person's. Progress counts Telegram in messages, not chats.
 * - Titles and texts are raw: run findSecrets (src/engine/keys/scan.ts) and redact before showing any of it.
 * - The same chat comes twice when someone drops two exports of one account: key by app + id.
 * - Problems arrive as ReadNotes in plain words (an incomplete ZIP, a .tgz, a file that isn't an export).
 *   A note's file is the dropped file's name, with "(file 2)" added when two dropped files share one;
 *   progress.file is the place in the drop of the file being read.
 *
 * Building blocks: listZip and openEntry read single entries of a ZIP without reading the whole file;
 * ArraySplitter cuts a huge JSON array into its elements byte by byte, and JsonWalker hands over the values of
 * a huge JSON object picked by their path (telegram.ts shows how), so no file is ever one string (V8 stops at
 * ~512 MB); chunks() reads a stream with cancel. Read a bare file with sliceStream(file), never file.stream():
 * WebKit's fails on big files when the reader is slower than the disk.
 * Test fixtures (a ZIP writer and each app's export, built from the documented shapes): e2e/fixtures/export.ts.
 */

export type { Conversation, ExportApp, ExportFormat, Message } from './formats';
export { APP_NAMES, detectFormat, GEMINI_ACTIVITY, htmlToText, UNTITLED } from './formats';
export type { Job, JobTools, Outcome, Runner } from './jobs';
export { connect, serve } from './jobs';
export type { ArrayState, Pick, Step, Walked } from './json';
export { ArraySplitter, chunks, JsonWalker, parseItem } from './json';
export type { ReadNote, ReadOptions, ReadProgress } from './read';
export { AI_APPS, readExports } from './read';
export {
  TELEGRAM_HTML,
  TELEGRAM_NO_CHATS,
  TELEGRAM_NO_OWNER,
  TelegramChats,
  telegramPick,
  telegramText,
} from './telegram';
export type { ZipEntry } from './zip';
export { ExportError, INCOMPLETE, listZip, openEntry, sliceStream } from './zip';
