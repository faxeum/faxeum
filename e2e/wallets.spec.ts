import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { SAMPLE_ADDRESS } from '../src/ui/wallets/sample';
import {
  chatgptExport,
  claudeExport,
  geminiActivity,
  makeZip,
  TEST_SEED,
  type TelegramChat,
  telegramExport,
} from './fixtures/export';
import { expectNothingSent, open, watch } from './support';

// Dates show in UTC whatever the computer's zone: Seoul is nine hours ahead, so a slip shows as the next day.
test.use({ timezoneId: 'Asia/Seoul' });

// Public test vectors from EIP-55, BIP-173 and BIP-350: never anyone's wallet.
const MINE = '0x52908400098527886E0F7030069857D2E4169EE7';
const BTC = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
const ABSENT = 'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0';
const SHORT = '0x5290…9EE7';

const ME = 4242;
const you = { from: 'Sam', fromId: `user${ME}` };

const zip = async (name: string, inner: string, data: string) => ({
  name,
  mimeType: 'application/zip',
  buffer: Buffer.from(await makeZip([{ name: inner, data }])),
});

// Whether the Telegram scan is open yet: a Soon tool has no link pointing to it.
const board: { live: { id?: string }[] } = JSON.parse(
  readFileSync(new URL('../src/data/board.json', import.meta.url), 'utf8'),
);
const telegramOpen = board.live.some((item) => item.id === 'telegram');

/** Nothing outside the files may show the seed: not the text, not an attribute, not a hidden element. */
async function expectNoSeedShown(page: Page) {
  for (const shown of [(await page.locator('main').allInnerTexts()).join('\n'), await page.content()])
    for (const word of ['winner', 'sausage', 'yellow']) expect(shown).not.toContain(word);
}

