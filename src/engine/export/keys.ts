import fixes from '../../data/fixes.json';
import type { Confidence, Fix } from '../keys/detect';
import { findSecrets, redact } from '../keys/scan';
import { APP_NAMES, type Conversation, type ExportApp, GEMINI_ACTIVITY, least, most } from './formats';
import type { ReadNote, ReadProgress } from './read';

// What the export tool does with each chat: every secret in it, masked, with who wrote it. The secrets
// themselves stay inside the Worker; the page gets masked previews and a number per distinct secret.

export type Who = 'you' | 'app' | 'both';

export interface ChatFinding {
  type: string;
  label: string;
  confidence: Confidence;
  preview: string;
  note: string | null;
  fix: Fix;
  /** The same number in every chat that holds this secret. */
  secret: number;
  who: Who;
  /** How many times it appears in the chat. */
  times: number;
  /** When the first message that holds it was written. */
  time: number | null;
  /** ChatGPT: only in versions of a message that the chat doesn't show now (an edit, a regenerated reply). */
  branch?: true;
}

/** A chat that held at least one secret. Its title is masked too. */
export interface FlaggedChat {
  app: ExportApp;
  id: string;
  title: string;
  created: number | null;
  url: string;
  findings: ChatFinding[];
}

export interface AppCount {
  chats: number;
  /** The person's own messages. */
  yours: number;
}

export interface ExportScan {
  files: string[];
  chats: number;
  yours: number;
  apps: Partial<Record<ExportApp, AppCount>>;
  /** The first and the last time in any chat. */
  first: number | null;
  last: number | null;
  /** Distinct secrets, however many chats hold each. */
  keys: number;
  /** Newest first. */
  flagged: FlaggedChat[];
  /**
   * Chats whose only finding is a list of words in the app's reply that fails the seed checksum: a poem's
   * words or a spelling list, most likely. Not counted as keys, still listed: the app may have copied a
   * seed of the person's with one word wrong. Newest first.
   */
  maybe: FlaggedChat[];
  notes: ReadNote[];
}

export interface ScanProgress extends ReadProgress {
  /** Distinct secrets found so far. */
  found: number;
}

/** Where each app says how to delete a chat. fixes.json has the full article links. */
export const DELETE_HELP: Record<ExportApp, string> = {
  chatgpt:
    fixes.apps.find((app) => app.id === 'chatgpt')?.fixes.delete_chats?.url ??
    'https://help.openai.com/en/articles/8809935',
  claude:
    fixes.apps.find((app) => app.id === 'claude')?.fixes.delete_chats?.url ??
    'https://support.claude.com/en/articles/8230524-delete-or-rename-a-conversation',
  gemini: GEMINI_ACTIVITY,
  telegram: 'https://telegram.org/faq#q-can-i-delete-my-messages',
};

const SEPARATOR = '\n\n';
/** The secret's text, the same however it was written: a seed's words, a key without spaces or 0x. */
export function normal(type: string, raw: string): string {
  if (type.startsWith('seed')) return (raw.match(/[A-Za-z]+/g) ?? []).join(' ').toLowerCase();
  if (type === 'evm-private-key') return raw.toLowerCase().replace(/^0x/, '');
  return raw.replace(/\s/g, '');
}

interface Entry extends FlaggedChat {
  updated: number | null;
  first: number | null;
  last: number | null;
  yours: number;
}

/** A list of words in the app's reply that fails the checksum: no seed of the person's, most likely. */
const wordList = (finding: { type: string; who: Who }) =>
  finding.type === 'seed-phrase-checksum-fails' && finding.who === 'app';

/** What a title says instead when it quotes part of a key: the page, the list and a screen reader all read it. */
export const QUOTED_TITLE = 'Untitled chat (its title quoted part of a key)';

/**
 * Whether a title quotes part of a secret its chat holds: 3 words of a seed in a row, or 12 characters of a
 * key that run past what its masked preview shows. A whole secret in the title is masked before this asks.
 */
function quotesPart(title: string, held: ReadonlyArray<{ type: string; raw: string; preview: string }>) {
  const words = ` ${(title.match(/[A-Za-z]+/g) ?? []).join(' ').toLowerCase()} `;
  const flat = title.replace(/\s/g, '').toLowerCase();
  return held.some(({ type, raw, preview }) => {
    if (type.startsWith('seed')) {
      const seed = normal(type, raw).split(' ');
      return seed.some(
        (_, i) => i + 3 <= seed.length && words.includes(` ${seed.slice(i, i + 3).join(' ')} `),
      );
    }
    const key = raw.replace(/\s/g, '').toLowerCase();
    const shown = preview.replace(/\s/g, '').toLowerCase();
    // the start the preview shows anyway (sk-proj-FA, a PEM header) is no leak
    let head = 0;
    while (head < key.length && key[head] === shown[head]) head++;
    for (let i = Math.max(0, head - 11); i + 12 <= key.length; i++)
      if (flat.includes(key.slice(i, i + 12))) return true;
    return false;
  });
}

