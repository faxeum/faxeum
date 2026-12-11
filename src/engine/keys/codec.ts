export type Bytes = Uint8Array<ArrayBuffer>;

export async function sha256(data: Bytes): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', data));
}

export const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const BASE58_INDEX = new Map([...BASE58_ALPHABET].map((char, i) => [char, i]));

export function base58Decode(text: string): Bytes | null {
  let zeros = 0;
  while (zeros < text.length && text[zeros] === '1') zeros++;
  // log(58) / log(256) is about 0.733: an upper bound on the decoded size.
  const size = Math.ceil(((text.length - zeros) * 733) / 1000) + 1;
  const b256 = new Uint8Array(size);
  let length = 0;
  for (let i = zeros; i < text.length; i++) {
    let carry = BASE58_INDEX.get(text.charAt(i));
    if (carry === undefined) return null;
    let j = 0;
    for (let k = size - 1; (carry !== 0 || j < length) && k >= 0; k--, j++) {
      carry += 58 * (b256[k] ?? 0);
      b256[k] = carry % 256;
      carry = Math.floor(carry / 256);
    }
    length = j;
  }
  let start = size - length;
  while (start < size && b256[start] === 0) start++;
  const out = new Uint8Array(zeros + size - start);
  out.set(b256.subarray(start), zeros);
  return out;
}

/** Decodes base58 and checks its 4-byte double-SHA-256 checksum. Returns the payload, or null. */
export async function base58check(text: string): Promise<Bytes | null> {
  const raw = base58Decode(text);
  if (!raw || raw.length < 5) return null;
  const payload = raw.slice(0, -4);
  const check = await sha256(await sha256(payload));
  for (let i = 0; i < 4; i++) if (check[i] !== raw[raw.length - 4 + i]) return null;
  return payload;
}

function base64UrlToBytes(text: string): Bytes {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function bytesToBase64Url(bytes: Bytes): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** Decodes one base64url JSON segment (as in a JWT). Returns null when it is not JSON. */
export function base64UrlJson(segment: string): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(base64UrlToBytes(segment)));
  } catch {
    return null;
  }
}

// PKCS#8 wrapper for a raw 32-byte Ed25519 seed (RFC 8410).
const PKCS8_ED25519 = [
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
];

async function ed25519PublicKey(seed: Bytes): Promise<string | undefined> {
  const pkcs8 = new Uint8Array([...PKCS8_ED25519, ...seed]);
  const key = await crypto.subtle.importKey('pkcs8', pkcs8, 'Ed25519', true, ['sign']);
  return (await crypto.subtle.exportKey('jwk', key)).x;
}

let ed25519Support: Promise<boolean> | undefined;

/**
 * Whether `pub` is the Ed25519 public key of `seed`: the test that tells a Solana secret key
 * (seed + public key) from a transaction signature of the same shape. Null when this browser
 * has no Ed25519 in WebCrypto.
 */
export async function ed25519PairMatches(seed: Bytes, pub: Bytes): Promise<boolean | null> {
  ed25519Support ??= ed25519PublicKey(new Uint8Array(32)).then(
    (x) => typeof x === 'string',
    () => false,
  );
  if (!(await ed25519Support)) return null;
  try {
    return (await ed25519PublicKey(seed)) === bytesToBase64Url(pub);
  } catch {
    return false;
  }
}