test('/wallets/ lists both chats that name an address with the words around it, and says which address no chat names, without a single request', async ({
  page,
}) => {
  const watcher = await watch(page);
  await open(page, '/wallets/');
  watcher.start();

  await page.getByTestId('addresses').fill(`${MINE}\n${ABSENT}\n`);
  await expect(page.getByTestId('list-state')).toHaveText('2 addresses: Ethereum-style and Bitcoin.');

  // Two exports at once: the address is in one ChatGPT chat and one Claude chat, the Claude one beside a seed.
  await page.getByTestId('file-input').setInputFiles([
    await zip(
      'chatgpt-export.zip',
      'conversations.json',
      chatgptExport([
        {
          id: 'tax-2024',
          title: 'Tax 2024',
          created: 1_741_950_000,
          turns: [
            {
              role: 'user',
              text: `I'm Sam Rivera in Lisbon. Sort the trades from my wallet ${MINE} for my tax return.`,
              time: 1_741_950_000,
            },
            { role: 'assistant', text: `Export the history of ${MINE} as a CSV file.`, time: 1_741_950_060 },
          ],
        },
        {
          id: 'dinner',
          title: 'Dinner bill',
          created: 1_746_180_000,
          turns: [{ role: 'user', text: `Split it four ways, pay me back at ${BTC}`, time: 1_746_180_000 }],
        },
        {
          id: 'recipes',
          title: 'Lasagne',
          created: 1_746_200_000,
          turns: [{ role: 'user', text: 'A lasagne for six?' }],
        },
      ]),
    ),
    await zip(
      'claude-data.zip',
      'conversations.json',
      claudeExport([
        {
          uuid: 'wallet-sync',
          name: 'Wallet sync',
          created: '2025-07-09T20:30:00Z',
          turns: [
            {
              sender: 'human',
              text: `My wallet ${MINE} won't sync. Is this the right backup?\n${TEST_SEED}`,
              time: '2025-07-09T20:30:00Z',
            },
            {
              sender: 'assistant',
              text: 'Move the funds to a new wallet first.',
              time: '2025-07-09T20:31:00Z',
            },
          ],
        },
      ]),
    ),
  ]);

  await expect(page.getByTestId('result')).toBeVisible();
  await expect(page.locator('section[aria-labelledby="found-title"]')).toBeFocused();
  await expect(page.getByTestId('sum-chats')).toHaveText('4');
  // Each app stays with its count, and a dot never starts a line.
  await expect(page.locator('.sum-sub').first()).toHaveText('ChatGPT\u00a03\u00a0· Claude\u00a01');
  await expect(page.getByTestId('sum-addresses')).toHaveText('2');
  await expect(page.getByTestId('sum-named')).toHaveText('2');
  await expect(page.getByTestId('sum-range')).toHaveText('Dates, UTC14 Mar 2025to9 Jul 2025');
  await expect(page.getByTestId('spoken')).toHaveText('2 addresses: 2 chats name them, 1 holds a key too.');

  const cards = page.getByTestId('address');
  await expect(cards).toHaveCount(2);
  const card = cards.nth(0);
  await expect(card.getByTestId('address-value')).toHaveText(MINE);
  await expect(card.getByTestId('address-chats')).toHaveText('2');
  await expect(card.getByTestId('address-seen')).toHaveText(
    'First seen 14 Mar 2025, last seen 9 Jul 2025, UTC.',
  );

  // Newest first, each with the words either side of the address, and where to delete it.
  const [claude, chatgpt] = [card.getByTestId('mention').nth(0), card.getByTestId('mention').nth(1)];
  await expect(card.getByTestId('mention')).toHaveCount(2);
  await expect(claude).toHaveAttribute('data-app', 'claude');
  await expect(claude.locator('h5')).toHaveText('Wallet sync');
  await expect(claude.getByTestId('mention-near')).toContainText(`You wrote`);
  await expect(claude.getByTestId('mention-near').locator('q')).toContainText(
    `My wallet ${SHORT} won't sync.`,
  );
  await expect(claude.getByTestId('mention-keys')).toHaveText(
    'Also holds a keySeed phrase (12 words). Move the funds or revoke the key first, then delete the chat.',
  );
  await expect(claude.getByTestId('open-chat')).toHaveAttribute('href', 'https://claude.ai/chat/wallet-sync');

  await expect(chatgpt).toHaveAttribute('data-app', 'chatgpt');
  await expect(chatgpt.locator('h5')).toHaveText('Tax 2024');
  await expect(chatgpt).toContainText('14 Mar 2025');
  await expect(chatgpt).toContainText('2 times');
  await expect(chatgpt.getByTestId('mention-near').locator('q')).toHaveText(
    `I'm Sam Rivera in Lisbon. Sort the trades from my wallet ${SHORT} for my tax return.`,
  );
  await expect(chatgpt.getByTestId('mention-keys')).toHaveCount(0);
  await expect(chatgpt.getByTestId('open-chat')).toHaveAttribute('href', 'https://chatgpt.com/c/tax-2024');

  const absent = cards.nth(1);
  await expect(absent).toHaveAttribute('data-found', 'false');
  await expect(absent).toHaveText(`Bitcoin${ABSENT}Not in these chats.`);
  await expectNoSeedShown(page);

  // An address the person wrote and didn't list is offered, never one someone else wrote; ticked, it joins in.
  const pick = page.getByTestId('pick');
  await expect(pick.locator('legend')).toHaveText('You wrote these too. Any of them yours?');
  await expect(pick.getByTestId('pick-row')).toHaveCount(1);
  await expect(pick.getByTestId('pick-row')).toHaveText(`${BTC}Bitcoin, 1 chat`);
  await pick.getByTestId('pick-row').click();
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(1).getByTestId('address-value')).toHaveText(BTC);
  await expect(cards.nth(1).locator('h5')).toHaveText('Dinner bill');
  await expect(cards.nth(2)).toHaveAttribute('data-found', 'false');
  await expect(page.getByTestId('sum-addresses')).toHaveText('3');
  await expect(page.getByTestId('sum-named')).toHaveText('3');
  // A screen reader hears the new answer, not only the ticked box.
  await expect(page.getByTestId('spoken')).toHaveText('3 addresses: 3 chats name them, 1 holds a key too.');

  await expectNothingSent(page, watcher);
});