/** Collects the chats of one run. The same chat dropped twice counts once; its newer copy wins. */
export function createTally() {
  const secrets = new Map<string, number>();
  // the ones that count as keys: not a word list in the app's reply
  const counted = new Set<number>();
  const chats = new Map<string, Entry>();

  async function add(conversation: Conversation): Promise<void> {
    const { messages } = conversation;
    const starts: number[] = [];
    let length = 0;
    for (const message of messages) {
      starts.push(length);
      length += message.text.length + SEPARATOR.length;
    }
    const text = messages.map((message) => message.text).join(SEPARATOR);
    const messageAt = (offset: number) => {
      let lo = 0;
      let hi = starts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if ((starts[mid] ?? 0) <= offset) lo = mid;
        else hi = mid - 1;
      }
      return messages[lo];
    };

    // Each secret's own text, to tell whether the title quotes part of it. It never leaves this function.
    const held: Array<{ type: string; raw: string; preview: string }> = [];
    const findings: ChatFinding[] = (await findSecrets(text)).map((finding) => {
      const [first] = finding.positions;
      const raw = text.slice(first?.start, first?.end);
      held.push({ type: finding.type, raw, preview: finding.preview });
      const key = `${finding.type}\u0000${normal(finding.type, raw)}`;
      const secret = secrets.get(key) ?? secrets.size + 1;
      secrets.set(key, secret);
      const where = finding.positions.map((position) => messageAt(position.start));
      const roles = new Set(where.map((message) => message?.role));
      const who: Who = roles.size > 1 ? 'both' : roles.has('you') ? 'you' : 'app';
      if (!wordList({ type: finding.type, who })) counted.add(secret);
      return {
        type: finding.type,
        label: finding.label,
        confidence: finding.confidence,
        preview: finding.preview,
        note: finding.note,
        fix: finding.fix,
        secret,
        who,
        times: finding.positions.length,
        time: messageAt(first?.start ?? 0)?.time ?? null,
        ...(where.every((message) => message?.branch) ? { branch: true as const } : {}),
      };
    });
    const title = redact(conversation.title, await findSecrets(conversation.title));

    const times = messages.flatMap((message) => message.time ?? []);
    const entry: Entry = {
      app: conversation.app,
      id: conversation.id,
      // A title can quote the first message, secret and all: a whole one is masked, part of one hides it.
      title: quotesPart(title, held) ? QUOTED_TITLE : title,
      created: conversation.created,
      updated: conversation.updated,
      url: conversation.url,
      findings,
      first: conversation.created ?? least(times),
      last: conversation.updated ?? most(times) ?? conversation.created,
      yours: messages.filter((message) => message.role === 'you').length,
    };
    const key = `${conversation.app}:${conversation.id}`;
    const known = chats.get(key);
    if (!known) {
      chats.set(key, entry);
      return;
    }
    // Two copies of one chat: the newer one's counts, and every secret either of them held.
    const [newer, older] = (entry.updated ?? 0) >= (known.updated ?? 0) ? [entry, known] : [known, entry];
    const has = new Set(newer.findings.map((finding) => finding.secret));
    newer.findings.push(...older.findings.filter((finding) => !has.has(finding.secret)));
    chats.set(key, newer);
  }

  function result(notes: ReadNote[], files: string[]): ExportScan {
    const all = [...chats.values()];
    const apps: Partial<Record<ExportApp, AppCount>> = {};
    for (const chat of all) {
      const count = apps[chat.app] ?? { chats: 0, yours: 0 };
      count.chats++;
      count.yours += chat.yours;
      apps[chat.app] = count;
    }
    const listed = all
      .filter((chat) => chat.findings.length)
      .sort((a, b) => (b.created ?? b.last ?? 0) - (a.created ?? a.last ?? 0))
      .map(({ app, id, title, created, url, findings }) => ({ app, id, title, created, url, findings }));
    const maybe = listed.filter((chat) => chat.findings.every(wordList));
    const flagged = listed.filter((chat) => !chat.findings.every(wordList));
    return {
      files,
      chats: all.length,
      yours: all.reduce((sum, chat) => sum + chat.yours, 0),
      apps,
      first: least(all.flatMap((chat) => chat.first ?? [])),
      last: most(all.flatMap((chat) => chat.last ?? [])),
      keys: new Set(flagged.flatMap((chat) => chat.findings.map((finding) => finding.secret))).size,
      flagged,
      maybe,
      notes,
    };
  }

  return {
    add,
    result,
    /** Distinct secrets so far, word lists in the app's replies left out. */
    get found() {
      return counted.size;
    },
  };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "14 Mar 2025", in UTC, the same on every machine. */
