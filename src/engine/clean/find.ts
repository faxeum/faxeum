import { BASE58_ALPHABET, type Bytes, base58check } from '../keys/codec';
import { findSecrets } from '../keys/scan';
import { type AddressHit, CHAIN_NAMES, findAddresses, shortAddress } from '../wallets/address';

/**
 * Clean paste, part one: everything in a text that points to the person, before it goes to an AI.
 * findPrivate returns spans that never overlap, in text order; swap.ts turns them into placeholders and back.
 */

/** Highest priority first. */
export const KINDS = [
  'seed',
  'key',
  'wallet',
  'card',
  'iban',
  'account',
  'email',
  'phone',
  'ip',
  'url-secret',
  'word',
] as const;
export type Kind = (typeof KINDS)[number];

export interface Span {
  start: number;
  end: number;
  kind: Kind;
  /** The text as written. It stays in the tab; the screen shows `preview`. */
  value: string;
  /** Masked, for the screen. */
  preview: string;
  /** What it is: "OpenAI API key", "Bitcoin address", "Email". */
  label: string;
}

type Found = Omit<Span, 'value'>;

interface Pattern {
  kind: Kind;
  label: string;
  re: RegExp;
  /** The part of a match to swap (a match may run into the next number), or null when it isn't one. */
  accept: (raw: string, text: string, start: number) => string | null;
  preview: (value: string) => string;
}

/** A match, or a shorter run of its whole groups, that passes `ok`: "4111 1111 1111 1111 123" is a card and a CVV. */
function longestValid(raw: string, ok: (candidate: string) => boolean): string | null {
  for (let candidate = raw; candidate; candidate = candidate.replace(/[ .-]*[^ .-]*$/, '')) {
    if (ok(candidate)) return candidate;
  }
  return null;
}

const digitsOf = (value: string) => value.replace(/\D/g, '');

// ---- cards: 13 to 19 digits, spaces or dashes allowed, Luhn valid ---------------------------------

function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let digit = Number(digits[digits.length - 1 - i]);
    if (i % 2) digit = digit * 2 > 9 ? digit * 2 - 9 : digit * 2;
    sum += digit;
  }
  return sum % 10 === 0;
}

// Card numbers start with 2 to 6 (Mastercard, Visa, Amex, Discover, JCB, UnionPay), in groups of 3 or more.
const isCard = (raw: string) => {
  const digits = digitsOf(raw);
  return (
    digits.length >= 13 &&
    digits.length <= 19 &&
    /^[2-6]/.test(digits) &&
    raw.split(/[ -]/).every((group) => group.length >= 3) &&
    luhn(digits)
  );
};

// ---- IBAN: the ISO 13616 shape and its mod-97 check digits -------------------------------------------

function isIban(raw: string): boolean {
  const iban = raw.replace(/ /g, '').toUpperCase();
  if (iban.length < 15 || iban.length > 34 || !/^[A-Z]{2}(?:0[2-9]|[1-8]\d|9[0-8])[A-Z\d]+$/.test(iban))
    return false;
  let rest = 0;
  for (const char of iban.slice(4) + iban.slice(0, 4)) {
    const value = Number.parseInt(char, 36);
    rest = (rest * (value > 9 ? 100 : 10) + value) % 97;
  }
  return rest === 1;
}

// ---- phone numbers ---------------------------------------------------------------------------------

