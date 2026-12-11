import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import {
  chatgptExport,
  claudeExport,
  cutOff,
  fakeKey,
  geminiActivity,
  makeZip,
  TEST_SEED,
  type ZipInput,
} from './fixtures/export';
import { expectNothingSent, open, watch } from './support';

const KEY = fakeKey('openai');
const GITHUB = fakeKey('github');

const zip = async (name: string, files: ZipInput[]) => ({
  name,
  mimeType: 'application/zip',
  buffer: Buffer.from(await makeZip(files)),
});

/** Nothing outside the files may show a secret: not the text, not an attribute, not a hidden element. */
async function expectNoSecretShown(page: Page) {
  for (const shown of [(await page.locator('main').allInnerTexts()).join('\n'), await page.content()]) {
    for (const secret of [KEY, GITHUB, KEY.slice(12, 28), GITHUB.slice(8, 24)])
      expect(shown).not.toContain(secret);
    for (const word of ['winner', 'sausage', 'yellow']) expect(shown).not.toContain(word);
  }
}

// A ChatGPT export split into two numbered files. The seed was pasted, then edited away: it lives on a side
// branch of the chat's tree, off the path the app shows.
const chatgptZip = () =>
  zip('chatgpt-export.zip', [
    {
      name: 'conversations-1.json',
      data: chatgptExport([
        {
          id: 'wallet-chat',
          title: 'Wallet backup',
          created: Date.parse('2025-03-02T09:00:00Z') / 1000,
          turns: [
            {
              role: 'user',
              text: `Is this my backup?\n${TEST_SEED}`,
              editedTo: 'Is this my backup? (removed)',
            },
            { role: 'assistant', text: 'Never share a recovery phrase.' },
          ],
        },
        {
          id: 'pasta',
          title: 'Pasta for six',
          created: 1_740_000_000,
          turns: [{ role: 'user', text: 'pasta?' }],
        },
      ]),
    },
    {
      name: 'conversations-2.json',
      data: chatgptExport([
        {
          id: 'lisbon',
          title: 'Trip to Lisbon',
          created: 1_741_000_000,
          turns: [{ role: 'user', text: 'trams?' }],
        },
      ]),
    },
    { name: 'user.json', data: '{"id":"user-1"}' },
    { name: 'chat.html', data: '<html></html>' },
  ]);

const claudeZip = () =>
  zip('claude-data.zip', [
    {
      name: 'conversations.json',
      data: claudeExport([
        {
          uuid: 'claude-ci',
          name: 'Why does CI fail?',
          created: '2025-07-09T11:30:00Z',
          turns: [
            {
              sender: 'human',
              text: 'CI fails. My .env is attached.',
              attachments: [{ file_name: '.env', extracted_content: `GITHUB_TOKEN=${GITHUB}` }],
            },
            { sender: 'assistant', text: 'Use a repository secret.' },
          ],
        },
        {
          uuid: 'claude-poem',
          name: 'A poem',
          created: '2024-12-24T20:00:00Z',
          turns: [{ sender: 'human', text: 'a poem?' }],
        },
      ]),
    },
    { name: 'users.json', data: '[{"uuid":"u"}]' },
  ]);