export function utcDay(ms: number): string {
  const date = new Date(ms);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/** "05:00", in this computer's time zone: My Activity lists Gemini prompts by the person's own day and time. */
export function localTime(ms: number): string {
  const date = new Date(ms);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** Where a secret sits in its chat, in the words of the card and the cleanup list: "In your message." */
export function whereIs(finding: ChatFinding, app: ExportApp): string {
  const name = APP_NAMES[app];
  const what =
    finding.who === 'you'
      ? 'your message'
      : finding.who === 'app'
        ? `${name}'s reply`
        : `your message and ${name}'s reply`;
  const times = finding.times > 1 ? `, ${finding.times} times` : '';
  // Gemini has no chat to open, only a day of prompts: the time finds the one that held it.
  const at =
    app === 'gemini' && finding.time !== null
      ? `, ${finding.times > 1 ? 'first ' : ''}at ${localTime(finding.time)} your time`
      : '';
  if (!finding.branch) return `In ${what}${times}${at}.`;
  // "Open this chat" shows one version of each message; this secret is in another one.
  const under = finding.who === 'app' ? 'that reply' : finding.who === 'you' ? 'that message' : 'them';
  return `In ${finding.who === 'both' ? 'other versions' : 'another version'} of ${what}${times}. ${name} keeps every version: in the chat, use the ‹ › arrows under ${under} to see it.`;
}

/** A note's words with its file named once: "chat.json ends early…", "photo.zip: This isn't a ZIP…". */
const noteLine = (note: ReadNote) =>
  note.text.startsWith(note.file) ? note.text : `${note.file}: ${note.text}`;

/**
 * The cleanup list: every chat to clean up, newest first, with masked previews only. sample: the made-up
 * chats of "Try a sample", whose links lead nowhere.
 */
export function cleanupList(scan: ExportScan, made: number, sample = false): string {
  const others = scan.chats - scan.flagged.length;
  // files that hold no chats (a user.json, a photo) were read: nothing in them was missed
  const unread = scan.notes.filter((note) => !note.skipped);
  const gemini = [...scan.flagged, ...scan.maybe].some((chat) => chat.app === 'gemini');
  const link = (chat: FlaggedChat) => (sample ? '(made-up chat)' : chat.url);
  const lines = [
    '# Cleanup list',
    '',
    `Made by Faxeum on ${utcDay(made)}. Dates are in UTC${gemini ? ', Gemini’s in your own time zone' : ''}. Every key is masked: nothing in this file can be used.`,
  ];
  if (unread.length) lines.push('', 'Not read:', '', ...unread.map((note) => `- ${noteLine(note)}`));
  lines.push(
    '',
    scan.flagged.length
      ? `${scan.flagged.length === 1 ? '1 chat' : `${scan.flagged.length} chats`} held a key. For each one, revoke the key or move the funds first, then delete the chat: a copy may survive somewhere.`
      : 'No chat held a key.',
  );
  for (const chat of scan.flagged) {
    // a title on two lines would end its heading early
    lines.push('', `## ${chat.title.replace(/\s+/g, ' ')}`, '');
    // a Gemini day is named in the person's own time zone, in its title
    const day = chat.created === null || chat.app === 'gemini' ? '' : `, ${utcDay(chat.created)}`;
    lines.push(`${APP_NAMES[chat.app]}${day}. Open it: ${link(chat)}`, '');
    for (const finding of chat.findings) {
      const revoke = finding.fix.url ? ` Revoke it: ${finding.fix.url}` : '';
      lines.push(`- ${finding.label} \`${finding.preview}\`. ${whereIs(finding, chat.app)}${revoke}`);
    }
    lines.push('', `Delete ${chat.app === 'gemini' ? 'that prompt' : 'it'}: ${DELETE_HELP[chat.app]}`);
  }
  if (scan.flagged.length) {
    lines.push('', '## What to do for each kind');
    const kinds = new Map(
      scan.flagged.flatMap((chat) => chat.findings.map((finding) => [finding.label, finding])),
    );
    for (const [label, finding] of kinds) {
      lines.push('', `### ${label}`, '');
      for (const [i, step] of finding.fix.steps.entries()) lines.push(`${i + 1}. ${step}`);
    }
  }
  if (scan.maybe.length) {
    lines.push('', '## Maybe not a key', '');
    for (const chat of scan.maybe)
      lines.push(
        `- ${chat.title.replace(/\s+/g, ' ')}: a list of words in ${APP_NAMES[chat.app]}'s reply looks like a seed, but its checksum fails. Open it: ${link(chat)}`,
      );
  }
  const read = unread.length ? ', in what could be read' : '';
  lines.push(
    '',
    others > 0 ? `No keys in ${others === 1 ? '1 other chat' : `${others} other chats`}${read}.` : '',
  );
  return `${lines.join('\n').trimEnd()}\n`;
}
