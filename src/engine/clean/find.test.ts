import { describe, expect, test } from 'vitest';
import { budget } from '../budget';
import { WORDLIST } from '../keys/bip39';
import vectors from '../keys/bip39-vectors.json';
import { BASE58_ALPHABET, type Bytes, sha256 } from '../keys/codec';
import { findAddresses } from '../wallets/address';
import { findPrivate, type Kind, wordPattern } from './find';

// Public test vectors and plainly fake values, built at run time so no key-shaped string sits in the source:
// the BIP-39 vector, EIP-55's and BIP-173's example addresses, the Bitcoin wiki's address, the USDC mint, the issuers'
// test cards, the IBAN registry's examples.
const SEED = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const FAKE_KEY = ['sk', 'proj', `FAKE${'zQ4wE8rT2yU6'.repeat(4)}`].join('-');
const EVM = '0x52908400098527886E0F7030069857D2E4169EE7';
const SEGWIT = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
const P2PKH = '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2';
const SOLANA = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

const found = async (text: string, words: string[] = []) =>
  (await findPrivate(text, words)).map((span) => [span.kind, span.value]);
const values = async (text: string, kind: Kind) =>
  (await findPrivate(text)).filter((span) => span.kind === kind).map((span) => span.value);

describe('keys, seeds and wallets come from the key finder and the address finder', () => {
  test('a seed phrase, an API key and an address, at their exact places', async () => {
    const text = `my backup:\n${SEED}\nOPENAI_API_KEY=${FAKE_KEY}\nsend to ${EVM} please`;
    const spans = await findPrivate(text);
    expect(spans.map((span) => [span.kind, span.label])).toEqual([
      ['seed', 'Seed phrase (12 words)'],
      ['key', 'OpenAI API key'],
      ['wallet', 'Ethereum-style address'],
    ]);
    for (const span of spans) expect(text.slice(span.start, span.end)).toBe(span.value);
    expect(spans.map((span) => span.value)).toEqual([SEED, FAKE_KEY, EVM]);
    // the screen gets the masked previews only
    expect(spans[0]?.preview).toBe('le•••• … 12 words hidden');
    expect(spans[1]?.preview).not.toContain(FAKE_KEY.slice(12));
    expect(spans[2]?.preview).toBe('0x5290…9EE7');
  });

  test('every seed phrase of a paste, a misspelt one too', async () => {
    const [a = '', b = '', c = ''] = (vectors.english as string[][])
      .map(([, mnemonic = '']) => mnemonic)
      .filter((mnemonic) => mnemonic.split(' ').length === 24)
      .slice(-3);
    const words = c.split(' ');
    const i = words.findIndex(
      (w) => w.length >= 6 && !/s$/.test(w.slice(0, -1)) && !WORDLIST.includes(w.slice(0, -1)),
    );
    const typo = words.with(i, (words[i] ?? '').slice(0, -1)).join(' ');
    expect(
      (await findPrivate(`three wallets:\n${a}\n${b}\n${typo}\n`)).map((span) => [span.label, span.value]),
    ).toEqual([
      ['Seed phrase (24 words)', a],
      ['Seed phrase (24 words)', b],
      ['Seed phrase (24 words)', typo],
    ]);
  });

  test('a list of 48,000 addresses, one a line, is quick', async () => {
    const text = `${EVM}\n`.repeat(48_000);
    const started = performance.now();
    expect(await values(text, 'wallet')).toHaveLength(48_000);
    expect(performance.now() - started).toBeLessThan(budget(1_000));
  });

  test('a long text is read in pieces, and finds every address the whole text holds, at the same place', async () => {
    // Commas, tabs, accents and line breaks end a piece; "-", "." and "_" never do, so no address is cut in two.
    const line = `${EVM}, ${SEGWIT};${P2PKH}\t${SOLANA} é vitalik.eth-${EVM} ${EVM}_x ${EVM}.${EVM}\r\n`;
    const text = line.repeat(Math.ceil(300_000 / line.length));
    const wallets = (await findPrivate(text)).filter((span) => span.kind === 'wallet');
    const whole = await findAddresses(text);
    expect(whole.length).toBeGreaterThan(6_000);
    expect(wallets.map((span) => [span.start, span.end])).toEqual(whole.map((hit) => [hit.start, hit.end]));
  });
});