test('/export/ lists the ChatGPT and Claude chats that held a key, masked, without a single request', async ({
  page,
}) => {
  const watcher = await watch(page);
  await open(page, '/export/');
  watcher.start();

  // The keyboard reaches the file picker; both ZIPs go in at once. Listening first: the picker can open
  // before a listener added in the same breath is in place.
  const choosing = page.waitForEvent('filechooser');
  await page.getByTestId('choose').focus();
  await page.keyboard.press('Enter');
  const chooser = await choosing;
  expect(chooser.isMultiple()).toBe(true);
  await chooser.setFiles([await chatgptZip(), await claudeZip()]);

  const result = page.getByTestId('result');
  await expect(result).toBeVisible();
  await expect(page.locator('section[aria-labelledby="found-title"]')).toBeFocused();
  await expect(page.getByTestId('sum-chats')).toHaveText('5');
  await expect(page.getByTestId('sum-yours')).toHaveText('6');
  await expect(page.getByTestId('sum-keys')).toHaveText('2');
  await expect(page.getByTestId('sum-range')).toContainText('24 Dec 2024');
  await expect(page.getByTestId('sum-range')).toContainText('9 Jul 2025');

  // Newest first: the Claude chat, then the ChatGPT one whose key sits on a side branch.
  const chats = page.getByTestId('chat');
  await expect(chats).toHaveCount(2);
  await expect(chats.nth(0)).toHaveAttribute('data-app', 'claude');
  await expect(chats.nth(0)).toContainText('Why does CI fail?');
  await expect(chats.nth(0).getByTestId('open-chat')).toHaveAttribute(
    'href',
    'https://claude.ai/chat/claude-ci',
  );
  await expect(chats.nth(0).locator('[data-type="github"]')).toContainText('In your message');
  await expect(chats.nth(0).getByTestId('finding-preview')).toHaveText('ghp_FA…E8rT');
  await expect(chats.nth(1)).toHaveAttribute('data-app', 'chatgpt');
  await expect(chats.nth(1)).toContainText('Wallet backup');
  await expect(chats.nth(1).getByTestId('open-chat')).toHaveAttribute(
    'href',
    'https://chatgpt.com/c/wallet-chat',
  );
  await expect(chats.nth(1).locator('[data-type="seed-phrase"]')).toContainText('Seed phrase (12 words)');
  await expect(chats.nth(1).getByTestId('finding-preview')).toHaveText('le•••• … 12 words hidden');
  // "Open this chat" shows the edited version: the card says where the seed is, and how to get there.
  await expect(chats.nth(1).getByTestId('finding-where')).toHaveText(
    'In another version of your message. ChatGPT keeps every version: in the chat, use the ‹ › arrows under that message to see it.',
  );
  await expect(chats.nth(0).getByTestId('finding-where')).toHaveText('In your message.');
  // the chip says what it rates, to a screen reader too
  await expect(chats.nth(1).locator('.find-meta .chip')).toHaveText('high confidence');
  await expect(page.getByTestId('others')).toHaveText('No keys in 3 other chats.');
  await expectNoSecretShown(page);

  // What to do stays folded until asked for.
  const fix = chats.nth(1).locator('details.find-fix');
  await expect(fix.locator('ol.steps')).toBeHidden();
  await fix.locator('summary').click();
  await expect(fix.locator('ol.steps li').first()).toBeVisible();

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('cleanup').click()]);
  expect(download.suggestedFilename()).toMatch(/^faxeum-cleanup-list-\d{4}-\d{2}-\d{2}\.md$/);
  const list = await readFile(await download.path(), 'utf8');
  expect(list).toContain('Open it: https://chatgpt.com/c/wallet-chat');
  expect(list).toContain('Open it: https://claude.ai/chat/claude-ci');
  expect(list).toContain('`le•••• … 12 words hidden`. In another version of your message.');
  for (const secret of [KEY, GITHUB, GITHUB.slice(8, 24)]) expect(list).not.toContain(secret);
  for (const word of ['winner', 'sausage', 'yellow']) expect(list).not.toContain(word);
  // only what the page says it holds: chats, links and steps, not the names of the files read
  for (const name of ['chatgpt-export.zip', 'claude-data.zip']) expect(list).not.toContain(name);

  // An export of one chat that held a key says so of that chat, not of "every chat here".
  await page.getByTestId('file-input').setInputFiles({
    name: 'conversations.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      chatgptExport([
        { id: 'one', title: 'Deploy', created: 1_740_000_000, turns: [{ role: 'user', text: KEY }] },
      ]),
    ),
  });
  await expect(page.getByTestId('chat')).toHaveCount(1);
  await expect(page.getByTestId('others')).toHaveText('This chat held a key.');
  await expectNoSecretShown(page);

  await expectNothingSent(page, watcher);
});

