import { describe, expect, test } from 'vitest';
import { budget } from '../budget';
import { findPrivate } from './find';
import { type Entry, mask, restore } from './swap';

const SEED = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const FAKE_KEY = ['sk', 'proj', `FAKE${'zQ4wE8rT2yU6'.repeat(4)}`].join('-');
const EVM = '0x52908400098527886E0F7030069857D2E4169EE7';
const WORDS = ['Sam Rivera', 'Atelier Norte'];

const TEXT = [
  'Hi, I am Sam Rivera from Atelier Norte.',
  'Mail sam@example.com or SAM@EXAMPLE.COM, or dana@example.com; call +44 20 7946 0958.',
  `Pay ${EVM}. My key: OPENAI_API_KEY=${FAKE_KEY}`,
  `Backup: ${SEED}`,
  'Thanks, Sam Rivera',
].join('\n');

const clean = async (text: string, words = WORDS, options?: Parameters<typeof mask>[2]) =>
  mask(text, await findPrivate(text, words), options);

describe('mask', () => {
  test('every value becomes a placeholder, numbered per kind in order of first appearance', async () => {
    const { clean: out, entries } = await clean(TEXT);
    expect(out).toBe(
      [
        'Hi, I am [NAME_1] from [NAME_2].',
        'Mail [EMAIL_1] or [EMAIL_1], or [EMAIL_2]; call [PHONE_1].',
        'Pay [WALLET_1]. My key: OPENAI_API_KEY=[KEY_1]',
        'Backup: [SEED_1]',
        'Thanks, [NAME_1]',
      ].join('\n'),
    );
    expect(entries.map((entry) => [entry.placeholder, entry.count])).toEqual([
      ['[NAME_1]', 2],
      ['[NAME_2]', 1],
      ['[EMAIL_1]', 2],
      ['[EMAIL_2]', 1],
      ['[PHONE_1]', 1],
      ['[WALLET_1]', 1],
      ['[KEY_1]', 1],
      ['[SEED_1]', 1],
    ]);
    // the same email in capitals is the same value; what goes back is how it was first written
    expect(entries[2]?.value).toBe('sam@example.com');
    for (const secret of [FAKE_KEY, SEED, EVM, 'sam@example.com', 'Sam Rivera'])
      expect(out).not.toContain(secret);
  });

  test('the parts put together give the clean text, and the original with the values', async () => {
    const { clean: out, parts } = await clean(TEXT);
    const join = (pick: (part: { entry: Entry; text: string }) => string) =>
      parts.map((part) => (typeof part === 'string' ? part : pick(part))).join('');
    expect(join((part) => part.entry.placeholder)).toBe(out);
    expect(join((part) => part.text)).toBe(TEXT);
  });

  test('a value let through stays as written; the others keep their numbers', async () => {
    const first = await clean(TEXT);
    const email = first.entries.find((entry) => entry.placeholder === '[EMAIL_1]');
    const kept = await clean(TEXT, WORDS, { keep: new Set([email?.id ?? '']) });
    expect(kept.clean).toContain('Mail sam@example.com or SAM@EXAMPLE.COM, or [EMAIL_2]');
    expect(kept.entries.find((entry) => entry.kept)?.placeholder).toBe('[EMAIL_1]');
  });

  test('cleaning again keeps every number, even when a new value comes first', async () => {
    const first = await clean(TEXT);
    const again = await clean(`Also ask Dana Okafor.\n${TEXT}`, [...WORDS, 'Dana Okafor'], {
      reuse: first.entries,
    });
    expect(again.clean.startsWith('Also ask [NAME_3].\nHi, I am [NAME_1] from [NAME_2].')).toBe(true);
  });

  test('placeholders the text already holds are never reused', async () => {
    const { clean: out } = await clean(`Template: [EMAIL_1] and KEY_2. Mine: sam@example.com, ${FAKE_KEY}`);
    expect(out).toBe('Template: [EMAIL_1] and KEY_2. Mine: [EMAIL_2], [KEY_3]');
  });

  test('a name written another way is the same name: accents, apostrophes, a hyphen', async () => {
    const text = "Zoe\u0301 O'Brien-Smith wrote. Zoé O’Brien Smith again.";
    const { clean: out, entries } = await clean(text, ["Zoé O'Brien-Smith"]);
    expect(out).toBe('[NAME_1] wrote. [NAME_1] again.');
    expect(entries.map((entry) => [entry.placeholder, entry.count])).toEqual([['[NAME_1]', 2]]);
  });

  test('a text with nothing to swap comes back as it is', async () => {
    const text = 'Me: a name for a golden retriever?';
    expect(await clean(text)).toEqual({ clean: text, entries: [], parts: [text] });
  });
});