describe('cards', () => {
  test.each([
    '4111 1111 1111 1111',
    '4111-1111-1111-1111',
    '4111111111111111',
    '3782 822463 10005',
    '5555555555554444',
  ])('%s', async (card) => {
    expect(await found(`charge ${card} today`)).toEqual([['card', card]]);
  });

  test('a card followed by its CVV or expiry is still the card alone', async () => {
    expect(await values('card 4111 1111 1111 1111 123 thanks', 'card')).toEqual(['4111 1111 1111 1111']);
    expect(await values('card 4111 1111 1111 1111 12/27', 'card')).toEqual(['4111 1111 1111 1111']);
  });

  test('a failed Luhn check, a long id, a number in a word and single-digit groups are not cards', async () => {
    for (const text of [
      'card 4111 1111 1111 1112',
      'ticket 1234567890123456',
      'id 41111111111111111111111111',
      'hash a4111111111111111f',
      'isbn 4-1-1-1-1-1-1-1-1-1-1-1-1-1-1-1',
    ])
      expect(await values(text, 'card')).toEqual([]);
  });

  test('the preview shows the last four digits', async () => {
    expect((await findPrivate('4111 1111 1111 1111'))[0]?.preview).toBe('…1111');
  });
});

describe('IBAN', () => {
  test.each([
    'GB82 WEST 1234 5698 7654 32',
    'DE89 3704 0044 0532 0130 00',
    'DE89370400440532013000',
    'NL91 ABNA 0417 1643 00',
    'FR14 2004 1010 0505 0001 3M02 606',
    'gb82west12345698765432',
  ])('%s', async (iban) => {
    expect(await found(`pay to ${iban}, thanks`)).toEqual([['iban', iban]]);
  });

  test('wrong check digits are not an IBAN', async () => {
    expect(await values('pay to GB82 WEST 1234 5698 7654 33', 'iban')).toEqual([]);
  });

  test('an IBAN followed by a word in capitals is still the IBAN alone', async () => {
    expect(await values('AT61 1904 3002 3457 3201 THEN SEND', 'iban')).toEqual(['AT61 1904 3002 3457 3201']);
  });
});

describe('emails', () => {
  test('ordinary, plus-tagged, unicode, and at the end of a sentence', async () => {
    const text = 'Write jane.doe+ai@example.com or josé.núñez@exämple.es. Or sam@sub.example.co.uk.';
    expect(await values(text, 'email')).toEqual([
      'jane.doe+ai@example.com',
      'josé.núñez@exämple.es',
      'sam@sub.example.co.uk',
    ]);
  });

  test('handles, decorators and addresses without a domain are not emails', async () => {
    expect(await values('ping @jane, use @Override, or root@localhost', 'email')).toEqual([]);
  });

  test('the preview keeps the domain', async () => {
    expect((await findPrivate('jane.doe@example.com'))[0]?.preview).toBe('ja…@example.com');
  });
});

