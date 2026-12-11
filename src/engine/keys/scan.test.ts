import { afterEach, describe, expect, test, vi } from 'vitest';
import { budget } from '../budget';
import vectors from './bip39-vectors.json';
import { BASE58_ALPHABET, base58Decode, sha256 } from './codec';
import { RULES } from './detect';
import { type Finding, findSecrets, redact } from './scan';

// Obviously fake values, built at run time so no secret-shaped string sits in the source.
const MIX = 'aB3xY7kQ9mZ2';
const fake = (length: number) =>
  `FAKE${Array.from({ length: length - 4 }, (_, i) => MIX[i % MIX.length]).join('')}`;
// Starts with "fa4e" (fake); the rest never repeats with a period that divides 64.
const fakeHex = (length: number) =>
  `fa4e${Array.from({ length: length - 4 }, (_, i) => (((i * 5 + 3) % 17) % 16).toString(16)).join('')}`;
const b64url = (value: object) =>
  btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const jwt = (payload: object) => `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(payload)}.${fake(43)}`;

function base58Encode(bytes: Uint8Array): string {
  let n = BigInt(`0x${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('') || '0'}`);
  let out = '';
  while (n > 0n) {
    out = BASE58_ALPHABET[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const byte of bytes) {
    if (byte !== 0) break;
    out = `1${out}`;
  }
  return out;
}

async function base58checkEncode(payload: Uint8Array<ArrayBuffer>): Promise<string> {
  const check = await sha256(await sha256(payload));
  return base58Encode(new Uint8Array([...payload, ...check.slice(0, 4)]));
}

const only = async (text: string) => {
  const findings = await findSecrets(text);
  expect(findings).toHaveLength(1);
  return findings[0] as Finding;
};

const FAKE_KEYS: Record<string, string> = {
  anthropic: `sk-ant-api03-${fake(93)}AA`,
  openrouter: `sk-or-v1-${fakeHex(64)}`,
  openai: `sk-proj-${fake(74)}T3BlbkFJ${fake(74)}`,
  perplexity: `pplx-${fake(48)}`,
  github: `ghp_${fake(36)}`,
  'github-fine-grained': `github_pat_${fake(82)}`,
  gitlab: `glpat-${fake(20)}`,
  'stripe-live': `sk_live_${fake(24)}`,
  'stripe-test': `sk_test_${fake(24)}`,
  'stripe-webhook': `whsec_${fake(32)}`,
  'slack-token': `xoxb-1234567890-1234567890-${fake(24)}`,
  'slack-webhook': `https://hooks.slack.com/services/T00000000/B00000000/${fake(24)}`,
  'telegram-bot': `123456789:A${fake(34)}`,
  'discord-bot': `M${fake(25)}.${fake(6)}.${fake(27)}`,
  'discord-webhook': `https://discord.com/api/webhooks/123456789012345678/${fake(68)}`,
  'twilio-api-key': `SK${fakeHex(32)}`,
  sendgrid: `SG.${fake(22)}.${fake(43)}`,
  mailgun: `key-${fakeHex(32)}`,
  huggingface: `hf_${fake(34)}`,
  replicate: `r8_${fake(37)}`,
  groq: `gsk_${fake(52)}`,
  xai: `xai-${fake(80)}`,
  npm: `npm_${fake(36)}`,
  pypi: `pypi-AgEIcHlwaS5vcmc${fake(60)}`,
  'supabase-secret': `sb_secret_${fake(32)}`,
  'aws-access-key': 'AKIAFAKEFAKEFAKEFAKE',
  'google-api-key': `AIza${fake(35)}`,
  'supabase-service-role': jwt({ iss: 'supabase', role: 'service_role' }),
  jwt: jwt({ sub: 'fake-user', exp: 4102444800 }),
};

// Rules that need words around the secret: [text before, secret].
const IN_CONTEXT: Record<string, [string, string]> = {
  'twilio-auth-token': ['TWILIO_AUTH_TOKEN=', fakeHex(32)],
  'mailgun-v2': ['mailgun api key: ', `${fakeHex(32)}-${fakeHex(8)}-${fakeHex(8)}`],
  'aws-secret-key': ['aws_secret_access_key = ', fake(40)],
};

afterEach(() => vi.restoreAllMocks());

describe('rules.json', () => {
  test('every rule is well formed and has a test key', () => {
    const ids = RULES.map((rule) => rule.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const rule of RULES) {
      expect(() => new RegExp(rule.pattern, rule.flags)).not.toThrow();
      expect(['high', 'medium', 'low']).toContain(rule.confidence);
      expect(rule.steps.length).toBeGreaterThan(0);
      if (rule.revoke) expect(rule.revoke).toMatch(/^https:\/\//);
      expect(rule.id in FAKE_KEYS || rule.id in IN_CONTEXT).toBe(true);
    }
  });
});

describe('API keys', () => {
  test.each(Object.entries(FAKE_KEYS))('%s', async (id, key) => {
    const text = `please fix my script, it fails with\n  KEY="${key}"\nthanks`;
    const finding = await only(text);
    expect(finding.type).toBe(id);
    const [position] = finding.positions;
    expect(text.slice(position?.start, position?.end)).toBe(key);
    expect(position?.line).toBe(2);
    expect(finding.preview).not.toContain(key);
    expect(finding.preview.length).toBeLessThan(key.length);
    expect(finding.fix.steps.length).toBeGreaterThan(1);
  });

  test.each(Object.entries(IN_CONTEXT))('%s, from the words around it', async (id, [before, secret]) => {
    const text = `${before}${secret}`;
    const finding = await only(text);
    expect(finding.type).toBe(id);
    expect(text.slice(finding.positions[0]?.start, finding.positions[0]?.end)).toBe(secret);
    expect(finding.preview).not.toContain(secret);
  });

  test('a documentation example is flagged as one', async () => {
    const finding = await only('aws_access_key_id = AKIAIOSFODNN7EXAMPLE');
    expect(finding).toMatchObject({ type: 'aws-access-key', confidence: 'low' });
    expect(finding.note).toContain('documentation example');
  });

  test('a Supabase anon key is public by design and skipped', async () => {
    expect(await findSecrets(jwt({ iss: 'supabase', role: 'anon' }))).toEqual([]);
  });

  test('an expired session token is reported as expired', async () => {
    const finding = await only(jwt({ sub: 'fake-user', exp: 1700000000 }));
    expect(finding).toMatchObject({ type: 'jwt', confidence: 'low', note: 'Expired on 2023-11-14.' });
  });

  test('an AWS secret needs upper case, lower case and digits', async () => {
    expect(await findSecrets(`aws secret: ${'a'.repeat(40)}`)).toEqual([]);
  });
});

describe('EVM private keys', () => {
  const key = `0x${fakeHex(64)}`;

  test('found when the words around it say key', async () => {
    for (const text of [`PRIVATE_KEY=${key}`, `const wallet = new ethers.Wallet("${key}")`]) {
      expect(await only(text)).toMatchObject({ type: 'evm-private-key', confidence: 'high' });
    }
  });

  test('transaction hashes are not keys', async () => {
    for (const text of [
      `why did tx ${key} fail?`,
      `https://etherscan.io/tx/${key}`,
      `{"blockHash": "${key}"}`,
      key,
    ]) {
      expect(await findSecrets(text)).toEqual([]);
    }
  });

  test('a hash beside a wallet name and a transfer is the transfer, not a key', async () => {
    const text = `I sent 0.5 ETH from MetaMask to Binance and the transfer ${key} still hasn't arrived.`;
    expect(await findSecrets(text)).toEqual([]);
  });

  test('a wallet name alone: high without 0x (how wallets export keys), medium with it', async () => {
    expect(await only(`what MetaMask showed me: ${fakeHex(64)}`)).toMatchObject({ confidence: 'high' });
    expect(await only(`what MetaMask showed me: ${key}`)).toMatchObject({ confidence: 'medium' });
  });

  test('bare hex without 0x is reported at low confidence', async () => {
    expect(await only(fakeHex(64))).toMatchObject({ type: 'evm-private-key', confidence: 'low' });
  });

  test('values outside the curve, and patterns, are skipped', async () => {
    for (const hex of ['f'.repeat(64), 'ab'.repeat(32), `${'f'.repeat(32)}${'e'.repeat(32)}`]) {
      expect(await findSecrets(`private key: ${hex}`)).toEqual([]);
    }
  });

  test('64 hex inside a longer key is left to that key', async () => {
    expect((await only(`private key ${FAKE_KEYS.openrouter}`)).type).toBe('openrouter');
  });
});

describe('Bitcoin', () => {
  const secret = Uint8Array.from({ length: 32 }, (_, i) => (i * 37 + 11) % 256);

  test('WIF, compressed and not, mainnet and testnet', async () => {
    for (const [version, compressed] of [
      [0x80, false],
      [0x80, true],
      [0xef, true],
    ] as const) {
      const wif = await base58checkEncode(new Uint8Array([version, ...secret, ...(compressed ? [1] : [])]));
      const finding = await only(`my old key ${wif} still works?`);
      expect(finding).toMatchObject({ type: 'bitcoin-wif', confidence: 'high' });
      expect(finding.preview).not.toContain(wif);
    }
  });

  test('WIF with a broken checksum is ignored', async () => {
    const wif = await base58checkEncode(new Uint8Array([0x80, ...secret]));
    const broken = wif.slice(0, -1) + (wif.endsWith('a') ? 'b' : 'a');
    expect(await findSecrets(broken)).toEqual([]);
  });

  const xprvs = (vectors.english as string[][]).map((v) => v[3] as string);

  test.each(xprvs.slice(0, 6))('xprv from the official vectors: %s', async (xprv) => {
    expect(await only(xprv)).toMatchObject({ type: 'bitcoin-xprv', confidence: 'high' });
  });

  test('yprv, zprv and tprv encodings', async () => {
    const payload = (await import('./codec')).base58check(xprvs[0] as string);
    const raw = (await payload) as Uint8Array<ArrayBuffer>;
    for (const version of [0x049d7878, 0x04b2430c, 0x04358394]) {
      const copy = raw.slice();
      new DataView(copy.buffer).setUint32(0, version);
      expect(await only(await base58checkEncode(copy))).toMatchObject({
        type: 'bitcoin-xprv',
        confidence: 'high',
      });
    }
  });

  test('an xprv with a broken checksum: looks like one, checksum fails', async () => {
    const xprv = xprvs[0] as string;
    const broken = `${xprv.slice(0, 50)}${xprv[50] === 'a' ? 'b' : 'a'}${xprv.slice(51)}`;
    const finding = await only(broken);
    expect(finding).toMatchObject({ type: 'bitcoin-xprv', confidence: 'low' });
    expect(finding.note).toContain('checksum fails');
  });
});

describe('Solana', () => {
  async function keypair(): Promise<Uint8Array<ArrayBuffer>> {
    const pair = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair;
    const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
    const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
    return new Uint8Array([...pkcs8.slice(-32), ...pub]);
  }

  test('a base58 secret key is checked as a real key pair', async () => {
    const secret = base58Encode(await keypair());
    const finding = await only(`phantom export: ${secret}`);
    expect(finding).toMatchObject({ type: 'solana-secret-key', confidence: 'high' });
    expect(finding.preview).not.toContain(secret);
  });

  test('a JSON array of 64 numbers (id.json) is checked the same way', async () => {
    const finding = await only(`[${(await keypair()).join(',')}]`);
    expect(finding).toMatchObject({ type: 'solana-secret-key', confidence: 'high' });
    expect(finding.preview).toMatch(/^\[\d{1,2}…\] \(64 numbers\)$/);
  });

  test('a key whose first number has one digit shows just that digit', async () => {
    let pair = await keypair();
    while ((pair[0] ?? 0) >= 10) pair = await keypair();
    const finding = await only(`[${pair.join(',')}]`);
    expect(finding.preview).toBe(`[${pair[0]}…] (64 numbers)`);
  });

  test('a transaction signature of the same shape is not a key', async () => {
    const signature = base58Encode(Uint8Array.from({ length: 64 }, (_, i) => (i * 53 + 7) % 256));
    expect(base58Decode(signature)).toHaveLength(64);
    expect(await findSecrets(`tx ${signature} confirmed`)).toEqual([]);
    expect(await findSecrets(`[${Array.from({ length: 64 }, (_, i) => i).join(', ')}]`)).toEqual([]);
  });
});

describe('PEM and SSH keys', () => {
  const body = (start: string) =>
    [start + fake(70 - start.length), fake(70), fake(70), `${fake(20)}==`].join('\n');

  test('an OpenSSH key without a passphrase', async () => {
    const pem = `-----BEGIN OPENSSH PRIVATE KEY-----\n${body('b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQ')}\n-----END OPENSSH PRIVATE KEY-----`;
    const finding = await only(`can you fix my ssh config?\n${pem}\n`);
    expect(finding).toMatchObject({
      type: 'ssh-private-key',
      confidence: 'high',
      note: 'Not protected by a passphrase.',
    });
    expect(finding.preview).toBe('-----BEGIN OPENSSH PRIVATE KEY----- … 4 lines hidden');
  });

  test('an RSA key, an encrypted key, a PGP key, and a truncated paste', async () => {
    const rsa = `-----BEGIN RSA PRIVATE KEY-----\n${body('MIIEowIBAAKCAQEA')}\n-----END RSA PRIVATE KEY-----`;
    const encrypted = `-----BEGIN ENCRYPTED PRIVATE KEY-----\n${body('MIIFHDBOBgkq')}\n-----END ENCRYPTED PRIVATE KEY-----`;
    const pgp = `-----BEGIN PGP PRIVATE KEY BLOCK-----\n\n${body('lQOYBF')}\n-----END PGP PRIVATE KEY BLOCK-----`;
    const truncated = `-----BEGIN PRIVATE KEY-----\n${body('MIIEvQIBADAN')}\n\nand then it cut off`;
    expect(await only(rsa)).toMatchObject({
      type: 'pem-private-key',
      note: 'Not protected by a passphrase.',
    });
    expect((await only(encrypted)).note).toContain('Protected by a passphrase');
    expect(await only(pgp)).toMatchObject({ type: 'pgp-private-key', confidence: 'high' });
    const cut = await only(truncated);
    expect(cut.type).toBe('pem-private-key');
    expect(truncated.slice(cut.positions[0]?.start, cut.positions[0]?.end)).not.toContain('cut off');
  });

  test('a placeholder block is reported as too short', async () => {
    const finding = await only('-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----');
    expect(finding.confidence).toBe('low');
  });
});

describe('findSecrets', () => {
  const [, legal] = vectors.english[1] as [string, string];
  const chat = [
    'User: my wallet stopped syncing. seed is',
    legal,
    `and my openai key is ${FAKE_KEYS.openai}`,
    `oh and again: ${FAKE_KEYS.openai}`,
  ].join('\n');

  test('groups repeats of one secret and keeps their lines', async () => {
    const findings = await findSecrets(chat);
    expect(findings.map((f) => f.type)).toEqual(['seed-phrase', 'openai']);
    expect(findings[1]?.positions.map((p) => p.line)).toEqual([3, 4]);
  });

  test('no finding carries the secret, and the preview shows at most a quarter of it', async () => {
    const findings = await findSecrets(chat);
    const serialized = JSON.stringify(findings);
    expect(serialized).not.toContain(legal);
    expect(serialized).not.toContain(FAKE_KEYS.openai);
    const preview = findings[1]?.preview ?? '';
    expect(preview.replace('sk-proj-', '').replace('…', '').length).toBeLessThanOrEqual(6);
  });

  test('redact swaps each secret for its preview', async () => {
    const findings = await findSecrets(chat);
    const clean = redact(chat, findings);
    expect(clean).not.toContain(legal);
    expect(clean).not.toContain(FAKE_KEYS.openai);
    expect(clean).toContain('le•••• … 12 words hidden');
  });

  test('never writes to the console', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m));
    await findSecrets(chat);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

  test('scans a 2 MB paste quickly', async () => {
    const filler = 'The weather is lovely today and the meeting moved to Tuesday.\n'.repeat(32_000);
    const started = performance.now();
    const findings = await findSecrets(`${filler}${chat}\n${filler}`);
    expect(findings).toHaveLength(2);
    expect(performance.now() - started).toBeLessThan(budget(5_000));
  });
});
