import { expect, type Locator, type Page, test } from '@playwright/test';
import {
  chatgptExport,
  fakeKey,
  makeZip,
  TEST_SEED,
  type TelegramChat,
  telegramChat,
  telegramExport,
} from './fixtures/export';
import { expectNothingSent, open, watch } from './support';

// Dates show in the computer's time zone, as Telegram shows them. Pinned, so they read the same on every machine.
test.use({ timezoneId: 'UTC' });

const KEY = fakeKey('openai');
// A wallet key as a trading bot shows it: 64 hex digits, made at run time, no repeating pattern.
const WALLET = Array.from({ length: 64 }, (_, i) => (Math.imul(i + 1, 2654435761) >>> 28).toString(16)).join(
  '',
);
const ME = 4242;
const you = { from: 'Sam', fromId: `user${ME}` };
const kim = { from: 'Kim', fromId: 'user77' };

// Saved Messages: Telegram writes it without a name. The seed is a note to self.
const saved: TelegramChat = {
  id: ME,
  type: 'saved_messages',
  messages: [
    { id: 1, date: '2025-02-11T18:20:00', ...you, text: 'flat wifi: on the router' },
    { id: 2, date: '2025-03-06T14:02:00', ...you, text: `metamask backup, do not share\n${TEST_SEED}` },
  ],
};
// Someone else's key in a group, split over two kinds of formatting the way Telegram stores it.
const team: TelegramChat = {
  id: 1_700_000_001,
  name: 'Dev team',
  type: 'private_supergroup',
  messages: [
    {
      id: 10,
      date: '2025-07-09T11:30:00',
      ...kim,
      text: [
        'staging uses ',
        { type: 'code', text: KEY.slice(0, 20) },
        { type: 'bold', text: KEY.slice(20) },
      ],
    },
    { id: 11, date: '2025-07-09T11:32:00', ...you, text: 'thanks' },
  ],
};
const alex: TelegramChat = {
  id: 900,
  name: 'Alex',
  type: 'personal_chat',
  messages: [
    { id: 20, date: '2025-08-01T09:00:00', from: 'Alex', fromId: 'user900', text: 'lunch?' },
    { id: 21, date: '2025-08-01T09:05:00', ...you, text: 'sure' },
  ],
};
// A trading bot made a wallet for the person and showed its key: theirs to move, not someone else's.
const bot: TelegramChat = {
  id: 6000,
  name: 'Swap Bot',
  type: 'bot_chat',
  messages: [
    { id: 40, date: '2025-05-02T09:00:00', ...you, text: '/wallet' },
    {
      id: 41,
      date: '2025-05-02T09:00:05',
      from: 'Swap Bot',
      fromId: 'user6000',
      text: `New wallet ready. Private key: ${WALLET}`,
    },
  ],
};
const left: TelegramChat = {
  id: 5,
  name: 'Old group',
  type: 'private_group',
  messages: [{ id: 30, date: '2024-12-24T20:00:00', ...you, text: 'bye all' }],
};

const json = (name: string, data: string) => ({
  name,
  mimeType: 'application/json',
  buffer: Buffer.from(data),
});

/** Nothing outside the files may show a secret: not the text, not an attribute, not a hidden element. */
async function expectNoSecretShown(page: Page, keys: readonly string[]) {
  for (const shown of [(await page.locator('main').allInnerTexts()).join('\n'), await page.content()]) {
    for (const key of keys)
      for (const secret of [key, key.slice(12, 28)]) expect(shown).not.toContain(secret);
    for (const word of ['winner', 'sausage', 'yellow']) expect(shown).not.toContain(word);
  }
}

/** An element's words, line by line. */
const lines = (element: Locator) =>
  element.evaluate((root) => {
    const out: string[][] = [];
    let top = Number.NEGATIVE_INFINITY;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode())
      for (const match of (node.textContent ?? '').matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        const rect = range.getClientRects()[0];
        if (!rect?.width) continue;
        if (rect.top - top >= 6) {
          out.push([]);
          top = rect.top;
        }
        out.at(-1)?.push(match[0]);
      }
    return out;
  });
/** The words on an element's last line: a line must never end on one word alone. */
const lastLine = async (element: Locator) => (await lines(element)).at(-1) ?? [];

