import rulesFile from '../../data/rules.json';
import { type Bytes, base58check, base58Decode, base64UrlJson, ed25519PairMatches } from './codec';

export type Confidence = 'high' | 'medium' | 'low';

export interface Fix {
  /** The official page where the secret is revoked, when there is one. */
  url: string | null;
  steps: readonly string[];
}

/** One match. `secret` only groups repeats inside the engine and never leaves it. */
export interface Hit {
  type: string;
  label: string;
  start: number;
  end: number;
  secret: string;
  preview: string;
  confidence: Confidence;
  note: string | null;
  fix: Fix;
}

/** Keeps the public prefix, then at most 2 leading and 4 trailing characters of the rest. */
export function mask(secret: string, prefixLength = 0): string {
  const prefix = secret.slice(0, prefixLength);
  const rest = secret.slice(prefixLength);
  if (rest.length >= 24) return `${prefix}${rest.slice(0, 2)}…${rest.slice(-4)}`;
  if (rest.length >= 12) return `${prefix}…${rest.slice(-2)}`;
  return `${prefix}…`;
}

export const MOVE_FUNDS: Fix = {
  url: null,
  steps: [
    'Treat this wallet as exposed: anyone who can read that chat, or the account it sits in, could empty it.',
    'Make a brand-new wallet with a new seed phrase on a device you trust. Write the phrase on paper, never in a chat, screenshot or notes app.',
    'Move everything to the new wallet, most valuable first: coins, tokens and NFTs on every chain this wallet used. Unstake or withdraw from apps first where you have to.',
    "Keep enough of each chain's coin for fees until the last transfer.",
    "If something can't move yet (locked or vesting), revoke its token approvals at revoke.cash and move it the moment it unlocks.",
    'Then delete the chat and any export that holds it. A copy may survive somewhere, which is why the funds move first.',
  ],
};

const DELETE_CHAT = 'Delete the chat that held it.';

const ROTATE_TAIL = [
  "Check the account's usage, bills and logs for anything you don't recognize.",
  'Delete the chat that held it. Keep new keys out of AI chats: use environment variables or a secret manager.',
];

const SSH_FIX: Fix = {
  url: null,
  steps: [
    'Remove its public key everywhere it is trusted: servers (~/.ssh/authorized_keys), GitHub, GitLab and cloud consoles.',
    'Make a new key pair (ssh-keygen -t ed25519) with a passphrase, and add the new public key instead.',
    DELETE_CHAT,
  ],
};

const PEM_FIX: Fix = {
  url: null,
  steps: [
    'Find where this key is used (a TLS certificate, a service account, a signing setup) and replace it with a new key pair.',
    'If a certificate uses it, ask whoever issued the certificate to revoke it.',
    DELETE_CHAT,
  ],
};

const PGP_FIX: Fix = {
  url: null,
  steps: [
    'Revoke the key with its revocation certificate and publish the revocation where people fetch your key.',
    'Make a new key and send it to the people who write to you.',
    DELETE_CHAT,
  ],
};

function around(text: string, start: number, end: number): string {
  return `${text.slice(Math.max(0, start - 120), start)} ${text.slice(end, end + 60)}`.toLowerCase();
}

// ---- EVM private keys -------------------------------------------------------------------------

