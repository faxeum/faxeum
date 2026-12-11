import { expect, type Page, test } from '@playwright/test';
import { expectNothingSent, open, phrase, WORDLIST, watch } from './support';

// The official BIP-39 test vector and an obviously fake key, assembled here so no key-shaped string is committed.
const SEED = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const FAKE_KEY = ['sk', 'proj', `FAKE${'zQ4wE8rT2yU6'.repeat(4)}`].join('-');
const EMAIL = 'jane.doe@example.com';
const PHONE = '+44 20 7946 0958';
const ADDRESS = '0x52908400098527886E0F7030069857D2E4169EE7';
const NAME = 'Jane Doe';
const TEXT = [
  `Hi, I'm ${NAME}. Please write a polite reminder to my landlord.`,
  `Reply to ${EMAIL} or call ${PHONE}. The rent comes from ${ADDRESS}.`,
  `My bot's config: OPENAI_API_KEY=${FAKE_KEY}`,
  `Wallet backup: ${SEED}`,
].join('\n');
const PLACEHOLDERS = ['[NAME_1]', '[EMAIL_1]', '[PHONE_1]', '[WALLET_1]', '[KEY_1]', '[SEED_1]'];

type Probe = Window & { copied: string[] };

/**
 * The page may write the clipboard but never read it (Permissions-Policy), and WebKit can't grant the write in a
 * test. So the test records what the page hands to the clipboard and compares it with the text on the page.
 */
async function recordCopies(page: Page) {
  await page.addInitScript(() => {
    const clipboard = navigator.clipboard;
    const write = clipboard.writeText.bind(clipboard);
    (window as unknown as Probe).copied = [];
    clipboard.writeText = (text: string) => {
      (window as unknown as Probe).copied.push(text);
      return write(text).catch(() => undefined);
    };
  });
  await page
    .context()
    .grantPermissions(['clipboard-write'])
    .catch(() => undefined);
  return () => page.evaluate(() => (window as unknown as Probe).copied.at(-1));
}