// Not inside a word, a decimal, an amount, a path, a handle, a time ("10:30") or a longer run of digits.
const PHONE_START = String.raw`(?<![\w+.,/@#$€£¥%-]|\d:)`;
const PHONE_END = String.raw`(?![\w@%]|[.,:/-]?\d)`;
// After the first one, a group takes its whole run of digits. Letting a run split anywhere made the regex try every
// split of a long one: a "+" and 40 digits took a second, so a few thousand of them froze the page.
const STRONG_PHONE = [
  // +44 20 7946 0958, +1 (415) 555-0123, +4917612345678, (+34) 612 34 56 78
  String.raw`(?:\(\+\d{1,4}\)[ .-]?|\+)\d{1,15}(?:[ .-]?\(?(?<!\d)\d{1,14}\)?){0,7}`,
  String.raw`(?:1[ .-]?)?\(\d{2,5}\)[ .-]?\d{2,4}(?:[ .-]?\d{2,4}){1,3}`, // (415) 555-0123, (020) 7946 0958
  String.raw`(?:1[ .-])?\d{3}[ .-]\d{3}[ .-]\d{4}`, // 415-555-0123, 1-800-555-0199, 415.555.0123
  // 020 7946 0958, 06 12 34 56 78, 0812-3456-7890, 0612345678; a trunk 0 never goes on from digits before it
  // ("8 000 000 000")
  String.raw`(?<!\d[ .-])0\d{1,24}(?:[ .-]\d{2,24}){0,5}`,
].join('|');
// A bare run of digits is many things (an order, a timestamp, an account), so it needs a phone word before it.
// 98765 43210 (India), 6123 4567 (Singapore, Hong Kong).
const WEAK_PHONE = String.raw`\d{8,15}|\d{2,4}(?: \d{2,4}){2,5}|\d{5}[ -]\d{5}|\d{4}[ -]\d{4}`;
const PHONE_WORDS =
  /\b(?:phone|tel|telephone|telefon\w*|t[ée]l[ée]phone|mobile?|mob|cell|celular|m[oó]vil|handy|hp|ph|wa|[mt](?=:)|call(?: me)?|text me|whats ?app|signal|sms|fax|contact|my number)\b[^\n]{0,30}$/i;
const MONEY_OR_VERSION_BEFORE = /(?:[$€£¥₹]|\b(?:usd|eur|gbp|jpy|chf|idr|rp)\.?|\bv(?:er(?:sion)?)?\.?)\s?$/i;
const MONEY_AFTER = /^\s?(?:[$€£¥₹%]|(?:usd|eur|gbp|jpy|chf|idr)\b)/i;

/** 2024-01-15, 15.01.2024, 01-15-2024: three groups with a 19xx or 20xx year at either end. */
function isDate(raw: string): boolean {
  const parts = raw.split(/[ ./-]/);
  if (parts.length !== 3) return false;
  const [a = 0, b = 0, c = 0] = parts.map(Number);
  const year = (part: string | undefined) => /^(?:19|20)\d\d$/.test(part ?? '');
  return (year(parts[0]) && b <= 12 && c <= 31) || (year(parts[2]) && a <= 31 && b <= 31);
}

// 08.00-16.30, 0800-1630, 09:00-17:00, 2025-2026: a range of times or years, never a number to call.
const RANGE =
  /^(?:(?:[01]?\d|2[0-3])[.:]?[0-5]\d\s?[-–]\s?(?:[01]?\d|2[0-3])[.:]?[0-5]\d|(?:19|20)\d\d[-–](?:19|20)\d\d)$/;

/** Three groups in a row that read as a date: 01.01.2027-31.12.2027 holds two. */
function holdsDate(raw: string): boolean {
  const groups = raw.split(/[ ./-]/);
  return groups.some((_, i) => i + 3 <= groups.length && isDate(groups.slice(i, i + 3).join('.')));
}

function phoneAccept(strong: boolean) {
  return (raw: string, text: string, start: number) => {
    if (RANGE.test(raw) || holdsDate(raw)) return null;
    // A closing bracket the number didn't open is the sentence's: "Jane (+44 20 7946 0958)".
    const own = raw.split('(').length < raw.split(')').length ? raw.replace(/\)$/, '') : raw;
    return longestValid(own, (candidate) => {
      const digits = digitsOf(candidate).length;
      if (digits < 8 || digits > 15) return false;
      if (candidate.split('(').length !== candidate.split(')').length) return false;
      if (isDate(candidate) || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(candidate)) return false;
      const before = text.slice(Math.max(0, start - 48), start);
      const after = text.slice(start + candidate.length, start + candidate.length + 6);
      if (MONEY_OR_VERSION_BEFORE.test(before) || MONEY_AFTER.test(after)) return false;
      return strong || PHONE_WORDS.test(before);
    });
  };
}

const phonePreview = (value: string) => `${/^\(?\+/.test(value) ? '+' : ''}…${digitsOf(value).slice(-4)}`;

// ---- IP addresses: public ones only ----------------------------------------------------------------