describe('restore', () => {
  test('a clean text comes back as the original', async () => {
    const text = TEXT.replace('SAM@EXAMPLE.COM', 'sam@example.com');
    const { clean: out, entries } = await clean(text);
    const back = restore(out, entries);
    expect(back.text).toBe(text);
    expect(back.restored).toBe(10);
    expect(back.unknown).toEqual([]);
  });

  test('survives what models do to placeholders', async () => {
    const { entries } = await clean(TEXT);
    const answer = [
      'Dear **[NAME_1]**,', // bold
      'I wrote to [email_1] and `[EMAIL_2]`.', // case, code
      'Call [[PHONE_1]] or {PHONE_1} or {{PHONE_1}}.', // doubled and curly brackets
      'Escaped: \\[NAME\\_2\\], spaced: [ NAME_1 ], dashed: [Name-2], no underscore: [NAME 1].',
      'Bare: KEY_1, in parentheses (WALLET_1), in angle brackets <EMAIL_1>.',
      "Possessive: [NAME_1]'s studio. Full width: 【NAME_2】.",
    ].join('\n');
    const back = restore(answer, entries);
    expect(back.text).toBe(
      [
        'Dear **Sam Rivera**,',
        'I wrote to sam@example.com and `dana@example.com`.',
        'Call +44 20 7946 0958 or +44 20 7946 0958 or +44 20 7946 0958.',
        'Escaped: Atelier Norte, spaced: Sam Rivera, dashed: Atelier Norte, no underscore: Sam Rivera.',
        `Bare: ${FAKE_KEY}, in parentheses (${EVM}), in angle brackets <sam@example.com>.`,
        "Possessive: Sam Rivera's studio. Full width: Atelier Norte.",
      ].join('\n'),
    );
    expect(back.restored).toBe(15);
  });

  test('every way the page says a placeholder may come back does come back', async () => {
    const { entries } = await clean(TEXT);
    // the list shown on the page while step 3 waits for an answer
    for (const variant of ['[EMAIL_1]', '[email_1]', '**[EMAIL_1]**', '{{EMAIL_1}}', '[Email-1]', 'EMAIL_1'])
      expect(restore(`to ${variant}.`, entries).text).toMatch(/^to (\*\*)?sam@example\.com(\*\*)?\.$/);
  });

  test('lists the placeholders it did not make, and leaves them in place', async () => {
    const { entries } = await clean(TEXT);
    const back = restore('Also [EMAIL_3], [email_3] again, [LINK_1] and [NAME_12].', entries);
    expect(back.text).toBe('Also [EMAIL_3], [email_3] again, [LINK_1] and [NAME_12].');
    expect(back.unknown).toEqual(['[EMAIL_3]', '[LINK_1]', '[NAME_12]']);
    expect(back.restored).toBe(0);
  });

  test('leaves prose and other words alone', async () => {
    const { entries } = await clean(TEXT);
    const answer = 'Add key 1 to card 2, NAME1 is a field, MYEMAIL_1 and EMAIL_1x and email-1 stay.';
    const back = restore(answer, entries);
    expect(back.text).toBe(answer);
    expect(back.unknown).toEqual([]);
  });

  test('a value let through after the clean text went out still comes back', async () => {
    const first = await clean(TEXT);
    const phone = first.entries.find((entry) => entry.kind === 'phone');
    const kept = await clean(TEXT, WORDS, { keep: new Set([phone?.id ?? '']) });
    const back = restore('Call [PHONE_1], [NAME_1].', kept.entries);
    expect(back.text).toBe('Call +44 20 7946 0958, Sam Rivera.');
    expect(back.unknown).toEqual([]);
  });

  test('the brackets the text put around a value stay when it comes back', async () => {
    const text = 'Write [Sam Rivera](mailto:sam@example.com), {Atelier Norte} or http://[2a02:1810::5]:443/.';
    const { clean: out, entries } = await clean(text);
    expect(out).toBe('Write [[NAME_1]](mailto:[EMAIL_1]), {[NAME_2]} or http://[[IP_1]]:443/.');
    expect(restore(out, entries).text).toBe(text);
    // the same answer in Markdown's escapes, and a placeholder the model wrapped itself
    expect(restore('\\[\\[NAME\\_1\\]\\] and [[EMAIL_1]]', entries).text).toBe(
      '\\[Sam Rivera\\] and sam@example.com',
    );
  });

  test('CRLF and unicode survive the round trip', async () => {
    const text = 'Olá 👋 Zoë Ångström,\r\nescreve para zoë@exämple.pt 🙂\r\nou liga +351 912 345 678.\r\n';
    const { clean: out, entries } = await clean(text, ['Zoë Ångström']);
    expect(out).toBe('Olá 👋 [NAME_1],\r\nescreve para [EMAIL_1] 🙂\r\nou liga [PHONE_1].\r\n');
    expect(restore(out, entries).text).toBe(text);
  });

  test('a long answer restores quickly', async () => {
    const { entries } = await clean(TEXT);
    const answer = 'Thanks [NAME_1], I mailed **[EMAIL_1]** and called [phone_1].\n'.repeat(5_000);
    const started = performance.now();
    const back = restore(answer, entries);
    expect(performance.now() - started).toBeLessThan(budget(500));
    expect(back.restored).toBe(15_000);
  });
});