test('/telegram/ finds the seed in Saved Messages and a key in a group, masked and attributed, without a single request', async ({
  page,
}) => {
  const watcher = await watch(page);
  await open(page, '/telegram/');
  watcher.start();

  // The keyboard reaches the file picker. Listening first: the picker can open before a listener added in
  // the same breath is in place.
  const choosing = page.waitForEvent('filechooser');
  await page.getByTestId('choose').focus();
  await page.keyboard.press('Enter');
  const chooser = await choosing;
  expect(chooser.isMultiple()).toBe(true);
  await chooser.setFiles(
    json('result.json', telegramExport({ userId: ME, chats: [team, saved, bot, alex], leftChats: [left] })),
  );

  await expect(page.getByTestId('result')).toBeVisible();
  await expect(page.locator('section[aria-labelledby="found-title"]')).toBeFocused();
  await expect(page.getByTestId('sum-chats')).toHaveText('5');
  await expect(page.getByTestId('sum-yours')).toHaveText('6');
  await expect(page.getByTestId('sum-keys')).toHaveText('3');
  await expect(page.getByTestId('sum-range')).toContainText('24 Dec 2024');
  await expect(page.getByTestId('sum-range')).toContainText('1 Aug 2025');
  // Progress counts every message; the summary says it counts the ones with text, which is all a key can be in.
  const cells = page.locator('.sum-sub');
  await expect(cells.nth(0)).toHaveText('9 messages with text');
  await expect(cells.nth(1)).toHaveText('Saved Messages count as yours');

  // Saved Messages first, though the group's key is newer; then the newest.
  const chats = page.getByTestId('chat');
  await expect(chats).toHaveCount(3);
  const [mine, group, wallet] = [chats.nth(0), chats.nth(1), chats.nth(2)];
  await expect(mine).toHaveAttribute('data-kind', 'saved_messages');
  await expect(mine.locator('h4')).toHaveText('Saved Messages');
  const seed = mine.locator('[data-type="seed-phrase"]');
  await expect(seed).toHaveAttribute('data-who', 'you');
  await expect(seed).toContainText('Seed phrase (12 words)');
  await expect(seed.getByTestId('finding-preview')).toHaveText('le•••• … 12 words hidden');
  await expect(seed.getByTestId('finding-where')).toHaveText('Written by you, 6 Mar 2025 at 14:02.');
  // the chip says what it rates, to a screen reader too
  await expect(seed.locator('.find-meta .chip')).toHaveText(/^(high|medium|low) confidence$/);
  await expect(seed.getByTestId('finding-near')).toContainText('metamask backup, do not share');

  await expect(group).toHaveAttribute('data-kind', 'private_supergroup');
  await expect(group.locator('h4')).toHaveText('Dev team');
  const key = group.locator('[data-type="openai"]');
  await expect(key).toHaveAttribute('data-who', 'other');
  await expect(key.getByTestId('finding-preview')).toHaveText('sk-proj-FA…2yU6');
  await expect(key.getByTestId('finding-where')).toHaveText('Written by Kim, 9 Jul 2025 at 11:30.');
  await expect(key.getByTestId('finding-near')).toContainText('staging uses sk-proj-FA…2yU6');
  // A supergroup's messages have links of their own; Saved Messages' don't. Both say how to find the key.
  await expect(group.getByTestId('find-it')).toContainText('search for a word shown around the key');
  await expect(group.getByTestId('find-it')).not.toContainText('can’t link');
  await expect(mine.getByTestId('find-it')).toContainText('Telegram can’t link to one message here.');
  await expect(page.getByTestId('others')).toHaveText('No keys in 2 other chats.');
  await expect(page.getByTestId('owner-note')).toHaveCount(0);
  await expectNoSecretShown(page, [KEY, WALLET]);

  // What to do stays folded until asked for; someone else's key comes with a warning first.
  const fix = key.locator('details.find-fix');
  await expect(fix.locator('ol.steps')).toBeHidden();
  await fix.locator('summary').click();
  // An API key someone else wrote is theirs to revoke, and in a group only they or an admin can delete it.
  await expect(fix.locator('.find-theirs')).toHaveText(
    'Someone else wrote this. If it is theirs, tell them to revoke it. If the key is yours too:',
  );
  await expect(fix.locator('ol.steps li').last()).toHaveText(
    'Only the writer or an admin can delete it: ask them to, then delete this export too.',
  );

  // A key a bot showed is the person's own wallet: no warning that it is someone else's.
  await expect(wallet).toHaveAttribute('data-kind', 'bot_chat');
  const walletKey = wallet.locator('[data-type="evm-private-key"]');
  await expect(walletKey.getByTestId('finding-where')).toHaveText(
    'Written by Swap Bot, 2 May 2025 at 09:00.',
  );
  await walletKey.locator('details.find-fix summary').click();
  await expect(walletKey.locator('ol.steps li').first()).toBeVisible();
  await expect(walletKey.locator('.find-theirs')).toHaveCount(0);
  await expect(walletKey.locator('ol.steps li').last()).toContainText('delete it for everyone');
  await expectNoSecretShown(page, [KEY, WALLET]);

  // Private groups export only the person's own messages unless told otherwise.
  await expect(page.locator('.steps.get')).toContainText(
    'under Private groups untick Only my messages, so what others posted there is checked too',
  );

  await expectNothingSent(page, watcher);
});