test('/wallets/ offers the addresses in your own messages, reads Telegram, a pasted chat and the sample', async ({
  page,
}) => {
  const watcher = await watch(page);
  await open(page, '/wallets/');
  watcher.start();

  // What others posted in a group is only in an export made with Only my messages unticked.
  await expect(page.getByRole('complementary', { name: 'How to get your export' })).toContainText(
    'untick Only my messages under Private groups',
  );

  // Late in the UTC day, so a date in Seoul's time would show the next day. The seed sits in another message.
  const saved: TelegramChat = {
    id: ME,
    type: 'saved_messages',
    messages: [
      { id: 1, date: '2025-05-01T09:00:00', ...you, text: `wallet backup:\n${TEST_SEED}` },
      { id: 2, date: '2025-05-20T22:00:00', ...you, text: `bitcoin for the invoices: ${BTC}` },
    ],
  };
  const club: TelegramChat = {
    id: 1_700_000_001,
    name: 'Trading club',
    type: 'private_supergroup',
    messages: [
      {
        id: 10,
        date: '2025-08-12T17:40:00',
        from: 'Kim',
        fromId: 'user77',
        text: `Sam is top of the board again, his wallet is ${MINE} if you want to copy him`,
      },
      { id: 11, date: '2025-08-12T17:42:00', ...you, text: 'please stop posting my address' },
    ],
  };
  const alex: TelegramChat = {
    id: 900,
    name: 'Alex',
    type: 'personal_chat',
    messages: [{ id: 20, date: '2025-08-01T09:00:00', from: 'Alex', fromId: 'user900', text: 'lunch?' }],
  };
  await page.getByTestId('file-input').setInputFiles({
    name: 'result.json',
    mimeType: 'application/json',
    buffer: Buffer.from(telegramExport({ userId: ME, chats: [saved, club, alex] })),
  });

  // Nothing listed: the picker offers what the person wrote, never the address Kim wrote.
  await expect(page.getByTestId('sum-chats')).toHaveText('3');
  await expect(page.getByTestId('sum-addresses')).toHaveText('0');
  await expect(page.getByTestId('sum-named')).toHaveText('—');
  // nothing picked yet is no all-clear
  await expect(page.locator('.sum-keys .sum-sub')).toHaveText('Tick yours below');
  await expect(page.getByTestId('others')).toHaveText('Tick yours above, or paste them in step 1.');
  const pick = page.getByTestId('pick');
  await expect(pick.locator('legend')).toHaveText('These appear in your messages. Which are yours?');
  await expect(pick.getByTestId('pick-row')).toHaveCount(1);
  await pick.getByRole('checkbox').check();

  const cards = page.getByTestId('address');
  await expect(cards).toHaveCount(1);
  await expect(cards.getByTestId('address-seen')).toHaveText('Seen on 20 May 2025, UTC.');
  await expect(cards.locator('h5')).toHaveText('Saved Messages');
  await expect(cards.getByTestId('mention-near')).toContainText('You wrote');
  await expect(cards.getByTestId('find-it')).toContainText(
    'search for the address or a word shown around it.',
  );
  // Telegram deletes message by message, and the key is not in the one that names the address.
  await expect(cards.getByTestId('mention-keys')).toContainText(
    'Seed phrase (12 words), maybe in another message. Move the funds or revoke the key first, then delete every message that holds it.',
  );
  // The Telegram scan finds each of them: linked once it is open.
  const scanLink = cards.getByTestId('mention-keys').getByRole('link');
  await expect(scanLink).toHaveCount(telegramOpen ? 1 : 0);
  if (telegramOpen) await expect(scanLink).toHaveAttribute('href', '/telegram/');
  await expect(cards.getByTestId('open-chat')).toHaveCount(0);

  // Listed by hand, the address someone else posted shows too, with who wrote it.
  await page.getByTestId('addresses').fill(MINE);
  await expect(cards).toHaveCount(2);
  const theirs = cards.nth(0);
  await expect(theirs.locator('h5')).toHaveText('Trading club');
  await expect(theirs.getByTestId('mention-near').locator('figcaption')).toHaveText('Kim wrote');
  await expect(theirs.getByTestId('mention-near').locator('q')).toContainText(
    `his wallet is ${SHORT} if you`,
  );

  // One chat, pasted as text.
  await page.getByTestId('paste-chat').locator('summary').click();
  await page.getByTestId('chat-input').fill(`cold wallet, the one for savings:\n${MINE}`);
  await page.getByTestId('read-chat').click();
  await expect(page.getByTestId('sum-chats')).toHaveText('1');
  await expect(cards).toHaveCount(1);
  await expect(cards.getByTestId('mention')).toHaveAttribute('data-app', 'text');
  await expect(cards.locator('h5')).toHaveText('Pasted chat');
  await expect(cards.getByTestId('mention-near')).toHaveText(
    `In the textcold wallet, the one for savings: ${SHORT}`,
  );
  await expect(cards.getByTestId('address-seen')).toHaveText('No dates in this chat.');
  await expect(cards.getByTestId('open-chat')).toHaveCount(0);

  // The sample ticks its own address, and never looks up the person's own: theirs can't be in made-up chats.
  await page.getByTestId('sample').click();
  await expect(page.getByTestId('result')).toContainText('Sample');
  await expect(page.getByTestId('sum-chats')).toHaveText('7');
  await expect(page.getByTestId('sum-addresses')).toHaveText('1');
  await expect(cards).toHaveCount(1);
  await expect(cards.getByTestId('address-value')).toHaveText(SAMPLE_ADDRESS);
  await expect(cards.getByTestId('mention')).toHaveCount(4);
  // The chat that holds a key first, though a newer one names the address too; no link leads to a made-up chat.
  await expect(cards.getByTestId('mention').first()).toHaveAttribute('data-app', 'claude');
  await expect(cards.getByTestId('open-chat')).toHaveCount(0);
  await expect(cards.locator('.chat-sample')).toHaveCount(3);
  await expect(cards.locator('.chat-sample').first()).toHaveText(
    'In a real export this opens the chat in Claude.',
  );
  await expect(page.getByTestId('pick-row')).toHaveCount(2);
  await expect(page.getByTestId('pick').getByRole('checkbox', { checked: true })).toHaveCount(1);
  await expectNoSeedShown(page);

  await expectNothingSent(page, watcher);
});