describe('phone numbers', () => {
  test.each([
    '+44 20 7946 0958',
    '+1 (415) 555-0123',
    '+33 6 12 34 56 78',
    '+4917612345678',
    '+62 812-3456-7890',
    '(415) 555-0123',
    '415-555-0123',
    '415.555.0123',
    '1-800-555-0199',
    '020 7946 0958',
    '06 12 34 56 78',
    '0812-3456-7890',
    '0612345678',
    '(+34) 612 34 56 78',
    '+44 (0)20 7946 0958',
    '030 12345678',
    '0412 345 678',
  ])('%s', async (phone) => {
    expect(await found(`reach me at ${phone}.`)).toEqual([['phone', phone]]);
  });

  test('national numbers after a phone word: India, Singapore, Spain', async () => {
    for (const [text, phone] of [
      ['Mobile: 98765 43210', '98765 43210'],
      ['call me: 98765-43210', '98765-43210'],
      ['HP: 8123 4567', '8123 4567'],
      ['Telefon: 612 345 678', '612 345 678'],
      ['Ph: 9876543210', '9876543210'],
    ])
      expect(await values(text, 'phone')).toEqual([phone]);
  });

  test('a click-to-chat link holds a number', async () => {
    expect(await values('https://wa.me/447946095800 or t.me/+447946095800', 'phone')).toEqual([
      '447946095800',
      '447946095800',
    ]);
  });

  test('a bare run of digits counts only after a phone word', async () => {
    expect(await values('call me on 612 345 678', 'phone')).toEqual(['612 345 678']);
    expect(await values('my number is 4155550123', 'phone')).toEqual(['4155550123']);
    expect(await values('WhatsApp: 4155550123', 'phone')).toEqual(['4155550123']);
    expect(await values('order 4155550123 shipped', 'phone')).toEqual([]);
    expect(await values('612 345 678 rows', 'phone')).toEqual([]);
  });

  test('a number that runs into the next one keeps only its own groups', async () => {
    expect(await values('+44 20 7946 0958 2024', 'phone')).toEqual(['+44 20 7946 0958']);
  });

  test('a number in brackets is swapped whole, and the closing bracket stays', async () => {
    expect(await values('Jane (+44 20 7946 0958) and Sam (+4917612345678).', 'phone')).toEqual([
      '+44 20 7946 0958',
      '+4917612345678',
    ]);
    expect(await values('(+1 (415) 555-0123)', 'phone')).toEqual(['+1 (415) 555-0123']);
  });

  test('long runs of digits after a "+" or a 0 stay quick, and are not phones', async () => {
    const text = `+${'1'.repeat(40)} +1 ${'2'.repeat(40)} 0${'3'.repeat(31)}\n`.repeat(4_000);
    const started = performance.now();
    expect(await values(text, 'phone')).toEqual([]);
    expect(performance.now() - started).toBeLessThan(budget(1_000));
  });

  test.each([
    ['a date', 'due 2024-01-15 or 15.01.2024 or 01-15-2024, call 06.12.2024'],
    ['a time', 'at 10:30:45 or 12:00, 2024-01-15 10:30'],
    ['a version', 'version 10.15.7.1234, v1.2.3.45678, Chrome 120.0.6099.109'],
    ['an amount', '$1,234,567.89, € 12.345.678, 12 345 678 EUR, 1.234.567,00, USD 41555501230'],
    ['a hash', 'commit a3f5c9e1b2d4f6a8c0e2b4d6f8a0c2e4 and 0x1234567890'],
    ['an id', 'order #12345678, ticket 1733580000, /2024/01/15/12345678, user_12345678'],
    ['an IP address or a decimal', '192.168.100.200 and 3.14159265358 and 0.123456789'],
    ['an ISBN', 'isbn 978-3-16-148410-0'],
    ['a range of times or years', 'open 08.00-16.30, 09:00-17:00, 0800-1630, 9.00-17.00 in 2025-2026'],
    ['a range of dates', 'runs 01.01.2027-31.12.2027 or 01-01-2027-31-12-2027'],
    ['a count in groups of three', 'population 8 000 000 000'],
  ])('never %s', async (_what, text) => {
    expect(await values(text, 'phone')).toEqual([]);
  });

  test('the preview shows the last four digits', async () => {
    expect((await findPrivate('+44 20 7946 0958'))[0]?.preview).toBe('+…0958');
  });
});