test('/telegram/ reads a zipped export folder and one chat’s own export, and says what to drop instead of the wrong file', async ({
  page,
}) => {
  const watcher = await watch(page);
  await open(page, '/telegram/');
  watcher.start();
  const input = page.getByTestId('file-input');

  // The export folder, zipped by hand: result.json sits in it beside the media.
  await input.setInputFiles({
    name: 'Telegram Desktop.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from(
      await makeZip([
        {
          name: 'DataExport_2025-12-01/result.json',
          data: telegramExport({ userId: ME, chats: [saved, alex] }),
        },
        { name: 'DataExport_2025-12-01/chats/chat_001/photos/photo_1.jpg', data: new Uint8Array(512) },
        { name: '__MACOSX/DataExport_2025-12-01/._result.json', data: new Uint8Array(64) },
      ]),
    ),
  });
  await expect(page.getByTestId('sum-chats')).toHaveText('2');
  await expect(page.getByTestId('chat')).toHaveCount(1);
  await expect(page.getByTestId('chat')).toHaveAttribute('data-kind', 'saved_messages');

  // One chat's own export never says whose account it is: every message is read, and each key names its writer.
  await input.setInputFiles(json('result.json', JSON.stringify(telegramChat(team))));
  await expect(page.getByTestId('owner-note')).toContainText('doesn’t say which account is yours');
  await expect(page.getByTestId('sum-yours')).toHaveText('—');
  await expect(page.getByTestId('finding')).toHaveCount(1);
  await expect(page.getByTestId('finding-where')).toHaveText('Written by Kim, 9 Jul 2025 at 11:30.');
  await expect(page.getByTestId('finding-preview')).toHaveText('sk-proj-FA…2yU6');
  await expect(page.getByTestId('others')).toHaveText('This chat held a key.');
  // one chat: no order to explain
  await expect(page.locator('.flag-head .hint')).not.toContainText('Saved Messages first');
  await expectNoSecretShown(page, [KEY]);

  // Nothing to attribute, so no word on whose messages are whose.
  await input.setInputFiles(json('result.json', JSON.stringify(telegramChat(alex))));
  await expect(page.getByTestId('others')).toHaveText('No keys in this chat.');
  await expect(page.getByTestId('owner-note')).toHaveCount(0);

  // Account information unticked: Saved Messages, the chat with yourself, still says which account is yours.
  await input.setInputFiles(json('result.json', telegramExport({ chats: [team, saved] })));
  await expect(page.getByTestId('chat')).toHaveCount(2);
  await expect(page.getByTestId('sum-yours')).toHaveText('3');
  await expect(page.getByTestId('owner-note')).toHaveCount(0);
  await expectNoSecretShown(page, [KEY]);

  // Telegram's HTML export, and another app's export, each say what to drop instead.
  await input.setInputFiles({
    name: 'messages.html',
    mimeType: 'text/html',
    buffer: Buffer.from('<!DOCTYPE html><html><head><title>Exported Data</title></head><body></body></html>'),
  });
  const failure = page.getByTestId('failure');
  await expect(failure.locator('.fail-title')).toHaveText('This is Telegram’s HTML export.');
  await expect(failure).toContainText('Machine-readable JSON, then drop result.json.');
  await expect(page.getByTestId('result')).toHaveCount(0);

  await input.setInputFiles(
    json(
      'conversations.json',
      chatgptExport([
        { id: 'a', title: 'Deploy', created: 1_740_000_000, turns: [{ role: 'user', text: KEY }] },
      ]),
    ),
  );
  await expect(failure.locator('.fail-title')).toHaveText('This is a ChatGPT export.');
  await expect(failure).toContainText('Only Telegram exports are read here.');
  await expectNoSecretShown(page, [KEY]);

  // A Discord export is an object with a list of messages too, but not a Telegram chat: no all-clear for it.
  await input.setInputFiles(
    json(
      'discord.json',
      JSON.stringify({
        guild: { id: '1', name: 'Friends' },
        channel: { id: '2', type: 'GuildTextChat', name: 'general' },
        messages: [{ id: '3', type: 'Default', content: `staging uses ${KEY}`, author: { name: 'Kim' } }],
      }),
    ),
  );
  await expect(failure.locator('.fail-title')).toHaveText('No Telegram chats in this file.');
  await expect(failure).toContainText('Drop result.json from the folder Telegram Desktop’s export made.');
  // Telegram's export is a folder: no ZIP or Takeout advice, and every wrong file gets a next step.
  for (const [name, title] of [
    ['notes.txt', 'This isn’t a ZIP or a JSON file.'],
    ['empty.json', 'This file is empty.'],
  ]) {
    await input.setInputFiles({
      name,
      mimeType: 'text/plain',
      buffer: Buffer.from(name === 'empty.json' ? '' : 'just some notes'),
    });
    await expect(failure.locator('.fail-title')).toHaveText(title);
    await expect(failure).toContainText('Drop result.json from the folder Telegram Desktop’s export made.');
  }
  await expectNoSecretShown(page, [KEY]);

  await expectNothingSent(page, watcher);
});