const HEX64 = /(?<![0-9A-Za-z])(?:0x)?[0-9a-fA-F]{64}(?![0-9A-Za-z])/g;
const SECP256K1_ORDER = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const KEY_WORDS =
  /priv(?:ate)?[\s_-]*key|secret[\s_-]*key|\bpk\b|\bsigner\b|signing key|from_?key|privatekeytoaccount|new\s+(?:ethers\.)?wallet\s*\(|fromprivatekey|\bmnemonic\b|seed phrase|keystore|\bdeployer\b|\bkey\s*[:=]|export(?:ed|ing)?\s+(?:my\s+|the\s+|your\s+)?(?:wallet\s+)?key/;
// A wallet's name alone says less: people name the wallet when a transfer goes wrong, too.
const WALLET_WORDS = /metamask|rabby|phantom|trust ?wallet/;
const TRANSFER_WORDS =
  /\b(?:sent|send(?:ing)?|transfer(?:red|ring|s)?|deposit(?:ed|s)?|withdr[ae]w(?:al|als|n|s)?|arriv(?:e|ed|es|ing)|pending|stuck|confirm(?:ed|ation|ations)?|bridg(?:e|ed|ing)|swap(?:ped|s)?|paid|payment|received?|refund(?:ed)?)\b/;
const HASH_WORDS =
  /\btx(?:id|n|hash|s)?\b|transaction|hash|\bblock|\bcommit|sha-?\d|keccak|checksum|digest|\btopic|receipt|explorer|scan\.(?:io|org|com)|\/tx\/|merkle|\broot\b|\bsalt\b|\bnonce\b|signature|\bsig\b|bytes32|storage|\bslot\b|\bevent\b|\blogs?\b|calldata|selector|\buuid\b|public key|pubkey/;

function isPattern(hex: string): boolean {
  for (const period of [1, 2, 4, 8, 16, 32]) {
    if (hex === hex.slice(0, period).repeat(64 / period)) return true;
  }
  return false;
}

/** 64 hex characters, scored by the words around them, so transaction hashes don't count as keys. */
export function findEvmKeys(text: string): Hit[] {
  const hits: Hit[] = [];
  for (const match of text.matchAll(HEX64)) {
    const raw = match[0];
    const hex = raw.replace(/^0x/, '').toLowerCase();
    const value = BigInt(`0x${hex}`);
    if (isPattern(hex) || value === 0n || value >= SECP256K1_ORDER) continue;
    const start = match.index;
    const end = start + raw.length;
    const context = around(text, start, end);
    const keyish = KEY_WORDS.test(context);
    const hashish = HASH_WORDS.test(context);
    const wallet = WALLET_WORDS.test(context);
    const moved = TRANSFER_WORDS.test(context);
    const prefixed = raw.startsWith('0x');
    let confidence: Confidence;
    if (keyish) confidence = hashish ? 'medium' : 'high';
    // 0x and no key words: a transaction, unless a wallet is named and nothing was moved
    else if (hashish || (prefixed && (moved || !wallet))) continue;
    // wallets export keys without 0x
    else if (wallet && !moved) confidence = prefixed ? 'medium' : 'high';
    else confidence = 'low';
    hits.push({
      type: 'evm-private-key',
      label: 'Ethereum-style private key',
      start,
      end,
      secret: hex,
      preview: mask(raw, raw.startsWith('0x') ? 2 : 0),
      confidence,
      note:
        confidence === 'low'
          ? '64 hex characters with nothing around them that says what they are: a private key, or a hash.'
          : null,
      fix: MOVE_FUNDS,
    });
  }
  return hits;
}

// ---- Bitcoin ----------------------------------------------------------------------------------

const B58 = '1-9A-HJ-NP-Za-km-z';
const WIF = new RegExp(`(?<![${B58}])[5KLc9][${B58}]{50,51}(?![${B58}])`, 'g');
const XPRV = new RegExp(`(?<![${B58}])[xyztuvYZUV]prv[${B58}]{100,112}(?![${B58}])`, 'g');
const XPRV_VERSIONS: Record<string, number> = {
  xprv: 0x0488ade4,
  yprv: 0x049d7878,
  zprv: 0x04b2430c,
  tprv: 0x04358394,
  uprv: 0x044a4e28,
  vprv: 0x045f18bc,
  Yprv: 0x0295b005,
  Zprv: 0x02aa7a99,
  Uprv: 0x024285b5,
  Vprv: 0x02575048,
};

/** Bitcoin private keys in WIF, base58check verified. */
export async function findWifKeys(text: string): Promise<Hit[]> {
  const hits: Hit[] = [];
  for (const match of text.matchAll(WIF)) {
    const payload = await base58check(match[0]);
    if (!payload) continue;
    const version = payload[0];
    const compressed = payload.length === 34 && payload[33] === 1;
    if ((version !== 0x80 && version !== 0xef) || (payload.length !== 33 && !compressed)) continue;
    hits.push({
      type: 'bitcoin-wif',
      label: 'Bitcoin private key (WIF)',
      start: match.index,
      end: match.index + match[0].length,
      secret: match[0],
      preview: mask(match[0], 1),
      confidence: 'high',
      note: version === 0xef ? 'A testnet key.' : null,
      fix: MOVE_FUNDS,
    });
  }
  return hits;
}

/** Extended private keys (xprv, yprv, zprv, tprv and kin), base58check verified. */
export async function findExtendedKeys(text: string): Promise<Hit[]> {
  const hits: Hit[] = [];
  for (const match of text.matchAll(XPRV)) {
    const raw = match[0];
    const payload = await base58check(raw);
    const version = payload?.length === 78 ? new DataView(payload.buffer).getUint32(0) : null;
    const valid = payload !== null && version === XPRV_VERSIONS[raw.slice(0, 4)] && payload[45] === 0;
    hits.push({
      type: 'bitcoin-xprv',
      label: 'Bitcoin extended private key',
      start: match.index,
      end: match.index + raw.length,
      secret: raw,
      preview: mask(raw, 4),
      confidence: valid ? 'high' : 'low',
      note: valid
        ? 'It unlocks every address of the wallet, not just one.'
        : 'Looks like an extended private key, checksum fails.',
      fix: MOVE_FUNDS,
    });
  }
  return hits;
}

// ---- Solana -----------------------------------------------------------------------------------

const SOLANA_BASE58 = new RegExp(`(?<![${B58}])[${B58}]{85,90}(?![${B58}])`, 'g');
const BYTE_ARRAY_64 = /\[\s*(?:\d{1,3}\s*,\s*){63}\d{1,3}\s*\]/g;
const SOLANA_WORDS = /solana|\bsol\b|phantom|solflare|backpack|keypair|id\.json|secret ?key|private ?key/;

async function solanaHit(text: string, start: number, end: number, bytes: Bytes): Promise<Hit | null> {
  const pair = await ed25519PairMatches(bytes.slice(0, 32), bytes.slice(32));
  // A failed pair check means 64 bytes of something else, most often a transaction signature.
  if (pair === false) return null;
  if (pair === null && !SOLANA_WORDS.test(around(text, start, end))) return null;
  const raw = text.slice(start, end);
  return {
    type: 'solana-secret-key',
    label: 'Solana secret key',
    start,
    end,
    secret: Array.from(bytes).join(','),
    // the first digits of the first number only: "[4,…]" read oddly when it has one digit
    preview: raw.startsWith('[') ? `[${/\d{1,2}/.exec(raw)?.[0] ?? ''}…] (64 numbers)` : mask(raw),
    confidence: pair ? 'high' : 'medium',
    note: pair ? null : "This browser can't check the key pair; the words around it say Solana.",
    fix: MOVE_FUNDS,
  };
}

/** Solana secret keys as base58 or as a JSON array of 64 numbers, checked as an Ed25519 pair. */
export async function findSolanaKeys(text: string): Promise<Hit[]> {
  const hits: Hit[] = [];
  for (const match of text.matchAll(SOLANA_BASE58)) {
    const bytes = base58Decode(match[0]);
    if (bytes?.length !== 64) continue;
    const hit = await solanaHit(text, match.index, match.index + match[0].length, bytes);
    if (hit) hits.push(hit);
  }
  for (const match of text.matchAll(BYTE_ARRAY_64)) {
    const numbers = match[0].slice(1, -1).split(',').map(Number);
    if (numbers.some((n) => n > 255)) continue;
    const hit = await solanaHit(text, match.index, match.index + match[0].length, new Uint8Array(numbers));
    if (hit) hits.push(hit);
  }
  return hits;
}

// ---- PEM, OpenSSH and PGP private keys ----------------------------------------------------------

const PEM_BEGIN = /-----BEGIN ((?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?)-----/g;
const PEM_BODY_LINE = /^\s*(?:[A-Za-z0-9+/=]{8,}|[A-Za-z-]+: .*)\s*$/;
// base64 of "openssh-key-v1\0" + cipher "none": an OpenSSH key with no passphrase.
const OPENSSH_UNENCRYPTED = 'b3BlbnNzaC1rZXktdjEAAAAABG5vbmU';

export function findPemKeys(text: string): Hit[] {
  const hits: Hit[] = [];
  for (const match of text.matchAll(PEM_BEGIN)) {
    const label = match[1] ?? 'PRIVATE KEY';
    const start = match.index;
    const bodyStart = start + match[0].length;
    const endMarker = `-----END ${label}-----`;
    const endAt = text.indexOf(endMarker, bodyStart);
    let bodyEnd: number;
    let end: number;
    if (endAt !== -1 && endAt - bodyStart < 64_000) {
      bodyEnd = endAt;
      end = endAt + endMarker.length;
    } else {
      // No END line (a truncated paste): take the base64 lines that follow.
      let cursor = bodyStart;
      let started = false;
      bodyEnd = bodyStart;
      for (const line of text.slice(bodyStart).split('\n')) {
        if (PEM_BODY_LINE.test(line)) {
          started = true;
          bodyEnd = cursor + line.length;
        } else if (started || line.trim() !== '') break;
        cursor += line.length + 1;
      }
      end = bodyEnd;
    }
    const body = text.slice(bodyStart, bodyEnd);
    const compact = body.replace(/\s/g, '');
    const lines = body.split('\n').filter((line) => line.trim()).length;
    const ssh = label.includes('OPENSSH');
    const pgp = label.includes('PGP');
    const encrypted =
      label.includes('ENCRYPTED') ||
      body.includes('Proc-Type: 4,ENCRYPTED') ||
      (ssh && !compact.startsWith(OPENSSH_UNENCRYPTED));
    const complete = compact.length >= 64;
    hits.push({
      type: ssh ? 'ssh-private-key' : pgp ? 'pgp-private-key' : 'pem-private-key',
      label: ssh ? 'SSH private key' : pgp ? 'PGP private key' : 'Private key (PEM)',
      start,
      end,
      secret: compact,
      preview: `${match[0]} … ${lines} line${lines === 1 ? '' : 's'} hidden`,
      confidence: complete ? 'high' : 'low',
      note: !complete
        ? 'Looks like a private key block, but too short to be a whole key.'
        : pgp
          ? null
          : encrypted
            ? 'Protected by a passphrase, which slows an attacker down. Still replace it.'
            : 'Not protected by a passphrase.',
      fix: ssh ? SSH_FIX : pgp ? PGP_FIX : PEM_FIX,
    });
  }
  return hits;
}

// ---- API keys from src/data/rules.json ----------------------------------------------------------

interface Rule {
  id: string;
  label: string;
  pattern: string;
  prefix?: string;
  flags?: string;
  group?: number;
  mixed?: boolean;
  check?: 'jwt' | 'jwt-service-role';
  confidence: Confidence;
  note?: string;
  revoke?: string;
  steps: readonly string[];
}

export const RULES = rulesFile.rules as unknown as readonly Rule[];

const COMPILED = RULES.map((rule) => ({
  rule,
  re: new RegExp(rule.pattern, `g${rule.group ? 'd' : ''}${rule.flags ?? ''}`),
  prefix: rule.prefix ? new RegExp(rule.prefix) : null,
}));

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function checkJwt(
  token: string,
  mode: 'jwt' | 'jwt-service-role',
): Pick<Hit, 'confidence' | 'note'> | 'default' | null {
  const [header, payload] = token.split('.').slice(0, 2).map(base64UrlJson);
  if (!isRecord(header) || typeof header.alg !== 'string' || !isRecord(payload)) return null;
  if (mode === 'jwt-service-role') return payload.role === 'service_role' ? 'default' : null;
  // Supabase anon keys are public by design: every visitor's browser holds one.
  if (payload.role === 'anon') return null;
  if (typeof payload.exp === 'number' && payload.exp * 1000 < Date.now()) {
    return {
      confidence: 'low',
      note: `Expired on ${new Date(payload.exp * 1000).toISOString().slice(0, 10)}.`,
    };
  }
  return 'default';
}

export function findApiKeys(text: string): Hit[] {
  const hits: Hit[] = [];
  for (const { rule, re, prefix } of COMPILED) {
    for (const match of text.matchAll(re)) {
      const span = rule.group ? match.indices?.[rule.group] : [match.index, match.index + match[0].length];
      if (!span) continue;
      const [start, end] = span;
      const secret = text.slice(start, end);
      if (rule.mixed && !(/[a-z]/.test(secret) && /[A-Z]/.test(secret) && /\d/.test(secret))) continue;
      let confidence = rule.confidence;
      let note = rule.note ?? null;
      if (rule.check) {
        const verdict = checkJwt(secret, rule.check);
        if (!verdict) continue;
        if (verdict !== 'default') ({ confidence, note } = verdict);
      }
      if (secret.includes('EXAMPLE')) {
        confidence = 'low';
        note = 'A documentation example, not a live key.';
      }
      hits.push({
        type: rule.id,
        label: rule.label,
        start,
        end,
        secret,
        preview: mask(secret, prefix?.exec(secret)?.[0].length ?? 0),
        confidence,
        note,
        fix: { url: rule.revoke ?? null, steps: [...rule.steps, ...ROTATE_TAIL] },
      });
    }
  }
  return hits;
}