const OCTET = String.raw`(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)`;
// v1.2.3.4, Version: 1.2.3.4, APP_VERSION=1.2.3.4, firmware 3.10.2.1, foo==1.2.3.4, and Section 4.2.1.3
const VERSION_BEFORE = /(?:\bv|\bver|version|firmware|build|release|section|clause|§|==)\W{0,3}$/i;

/**
 * Only addresses that can point to you on the internet. Left alone: this network (0.x), private networks
 * (10.x, 172.16-31.x, 192.168.x), shared ISP space (100.64-127.x), loopback (127.x), link-local (169.254.x),
 * benchmarking (198.18-19.x), the documentation examples (192.0.2.x, 198.51.100.x, 203.0.113.x), multicast
 * and reserved space (224 and up).
 */
function isPublicV4(value: string): boolean {
  const [a = 0, b = 0, c = 0] = value.split('.').map(Number);
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113)
  );
}

/** Global unicast IPv6 (2000::/3) only, without the documentation range 2001:db8::/32. */
function isPublicV6(raw: string): boolean {
  const halves = raw.toLowerCase().split('::');
  if (halves.length > 2) return false;
  const groups = halves.map((half) => (half ? half.split(':') : []));
  const count = groups.flat().length;
  if (halves.length === 1 ? count !== 8 : count > 7) return false;
  const first = Number.parseInt(groups[0]?.[0] ?? '0', 16);
  const second = Number.parseInt(groups[0]?.[1] ?? '0', 16);
  return (first & 0xe000) === 0x2000 && !(first === 0x2001 && second === 0xdb8);
}

// ---- links that carry a secret ---------------------------------------------------------------------

// token, access_token, api_key, apiKey, X-Amz-Signature, client_secret, password, PGPASSWORD, passcode, sig, code,
// invite_code, auth...
const SECRET_PARAM =
  /(?:^|_)(?:token|key|apikey|sig|signature|auth|authorization|password|passwd|pwd|pass|passcode|passphrase|secret|otp|jwt|credentials?|(?:invite|access|auth|login|reset|verification)_code)$|^(?:code|sid|session(?:_?id)?)$|(?:password|passwd|secret)$/;
// Of those, the names that never hold anything else: sort_key or auth can be a plain word, DB_PASSWORD can't.
const ALWAYS_SECRET = /(?:pass(?:word|wd|code|phrase)?|pwd|secret|token|otp|jwt|credentials?)$/;

/** A name as written in code or config, made comparable: apiKey, api-key and API_KEY all read api_key. */
const nameOf = (name: string) =>
  name
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[\s.-]/g, '_');

// An RPC link carries its key in the path: eth-mainnet.g.alchemy.com/v2/<key>, mainnet.infura.io/v3/<key>.
const RPC_KEY = /(?:alchemy\.com\/v2|infura\.io\/v3|quiknode\.pro)\/[\w-]{16,}/i;

const OPENERS: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