test.describe('in Bangkok', () => {
  // My Activity lists Gemini prompts by the person's own day: 22:00 UTC on 28 Nov is 05:00 on the 29th there.
  test.use({ timezoneId: 'Asia/Bangkok' });

  test('/export/ reads Gemini from a Takeout ZIP by local day, and says why a ZIP could not be read', async ({
    page,
  }) => {
    const watcher = await watch(page);
    await open(page, '/export/');
    watcher.start();

    // Takeout translates its folder and file names; only the shape says it is Gemini.
    await page.getByTestId('file-input').setInputFiles([
      await zip('takeout-20251201.zip', [
        { name: 'Takeout/archive_browser.html', data: '<html></html>' },
        {
          name: 'Takeout/Mi actividad/Apps de Gemini/MiActividad.json',
          data: geminiActivity([
            {
              prompt: `why 401? OPENAI_API_KEY=${KEY}`,
              answerHtml: '<p>Rotate it.</p>',
              time: '2025-11-28T22:00:00Z',
            },
            { prompt: 'a poem', answerHtml: '<p>Roses.</p>', time: '2025-11-29T10:00:00Z' },
          ]),
        },
      ]),
    ]);
    const chat = page.getByTestId('chat');
    await expect(chat).toHaveCount(1);
    await expect(chat).toHaveAttribute('data-app', 'gemini');
    await expect(chat.locator('.chat-title')).toHaveText('Gemini prompts on 29 Nov 2025');
    // the title names the day: no second date beside it, least of all a UTC one
    await expect(chat.locator('.chat-date')).toHaveCount(0);
    await expect(chat.getByTestId('open-chat')).toHaveAttribute(
      'href',
      'https://myactivity.google.com/product/gemini',
    );
    await expect(chat.locator('[data-type="openai"]')).toBeVisible();
    await expect(chat.getByTestId('finding-preview')).toHaveText('sk-proj-FA…2yU6');
    await expect(chat.getByTestId('finding-where')).toHaveText('In your message, at 05:00 your time.');
    await expect(chat.locator('.chat-delete')).toHaveText('Then delete that prompt in My Activity.');
    // both prompts fell on the 29th, Bangkok time
    await expect(page.getByTestId('sum-chats')).toHaveText('1');
    await expectNoSecretShown(page);

    // One file that can't be read: its own reason is the headline, not "no chats in this file".
    await page
      .getByTestId('file-input')
      .setInputFiles(
        await zip('locked.zip', [
          { name: 'conversations.json', data: chatgptExport([]), method: 'store', encrypted: true },
        ]),
      );
    const failure = page.getByTestId('failure');
    await expect(failure.locator('.fail-title')).toHaveText(
      'This ZIP is password-protected. Unzip it with its password, then drop the JSON inside.',
    );
    await expect(failure.getByTestId('notes')).toHaveCount(0);

    // An export cut off partway, like a download that stopped early.
    const whole = await makeZip([
      { name: 'conversations.json', data: chatgptExport([]) },
      { name: 'x.bin', data: new Uint8Array(4096) },
    ]);
    await page.getByTestId('file-input').setInputFiles({
      name: 'chatgpt-export.zip',
      mimeType: 'application/zip',
      buffer: Buffer.from(cutOff(whole)),
    });
    await expect(failure).toContainText('This ZIP is incomplete. Download it again.');
    await expect(page.getByTestId('result')).toHaveCount(0);

    await expectNothingSent(page, watcher);
  });
});