test('/clean/ swaps keys, addresses, emails, phones and names for placeholders, and puts them back', async ({
  page,
}) => {
  const copied = await recordCopies(page);
  const watcher = await watch(page);
  await open(page, '/clean/');
  for (const field of ['input', 'word-input', 'answer'])
    await expect(page.getByTestId(field)).toHaveAttribute('spellcheck', 'false');
  await expect(page.getByTestId('restore')).toBeDisabled();

  watcher.start();
  await page.getByTestId('input').fill(TEXT);
  await page.getByTestId('word-input').fill(NAME);
  await page.getByTestId('word-input').press('Enter');
  await expect(page.getByTestId('word')).toHaveText([NAME]);
  await page.getByTestId('clean').click();

  // Focus follows the result, so a keyboard or screen reader lands on it.
  await expect(page.locator('section[aria-labelledby="send-title"]')).toBeFocused();
  const out = page.getByTestId('clean-text');
  await expect(out).toContainText('[SEED_1]');
  const clean = (await out.textContent()) ?? '';
  for (const placeholder of PLACEHOLDERS) expect(clean).toContain(placeholder);
  for (const value of [NAME, EMAIL, PHONE, ADDRESS, FAKE_KEY, FAKE_KEY.slice(12, 28), 'sausage'])
    expect(clean).not.toContain(value);
  expect(clean).toContain('Please write a polite reminder to my landlord.');
  await expect(page.getByTestId('swap-count')).toHaveText('6');
  await expect(page.getByTestId('swap')).toHaveCount(6);
  for (const preview of await page.getByTestId('swap-preview').allInnerTexts())
    expect(preview).not.toBe(FAKE_KEY);

  // The big button copies exactly the clean text on the page.
  const copy = page.locator('.send button.copy');
  await copy.click();
  await expect(copy).toHaveAttribute('data-state', 'done');
  expect(await copied()).toBe(clean);

  // A value let through stays as written, in the text and in the copy; taking it back hides it again.
  const phone = page
    .locator('[data-testid=swap][data-kind=phone]')
    .getByRole('button', { name: /Keep this one/ });
  await phone.click();
  await expect(phone).toHaveAttribute('aria-pressed', 'true');
  await expect(out).toContainText(PHONE);
  await expect(page.getByTestId('swap-count')).toHaveText('5');
  await copy.click();
  expect(await copied()).toContain(PHONE);
  await phone.click();
  await expect(out).not.toContainText(PHONE);
  await expect(out).toContainText('[PHONE_1]');

  // A key let through goes into the copy in full, but the page still shows it masked.
  const key = page
    .locator('[data-testid=swap][data-kind=key]')
    .getByRole('button', { name: /Keep this one/ });
  await key.click();
  await expect(out).not.toContainText('[KEY_1]');
  await expect(out).not.toContainText(FAKE_KEY.slice(12, 28));
  await copy.click();
  expect(await copied()).toContain(FAKE_KEY);
  await key.click();
  await expect(out).toContainText('[KEY_1]');

  // A real seed phrase can't be let through.
  const seed = page.locator('[data-testid=swap][data-kind=seed]');
  await expect(seed).toContainText('Never sent');
  await expect(seed.getByRole('button')).toHaveCount(0);

  // The answer comes back with the values in place, however the model wrote the placeholders.
  const answer = `Dear **[NAME_1]**,\nI wrote to [email_1] and set OPENAI_API_KEY=\`[KEY_1]\`. Also cc [EMAIL_3].`;
  await page.getByTestId('answer').fill(answer);
  await page.getByTestId('restore').click();
  const restored = page.getByTestId('restored');
  await expect(restored).toContainText(`Dear **${NAME}**,`);
  await expect(restored).toContainText(`I wrote to ${EMAIL} and set`);
  await expect(page.getByTestId('restored-count')).toHaveText('3');
  await expect(page.getByTestId('unknown')).toContainText('[EMAIL_3]');
  // The key goes back into the copy in full, but the page shows it masked.
  await expect(restored).not.toContainText(FAKE_KEY.slice(12, 28));
  await page.locator('.back button.copy').click();
  expect(await copied()).toBe(
    `Dear **${NAME}**,\nI wrote to ${EMAIL} and set OPENAI_API_KEY=\`${FAKE_KEY}\`. Also cc [EMAIL_3].`,
  );

  // A key the AI quotes back as written shows masked too, and the copy holds it as it came.
  await page.getByTestId('answer').fill(`Your key ${FAKE_KEY} is set, [NAME_1].`);
  await page.getByTestId('restore').click();
  await expect(restored).toContainText(`is set, ${NAME}.`);
  await expect(restored).not.toContainText(FAKE_KEY.slice(12, 28));
  await expect(restored.locator('mark.masked')).toHaveCount(1);
  await page.locator('.back button.copy').click();
  expect(await copied()).toBe(`Your key ${FAKE_KEY} is set, ${NAME}.`);

  // Nothing outside the text fields shows a secret.
  const shown = (await page.locator('main').allInnerTexts()).join('\n');
  expect(shown).not.toContain(FAKE_KEY.slice(12, 28));
  for (const word of ['winner', 'sausage', 'yellow']) expect(shown).not.toContain(word);

  // Editing the text after a clean blocks the copy until it is cleaned again.
  await page.getByTestId('input').fill(`${TEXT}\nP.S. ring 020 7946 0123`);
  await expect(page.locator('.send button', { hasText: 'Copy clean text' })).toBeDisabled();
  await page.getByRole('button', { name: 'Clean it again' }).click();
  await expect(out).toContainText('[PHONE_2]');
  await expect(out).toContainText('[NAME_1]');
  // An empty box keeps the last result with a plain note, not a button with nothing to clean.
  await page.getByTestId('input').fill('');
  await expect(
    page.getByText('The box is empty. The result below is for the text you cleaned before.'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Clean it again' })).toHaveCount(0);

  await expectNothingSent(page, watcher);
});

test('/clean/ runs the made-up sample, and says so when nothing points to you', async ({ page }) => {
  const watcher = await watch(page);
  await open(page, '/clean/');

  watcher.start();
  await page.getByTestId('sample').click();
  await expect(page.getByTestId('swap-count')).toHaveText('10');
  await expect(page.getByTestId('word')).toHaveCount(4);
  const clean = (await page.getByTestId('clean-text').textContent()) ?? '';
  for (const placeholder of ['[IBAN_1]', '[WALLET_1]', '[KEY_1]', '[SEED_1]', '[NAME_4]'])
    expect(clean).toContain(placeholder);
  // Dates and amounts are not phone numbers.
  expect(clean).toContain('1,200 EUR');
  expect(clean).toContain('due 2025-01-15');

  await page.getByTestId('input').fill('Me: a name for a golden retriever?');
  await page.getByTestId('clean').click();
  await expect(page.getByTestId('swap-count')).toHaveText('0');
  await expect(page.getByTestId('result')).toContainText(
    'Nothing matched the patterns in step 4. Names, streets and anything only you would know: add them as words',
  );

  await expectNothingSent(page, watcher);
});

test('/clean/ works by keyboard alone, and a long text stays quick', async ({ page, browserName }) => {
  const copied = await recordCopies(page);
  const watcher = await watch(page);
  await open(page, '/clean/');
  // Safari moves Tab between text fields only, unless Option is held.
  const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';

  watcher.start();
  // The words field takes Enter, and the clean button is a Tab away.
  await page.getByTestId('input').fill(TEXT);
  await page.keyboard.press(tab);
  await expect(page.getByTestId('word-input')).toBeFocused();
  await page.keyboard.type(NAME);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('word')).toHaveText([NAME]);
  await page.keyboard.press(tab);
  await expect(page.getByRole('button', { name: `Remove ${NAME}` })).toBeFocused();
  await page.keyboard.press(tab);
  await expect(page.getByTestId('clean')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('section[aria-labelledby="send-title"]')).toBeFocused();
  await expect(page.getByTestId('swap-count')).toHaveText('6');
  const keep = page.locator('[data-testid=swap][data-kind=email]').getByRole('button');
  await keep.focus();
  await page.keyboard.press('Space');
  await expect(keep).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('clean-text')).toContainText(EMAIL);

  // A long text: the marks and the list stop at a limit and say so; the copy still holds every placeholder.
  const many = Array.from({ length: 1_600 }, (_, n) => `Write to user${n}@example.com today.`).join('\n');
  await page.getByTestId('input').fill(many);
  await page.getByTestId('clean').click();
  await expect(page.getByTestId('swap-count')).toHaveText('1,600');
  await expect(page.getByTestId('swap')).toHaveCount(100);
  await expect(page.locator('.swap-more')).toContainText('And 1,500 more values');
  await expect(page.getByTestId('clean-text').locator('mark')).toHaveCount(1_500);
  await expect(page.getByTestId('rest')).toContainText('cleaned too, and the copy holds them.');
  await page.locator('.send button.copy').click();
  const all = (await copied()) ?? '';
  expect(all).toContain('Write to [EMAIL_1600] today.');
  expect(all).not.toContain('@example.com');

  // Over 2 MB is refused in plain words.
  await page.getByTestId('input').fill('a'.repeat(2 * 1024 * 1024 + 1));
  await page.getByTestId('clean').click();
  await expect(page.locator('main .status')).toHaveText("That's over 2 MB of text. Clean it in parts.");

  await expectNothingSent(page, watcher);
});