/** Drops what prose puts after a link: a full stop, a closing bracket it didn't open, markdown bold. */
function trimLink(url: string): string {
  let out = url;
  for (;;) {
    const last = out.slice(-1);
    const opener = OPENERS[last];
    if (/[.,;:!?'"*_~]/.test(last)) out = out.slice(0, -1);
    else if (opener && out.split(opener).length < out.split(last).length) out = out.slice(0, -1);
    else return out;
  }
}

const decode = (part: string) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

/** user:password@host, or a query or fragment parameter named like a secret, with a value. */
function hasSecret(url: string): boolean {
  const rest = url.slice(url.indexOf('://') + 3);
  const authority = rest.split(/[/?#]/, 1)[0] ?? '';
  const at = authority.lastIndexOf('@');
  const colon = authority.indexOf(':');
  if (at > 0 && colon !== -1 && colon < at - 1) return true;
  if (RPC_KEY.test(rest)) return true;
  return rest
    .split(/[?#&]/)
    .slice(1)
    .some((param) => {
      const [name = '', value = ''] = param.split('=', 2);
      return value !== '' && SECRET_PARAM.test(nameOf(decode(name)));
    });
}

function linkPreview(url: string): string {
  const scheme = url.slice(0, url.indexOf('://'));
  const authority = url.slice(scheme.length + 3).split(/[/?#]/, 1)[0] ?? '';
  return `${scheme}://${authority.slice(authority.lastIndexOf('@') + 1)}/…`;
}

// ---- the patterns, in one list ---------------------------------------------------------------------

const PATTERNS: readonly Pattern[] = [
  {
    kind: 'card',
    label: 'Card number',
    // up to 23 digits, so a card followed by its CVV still matches; longestValid drops the extra group
    re: /(?<![\w.,/+-])\d(?:[ -]?\d){12,22}(?![\w]|[.,/]\d)/g,
    accept: (raw) => longestValid(raw, isCard),
    preview: (value) => `…${digitsOf(value).slice(-4)}`,
  },
  {
    kind: 'iban',
    label: 'IBAN',
    re: /(?<![\p{L}\p{N}])[a-z]{2}\d{2}(?:(?: [a-z\d]{4}){2,8}(?: [a-z\d]{1,4})?|[a-z\d]{11,30})(?![\p{L}\p{N}])/giu,
    accept: (raw) => longestValid(raw, isIban),
    preview: (value) => {
      const iban = value.replace(/ /g, '').toUpperCase();
      return `${iban.slice(0, 4)}…${iban.slice(-2)}`;
    },
  },
  {
    // Many banks' own account numbers aren't IBANs: 6 to 20 digits after "account", "acct" or "a/c".
    kind: 'account',
    label: 'Account number',
    re: /(?<=\b(?:account|acct|a\/c)\b[^\n\d]{0,30})(?<![\w.,/-])\d(?:[ -]?\d){5,19}(?![\w]|[.,]\d)/gi,
    accept: (raw, text, start) =>
      holdsDate(raw) ||
      MONEY_OR_VERSION_BEFORE.test(text.slice(Math.max(0, start - 8), start)) ||
      MONEY_AFTER.test(text.slice(start + raw.length, start + raw.length + 6))
        ? null
        : raw,
    preview: (value) => `…${digitsOf(value).slice(-4)}`,
  },
  {
    kind: 'email',
    label: 'Email',
    re: /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}(?![\p{L}\p{N}-])/gu,
    accept: (raw) => raw,
    preview: (value) => {
      const at = value.lastIndexOf('@');
      return `${value.slice(0, Math.min(2, at))}…${value.slice(at)}`;
    },
  },
  {
    kind: 'phone',
    label: 'Phone number',
    re: new RegExp(`${PHONE_START}(?:${STRONG_PHONE})${PHONE_END}`, 'g'),
    accept: phoneAccept(true),
    preview: phonePreview,
  },
  {
    kind: 'phone',
    label: 'Phone number',
    re: new RegExp(`${PHONE_START}(?:${WEAK_PHONE})${PHONE_END}`, 'g'),
    accept: phoneAccept(false),
    preview: phonePreview,
  },
  {
    // A click-to-chat link carries the whole number: wa.me/447946095800, t.me/+447946095800.
    kind: 'phone',
    label: 'Phone number',
    re: /(?<=\b(?:wa|t)\.me\/\+?)\d{8,15}(?![\d/])/g,
    accept: (raw) => raw,
    preview: phonePreview,
  },
  {
    kind: 'ip',
    label: 'IP address',
    re: new RegExp(String.raw`(?<![\w.])${OCTET}(?:\.${OCTET}){3}(?![\w]|\.\d)`, 'g'),
    // a.b.c.0 is a version (Chrome/131.0.0.0 in every user agent, AssemblyVersion("1.0.0.0")), not a host; a
    // network is written a.b.c.0/24
    accept: (raw, text, start) =>
      isPublicV4(raw) &&
      !(raw.endsWith('.0') && text[start + raw.length] !== '/') &&
      !VERSION_BEFORE.test(text.slice(Math.max(0, start - 12), start))
        ? raw
        : null,
    preview: (value) => `${value.split('.').slice(0, 2).join('.')}.…`,
  },
  {
    kind: 'ip',
    label: 'IP address',
    re: /(?<![\w:.])[\da-f]{1,4}(?:::?[\da-f]{1,4}){2,7}(?![\w:]|\.\w)/gi,
    accept: (raw) => (isPublicV6(raw) ? raw : null),
    preview: (value) => `${value.split(':')[0]}:…`,
  },
  {
    kind: 'url-secret',
    label: 'Link with a secret',
    re: /\b[a-z][a-z\d+.-]{1,15}:\/\/[^\s<>"'`]+/gi,
    accept: (raw) => {
      const link = trimLink(raw);
      return hasSecret(link) ? link : null;
    },
    preview: linkPreview,
  },
];

// ---- passwords and secrets in a config file or a sentence ------------------------------------------

// DB_PASSWORD=…, "password": "…", JWT_SECRET: …, --password=…, Authorization: Bearer …, Password=…; (the value only).
const SETTING =
  /(?<![\w.?&#/]|[\w.]-)([A-Za-z][\w.-]{0,63})["']?[ \t]*[:=][ \t]*(?:(?:Bearer|Basic|Token)[ \t]+)?(["']?)([^\s"'`,;=]{4,}={0,2})(?![^\s"'`,;])\2(?![ \t]*[:=])/dg;
// "my wifi password is Hunter2Hunter2", "the PIN is 482913", "PIN code: 4821"
const SAID =
  /\b(pass(?:word|wd|code|phrase)|pin(?: code| number)?)(?:\s+(?:is|was)\s*:?|\s*:)\s+(["'“‘]?)([^\s"'“”‘’]{4,})/dgi;
// ${DB_PASSWORD}, <your-password>, ********, a path, a type ("password: string;")
const NOT_A_VALUE = /^(?:\$\{.*\}|<.*>|[*x.•]+|[/~.].*|string|number|boolean|undefined|required|optional)$/i;
// Code that reads a secret from elsewhere: get_password(), os.environ[…], process.env.DB_PASSWORD
const CODE = /[([{]|^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$/;

/** The secret a setting or a sentence gives, or null: placeholders, paths, code and plain words aren't one. */
function secretValue(name: string, written: string, quoted: boolean, said: boolean): string | null {
  const value = said ? written.replace(/[.,;:!?)\]]+$/, '') : written;
  const key = nameOf(name);
  // A PIN is 4 to 8 digits, and so is many a passcode.
  if (/^\d{4,8}$/.test(value) && /(?:^|_)(?:pin|passcode)(?:_?code|_?number)?$/.test(key)) return value;
  if (value.length < 6 || !SECRET_PARAM.test(key) || key === 'session' || NOT_A_VALUE.test(value))
    return null;
  if (!quoted && !said && CODE.test(value) && !/\d/.test(value)) return null;
  // Said in a sentence, a password looks made up ("the password is wrong" doesn't). In a setting, sort_key or auth
  // can hold a plain word ("created_at", "enabled"); a key there has digits.
  if (said) return /[\d\W_]|.[A-Z]/.test(value) ? value : null;
  return ALWAYS_SECRET.test(key) || /\d/.test(value) ? value : null;
}

function secretValues(text: string): Found[] {
  const found: Found[] = [];
  for (const [re, said] of [
    [SETTING, false],
    [SAID, true],
  ] as const) {
    for (const match of text.matchAll(re)) {
      const value = secretValue(match[1] ?? '', match[3] ?? '', !!match[2], said);
      const start = match.indices?.[3]?.[0];
      if (!value || start === undefined) continue;
      const end = start + value.length;
      found.push({
        start,
        end,
        kind: 'key',
        label: 'Password or secret',
        preview: `•••• ${value.length} characters`,
      });
    }
  }
  return found;
}

// ---- wallet addresses the address finder doesn't know ----------------------------------------------

// Base58Check with a version byte: Tron (T…), Litecoin (L…, M…), Dogecoin (D…, A…, 9…); XRP (r…) uses its own
// alphabet, so it is read through Bitcoin's.
const BASE58_OTHER = /\b(?:[TLMDA9][1-9A-HJ-NP-Za-km-z]{25,34}|r[1-9A-HJ-NP-Za-km-z]{24,34})\b/g;
const VERSIONS = new Map([
  [0x41, 'Tron'],
  [0x30, 'Litecoin'],
  [0x32, 'Litecoin'],
  [0x1e, 'Dogecoin'],
  [0x16, 'Dogecoin'],
]);
const XRP = 'rpshnaf39wBUDNEGHJKLM4PQRST7VWXYZ2bcdeCg65jkm8oFqi1tuvAxyz';

async function base58Chain(value: string): Promise<string | null> {
  const payload = await base58check(value);
  const chain = payload?.length === 21 ? VERSIONS.get(payload[0] ?? -1) : undefined;
  if (chain) return chain;
  if (!value.startsWith('r')) return null;
  const xrp = await base58check([...value].map((char) => BASE58_ALPHABET[XRP.indexOf(char)]).join(''));
  return xrp?.length === 21 && xrp[0] === 0 ? 'XRP' : null;
}

// Bech32 with any prefix: Litecoin (ltc1…), Cosmos chains (cosmos1…, osmo1…), Cardano (addr1…). The checksum makes
// a chance match about one in a billion. Bitcoin's bc1 is the address finder's.
const BECH32_ANY = /\b(?!bc1|tb1)[a-z]{2,15}1[02-9ac-hj-np-z]{38,100}\b/g;
const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';

function isBech32(value: string): boolean {
  const split = value.lastIndexOf('1');
  const hrp = [...value.slice(0, split)].map((char) => char.charCodeAt(0));
  let check = 1;
  for (const code of [...hrp.map((c) => c >> 5), 0, ...hrp.map((c) => c & 31)].concat(
    [...value.slice(split + 1)].map((char) => BECH32_CHARSET.indexOf(char)),
  )) {
    const top = check >>> 25;
    check = ((check & 0x1ffffff) << 5) ^ code;
    for (const [bit, g] of [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3].entries())
      if ((top >>> bit) & 1) check ^= g;
  }
  return check === 1 || check === 0x2bc830a3;
}

// TON: 36 bytes in base64 (flags, workchain, 32-byte hash, CRC-16), UQ…/EQ… on mainnet, 0Q…/kQ… on testnet.
const TON = /(?<![\w+/-])[UEk0]Q[\w+/-]{46}(?![\w+/=-])/g;

function isTon(value: string): boolean {
  let bytes: Bytes;
  try {
    bytes = Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0));
  } catch {
    return false;
  }
  let crc = 0;
  for (const byte of bytes.subarray(0, 34)) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++)
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  // workchain 0 or -1
  return (
    bytes.length === 36 &&
    (bytes[1] === 0 || bytes[1] === 0xff) &&
    crc === (((bytes[34] ?? 0) << 8) | (bytes[35] ?? 0))
  );
}

async function otherAddresses(text: string): Promise<Found[]> {
  const found: Found[] = [];
  const add = (match: RegExpExecArray, chain: string) =>
    found.push({
      start: match.index,
      end: match.index + match[0].length,
      kind: 'wallet',
      label: `${chain} address`,
      preview: shortAddress(match[0]),
    });
  // Side by side: one checksum after another is slow in Safari.
  const base58 = [...text.matchAll(BASE58_OTHER)];
  const chains = await Promise.all(base58.map((match) => base58Chain(match[0])));
  base58.forEach((match, i) => {
    const chain = chains[i];
    if (chain) add(match, chain);
  });
  for (const match of text.matchAll(BECH32_ANY))
    if (isBech32(match[0])) add(match, match[0].startsWith('ltc1') ? 'Litecoin' : 'Wallet');
  for (const match of text.matchAll(TON)) if (isTon(match[0])) add(match, 'TON');
  return found;
}

// ---- the words the person lists --------------------------------------------------------------------

// Scripts written without spaces between words: a name there can't wait for a word boundary.
const UNSPACED = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}]/u;
const escapeRegExp = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The person's words as one pattern: any case, whole words, longest first, any spacing or hyphen between a name's
 * parts, any apostrophe, accents written either way.
 */
export function wordPattern(words: readonly string[]): RegExp | null {
  const unique = new Map<string, string>();
  for (const raw of words) {
    const word = raw.trim().replace(/\s+/g, ' ');
    if ([...word].length >= 2) unique.set(word.normalize('NFC').toLowerCase(), word);
  }
  if (!unique.size) return null;
  const body = [...unique.values()]
    .sort((a, b) => b.length - a.length)
    .map((word) => {
      // A combining mark is part of the letter before it: "Zoe" is not the start of "Zoe\u0308" (Zoë).
      const before = UNSPACED.test(word.slice(0, 1)) ? '' : String.raw`(?<![\p{L}\p{M}\p{N}_])`;
      const after = UNSPACED.test(word.slice(-1)) ? '' : String.raw`(?![\p{L}\p{M}\p{N}_])`;
      // Both ways to write an accent (macOS file names and PDFs give "e" + U+0301), any apostrophe (O'Brien,
      // O’Brien), and a space or a hyphen between the parts of a name (Jean-Luc, Jean Luc).
      const spell = (form: string) =>
        escapeRegExp(form)
          .replace(/['’‘ʼ]/g, "['’‘ʼ]")
          .replace(/[\s\-‐‑]+/g, String.raw`[\s\-‐‑]+`);
      const forms = [...new Set([word.normalize('NFC'), word.normalize('NFD')])].map(spell);
      return `${before}(?:${forms.join('|')})${after}`;
    })
    .join('|');
  return new RegExp(body, 'giu');
}

// ---- all together ----------------------------------------------------------------------------------

const RANK = new Map<Kind, number>(KINDS.map((kind, index) => [kind, index]));
const rank = (span: Found) => RANK.get(span.kind) ?? KINDS.length;

/**
 * Overlaps: a span inside a longer one goes with it, since the longer one hides both (a key inside a link with
 * a secret, a listed name inside an email). Two spans that overlap only in part become one span over both, so
 * nothing is left half shown; the higher kind names it, then the longer span.
 */
function resolve(text: string, found: Found[]): Span[] {
  found.sort((a, b) => a.start - b.start || b.end - a.end || rank(a) - rank(b));
  const spans: Span[] = [];
  for (const span of found) {
    const last = spans.at(-1);
    if (last && span.end <= last.end) continue;
    if (last && span.start < last.end) {
      const longer = span.end - span.start > last.end - last.start;
      const winner = rank(span) < rank(last) || (rank(span) === rank(last) && longer) ? span : last;
      spans[spans.length - 1] = {
        ...winner,
        start: last.start,
        end: span.end,
        value: text.slice(last.start, span.end),
      };
    } else spans.push({ ...span, value: text.slice(span.start, span.end) });
  }
  return spans;
}

// findAddresses checks each address against every one found before it, so a list of 48,000 took a second.
// Until it searches them by halving, this reads pieces of about 8 KB. A piece ends just after a character no
// address holds and \b reads as a gap (anything but a letter, a digit, "_", "." or "-"), so the pieces find
// exactly what the whole text does. A run of 8 KB without one is read whole, as before.
async function addressesIn(text: string): Promise<AddressHit[]> {
  const hits: AddressHit[] = [];
  const gap = /[^\w.-]/g;
  for (let start = 0; start < text.length; ) {
    gap.lastIndex = start + 8_192;
    const end = (gap.exec(text)?.index ?? text.length - 1) + 1;
    for (const hit of await findAddresses(text.slice(start, end)))
      hits.push({ ...hit, start: hit.start + start, end: hit.end + start });
    start = end;
  }
  return hits;
}

/** Every value in the text that points to the person, plus the words they list, in text order. */
export async function findPrivate(text: string, words: readonly string[] = []): Promise<Span[]> {
  const found: Found[] = [];
  for (const finding of await findSecrets(text)) {
    const kind = finding.type.startsWith('seed-phrase') ? 'seed' : 'key';
    for (const { start, end } of finding.positions)
      found.push({ start, end, kind, label: finding.label, preview: finding.preview });
  }
  for (const hit of await addressesIn(text)) {
    const label = hit.chain === 'ens' ? CHAIN_NAMES.ens : `${CHAIN_NAMES[hit.chain]} address`;
    found.push({ start: hit.start, end: hit.end, kind: 'wallet', label, preview: shortAddress(hit.value) });
  }
  found.push(...(await otherAddresses(text)), ...secretValues(text));
  for (const pattern of PATTERNS) {
    for (const match of text.matchAll(pattern.re)) {
      const value = pattern.accept(match[0], text, match.index);
      if (!value) continue;
      const { kind, label } = pattern;
      found.push({
        start: match.index,
        end: match.index + value.length,
        kind,
        label,
        preview: pattern.preview(value),
      });
    }
  }
  const listed = wordPattern(words);
  if (listed) {
    for (const match of text.matchAll(listed)) {
      const end = match.index + match[0].length;
      found.push({ start: match.index, end, kind: 'word', label: 'Your word', preview: match[0] });
    }
  }
  return resolve(text, found);
}