test('/export/ says what it could not read before the numbers, and what is maybe not a key', async ({
  page,
}) => {
  const watcher = await watch(page);
  await open(page, '/export/');
  watcher.start();

  const poem = [
    'ocean',
    'river',
    'forest',
    'garden',
    'winter',
    'summer',
    'shadow',
    'silver',
    'bridge',
    'island',
  ];
  const words = [...poem, 'thunder', 'valley'].map((word, i) => `${i + 1}. ${word}`).join('\n');
  const cut = chatgptExport(
    Array.from({ length: 6 }, (_, i) => ({
      id: `cut-${i}`,
      title: `Cut ${i}`,
      turns: [{ role: 'user', text: 'hi' }],
    })),
  );
  await page.getByTestId('file-input').setInputFiles([
    {
      name: 'conversations.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        chatgptExport([
          { id: 'deploy', title: 'Deploy', created: 1_740_000_000, turns: [{ role: 'user', text: KEY }] },
          {
            id: 'poem',
            title: 'Words for a poem',
            created: 1_740_100_000,
            turns: [
              { role: 'user', text: 'Give me 12 nature words for a poem, numbered.' },
              { role: 'assistant', text: `Here are 12 words for your poem:\n${words}` },
            ],
          },
          { id: 'pasta', title: 'Pasta', created: 1_740_200_000, turns: [{ role: 'user', text: 'pasta?' }] },
        ]),
      ),
    },
    {
      name: 'part-2.json',
      mimeType: 'application/json',
      buffer: Buffer.from(cut.slice(0, cut.length * 0.6)),
    },
    {
      name: 'chatgpt-export.zip',
      mimeType: 'application/zip',
      buffer: Buffer.from(cutOff(await makeZip([{ name: 'conversations.json', data: cut }]))),
    },
  ]);

  // Before the numbers, which would look whole without it.
  const partial = page.getByTestId('partial');
  await expect(partial).toContainText('Not everything was read:');
  const above = await partial.boundingBox();
  const sum = await page.locator('.sum').boundingBox();
  expect(above && sum && above.y + above.height <= sum.y).toBe(true);
  const notes = partial.getByTestId('notes').locator('li');
  await expect(notes).toHaveText([
    // each file named once
    'chatgpt-export.zip This ZIP is incomplete. Download it again.',
    'part-2.json ends early. The chats before the end were read.',
  ]);
  await expect(page.getByTestId('others')).toHaveText(
    /^No keys in \d+ other chats, in what could be read\.$/,
  );

  // A word list in ChatGPT's reply is no key, but it is still there to check.
  await expect(page.getByTestId('sum-keys')).toHaveText('1');
  await expect(page.getByTestId('chat')).toHaveCount(1);
  const maybe = page.getByTestId('maybe');
  await expect(maybe).toContainText(
    'Maybe not a key: a list of words in ChatGPT’s reply looks like a seed, but its checksum fails.',
  );
  await expect(maybe).toContainText('Words for a poem');
  await expect(maybe.getByRole('link', { name: 'Open this chat' })).toHaveAttribute(
    'href',
    'https://chatgpt.com/c/poem',
  );
  await expectNoSecretShown(page);

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('cleanup').click()]);
  const list = await readFile(await download.path(), 'utf8');
  expect(list).toContain('Not read:\n\n- chatgpt-export.zip: This ZIP is incomplete. Download it again.');
  expect(list).toContain('- part-2.json ends early. The chats before the end were read.');
  expect(list).toContain('## Maybe not a key');

  await expectNothingSent(page, watcher);
});

