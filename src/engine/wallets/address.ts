import { base58check, base58Decode } from '../keys/codec';

/** Public wallet addresses: not secrets, but a chat that ties one to you is a privacy leak of its own. */
export type Chain = 'evm' | 'bitcoin' | 'solana' | 'ens';

export interface AddressHit {
  start: number;
  end: number;
  value: string;
  chain: Chain;
}

export const CHAIN_NAMES: Record<Chain, string> = {
  evm: 'Ethereum-style',
  bitcoin: 'Bitcoin',
  solana: 'Solana',
  ens: 'ENS name',
};

// Mixed-case EVM addresses carry an EIP-55 checksum, but checking it needs Keccak-256, which nothing here has; any
// 0x + 40 hex is taken as an address. 64-hex hashes and keys never match: the \b after 40 characters fails.
const EVM = /\b0x[0-9a-fA-F]{40}\b/g;
const BECH32 = /\b(?:bc|tb)1[02-9ac-hj-np-z]{8,87}\b/gi;
const BASE58_BTC = /\b[13][1-9A-HJ-NP-Za-km-z]{25,34}\b/g;
const BASE58_SOL = /\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/g;
const ENS = /\b[a-z0-9][a-z0-9-]{2,}(?:\.[a-z0-9-]+)*\.eth\b/gi;

const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const GENERATOR = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

function polymod(values: readonly number[]): number {
  let check = 1;
  for (const value of values) {
    const top = check >>> 25;
    check = ((check & 0x1ffffff) << 5) ^ value;
    for (let bit = 0; bit < 5; bit++) if ((top >>> bit) & 1) check ^= GENERATOR[bit] ?? 0;
  }
  return check;
}

/** BIP-173 (bech32, segwit v0) and BIP-350 (bech32m, v1+) checksums; one case only, as the BIPs require. */
export function isBech32Address(text: string): boolean {
  if (text !== text.toLowerCase() && text !== text.toUpperCase()) return false;
  const lower = text.toLowerCase();
  const split = lower.lastIndexOf('1');
  const hrp = lower.slice(0, split);
  if (hrp !== 'bc' && hrp !== 'tb') return false;
  const data = [...lower.slice(split + 1)].map((char) => BECH32_CHARSET.indexOf(char));
  if (data.length < 7 || data.some((value) => value < 0)) return false;
  const expanded = [
    ...[...hrp].map((c) => c.charCodeAt(0) >> 5),
    0,
    ...[...hrp].map((c) => c.charCodeAt(0) & 31),
  ];
  const check = polymod([...expanded, ...data]);
  const version = data[0];
  return version === 0 ? check === 1 : check === 0x2bc830a3;
}

/** Base58Check with a mainnet pay-to-key-hash (0x00) or pay-to-script-hash (0x05) version byte. */
async function isBase58BitcoinAddress(text: string): Promise<boolean> {
  const payload = await base58check(text);
  return payload?.length === 21 && (payload[0] === 0x00 || payload[0] === 0x05);
}

/**
 * Solana addresses have no checksum: 32-44 Base58 characters that decode to exactly 32 bytes. Random ones mix digits,
 * capitals and small letters, so long words, all-digit numbers and identifiers without all three are left alone.
 */
function isSolanaAddress(text: string): boolean {
  if (!/\d/.test(text) || !/[A-Z]/.test(text) || !/[a-z]/.test(text)) return false;
  return base58Decode(text)?.length === 32;
}

/** Every wallet address in a text, in order. Where two patterns overlap, the first kind above wins. */
export async function findAddresses(text: string): Promise<AddressHit[]> {
  const hits: AddressHit[] = [];
  // The earlier patterns' hits in text order, searched by halving: one pattern's own matches never overlap, and
  // checking every hit for every match took over a second on a list of 48,000 addresses.
  let claimed: AddressHit[] = [];
  const taken = (start: number, end: number) => {
    let lo = 0;
    let hi = claimed.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((claimed[mid]?.end ?? 0) <= start) lo = mid + 1;
      else hi = mid;
    }
    return (claimed[lo]?.start ?? end) < end;
  };
  const add = (match: RegExpMatchArray, chain: Chain) => {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (!taken(start, end)) hits.push({ start, end, value: match[0], chain });
  };
  const claim = () => {
    claimed = [...hits].sort((a, b) => a.start - b.start);
  };
  for (const match of text.matchAll(EVM)) add(match, 'evm');
  claim();
  for (const match of text.matchAll(BECH32)) if (isBech32Address(match[0])) add(match, 'bitcoin');
  claim();
  for (const match of text.matchAll(BASE58_BTC))
    if (await isBase58BitcoinAddress(match[0])) add(match, 'bitcoin');
  claim();
  for (const match of text.matchAll(BASE58_SOL)) if (isSolanaAddress(match[0])) add(match, 'solana');
  claim();
  for (const match of text.matchAll(ENS)) add(match, 'ens');
  return hits.sort((a, b) => a.start - b.start);
}

/** The same address written two ways (EVM case, bech32 case) is one address. */
export const sameAddress = (a: string, b: string): boolean =>
  /^0x/i.test(a) || /^(?:bc|tb)1/i.test(a) || /\.eth$/i.test(a)
    ? a.toLowerCase() === b.toLowerCase()
    : a === b;

/** Short form for the screen: 0x5290…9EE7. */
export const shortAddress = (value: string): string =>
  value.length > 16 ? `${value.slice(0, 6)}…${value.slice(-4)}` : value;