describe('IP addresses', () => {
  test('public IPv4 and IPv6, at the end of a sentence too', async () => {
    const text = 'Server 8.8.8.8, backup 1.1.1.1. Also 2606:4700:4700::1111 and 2a00:1450:4001:82a::200e.';
    expect(await values(text, 'ip')).toEqual([
      '8.8.8.8',
      '1.1.1.1',
      '2606:4700:4700::1111',
      '2a00:1450:4001:82a::200e',
    ]);
  });

  test('home, office, loopback, documentation and special addresses are left alone', async () => {
    const text = [
      '192.168.1.1 10.0.0.5 172.16.0.1 127.0.0.1 0.0.0.0 169.254.1.1 100.64.0.1',
      '192.0.2.10 198.51.100.7 203.0.113.5 224.0.0.1 255.255.255.255',
      '2001:db8::1 fe80::1 ::1 fd00::1',
    ].join('\n');
    expect(await values(text, 'ip')).toEqual([]);
  });

  test('versions, times, MAC addresses, C++ and longer dotted runs are not addresses', async () => {
    const text = 'version 1.2.3.4, at 12:30:45, mac 00:1a:2b:3c:4d:5e, std::vector, a::b::c, 1.2.3.4.5';
    expect(await values(text, 'ip')).toEqual([]);
  });

  test('a version in four parts is not an address, a network is', async () => {
    const text = [
      'APP_VERSION=2.4.1.0, firmware 3.10.2.1, foo==1.2.3.4, AssemblyVersion("1.0.0.0"), see Section 4.2.1.3',
      'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    ].join('\n');
    expect(await values(text, 'ip')).toEqual([]);
    expect(await values('route 81.2.69.0/24 via 81.2.69.160', 'ip')).toEqual(['81.2.69.0', '81.2.69.160']);
  });
});

describe('links with a secret', () => {
  test.each([
    'https://api.example.com/v1/data?api_key=FAKE123&page=2',
    'https://example.com/callback#access_token=FAKEabc&state=xyz',
    'https://bucket.example.com/file.pdf?X-Amz-Signature=FAKE00',
    'https://example.com/reset?code=FAKE42',
    'https://example.com/hook?apiKey=FAKE9',
    'postgres://admin:FAKEpass@db.example.com:5432/app',
    'redis://:FAKEpass@cache.example.com:6379',
    'https://example.com/j/85012345678?passcode=FAKE4821',
    `https://eth-mainnet.g.alchemy.com/v2/FAKE${'aB3xY7kQ9mZ2'.repeat(2)}`,
    `https://mainnet.infura.io/v3/${'fa4e'.repeat(8)}`,
  ])('%s', async (link) => {
    expect(await found(`see ${link}.`)).toEqual([['url-secret', link]]);
  });

  test('a link in Markdown or bold ends where the link ends', async () => {
    expect(await values('[the file](https://example.com/f?token=FAKE1)', 'url-secret')).toEqual([
      'https://example.com/f?token=FAKE1',
    ]);
    expect(await values('**https://example.com/f?token=FAKE1**', 'url-secret')).toEqual([
      'https://example.com/f?token=FAKE1',
    ]);
  });

  test('links without a secret are left alone', async () => {
    const text = [
      'https://example.com/search?q=keyword&page=2',
      'https://jane@example.com/profile',
      'https://example.com/?monkey=1&keyboard=us',
      'https://example.com/?token=',
      'https://example.com/a(b)c',
    ].join(' ');
    expect(await values(text, 'url-secret')).toEqual([]);
    // a user name without a password isn't a secret, but it does point to someone: it goes as an email
    expect(await found(text)).toEqual([['email', 'jane@example.com']]);
  });

  test('the preview keeps the host and drops the password', async () => {
    const [span] = await findPrivate('postgres://admin:FAKEpass@db.example.com:5432/app');
    expect(span?.preview).toBe('postgres://db.example.com:5432/…');
  });
});

describe('the words you list', () => {
  test('any case, whole words, any spacing inside a name', async () => {
    const text = 'Sam Rivera wrote. SAM  RIVERA again,\nsam\nrivera. Samantha is someone else.';
    expect(await values(text, 'word')).toEqual([]);
    expect((await findPrivate(text, ['Sam Rivera'])).map((span) => span.value)).toEqual([
      'Sam Rivera',
      'SAM  RIVERA',
      'sam\nrivera',
    ]);
    expect(await found('Samantha and Samuel', ['Sam'])).toEqual([]);
  });

  test('longest first, so a full name is one span', async () => {
    expect(await found('Ask Sam Rivera, or Sam.', ['Sam', 'Sam Rivera'])).toEqual([
      ['word', 'Sam Rivera'],
      ['word', 'Sam'],
    ]);
  });

  test('accents, other scripts, names without spaces around them, and regex characters', async () => {
    const text = 'Zoë Ångström met 李明 here: 我叫李明。 She codes C++ at Acme (UK).';
    const words = ['zoë ångström', '李明', 'C++', 'Acme (UK)'];
    expect((await findPrivate(text, words)).map((span) => span.value)).toEqual([
      'Zoë Ångström',
      '李明',
      '李明',
      'C++',
      'Acme (UK)',
    ]);
  });

  test('a combining mark belongs to its letter, so a shorter name never cuts a word in half', async () => {
    expect(await found('Zoe\u0308 and Zoe', ['Zoe'])).toEqual([['word', 'Zoe']]);
    // Hindi: "Ram" is not the start of "Ramayan", whose next letter carries a vowel sign
    expect(await found('\u0930\u093e\u092e\u093e\u092f\u0923', ['\u0930\u093e\u092e'])).toEqual([]);
    expect(await found('\u0930\u093e\u092e \u0906\u092f\u093e', ['\u0930\u093e\u092e'])).toEqual([
      ['word', '\u0930\u093e\u092e'],
    ]);
  });

  test('accents written either way, any apostrophe, a hyphen or a space between the parts', async () => {
    const text = 'Zoe\u0301 met O’Brien, Jean Luc, jean\u2011luc and A\u030angstro\u0308m in Ångström.';
    const words = ['Zoé', "O'Brien", 'Jean-Luc', 'Ångström'];
    expect((await findPrivate(text, words)).map((span) => span.value)).toEqual([
      'Zoe\u0301',
      'O’Brien',
      'Jean Luc',
      'jean\u2011luc',
      'A\u030angstro\u0308m',
      'Ångström',
    ]);
    // and the other way round: a name typed with combining marks finds it written whole
    expect(await values('Zoé', 'word')).toEqual([]);
    expect((await findPrivate('Zoé', ['Zoe\u0301'])).map((span) => span.value)).toEqual(['Zoé']);
  });

  test('blank, one-letter and repeated words are ignored', async () => {
    expect(wordPattern(['', '  ', 'a'])).toBeNull();
    expect(wordPattern(['Sam', 'sam', ' SAM '])?.source.split('|')).toHaveLength(1);
  });
});

describe('overlaps', () => {
  test('a listed word inside an email goes with the email', async () => {
    expect(await found('write jane@acme.com', ['acme'])).toEqual([['email', 'jane@acme.com']]);
  });

  test('a key inside a link with a secret goes with the link', async () => {
    const link = `https://api.example.com/v1?key=${FAKE_KEY}`;
    expect(await found(`call ${link} now`)).toEqual([['url-secret', link]]);
  });

  test('two spans that overlap in part become one, named by the higher kind', async () => {
    expect(await found('Jane Doe@acme.com', ['Jane Doe'])).toEqual([['email', 'Jane Doe@acme.com']]);
  });

  test('a seed phrase that holds a listed word stays one seed phrase', async () => {
    expect(await found(SEED, ['winner'])).toEqual([['seed', SEED]]);
  });
});

describe('any text', () => {
  test('unicode and CRLF line ends keep every position exact', async () => {
    const text = `Hi 👋 Zoë,\r\nmail zoë@example.com\r\ncall +44 20 7946 0958 🙂\r\nwallet ${EVM}\r\n— Sam Rivera`;
    const spans = await findPrivate(text, ['Sam Rivera']);
    expect(spans.map((span) => span.kind)).toEqual(['email', 'phone', 'wallet', 'word']);
    for (const span of spans) expect(text.slice(span.start, span.end)).toBe(span.value);
  });

  test('nothing in plain prose', async () => {
    expect(
      await found('Me: a name for a golden retriever?\nAssistant: Biscuit. Meet at 10:30 on 2024-05-01.'),
    ).toEqual([]);
  });

  test('200,000 characters in under a second', async () => {
    const block = [
      'Me: write to jane.doe@example.com or call +44 20 7946 0958 about invoice 2024-01-15 (1,200 EUR).',
      `Pay to GB82 WEST 1234 5698 7654 32 or ${EVM}; card 4111 1111 1111 1111; server 8.8.8.8.`,
      'Assistant: Sure, Sam Rivera. The weather is lovely and the meeting moved to Tuesday at 10:30.\r\n',
    ].join('\n');
    const text = block.repeat(Math.ceil(200_000 / block.length)).slice(0, 200_000);
    const started = performance.now();
    const spans = await findPrivate(`${text}\n${SEED}\n${FAKE_KEY}`, ['Sam Rivera', 'Acme']);
    expect(performance.now() - started).toBeLessThan(budget(1_000));
    expect(spans.length).toBeGreaterThan(4_000);
    expect(spans.at(-1)?.kind).toBe('key');
  });
});

describe('passwords and secrets in a config file or a sentence', () => {
  // Made up here, so no secret-shaped string sits in the source.
  const PASS = ['Nw', 'q7', 'Tz', '4k', 'Lm', '9x'].join('');

  test.each([
    [`DB_PASSWORD=${PASS}`, PASS],
    [`  password: "${PASS}"`, PASS],
    [`{"user":"dana","password":"${PASS}"}`, PASS],
    [`JWT_SECRET: ${PASS}${PASS}`, `${PASS}${PASS}`],
    [`Authorization: Bearer ${PASS}${PASS}`, `${PASS}${PASS}`],
    [`mysql --password=${PASS} -h db`, PASS],
    [`Server=db;User Id=sa;Password=${PASS}!;`, `${PASS}!`],
    [`export SESSION_TOKEN=${PASS.toLowerCase()}`, PASS.toLowerCase()],
    [`My wifi password is ${PASS}.`, PASS],
    ['the PIN is 482913, and', '482913'],
    ['PIN code: 4821', '4821'],
  ])('%s', async (text, value) => {
    const spans = (await findPrivate(text)).filter((span) => span.kind === 'key');
    expect(spans.map((span) => [span.label, span.value])).toEqual([['Password or secret', value]]);
    expect(spans[0]?.preview).not.toContain(value.slice(0, 3));
  });

  test('placeholders, paths, types, code and plain words are left alone', async () => {
    const text = [
      'max_tokens: 128000',
      'author: Jonathan',
      'bypass=enabled_flag',
      'PWD=/Users/dana/app',
      'tokenizer: cl100k_base',
      `password: \${DB_PASSWORD}`,
      'secret: <your-secret>',
      'password: ********',
      'password: string;',
      'password = get_password()',
      'token = os.environ["API_TOKEN"]',
      'const secret = process.env.JWT_SECRET;',
      'api_key: YOUR_API_KEY',
      'sort_key: created_at',
      'Session: 2024-01-15',
      'The password is wrong again, and the PIN is 12.',
    ].join('\n');
    expect(await values(text, 'key')).toEqual([]);
  });
});

describe('account numbers', () => {
  test('digits right after "account", "acct" or "a/c"', async () => {
    const text = 'account number 0123456789, Acct #12345678 and A/C no. 12-3456-7890.';
    expect(await found(text)).toEqual([
      ['account', '0123456789'],
      ['account', '12345678'],
      ['account', '12-3456-7890'],
    ]);
    expect((await findPrivate('account 0123456789'))[0]?.preview).toBe('…6789');
  });

  test('dates, amounts and short numbers after "account" stay', async () => {
    const text =
      'account created 2024-01-15, account balance: 1 234 567 EUR, account 4 of 5, accounts 1234567';
    expect(await values(text, 'account')).toEqual([]);
  });
});

/** Base58Check, as Tron, Litecoin, Dogecoin and (in its own alphabet) XRP write an address. */
async function base58check(payload: number[], alphabet = BASE58_ALPHABET) {
  const bytes = [...payload, ...(await sha256(await sha256(Uint8Array.from(payload) as Bytes))).slice(0, 4)];
  let n = BigInt(`0x${bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('')}`);
  let out = '';
  for (; n > 0n; n /= 58n) out = alphabet[Number(n % 58n)] + out;
  return (alphabet[0] ?? '').repeat(bytes.findIndex((byte) => byte > 0)) + out;
}

/** Bech32 (BIP-173), as Cosmos chains write an address. */
function bech32(hrp: string, bytes: number[]) {
  const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  const data = Array.from({ length: Math.ceil((bytes.length * 8) / 5) }, (_, i) => {
    let value = 0;
    for (let bit = i * 5; bit < i * 5 + 5; bit++)
      value = value * 2 + (((bytes[bit >> 3] ?? 0) >> (7 - (bit & 7))) & 1);
    return value;
  });
  const codes = [...hrp].map((char) => char.charCodeAt(0));
  let check = 1;
  for (const value of [
    ...codes.map((c) => c >> 5),
    0,
    ...codes.map((c) => c & 31),
    ...data,
    0,
    0,
    0,
    0,
    0,
    0,
  ]) {
    const top = check >>> 25;
    check = ((check & 0x1ffffff) << 5) ^ value;
    [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3].forEach((g, bit) => {
      if ((top >>> bit) & 1) check ^= g;
    });
  }
  check ^= 1;
  const sum = [25, 20, 15, 10, 5, 0].map((shift) => (check >>> shift) & 31);
  return `${hrp}1${[...data, ...sum].map((value) => CHARSET[value]).join('')}`;
}

/** A TON address: flags, workchain, a 32-byte hash and a CRC-16, in base64url. */
function ton(hash: number[]) {
  const body = [0x51, 0, ...hash];
  let crc = 0;
  for (const byte of body) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++)
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return btoa(String.fromCharCode(...body, crc >> 8, crc & 255))
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

describe('wallet addresses on other chains', () => {
  const hash = (length: number, from: number) => Array.from({ length }, (_, i) => (from + i * 53) & 255);
  const XRP = 'rpshnaf39wBUDNEGHJKLM4PQRST7VWXYZ2bcdeCg65jkm8oFqi1tuvAxyz';

  test('Tron, Litecoin, Dogecoin, XRP, TON and Cosmos, each with its checksum', async () => {
    const addresses = [
      ['Tron address', await base58check([0x41, ...hash(20, 1)])],
      ['Litecoin address', await base58check([0x30, ...hash(20, 2)])],
      ['Dogecoin address', await base58check([0x1e, ...hash(20, 3)])],
      ['XRP address', await base58check([0, ...hash(20, 4)], XRP)],
      ['TON address', ton(hash(32, 5))],
      ['Wallet address', bech32('cosmos', hash(20, 6))],
    ];
    const text = addresses.map(([, address]) => `send to ${address}.`).join('\n');
    expect((await findPrivate(text)).map((span) => [span.label, span.value])).toEqual(addresses);
  });

  test('one character off fails the checksum, and the text stays', async () => {
    const tron = await base58check([0x41, ...hash(20, 1)]);
    const cosmos = bech32('cosmos', hash(20, 6));
    const off = (address: string) => `${address.slice(0, -1)}${address.endsWith('q') ? 'p' : 'q'}`;
    expect(await values(`send to ${off(tron)} or ${off(cosmos)}`, 'wallet')).toEqual([]);
  });
});