test('/telegram/ runs the sample, reads a file dropped anywhere, and stops a long read', async ({ page }) => {
  const watcher = await watch(page);
  await open(page, '/telegram/');
  watcher.start();

  await page.getByTestId('sample').click();
  await expect(page.getByTestId('result')).toContainText('Sample');
  const chats = page.getByTestId('chat');
  await expect(chats).toHaveCount(3);
  await expect(chats.first()).toHaveAttribute('data-kind', 'saved_messages');
  await expect(page.getByTestId('sum-keys')).toHaveText('3');
  await expect(page.getByTestId('others')).toHaveText('No keys in 1 other chat.');
  await expect(page.locator('.flag-head .hint')).toContainText('Saved Messages first, then the newest.');
  // nothing was exported, so nothing to delete
  await expect(page.locator('.done-hint')).toHaveCount(0);
  // The sample's keys, put together the same way the page does.
  await expectNoSecretShown(page, [
    ['sk', 'proj', `FAKE${'aB3xY7kQ9mZ2'.repeat(4)}`].join('-'),
    ['ghp', `FAKE${'aB3xY7kQ'.repeat(4)}`].join('_'),
  ]);

  // Dropped anywhere on the page: an export with nothing in it to revoke.
  await page.evaluate(
    (data) => {
      const files = new DataTransfer();
      files.items.add(new File([data], 'result.json', { type: 'application/json' }));
      for (const type of ['dragenter', 'dragover', 'drop'])
        document.body.dispatchEvent(
          new DragEvent(type, { dataTransfer: files, bubbles: true, cancelable: true }),
        );
    },
    telegramExport({ userId: ME, chats: [alex] }),
  );
  await expect(page.getByTestId('others')).toHaveText('No keys in this chat.');
  await expect(chats).toHaveCount(0);
  await expect(page.locator('.done-hint')).toBeVisible();

  // A big export, made in the page: progress counts the messages, and Stop ends the read. Started from the
  // keyboard, the button that started it goes away, so the keyboard lands on Stop.
  await page.getByTestId('choose').focus();
  await page.evaluate((me) => {
    const words = 'lorem ipsum dolor sit amet, consectetur adipiscing elit sed do eiusmod tempor ';
    const list = Array.from({ length: 100 }, (_, c) => ({
      name: `Group ${c}`,
      type: 'private_supergroup',
      id: 5000 + c,
      messages: Array.from({ length: 1500 }, (_, i) => ({
        id: i + 1,
        type: 'message',
        date: '2025-01-01T10:00:00',
        date_unixtime: String(1_735_725_600 + i),
        from: 'Kim',
        from_id: i % 2 ? `user${me}` : 'user77',
        text: words,
        text_entities: [{ type: 'plain', text: words }],
      })),
    }));
    const input = document.querySelector<HTMLInputElement>('[data-testid=file-input]');
    const files = new DataTransfer();
    files.items.add(
      new File([JSON.stringify({ personal_information: { user_id: me }, chats: { list } })], 'result.json'),
    );
    if (!input) return;
    input.files = files.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, ME);
  await expect(page.getByTestId('read-count')).toContainText('of 150,000 messages');
  await expect(page.getByRole('progressbar')).toBeVisible();
  await expect(page.getByTestId('stop')).toBeFocused();
  await page.getByTestId('stop').click();
  await expect(page.getByTestId('drop')).toContainText('Stopped. Nothing was kept.');
  await expect(page.getByTestId('choose')).toBeFocused();
  await expect(page.getByTestId('result')).toHaveCount(0);

  await expectNothingSent(page, watcher);
});

test('/telegram/ never shows what sits next to a key: a password, a mistyped seed, a .env, an AWS secret', async ({
  page,
}) => {
  // Built at run time: a password, a database password, a JWT secret and an AWS key pair. The key finder
  // knows the AWS key's ID; its secret, without the word "secret" near it, has no pattern of its own.
  const password = ['Hunter', 400 + 2, '-Bravo!'].join('');
  const database = ['PgPass', 'x7Q2m9Lk'].join('-');
  const jwt = Array.from({ length: 48 }, (_, i) => ((i * 7 + 3) % 16).toString(16)).join('');
  const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const awsId = `AKIA${Array.from({ length: 16 }, (_, i) => B32[(i * 11 + 5) % 32]).join('')}`;
  const awsSecret = Array.from(
    { length: 40 },
    (_, i) => `${B32}abcdefghijklmnopqrstuvwxyz01+/`[(i * 13 + 7) % 64],
  ).join('');
  // BIP-39's public all-zero test vector, and a 24-word seed saved with a typo: it fails its checksum, and
  // the key finder takes only a window of it that passes by chance.
  const zero = [...Array(11).fill('abandon'), 'about'].join(' ');
  const padding = [
    'absorb',
    'abstract',
    'cactus',
    'canal',
    'canoe',
    'canvas',
    'carbon',
    'cargo',
    'carpet',
    'casino',
    'castle',
    'catalog',
  ];
  const typo = [...padding.slice(0, 2), TEST_SEED, ...padding.slice(2)].join(' ');
  const notes: TelegramChat = {
    id: ME,
    type: 'saved_messages',
    messages: [
      { id: 1, date: '2025-03-01T10:00:00', ...you, text: `metamask password: ${password}\nseed: ${zero}` },
      {
        id: 2,
        date: '2025-03-02T10:00:00',
        ...you,
        text: `.env for prod\nDATABASE_URL=postgres://admin:${database}@db.internal:5432/app\nOPENAI_API_KEY=${KEY}\nJWT_SECRET=${jwt}\n`,
      },
      { id: 3, date: '2025-03-03T10:00:00', ...you, text: `aws prod\n${awsId}\n${awsSecret}` },
      { id: 4, date: '2025-03-04T10:00:00', ...you, text: `wallet backup (24 words):\n${typo}` },
    ],
  };

  const watcher = await watch(page);
  await open(page, '/telegram/');
  watcher.start();
  await page
    .getByTestId('file-input')
    .setInputFiles(json('result.json', telegramExport({ userId: ME, chats: [notes] })));
  await expect(page.getByTestId('result')).toBeVisible();
  await expect(page.locator('[data-type="aws-access-key"]')).toHaveCount(1);
  // what is no secret still reads
  await expect(page.getByTestId('result')).toContainText('metamask password: ••• seed:');

  for (const shown of [(await page.locator('main').allInnerTexts()).join('\n'), await page.content()]) {
    for (const secret of [password, database, jwt, awsSecret, awsSecret.slice(8, 24)])
      expect(shown).not.toContain(secret);
    for (const word of padding) expect(shown).not.toContain(word);
  }
  await expectNoSecretShown(page, [KEY]);
  await expectNothingSent(page, watcher);
});

test('/telegram/ on a phone: who wrote a key and when, a file read in part, and no word alone on a line', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const GITHUB = fakeKey('github');
  // One key, posted by the person and four others on five days in September.
  const posters = [
    ['Bo', 'user80', '01'],
    ['Ana', 'user79', '02'],
    ['Lee', 'user78', '03'],
    ['Kim', 'user77', '04'],
    ['Sam', `user${ME}`, '06'],
  ] as const;
  const family: TelegramChat = {
    id: 7001,
    name: 'Family',
    type: 'private_group',
    messages: [
      ...posters.map(([from, fromId, date], i) => ({
        id: i + 1,
        date: `2025-09-${date}T10:00:00`,
        from,
        fromId,
        text: `the deploy token is ${GITHUB}`,
      })),
      // a key with words after it, on a line too short for all of them
      { id: 6, date: '2025-09-05T10:00:00', ...kim, text: `staging uses ${KEY} until friday` },
    ],
  };
  // A channel's post that ends on the key, and the file cut off after it.
  const channel: TelegramChat = {
    id: 1_600_000_002,
    name: 'Alpha Calls',
    type: 'public_channel',
    messages: [
      {
        id: 1,
        date: '2025-06-20T12:00:00',
        from: 'Alpha Calls',
        fromId: 'channel1600000002',
        text: `oops, leaked by mistake: ${KEY}`,
      },
      {
        id: 2,
        date: '2025-06-20T12:05:00',
        from: 'Alpha Calls',
        fromId: 'channel1600000002',
        text: 'deleted, sorry',
      },
    ],
  };
  const whole = telegramExport({ userId: ME, chats: [family, channel] });

  const watcher = await watch(page);
  await open(page, '/telegram/');
  watcher.start();
  await page
    .getByTestId('file-input')
    .setInputFiles(json('result.json', whole.slice(0, whole.indexOf('deleted, sorry'))));
  await expect(page.getByTestId('result')).toBeVisible();

  // Read in part: said right under the numbers, the file named once, and the all-clear line says so too.
  const notes = page.getByTestId('notes');
  await expect(notes).toHaveText('result.json This file ends early. The chats before the end were read.');
  const order = await page.evaluate(() => {
    const [notes, chat] = ['[data-testid=notes]', '[data-testid=chat]'].map((query) =>
      document.querySelector(query),
    );
    return Boolean(notes && chat && notes.compareDocumentPosition(chat) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  expect(order).toBe(true);
  await expect(page.getByTestId('others')).toHaveText('Every chat read held a key.');
  // No Saved Messages here: the person's messages are the ones they wrote.
  await expect(page.locator('.sum-sub').nth(1)).toHaveText('Messages you wrote');

  // One list of writers, and every date apart, with the month as the rest of the site writes it.
  const posted = page.locator('[data-kind="private_group"] [data-type="github"]');
  await expect(posted.getByTestId('finding-where')).toHaveText(
    'Written by you, Bo and 3 more, 6 Sep 2025 at 10:00. Also 4 Sep at 10:00, 3 Sep at 10:00 and 2 more times.',
  );

  const post = page.locator('[data-kind="public_channel"] [data-type="openai"]');
  await expect(page.locator('[data-kind="public_channel"]').getByTestId('find-it')).not.toContainText(
    'can’t link',
  );
  await post.locator('details.find-fix summary').click();
  await expect(post.locator('.find-theirs')).toContainText('tell them to revoke it.');
  await expect(post.locator('ol.steps li').last()).toHaveText(
    'Only the writer or an admin can delete it: ask them to, then delete this export too.',
  );
  // Neither the masked key at the end of the words around it, nor the host of the revoke link, sits alone.
  expect((await lastLine(post.getByTestId('finding-near').locator('q'))).length).toBeGreaterThan(1);
  expect((await lastLine(post.locator('.find-fix a.btn'))).length).toBeGreaterThan(1);
  // With words after the key, it goes with them: no line of the words around holds one word.
  const middle = page.locator('[data-kind="private_group"] [data-type="openai"]').getByTestId('finding-near');
  const quoted = await lines(middle.locator('q'));
  expect(quoted.length).toBeGreaterThan(1);
  for (const line of quoted) expect(line.length).toBeGreaterThan(1);
  await expectNoSecretShown(page, [KEY, GITHUB]);
  await expectNothingSent(page, watcher);
});
