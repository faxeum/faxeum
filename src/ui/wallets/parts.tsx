import { Fragment } from 'react';
import { APP_NAMES, least, most } from '../../engine/export/formats';
import { DELETE_HELP, utcDay } from '../../engine/export/keys';
import { CHAIN_NAMES, shortAddress } from '../../engine/wallets/address';
import {
  addressKey,
  type Lookup,
  type Match,
  type Mention,
  type NamedChat,
  type Near,
  type Source,
  type Spotted,
  type WalletScan,
} from '../../engine/wallets/scan';
import { count, plural } from '../export/parts';
import { Arrow, useSteps } from '../keys/parts';
import { OPEN_TOOLS } from '../release';

export const SOURCE_NAMES: Record<Source, string> = { ...APP_NAMES, text: 'Text' };

/** "a", "a and b", "a, b and c" */
export const and = (items: readonly string[]) =>
  items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : (items[0] ?? '');

/**
 * A full address in even pieces of 22 characters or fewer, so a long one wraps between them, the same way in every
 * browser: 42 and 44 characters in two, a 62-character bech32 one in three. Its two halves broke each at 360 px.
 */
function Full({ value }: { value: string }) {
  const size = Math.ceil(value.length / Math.ceil(value.length / 22));
  const pieces: number[] = [];
  for (let at = 0; at < value.length; at += size) pieces.push(at);
  return pieces.map((at) => (
    <Fragment key={at}>
      {at > 0 && <wbr />}
      <span className="piece">{value.slice(at, at + size)}</span>
    </Fragment>
  ));
}

/** A UTC day that never breaks across lines. */
const day = (ms: number) => utcDay(ms).replaceAll(' ', '\u00a0');

/** Chromium may break a line after "…", inside a shortened address or key: a word joiner keeps each one piece. */
const whole = (words: string) => words.replaceAll('…', '…\u2060');

/** Where the Telegram scan lives, once it is open: it finds each message that holds a key. */
const TELEGRAM_SCAN = OPEN_TOOLS.find((tool) => tool.id === 'telegram')?.href;

function Dates({ first, last }: { first: number | null; last: number | null }) {
  if (first === null || last === null) return <b className="sum-n">—</b>;
  const [from, to] = [utcDay(first), utcDay(last)];
  return (
    <span className="sum-dates">
      <b>{from}</b>
      {to !== from && (
        <>
          <span>to</span>
          <b>{to}</b>
        </>
      )}
    </span>
  );
}

/** The big numbers: chats read, the person's addresses, the chats that name them, and when. */
export function Summary({ scan, answer, asked }: { scan: WalletScan; answer: Lookup; asked: number }) {
  const apps = (Object.keys(scan.apps) as Source[]).map(
    // a no-break space keeps each app with its count, and each dot with the app before it
    (app) => `${SOURCE_NAMES[app]}\u00a0${count(scan.apps[app] ?? 0)}`,
  );
  return (
    <div className="sum">
      <div className="sum-cell">
        <span className="label">Chats read</span>
        <b className="sum-n" data-testid="sum-chats">
          {count(scan.chats)}
        </b>
        <span className="sum-sub">{apps.join('\u00a0· ')}</span>
      </div>
      <div className="sum-cell">
        <span className="label">Your addresses</span>
        <b className="sum-n" data-testid="sum-addresses">
          {count(asked)}
        </b>
        <span className="sum-sub">{asked ? `${count(answer.found)} in these chats` : 'None picked yet'}</span>
      </div>
      <div className="sum-cell sum-keys">
        <span className="label">Chats with them</span>
        <b className="sum-n" data-testid="sum-named">
          {asked ? count(answer.chats) : '—'}
        </b>
        <span className="sum-sub">
          {answer.keys
            ? `${count(answer.keys)} ${answer.keys === 1 ? 'holds' : 'hold'} a key too`
            : answer.chats
              ? 'No keys beside them'
              : asked || !scan.addresses.length
                ? 'Nothing to clean up'
                : // nothing picked yet: no all-clear before there is anything to look for
                  scan.addresses.some((one) => one.yours)
                  ? 'Tick yours below'
                  : 'Paste yours in step 1'}
        </span>
      </div>
      <div className="sum-cell sum-range" data-testid="sum-range">
        <span className="label">Dates, UTC</span>
        <Dates first={answer.first} last={answer.last} />
      </div>
      <span className="scan scan-once" aria-hidden="true" />
    </div>
  );
}