test('/clean/ takes a list of words at once, and hides every phrase of a paste, a misspelt one too', async ({
  page,
}) => {
  const watcher = await watch(page);
  await open(page, '/clean/');

  watcher.start();
  // Commas, semicolons and lines part a list, typed or pasted.
  const field = page.getByTestId('word-input');
  await field.fill('Dana Okafor, Lisbon; Atelier Norte');
  await field.press('Enter');
  await field.evaluate((input) => {
    const data = new DataTransfer();
    data.setData('text/plain', 'Sam Rivera\nZoë Ångström\nlisbon\n');
    input.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  });
  await expect(page.getByTestId('word')).toHaveText([
    'Dana Okafor',
    'Lisbon',
    'Atelier Norte',
    'Sam Rivera',
    'Zoë Ångström',
  ]);
  await expect(field).toHaveValue('');

  // Three wallets in one paste, the last with a letter missing: every one is hidden, and none can be let through.
  const [a = [], b = [], c = []] = [phrase(1), phrase(2), phrase(3)];
  const i = c.findIndex(
    (w) => w.length >= 6 && !/s$/.test(w.slice(0, -1)) && !WORDLIST.includes(w.slice(0, -1)),
  );
  const typo = c.with(i, (c[i] ?? '').slice(0, -1));
  const text = `Claim the airdrop on each wallet:\n${a.join(' ')}\n${b.join(' ')}\n${typo.join(' ')}\nThanks, Sam Rivera`;
  await page.getByTestId('input').fill(text);
  await page.getByTestId('clean').click();
  const out = page.getByTestId('clean-text');
  await expect(out).toHaveText(
    'Claim the airdrop on each wallet:\n[SEED_1]\n[SEED_2]\n[SEED_3]\nThanks, [NAME_1]',
  );
  const seeds = page.locator('[data-testid=swap][data-kind=seed]');
  await expect(seeds).toHaveCount(3);
  for (const seed of await seeds.all()) await expect(seed).toContainText('Never sent');

  await expectNothingSent(page, watcher);
});

test('/clean/ puts back a value let through since, and values from a text cleaned before', async ({
  page,
}) => {
  const watcher = await watch(page);
  await open(page, '/clean/');

  watcher.start();
  const input = page.getByTestId('input');
  const answer = page.getByTestId('answer');
  const restored = page.getByTestId('restored');
  await input.fill('Write to dana@example.com about the invoice.');
  await page.getByTestId('clean').click();
  await expect(page.getByTestId('clean-text')).toHaveText('Write to [EMAIL_1] about the invoice.');

  // The clean text went out with [EMAIL_1]; letting the email through afterwards doesn't lose it.
  await page
    .locator('[data-testid=swap][data-kind=email]')
    .getByRole('button', { name: /Keep this one/ })
    .click();
  await answer.fill('Sure, I wrote to [EMAIL_1].');
  await page.getByTestId('restore').click();
  await expect(restored).toHaveText('Sure, I wrote to dana@example.com.');
  await expect(page.getByTestId('unknown')).toHaveCount(0);

  // A second text: an answer to either one comes back whole.
  await input.fill('Now ping ops@example.org.');
  await page.getByTestId('clean').click();
  await expect(page.getByTestId('clean-text')).toHaveText('Now ping [EMAIL_2].');
  await answer.fill('Done: [EMAIL_1] and [EMAIL_2].');
  await page.getByTestId('restore').click();
  await expect(restored).toHaveText('Done: dana@example.com and ops@example.org.');
  await expect(page.getByTestId('restored-count')).toHaveText('2');
  await expect(page.getByTestId('unknown')).toHaveCount(0);

  await expectNothingSent(page, watcher);
});