test('/wallets/ warns about a key pasted as an address, says what to drop instead of the wrong file, and stops a long read', async ({
  page,
}) => {
  const watcher = await watch(page);
  await open(page, '/wallets/');
  watcher.start();

  // The box says which line holds a key, never what it holds.
  await page.getByTestId('addresses').fill(`${MINE}\n${TEST_SEED}\nmy old one`);
  const state = page.getByTestId('list-state');
  await expect(page.getByTestId('list-warn')).toHaveText(
    'Line 2 holds a seed phrase or a private key. Delete it: only addresses go here.',
  );
  await expect(state).toContainText('1 address: Ethereum-style.');
  await expect(state).toContainText('No address on line 3.');
  for (const word of ['winner', 'sausage', 'yellow']) await expect(state).not.toContainText(word);

  await page.getByTestId('file-input').setInputFiles({
    name: 'photo.png',
    mimeType: 'image/png',
    buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  });
  const failure = page.getByTestId('failure');
  await expect(failure.locator('.fail-title')).toHaveText("This isn't a ZIP or a JSON file.");
  await expect(failure).toContainText("Drop the export's ZIP, or the JSON inside it.");

  // ChatGPT's export holds a chat.html too: a page, never taken for Telegram's HTML export.
  await page.getByTestId('file-input').setInputFiles({
    name: 'chat.html',
    mimeType: 'text/html',
    buffer: Buffer.from('<!DOCTYPE html><html><head><title>ChatGPT Data Export</title></head></html>'),
  });
  await expect(failure.locator('.fail-title')).toHaveText("Web pages can't be read here.");
  await expect(failure).not.toContainText('Telegram');

  // Two wrong files: the page's own advice still shows, and the other file is named.
  await page.getByTestId('file-input').setInputFiles([
    { name: 'chat.html', mimeType: 'text/html', buffer: Buffer.from('<!DOCTYPE html><html></html>') },
    { name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
  ]);
  await expect(failure.locator('.fail-title')).toHaveText(
    'No ChatGPT, Claude, Gemini or Telegram chats in these files.',
  );
  await expect(failure.getByTestId('notes')).toContainText(
    "chat.html Web pages can't be read here. Drop the export's ZIP or the JSON inside it, or paste the chat as text.",
  );
  await expect(failure.getByTestId('skipped')).toHaveText('No chats to read in photo.png.');

  // A big export, made in the page: Stop ends the read, and the keyboard goes back to Choose files.
  await page.getByTestId('choose').focus();
  await page.evaluate(() => {
    const words = 'lorem ipsum dolor sit amet '.repeat(120);
    const chats = Array.from({ length: 20_000 }, (_, i) => ({
      id: `big-${i}`,
      title: `Chat ${i}`,
      create_time: 1_700_000_000 + i,
      mapping: {
        a: { id: 'a', parent: null, children: ['b'], message: null },
        b: {
          id: 'b',
          parent: 'a',
          children: [],
          message: {
            author: { role: 'user' },
            create_time: null,
            content: { content_type: 'text', parts: [words] },
          },
        },
      },
    }));
    const input = document.querySelector<HTMLInputElement>('[data-testid=file-input]');
    const files = new DataTransfer();
    files.items.add(new File([JSON.stringify(chats)], 'conversations.json'));
    if (!input) return;
    input.files = files.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(page.getByTestId('read-count')).toContainText('of 20,000 chats');
  await expect(page.getByTestId('stop')).toBeFocused();
  // A file dropped meanwhile is not read, and the page says so where the reading shows.
  await page.getByTestId('file-input').setInputFiles({
    name: 'claude.json',
    mimeType: 'application/json',
    buffer: Buffer.from(claudeExport([])),
  });
  await expect(page.getByTestId('read-late')).toHaveText(
    'Still reading. Drop it again when this ends, or press Stop and drop all the files together.',
  );
  await page.getByTestId('stop').click();
  await expect(page.getByTestId('drop')).toContainText('Stopped. Nothing was kept.');
  await expect(page.getByTestId('choose')).toBeFocused();
  await expect(page.getByTestId('result')).toHaveCount(0);

  await expectNothingSent(page, watcher);
});

test('/wallets/ offers a long list of your own addresses a hundred at a time, and keeps the keyboard in place', async ({
  page,
}) => {
  const watcher = await watch(page);
  await open(page, '/wallets/');
  watcher.start();

  // A pasted list: every address in it is the person's own to tick, so drawing all at once could freeze the tab.
  const many = Array.from({ length: 130 }, (_, i) => `0x${(i + 1).toString(16).padStart(40, '0')}`);
  await page.getByTestId('paste-chat').locator('summary').click();
  await page.getByTestId('chat-input').fill(`all my wallets:\n${many.join('\n')}`);
  await page.getByTestId('read-chat').click();

  const pick = page.getByTestId('pick');
  await expect(pick.getByTestId('pick-row')).toHaveCount(6);
  await expect(pick.getByTestId('pick-more')).toHaveText('Show 100 more addresses');
  await pick.getByTestId('pick-more').press('Enter');
  await expect(pick.getByTestId('pick-row')).toHaveCount(106);
  await expect(pick.getByRole('checkbox').nth(6)).toBeFocused();
  await expect(pick.getByTestId('pick-more')).toHaveText('Show all 130 addresses');
  await pick.getByTestId('pick-more').press('Enter');
  await expect(pick.getByTestId('pick-row')).toHaveCount(130);
  await expect(pick.getByRole('checkbox').nth(106)).toBeFocused();
  await expect(pick.getByTestId('pick-more')).toHaveCount(0);

  // Ticked from the keyboard, it joins the answer.
  await page.keyboard.press('Space');
  await expect(page.getByTestId('address')).toHaveCount(1);
  await expect(page.getByTestId('address-value')).toHaveText(many[106] as string);

  await expectNothingSent(page, watcher);
});

test('/wallets/ keeps the words that touch an address on its line, on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const watcher = await watch(page);
  await open(page, '/wallets/');
  watcher.start();

  // Too long to fit after the address: a line may break before the address, never between it and the comma.
  await page.getByTestId('addresses').fill(MINE);
  await page.getByTestId('paste-chat').locator('summary').click();
  await page.getByTestId('chat-input').fill(`pay ${MINE},${'y'.repeat(50)}`);
  await page.getByTestId('read-chat').click();
  const quote = page.getByTestId('mention-near').locator('q');
  await expect(quote).toHaveText(`pay ${SHORT},${'y'.repeat(50)}`);
  const lines = await quote.evaluate((q) => {
    const mark = q.querySelector('mark');
    const comma = document.createRange();
    const next = mark?.nextSibling;
    if (!mark || !next) return null;
    comma.setStart(next, 0);
    comma.setEnd(next, 1);
    return { mark: mark.getBoundingClientRect().top, comma: comma.getBoundingClientRect().top };
  });
  expect(Math.abs((lines?.mark ?? 0) - (lines?.comma ?? 99))).toBeLessThan(4);

  await expectNothingSent(page, watcher);
});

test('/wallets/ shows the newest 20 chats of an address and the rest on request, so a busy address never freezes the tab', async ({
  page,
}) => {
  const watcher = await watch(page);
  await open(page, '/wallets/');
  watcher.start();

  await page.getByTestId('addresses').fill(MINE);
  const day = 86_400;
  await page.getByTestId('file-input').setInputFiles({
    name: 'conversations.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      chatgptExport(
        Array.from({ length: 125 }, (_, i) => ({
          id: `chat-${i}`,
          title: `Chat ${i}`,
          created: 1_741_950_000 + i * day,
          turns: [
            { role: 'user' as const, text: `send it to ${MINE} please`, time: 1_741_950_000 + i * day },
          ],
        })),
      ),
    ),
  });

  const card = page.getByTestId('address');
  await expect(card.getByTestId('address-chats')).toHaveText('125');
  const chats = card.getByTestId('mention');
  await expect(chats).toHaveCount(20);
  await expect(chats.first().locator('h5')).toHaveText('Chat 124');
  await expect(card.getByTestId('chats-more')).toHaveText('Show 100 more chats');
  await card.getByTestId('chats-more').press('Enter');
  await expect(chats).toHaveCount(120);
  await expect(chats.nth(20)).toBeFocused();
  await expect(card.getByTestId('chats-more')).toHaveText('Show all 125 chats');
  await card.getByTestId('chats-more').press('Enter');
  await expect(chats).toHaveCount(125);
  await expect(chats.nth(120)).toBeFocused();
  await expect(chats.last().locator('h5')).toHaveText('Chat 0');
  await expect(card.getByTestId('chats-more')).toHaveCount(0);

  await expectNothingSent(page, watcher);
});