/** "Which are yours?": the addresses the person wrote in these chats, to tick. */
export function Picker({
  candidates,
  picked,
  onToggle,
  more,
}: {
  candidates: readonly Spotted[];
  picked: ReadonlySet<string>;
  onToggle: (key: string) => void;
  /** The person listed addresses of their own already. */
  more: boolean;
}) {
  const steps = useSteps<HTMLUListElement>(candidates.length, 6, 'addresses');
  const shown = candidates.slice(0, steps.limit);
  return (
    <fieldset className="pick" data-testid="pick">
      <legend className="h3 pick-title">
        {more ? 'You wrote these too. Any of them yours?' : 'These appear in your messages. Which are yours?'}
      </legend>
      <p className="hint">
        Tick yours to see every chat that names it. Only addresses you wrote yourself are listed here; paste
        any other in step 1.
      </p>
      <ul className="pick-list" ref={steps.list}>
        {shown.map((one) => {
          const key = addressKey(one.address);
          return (
            <li key={key}>
              <label className="pick-row" data-testid="pick-row">
                <input
                  type="checkbox"
                  className="check"
                  checked={picked.has(key)}
                  onChange={() => onToggle(key)}
                />
                <code className="pick-address">
                  <Full value={one.address} />
                </code>
                <span className="pick-meta">
                  {CHAIN_NAMES[one.chain]}, {plural(one.mentions.length, 'chat', 'chats')}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      {steps.rest > 0 && (
        <button
          type="button"
          className="btn btn-sm btn-ghost pick-all"
          data-testid="pick-more"
          onClick={steps.show}
        >
          {steps.label}
        </button>
      )}
    </fieldset>
  );
}

/** Who wrote the words shown around the address. */
function said(near: Near, app: Source): string {
  if (app === 'text') return 'In the text';
  if (near.by === 'you') return 'You wrote';
  if (near.by === 'app') return `${SOURCE_NAMES[app]} replied`;
  return `${near.from || 'A deleted account'} wrote`;
}

/**
 * Where to open the chat, and how its app deletes it. Telegram has no link to a message, but an address is no
 * secret: the person can search for it. Text has nowhere to go, and the sample's made-up chats neither.
 */
function Open({ chat, near, sample }: { chat: NamedChat; near: boolean; sample: boolean }) {
  if (chat.app === 'telegram')
    return (
      <p className="chat-delete" data-testid="find-it">
        Telegram can’t link to one message. Open this chat and search for the address
        {near ? ' or a word shown around it' : ''}. How Telegram{' '}
        <a href={DELETE_HELP.telegram} target="_blank" rel="noopener noreferrer">
          deletes messages
        </a>
        .
      </p>
    );
  if (chat.app === 'text' || !chat.url) return null;
  const gemini = chat.app === 'gemini';
  return (
    <div className="mention-open">
      {sample ? (
        <p className="chat-sample">In a real export this opens the chat in {SOURCE_NAMES[chat.app]}.</p>
      ) : (
        <a
          className="btn btn-sm btn-ghost"
          href={chat.url}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="open-chat"
        >
          {gemini ? 'Open your Gemini activity' : 'Open this chat'}
          <Arrow />
        </a>
      )}
      <p className="chat-delete">
        {gemini ? 'Then delete that day’s prompts in ' : 'Then delete it: '}
        <a href={DELETE_HELP[chat.app]} target="_blank" rel="noopener noreferrer">
          {gemini ? 'My Activity' : `how to delete a chat in ${SOURCE_NAMES[chat.app]}`}
        </a>
        .
      </p>
    </div>
  );
}

/** One chat that names the address: which, when, the words around it, and what else it holds. */
function MentionRow({ mention, chat, sample }: { mention: Mention; chat: NamedChat; sample: boolean }) {
  const { near, first, last } = mention;
  const name = SOURCE_NAMES[chat.app];
  const telegram = chat.app === 'telegram';
  const many = chat.keys.length > 1;
  return (
    // focusable from script only: "Show more" moves the keyboard here
    <li className="mention" data-testid="mention" data-app={chat.app} tabIndex={-1}>
      <p className="mention-meta">
        <span className="chip">{name}</span>
        {/* first to last, as the list goes by the last; a Gemini title names its day, the person's own, not UTC's */}
        {first !== null && last !== null && chat.app !== 'gemini' && (
          <span className="mention-date" data-testid="mention-date">
            {day(first) === day(last) ? day(first) : `${day(first)}\u00a0– ${day(last)}`}
          </span>
        )}
        {mention.times > 1 && <span className="mention-date">{count(mention.times)} times</span>}
      </p>
      <h5 className="mention-title">{whole(chat.title)}</h5>
      {near ? (
        <figure className="mention-near" data-testid="mention-near">
          <figcaption className="label">{said(near, chat.app)}</figcaption>
          <q>
            {whole(near.before)}
            {/* as the message writes it, so the quote is the person's own words */}
            <mark>{shortAddress(near.address)}</mark>
            {whole(near.after)}
          </q>
        </figure>
      ) : (
        <p className="mention-bare">Named on its own, with no words around it.</p>
      )}
      {mention.branch && (
        <p className="mention-bare" data-testid="mention-branch">
          Only in another version of a message, not the one the chat shows now. {name} keeps every version: in
          the chat, use the ‹ › arrows under that message to see it.
        </p>
      )}
      {chat.keys.length > 0 && (
        <p className="mention-keys" data-testid="mention-keys">
          <span className="chip chip-warn">Also holds a key</span>
          {/* a Telegram chat goes message by message, and the key may sit in another one than the address */}
          <span>
            {and(chat.keys)}
            {telegram && ', maybe in another message'}. Move the funds or revoke{' '}
            {many ? 'the keys' : 'the key'} first, then delete{' '}
            {telegram ? `every message that holds ${many ? 'them' : 'it'}` : 'the chat'}.
            {telegram && TELEGRAM_SCAN && (
              <>
                {' '}
                The <a href={TELEGRAM_SCAN}>Telegram scan</a> finds each one.
              </>
            )}
          </span>
        </p>
      )}
      <Open chat={chat} near={near !== null} sample={sample} />
    </li>
  );
}

/** An address found in these chats, with every chat that names it: the ones that hold a key first, then newest. */
export function AddressCard({
  match,
  scan,
  sample,
}: {
  match: Match & { spotted: Spotted };
  scan: WalletScan;
  sample: boolean;
}) {
  const { listed, spotted } = match;
  const first = least(spotted.mentions.flatMap((mention) => mention.first ?? []));
  const last = most(spotted.mentions.flatMap((mention) => mention.last ?? []));
  const n = spotted.mentions.length;
  const steps = useSteps<HTMLOListElement>(n, 20, 'chats');
  return (
    <li className="addr" data-testid="address" data-chain={listed.chain}>
      <div className="addr-what">
        <p className="addr-meta">
          <span className="chip">{CHAIN_NAMES[listed.chain]}</span>
        </p>
        <h4 className="addr-value" data-testid="address-value">
          <Full value={listed.address} />
        </h4>
        <p className="addr-count">
          <b data-testid="address-chats">{count(n)}</b>
          <span>{n === 1 ? 'chat names it' : 'chats name it'}</span>
        </p>
        <p className="addr-seen" data-testid="address-seen">
          {first === null || last === null
            ? `No dates in ${n === 1 ? 'this chat' : 'these chats'}.`
            : day(first) === day(last)
              ? `Seen on ${day(first)}, UTC.`
              : `First seen ${day(first)}, last seen ${day(last)}, UTC.`}
        </p>
      </div>
      <div className="addr-chats">
        <ol className="mentions" ref={steps.list}>
          {spotted.mentions.slice(0, steps.limit).map((mention) => {
            const chat = scan.named[mention.chat];
            return chat ? (
              <MentionRow key={mention.chat} mention={mention} chat={chat} sample={sample} />
            ) : null;
          })}
        </ol>
        {steps.rest > 0 && (
          <button
            type="button"
            className="btn btn-sm btn-ghost chats-more"
            data-testid="chats-more"
            onClick={steps.show}
          >
            {steps.label}
          </button>
        )}
      </div>
      <span className="scan scan-once" aria-hidden="true" />
    </li>
  );
}

/** The person's addresses that no chat names. */
export function Missing({ matches }: { matches: readonly Match[] }) {
  return (
    <ul className="missing">
      {matches.map(({ listed }) => (
        <li key={listed.key} className="miss" data-testid="address" data-found="false">
          <span className="chip">{CHAIN_NAMES[listed.chain]}</span>
          <code className="miss-address">
            <Full value={listed.address} />
          </code>
          <span className="miss-note">Not in these chats.</span>
        </li>
      ))}
    </ul>
  );
}
