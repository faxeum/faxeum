import { expect, test } from '@playwright/test';
import { expectNothingSent, open, phrase, watch } from './support';

// The official BIP-39 test vector and an obviously fake key, assembled here so no key-shaped string is committed.
const SEED = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const FAKE_KEY = ['sk', 'proj', `FAKE${'zQ4wE8rT2yU6'.repeat(4)}`].join('-');
const CHAT = `Me: is this my backup?\n${SEED}\nMe: and the config\nOPENAI_API_KEY=${FAKE_KEY}\n`;

test('/keys/ finds and masks a seed phrase and a key without a single request', async ({ page }) => {
  const watcher = await watch(page);
  await open(page, '/keys/');
  await expect(page.getByTestId('meter-state')).toHaveText('Counting since the page finished loading.');
  await expect(page.getByTestId('input')).toHaveAttribute('spellcheck', 'false');

  watcher.start();
  await page.getByTestId('input').fill(CHAT);
  await page.getByTestId('scan').click();
  const chat = page.locator('[data-testid=result][data-mode=chat]');
  await expect(chat.getByTestId('finding')).toHaveCount(2);
  await expect(chat.locator('[data-type="seed-phrase"]')).toContainText('Seed phrase (12 words)');
  await expect(chat.locator('[data-type="openai"]')).toContainText('OpenAI');
  await expect(page.getByTestId('keys-summary')).toContainText('2 keys found in 4 lines');

  // Nothing outside the paste box may show the secrets: not the results, not anything else on the page.
  const shown = (await page.locator('main').allInnerTexts()).join('\n');
  expect(shown).not.toContain(FAKE_KEY);
  expect(shown).not.toContain(FAKE_KEY.slice(12, 28));
  for (const word of ['winner', 'sausage', 'yellow']) expect(shown).not.toContain(word);
  for (const preview of await page.getByTestId('finding-preview').allInnerTexts())
    expect(preview).toContain('…');

  // The sample chat replaces the result with its own two findings.
  await page.getByTestId('sample').click();
  await expect(chat.locator('[data-type="openai"]').getByTestId('finding-preview')).toHaveText(
    'sk-proj-FA…9mZ2',
  );
  await expect(chat.getByTestId('finding')).toHaveCount(2);

  await page.getByTestId('input').fill('Me: a name for a golden retriever?\nAssistant: Biscuit.');
  await page.getByTestId('scan').click();
  await expect(chat).toContainText('Checked against every pattern in step 3');
  await expect(page.getByTestId('keys-summary')).toContainText('0 keys found in 2 lines');

  await expectNothingSent(page, watcher);
});

test('/keys/ draws a big paste a hundred keys at a time, counts them all, and shows no word of them', async ({
  page,
}) => {
  const watcher = await watch(page);
  await open(page, '/keys/');
  watcher.start();
  const chat = page.locator('[data-testid=result][data-mode=chat]');
  const cards = chat.getByTestId('finding');
  const more = page.getByTestId('keys-more');

  // The sample's cards hold every word a card can show, so the words the page shows anyway are known.
  await page.getByTestId('sample').click();
  await expect(cards).toHaveCount(2);
  // Rendered text only: the paste box holds the words, and it is meant to.
  const words = async () =>
    new Set(
      (await page.locator('main').allInnerTexts())
        .join('\n')
        .toLowerCase()
        .match(/[a-z]+/g),
    );
  const before = await words();

  // 250 wallets, a phrase a line, built here: no phrase sits in the source.
  const list = Array.from({ length: 250 }, (_, n) => phrase(100 + n));
  await page.getByTestId('input').fill(list.map((phrase) => phrase.join(' ')).join('\n'));
  await page.getByTestId('scan').click();
  await expect(page.getByTestId('keys-summary')).toContainText('250 keys found in 250 lines');
  await expect(cards).toHaveCount(100);

  // Each step moves the keyboard to its first new card, by mouse or by key.
  await expect(more).toHaveText('Show 100 more keys');
  await more.click();
  await expect(cards).toHaveCount(200);
  await expect(cards.nth(100)).toBeFocused();
  await expect(more).toHaveText('Show all 250 keys');
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(cards).toHaveCount(250);
  await expect(cards.nth(200)).toBeFocused();
  await expect(more).toHaveCount(0);
  await expect(page.getByTestId('keys-summary')).toContainText('250 keys found in 250 lines');

  const after = await words();
  for (const word of new Set(list.flat())) if (!before.has(word)) expect(after.has(word)).toBe(false);
  for (const preview of await chat.getByTestId('finding-preview').allInnerTexts())
    expect(preview).toMatch(/^[a-z]{2}•••• … 12 words hidden$/);

  // A new scan starts again from the first step.
  await page.getByTestId('sample').click();
  await expect(cards).toHaveCount(2);
  await expect(more).toHaveCount(0);

  await expectNothingSent(page, watcher);
});