test('/wallets/ lands on the answer on a phone, and each row dates, quotes and explains its chat as its app has it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const watcher = await watch(page);
  await open(page, '/wallets/');
  watcher.start();

  // Built at run time: 0x and 64 hex with no key word near, which the key finder takes for a transaction hash.
  const key = `0x${randomBytes(32).toString('hex')}`;
  const at = (iso: string) => Date.parse(iso) / 1000;
  // Listed in small letters: each quote still spells it as its chat does.
  await page.getByTestId('addresses').fill(`${MINE.toLowerCase()}\n${ABSENT}`);
  // Four files: while they read, the drop zone holds a row for each, and it shrinks back as the answer shows.
  await page.getByTestId('file-input').setInputFiles([
    await zip(
      'chatgpt-export.zip',
      'conversations.json',
      chatgptExport([
        {
          id: 'long',
          title: 'Long-running chat',
          created: at('2025-01-01T10:00:00Z'),
          turns: [
            { role: 'user', text: `rent goes to ${MINE} from now on`, time: at('2025-01-01T10:00:00Z') },
            { role: 'user', text: `still ${MINE} for the rent`, time: at('2025-12-01T10:00:00Z') },
          ],
        },
        {
          id: 'edit',
          title: 'Cold wallet',
          created: at('2025-06-01T10:00:00Z'),
          turns: [
            {
              role: 'user',
              text: `send it to ${ABSENT}`,
              editedTo: 'send it to my cold wallet',
              time: at('2025-06-01T10:00:00Z'),
            },
          ],
        },
        {
          id: 'rtl',
          title: 'تحويل',
          created: at('2025-07-01T10:00:00Z'),
          turns: [{ role: 'user', text: `أرسل إلى ${MINE} من فضلك`, time: at('2025-07-01T10:00:00Z') }],
        },
        {
          id: 'notes',
          title: 'Notes',
          created: at('2025-08-01T10:00:00Z'),
          turns: [{ role: 'user', text: `${MINE}\n${key}`, time: at('2025-08-01T10:00:00Z') }],
        },
        {
          id: 'invoice',
          title: 'Invoice',
          created: at('2025-09-01T10:00:00Z'),
          turns: [
            {
              role: 'user',
              text: `pay ${MINE} or ${SAMPLE_ADDRESS}, thanks`,
              time: at('2025-09-01T10:00:00Z'),
            },
          ],
        },
      ]),
    ),
    // 23:30 UTC on 10 Mar is 08:30 on 11 Mar in Seoul, the day My Activity lists it under.
    await zip(
      'takeout.zip',
      'Takeout/My Activity/Gemini Apps/MyActivity.json',
      geminiActivity([
        { prompt: `is ${MINE} mine?`, answerHtml: '<p>Yes.</p>', time: '2025-03-10T23:30:00Z' },
      ]),
    ),
    {
      name: 'claude.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        claudeExport([
          {
            uuid: 'gas',
            name: 'Gas fees',
            created: '2025-02-02T10:00:00Z',
            turns: [{ sender: 'human', text: `gas for ${MINE}?`, time: '2025-02-02T10:00:00Z' }],
          },
        ]),
      ),
    },
    {
      name: 'result.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        telegramExport({
          userId: ME,
          chats: [
            {
              id: ME,
              type: 'saved_messages',
              messages: [{ id: 1, date: '2025-04-04T10:00:00', ...you, text: `rent ${MINE}` }],
            },
          ],
        }),
      ),
    },
  ]);
  await expect(page.getByTestId('result')).toBeVisible();

  // Once the page stops scrolling, step 3 starts where the fixed header leaves room, not under it.
  const landing = await page.evaluate(async () => {
    let last = Number.NaN;
    for (let still = 0; still < 12; ) {
      await new Promise((done) => requestAnimationFrame(done));
      still = window.scrollY === last ? still + 1 : 0;
      last = window.scrollY;
    }
    const section = document.querySelector('section[aria-labelledby="found-title"]');
    const room = Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop);
    return Math.round((section?.getBoundingClientRect().top ?? 0) - room);
  });
  expect(Math.abs(landing)).toBeLessThanOrEqual(4);

  const row = (title: string) =>
    page.getByTestId('mention').filter({ has: page.locator('h5', { hasText: new RegExp(`^${title}$`) }) });

  // First to last, as the list goes by the last; the mark spells the address as the chat does.
  const long = row('Long-running chat');
  await expect(long.locator('.mention-date').first()).toHaveText('1 Jan 2025 – 1 Dec 2025');
  await expect(long.locator('mark')).toHaveText(SHORT);

  // A Gemini title names the person's own day: no UTC date beside it to say otherwise.
  await expect(row('Gemini prompts on 11 Mar 2025').locator('.mention-meta')).toHaveText('Gemini');

  // Edited away: the chat shows another version now, and the row says where the address is.
  await expect(row('Cold wallet').getByTestId('mention-branch')).toHaveText(
    'Only in another version of a message, not the one the chat shows now. ChatGPT keeps every version: in the chat, use the ‹ › arrows under that message to see it.',
  );

  // Between Arabic words, the 0 of 0x stays next to its x.
  const gap = await row('تحويل')
    .locator('mark')
    .evaluate((mark) => {
      const text = mark.firstChild;
      if (!text) return null;
      const box = (i: number) => {
        const range = document.createRange();
        range.setStart(text, i);
        range.setEnd(text, i + 1);
        return range.getBoundingClientRect();
      };
      return box(1).left - box(0).right;
    });
  expect(Math.abs(gap ?? 99)).toBeLessThan(2);

  // A shortened address in the words around one never breaks after its …
  expect(await row('Invoice').locator('q').textContent()).toContain('or 0x5aAe…\u2060eAed, thanks');

  // The key the key finder passed over shows as a preview: never 7 of its characters in a row. Only a count
  // is compared, so a failure prints no piece of it.
  const shown = `${(await page.locator('main').allInnerTexts()).join('\n')}\n${await page.content()}`;
  const pieces = Array.from({ length: key.length - 6 }, (_, i) => key.slice(i, i + 7));
  expect(pieces.filter((piece) => shown.includes(piece)).length).toBe(0);

  // At 360 px, a 62-character address wraps in even lines, never a few letters on one of their own.
  await page.setViewportSize({ width: 360, height: 740 });
  const card = page.getByTestId('address').nth(1);
  await expect(card.getByTestId('address-value')).toHaveText(ABSENT);
  const lines = await card.getByTestId('address-value').evaluate((value) => {
    const counts: number[] = [];
    let top = Number.NaN;
    const range = document.createRange();
    const walker = document.createTreeWalker(value, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode())
      for (let i = 0; i < (node.textContent ?? '').length; i++) {
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        const now = Math.round(range.getBoundingClientRect().top);
        if (!(Math.abs(now - top) < 4)) counts.push(0);
        top = now;
        counts[counts.length - 1] = (counts.at(-1) ?? 0) + 1;
      }
    return counts;
  });
  expect(Math.min(...lines)).toBeGreaterThanOrEqual(10);

  await expectNothingSent(page, watcher);
});
