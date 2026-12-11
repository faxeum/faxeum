import { MONTHS } from '../../engine/export/formats';
import { DELETE_HELP } from '../../engine/export/keys';
import { MOVE_FUNDS } from '../../engine/keys/detect';
import {
  SAVED,
  type TelegramChat,
  type TelegramFinding,
  type TelegramScan,
} from '../../engine/telegram/scan';
import { count, plural } from '../export/parts';
import { Arrow, CONFIDENCE_CHIP, hostOf } from '../keys/parts';

// Telegram's own names for its kinds of chat.
const KINDS: Record<string, string> = {
  saved_messages: 'Saved Messages',
  personal_chat: 'Personal chat',
  bot_chat: 'Bot',
  private_group: 'Private group',
  private_supergroup: 'Private group',
  public_supergroup: 'Public group',
  private_channel: 'Private channel',
  public_channel: 'Public channel',
  replies: 'Replies',
  verification_codes: 'Codes',
};

// In this computer's time zone: the one the Telegram app on it shows, so the date is the one to jump to.
// Written out by hand, as the rest of the site does: browsers' own month names differ ("Sept", "Sep").
const two = (n: number) => String(n).padStart(2, '0');
export const day = (ms: number) => {
  const date = new Date(ms);
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
};
/** "6 Sep 2025 at 10:00"; the year left out when it is `year`. */
const when = (ms: number, year?: number) => {
  const date = new Date(ms);
  const shown = date.getFullYear() === year ? day(ms).replace(/ \d+$/, '') : day(ms);
  return `${shown} at ${two(date.getHours())}:${two(date.getMinutes())}`;
};

// The last two words of a short line stay together, so none ends on one word alone.
const glue = (text: string) => text.replace(/ (?=\S+$)/, '\u00a0');

/** The big numbers: chats, the person's messages, keys found, and the dates they span. */
export function Summary({ scan, owner }: { scan: TelegramScan; owner: boolean }) {
  const first = scan.first === null ? null : day(scan.first);
  const last = scan.last === null ? null : day(scan.last);
  return (
    <div className="sum">
      <div className="sum-cell">
        <span className="label">Chats</span>
        <b className="sum-n" data-testid="sum-chats">
          {count(scan.chats)}
        </b>
        {/* Progress counts every message; only those with text can hold a key. */}
        <span className="sum-sub">
          {glue(plural(scan.messages, 'message with text', 'messages with text'))}
        </span>
      </div>
      <div className="sum-cell">
        <span className="label">Your messages</span>
        <b className="sum-n" data-testid="sum-yours">
          {owner ? count(scan.yours) : '—'}
        </b>
        <span className="sum-sub">
          {glue(
            !owner
              ? 'Your account isn’t in the file'
              : scan.savedChat
                ? 'Saved Messages count as yours'
                : 'Messages you wrote',
          )}
        </span>
      </div>
      <div className="sum-cell sum-keys">
        <span className="label">Keys found</span>
        <b className="sum-n" data-testid="sum-keys">
          {count(scan.keys)}
        </b>
        <span className="sum-sub">
          {glue(
            scan.saved
              ? `${count(scan.saved)} in Saved Messages`
              : scan.flagged.length
                ? `In ${plural(scan.flagged.length, 'chat', 'chats')}`
                : 'Nothing to revoke',
          )}
        </span>
      </div>
      <div className="sum-cell sum-range" data-testid="sum-range">
        <span className="label">Dates</span>
        {first && last ? (
          <span className="sum-dates">
            <b>{first}</b>
            {last !== first && (
              <>
                <span>to</span>
                <b>{last}</b>
              </>
            )}
          </span>
        ) : (
          <b className="sum-n">—</b>
        )}
      </div>
      <span className="scan scan-once" aria-hidden="true" />
    </div>
  );
}

/** "you", "Kim", "you and Kim", "you, Kim and 3 more" */
function writers(finding: TelegramFinding): string {
  const names = [
    ...(finding.who === 'other' ? [] : ['you']),
    ...finding.others.map((name) => name || 'a deleted account'),
  ];
  return names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : list(names);
}

const list = (items: readonly string[]) =>
  items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : (items[0] ?? '');

// The fix's own last step deletes "the chat"; in Telegram that would be Saved Messages itself.
const DELETES_CHAT = /^(?:then )?delete the chat\b/i;
// Kinds of chat where a message has a link of its own, and where only its writer or an admin can delete it.
const LINKED = /supergroup|channel/;
const SHARED = /group|channel/;

/**
 * The masked key kept on one line with the word after it, or with no word after it the word before, so neither
 * it nor one word ends up alone on the last line.
 */