test('/export/ runs the sample, reads a dropped file, and stops a long read', async ({ page }) => {
  const watcher = await watch(page);
  await open(page, '/export/');
  watcher.start();

  await page.getByTestId('sample').click();
  await expect(page.getByTestId('result')).toContainText('Sample');
  await expect(page.getByTestId('chat')).toHaveCount(3);
  await expect(page.getByTestId('sum-keys')).toHaveText('3');
  await expect(page.getByTestId('others')).toHaveText('No keys in 2 other chats.');
  await expectNoSecretShown(page);
  // Made-up chats: no link to a chat that doesn't exist, on the page or in the list.
  for (const open of await page.getByTestId('open-chat').all()) await expect(open).toBeDisabled();
  await expect(page.getByTestId('chat').first()).toContainText(
    'In a real export this opens the chat in Claude.',
  );
  const [sampleList] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('cleanup').click(),
  ]);
  const listed = await readFile(await sampleList.path(), 'utf8');
  expect(listed).toContain('Open it: (made-up chat)');
  expect(listed).not.toMatch(/chatgpt\.com\/c\/|claude\.ai\/chat\//);

  // Dropped anywhere on the page, with the files beside it in its folder: a Claude export with nothing in
  // it to revoke. The files that hold no chats share one quiet line.
  await page.evaluate(
    (json) => {
      const files = new DataTransfer();
      files.items.add(new File([json], 'conversations.json', { type: 'application/json' }));
      files.items.add(new File(['{"uuid":"u"}'], 'users.json', { type: 'application/json' }));
      files.items.add(new File(['<html></html>'], 'chat.html', { type: 'text/html' }));
      const zone = document.querySelector('[data-testid=drop]');
      for (const type of ['dragenter', 'dragover', 'drop'])
        zone?.dispatchEvent(new DragEvent(type, { dataTransfer: files, bubbles: true, cancelable: true }));
    },
    claudeExport([{ uuid: 'c-1', name: 'Hello', turns: [{ sender: 'human', text: 'hi' }] }]),
  );
  await expect(page.getByTestId('others')).toHaveText('No keys in this chat.');
  await expect(page.getByTestId('chat')).toHaveCount(0);
  await expect(page.getByTestId('skipped')).toHaveText('No chats to read in chat.html and users.json.');

  // A big export, made in the page: progress counts the chats, and Stop ends the read. Started from the
  // keyboard, the button that started it goes away, so the keyboard lands on Stop.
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
  await expect(page.getByRole('progressbar')).toBeVisible();
  await expect(page.getByTestId('stop')).toBeFocused();
  // A file dropped now is not read: the page says so instead of taking it in silence.
  await page.evaluate(() => {
    const files = new DataTransfer();
    files.items.add(new File(['[]'], 'late.json', { type: 'application/json' }));
    const zone = document.querySelector('[data-testid=drop]');
    for (const type of ['dragenter', 'dragover', 'drop'])
      zone?.dispatchEvent(new DragEvent(type, { dataTransfer: files, bubbles: true, cancelable: true }));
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

test('/export/ wraps the steps to an export and the app counts without one left alone', async ({ page }) => {
  await open(page, '/export/');
  // Each step of a path is one piece: a wrapped path that leaves one step alone on its last line is a fault.
  const lone = () =>
    page
      .locator('.path:not(.path-none)')
      .evaluateAll((paths) =>
        paths
          .map((path) => [...path.children].map((step) => Math.round(step.getBoundingClientRect().top)))
          .filter((tops) => new Set(tops).size > 1 && tops.filter((top) => top === tops.at(-1)).length === 1),
      );
  // A wrapped path ends a line on its "›": the step that starts a line starts with its own words.
  const leading = () =>
    page.locator('.path:not(.path-none) > span').evaluateAll((steps) =>
      steps.flatMap((step) => {
        const words = document.createRange();
        words.selectNodeContents(step);
        const gap = words.getBoundingClientRect().left - step.getBoundingClientRect().left;
        return gap > 1 ? [step.textContent] : [];
      }),
    );
  for (const width of [1440, 1280, 1140, 1080, 1024, 390, 375, 360, 320]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await lone(), `paths at ${width}px`).toEqual([]);
    expect(await leading(), `paths at ${width}px`).toEqual([]);
  }

  // One app a line under the chat count: no separator to strand at the end of a wrapped line.
  await page.getByTestId('sample').click();
  const apps = page.locator('.sum-apps > span');
  await expect(apps).toHaveCount(2);
  for (const width of [1280, 1080, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const tops = await apps.evaluateAll((spans) =>
      spans.map((app) => Math.round(app.getBoundingClientRect().top)),
    );
    expect(new Set(tops).size, `apps at ${width}px`).toBe(2);
  }
  await expect(page.locator('.sum-apps')).not.toContainText('·');
});