function Near({ near, preview }: { near: NonNullable<TelegramFinding['near']>; preview: string }) {
  // the first word after it, and the second too when that one is the last
  const [, trail = '', rest = ''] = /^(\s?\S*(?:\s+\S+$)?)(.*)$/s.exec(near.after) ?? [];
  const word = /[\p{L}\p{N}]/u.test(trail);
  const [, head = '', lead = ''] = word ? ['', near.before] : (/^(.*?)(\S*\s?)$/s.exec(near.before) ?? []);
  return (
    <q>
      {head}
      <span className="near-key">
        {lead}
        <mark>{preview}</mark>
        {trail}
      </span>
      {glue(rest)}
    </q>
  );
}

function Finding({ finding, kind, owner }: { finding: TelegramFinding; kind: string; owner: boolean }) {
  const [latest, ...earlier] = finding.times;
  const year = latest === undefined ? undefined : new Date(latest).getFullYear();
  const also = earlier.slice(0, 2).map((time) => when(time, year));
  if (earlier.length > 2) also.push(plural(earlier.length - 2, 'more time', 'more times'));
  const saved = kind === SAVED;
  // A bot that wrote a key most likely made that wallet for the person: theirs to move, not someone else's.
  const theirs = owner && finding.who === 'other' && kind !== 'bot_chat';
  // A seed phrase or a wallet's private key: its fix moves the funds.
  const wallet = finding.fix.steps[0] === MOVE_FUNDS.steps[0];
  return (
    <li className="find" data-testid="finding" data-type={finding.type} data-who={finding.who}>
      <p className="find-meta">
        <span className={CONFIDENCE_CHIP[finding.confidence]}>{finding.confidence} confidence</span>
        <span className="find-label">{finding.label}</span>
      </p>
      <code className="finding-preview" data-testid="finding-preview">
        {finding.preview}
      </code>
      <p className="find-where" data-testid="finding-where">
        Written by {writers(finding)}
        {latest !== undefined && `, ${when(latest)}`}.{also.length > 0 && ` Also ${list(also)}.`}
        {finding.note && ` ${finding.note}`}
      </p>
      {finding.near && (
        <p className="find-near" data-testid="finding-near">
          <span className="label">Words around it</span>
          <Near near={finding.near} preview={finding.preview} />
        </p>
      )}
      <details className="find-fix">
        <summary>What to do</summary>
        {theirs && (
          <p className="find-theirs">
            {wallet
              ? 'Someone else wrote this. If it is theirs, tell them it is exposed. Never import a seed phrase someone posted or send coins to its wallet: a bot takes whatever arrives. If the key is yours too:'
              : 'Someone else wrote this. If it is theirs, tell them to revoke it. If the key is yours too:'}
          </p>
        )}
        <ol className="steps">
          {finding.fix.steps
            .filter((step) => !DELETES_CHAT.test(step))
            .map((step) => (
              <li key={step}>{step}</li>
            ))}
          <li>
            {theirs && SHARED.test(kind)
              ? 'Only the writer or an admin can delete it: ask them to, then delete this export too.'
              : `${
                  saved
                    ? 'Delete the message: right-click it, or press and hold it on a phone, and choose Delete.'
                    : 'Delete the message: right-click it, or press and hold it on a phone, choose Delete, and delete it for everyone when Telegram offers that.'
                } Then delete this export too, since it holds the same text.`}
          </li>
        </ol>
        {finding.fix.url && (
          <a
            className="btn btn-sm btn-ghost"
            href={finding.fix.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            {/* the host never goes to a line of its own */}
            Revoke it at{'\u00a0'}
            {hostOf(finding.fix.url)}
            <Arrow />
          </a>
        )}
      </details>
    </li>
  );
}

/** A chat that held a key: what it is, how to find each key in Telegram, and what each one was. */
export function ChatCard({ chat, owner }: { chat: TelegramChat; owner: boolean }) {
  const saved = chat.kind === SAVED;
  return (
    <li className="chat" data-testid="chat" data-kind={chat.kind}>
      <div className="chat-what">
        <p className="chat-meta">
          <span className={saved ? 'chip chip-c' : 'chip'}>{KINDS[chat.kind] ?? 'Chat'}</span>
          <span className="chat-date">{plural(chat.findings.length, 'key', 'keys')}</span>
        </p>
        <h4 className="h3 chat-title">{chat.name}</h4>
        {saved && (
          <p className="chat-why">
            Anyone who gets into your Telegram account can read Saved Messages, on every device.
          </p>
        )}
        <p className="chat-delete" data-testid="find-it">
          {!LINKED.test(chat.kind) && 'Telegram can’t link to one message here. '}
          To find it, open this chat and search for a word shown around the key, or pick its date in the
          calendar of the chat’s search. How Telegram{' '}
          <a href={DELETE_HELP.telegram} target="_blank" rel="noopener noreferrer">
            deletes messages
          </a>
          .
        </p>
      </div>
      <ul className="chat-finds">
        {chat.findings.map((finding) => (
          <Finding
            key={`${finding.type}:${finding.secret}`}
            finding={finding}
            kind={chat.kind}
            owner={owner}
          />
        ))}
      </ul>
      {saved && <span className="scan scan-once" aria-hidden="true" />}
    </li>
  );
}
