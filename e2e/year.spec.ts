import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import {
  chatgptExport,
  claudeExport,
  cutOff,
  fakeKey,
  makeZip,
  TEST_SEED,
  telegramExport,
  type ZipInput,
} from './fixtures/export';
import { expectNothingSent, open, watch } from './support';

// Busiest hours and streaks are counted on the person's clock: this one is in Seoul (UTC+9, no daylight saving).
test.use({ timezoneId: 'Asia/Seoul' });

const KEY = fakeKey('openai');
// After a key is found, the clock hint says what to do next: it links the export scan once that tool is open.
const board: { live: { id?: string }[] } = JSON.parse(
  readFileSync(new URL('../src/data/board.json', import.meta.url), 'utf8'),
);
const EXPORT_OPEN = board.live.some((item) => item.id === 'export');
const KEY_STEP = EXPORT_OPEN
  ? 'See which chats held a key, then revoke each key or move the funds.'
  : 'For each key found, revoke it or move the funds, then delete the chats that held it.';
const s = (iso: string) => Date.parse(iso) / 1000;

/** Titles and words of one export. Two of these differ in every title and word, never in a count. */
interface Wording {
  titles: [string, string, string, string, string];
  /** Four words, three, three, two and four: the same in every wording. */
  texts: [string, string, string, string, string];
}
const FIRST: Wording = {
  titles: ['Zebra migration plan', 'Deploy script', 'Pasta night', 'Old hello', 'Wallet backup'],
  texts: ['plan the zebra migration', 'and the otters', 'pasta for six', 'hello there', 'is this my backup?'],
};
const SECOND: Wording = {
  titles: ['Quarterly heron census', 'Ferry timetable', 'Lantern repair', 'Garden gnome', 'Cellar inventory'],
  texts: [
    'count every grey heron',
    'near the pier',
    'lantern wick spares',
    'good morning',
    'where are the jars?',
  ],
};

const zip = async (name: string, files: ZipInput[]) => ({
  name,
  mimeType: 'application/zip',
  buffer: Buffer.from(await makeZip(files)),
});

// A ChatGPT export and a Claude export: four chats in March and July 2025, one in June 2024, a fake key and
// the BIP-39 test phrase. Times are UTC; in Seoul, 01:00 is 10:00 the same day.
const exportsOf = ({ titles, texts }: Wording) =>
  Promise.all([
    zip('chatgpt-export.zip', [
      {
        name: 'conversations.json',
        data: chatgptExport([
          {
            id: 'first',
            title: titles[0],
            created: s('2025-03-03T01:00:00Z'),
            updated: s('2025-03-03T01:20:00Z'),
            turns: [
              { role: 'user', text: texts[0], time: s('2025-03-03T01:00:00Z') },
              { role: 'assistant', text: 'A reply.', time: s('2025-03-03T01:00:30Z') },
              { role: 'user', text: texts[1], time: s('2025-03-03T01:20:00Z') },
            ],
          },
          {
            id: 'second',
            title: titles[1],
            created: s('2025-03-04T01:10:00Z'),
            turns: [
              { role: 'user', text: `my key ${KEY}`, time: s('2025-03-04T01:10:00Z') },
              { role: 'assistant', text: 'Revoke it.', time: s('2025-03-04T01:11:00Z') },
            ],
          },
          {
            id: 'third',
            title: titles[2],
            created: s('2025-03-05T12:00:00Z'),
            turns: [{ role: 'user', text: texts[2], time: s('2025-03-05T12:00:00Z') }],
          },
          {
            id: 'fourth',
            title: titles[3],
            created: s('2024-06-01T03:00:00Z'),
            turns: [{ role: 'user', text: texts[3], time: s('2024-06-01T03:00:00Z') }],
          },
        ]),
      },
      { name: 'user.json', data: '{"id":"user-1"}' },
    ]),
    zip('claude-data.zip', [
      {
        name: 'conversations.json',
        data: claudeExport([
          {
            uuid: 'fifth',
            name: titles[4],
            created: '2025-07-09T11:30:00Z',
            turns: [
              {
                sender: 'human',
                text: texts[4],
                time: '2025-07-09T11:30:00Z',
                attachments: [{ file_name: 'notes.txt', extracted_content: TEST_SEED }],
              },
              { sender: 'assistant', text: 'Never share it.', time: '2025-07-09T11:31:00Z' },
            ],
          },
        ]),
      },
    ]),
  ]);

type Probe = Window & { drawn: { text: string; y: number; font: string }[] };

/** Records every string any canvas on the page draws, with its baseline and font. */
const recordCanvasText = (page: Page) =>
  page.addInitScript(() => {
    const probe = window as unknown as Probe;
    probe.drawn = [];
    const proto = CanvasRenderingContext2D.prototype;
    for (const name of ['fillText', 'strokeText'] as const) {
      const original = proto[name];
      proto[name] = function (
        this: CanvasRenderingContext2D,
        ...args: Parameters<CanvasRenderingContext2D['fillText']>
      ) {
        probe.drawn.push({ text: String(args[0]), y: args[2], font: this.font });
        return original.apply(this, args);
      };
    }
  });
const drawnText = (page: Page) =>
  page.evaluate(() => (window as unknown as Probe).drawn.map((call) => call.text).join('\n'));

/** On the card drawn last: the gap from the lowest point of the big number (a comma's tail) to the top of
 * the words under it. The old layout left 2 px: the tail looked glued to the words. */
const heroClearance = (page: Page) =>
  page.evaluate(() => {
    const { drawn } = window as unknown as Probe;
    const at = drawn.findLastIndex((call) => /^chats? with AI$/.test(call.text));
    const [hero, words] = [drawn[at - 1], drawn[at]];
    const ctx = document.createElement('canvas').getContext('2d');
    if (!hero || !words || !ctx) return Number.NaN;
    ctx.font = hero.font;
    const tail = hero.y + ctx.measureText(hero.text).actualBoundingBoxDescent;
    ctx.font = words.font;
    return words.y - ctx.measureText(words.text).actualBoundingBoxAscent - tail;
  });

/** The outline style of a year or size chip. */
const ringOf = (page: Page, name: 'year' | 'size', value: string) =>
  page
    .locator(`input[name=${name}][value="${value}"] + span`)
    .evaluate((chip) => getComputedStyle(chip).outlineStyle);

/** Saves the card shown now and returns its file name and bytes. */
async function saveCard(page: Page, size: 'wide' | 'tall') {
  await page.locator(`input[name=size][value=${size}]`).check();
  await expect(page.locator(`[data-testid=card][data-size=${size}][data-drawn]`)).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('download').click()]);
  return { name: download.suggestedFilename(), bytes: new Uint8Array(await readFile(await download.path())) };
}

/** Width and height from a PNG's header, once its signature checks out. */
function pngSize(bytes: Uint8Array): [number, number] {
  expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  return [view.getUint32(16), view.getUint32(20)];
}

/** Loads the bytes into an <img> in the page, from a blob URL, and returns the decoded size. */
const decoded = (page: Page, bytes: Uint8Array) =>
  page.evaluate(
    async (data) => {
      const url = URL.createObjectURL(new Blob([new Uint8Array(data)], { type: 'image/png' }));
      try {
        const image = new Image();
        image.src = url;
        await image.decode();
        return [image.naturalWidth, image.naturalHeight];
      } finally {
        URL.revokeObjectURL(url);
      }
    },
    [...bytes],
  );

/** The tallest run of blank rows across a card, between its top line and its footer. One app once left a
 * 153 px band under its bar, which reads as something missing; the card's own gaps are under 120. */
const emptyBand = (page: Page, bytes: Uint8Array) =>
  page.evaluate(
    async (data) => {
      const bitmap = await createImageBitmap(new Blob([new Uint8Array(data)], { type: 'image/png' }));
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return Number.NaN;
      ctx.drawImage(bitmap, 0, 0);
      const { data: rgba, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const pixels = new Uint32Array(rgba.buffer);
      const blank = pixels[0];
      let tallest = 0;
      let run = 0;
      for (let y = Math.round(height * 0.11); y < Math.round(height * 0.92); y++) {
        run = pixels.subarray(y * width, (y + 1) * width).every((pixel) => pixel === blank) ? run + 1 : 0;
        tallest = Math.max(tallest, run);
      }
      return tallest;
    },
    [...bytes],
  );

/** No title or word from a chat, and no secret, anywhere in the page: text, attributes or hidden elements. */
async function expectNoChatShown(page: Page, wording: Wording) {
  const shown = [(await page.locator('main').allInnerTexts()).join('\n'), await page.content()];
  for (const text of shown) {
    for (const title of wording.titles) expect(text).not.toContain(title);
    for (const words of wording.texts) expect(text).not.toContain(words);
    expect(text).not.toContain(KEY.slice(8, 24));
    expect(text).not.toContain('sausage');
  }
}

test('/year/ counts a year from two exports and draws a card that holds counts only, without a single request', async ({
  page,
}) => {
  await recordCanvasText(page);
  const watcher = await watch(page);
  await open(page, '/year/');
  watcher.start();
  // The kicker names the tool; the heading under it says something more.
  const kicker = await page.locator('.page-head .kicker').textContent();
  expect(kicker).toBe('Your year in AI');
  expect(await page.locator('main h1').textContent()).not.toContain(kicker);
  // What the card holds is what each size draws.
  await expect(page.getByRole('complementary', { name: 'What the card holds' })).toContainText(
    'The tall card adds your busiest day, your longest chat and the date of your first chat.',
  );

  // The keyboard reaches the file picker; both ZIPs go in at once.
  const choosing = page.waitForEvent('filechooser');
  await page.getByTestId('choose').focus();
  await page.keyboard.press('Enter');
  const chooser = await choosing;
  expect(chooser.isMultiple()).toBe(true);
  await chooser.setFiles(await exportsOf(FIRST));

  const stats = page.getByTestId('stats');
  await expect(stats).toHaveAttribute('data-year', '2025');
  await expect(page.locator('section[aria-labelledby="stats-title"]')).toBeFocused();
  await expect(page.locator('#stats-title')).toHaveText('Your 2025.');
  await expect(page.getByTestId('sum-chats')).toHaveText('4');
  await expect(page.getByTestId('sum-prompts')).toHaveText('5');
  await expect(page.getByTestId('sum-words')).toHaveText(String(4 + 3 + 3 + 3 + 4 + 12));
  await expect(page.getByTestId('sum-keys')).toHaveText('2');
  // One of the two is a seed phrase: no revoking that, its funds move.
  await expect(page.locator('.sum-keys .sum-sub')).toHaveText('Revoke or move funds');
  await expect(page.getByTestId('fact-month')).toContainText('March');
  await expect(page.getByTestId('fact-month')).toContainText('4 prompts');
  await expect(page.getByTestId('fact-weekday')).toContainText('Monday');
  // 01:00 UTC is 10:00 in Seoul: the busiest hour is read on the person's clock
  await expect(page.getByTestId('fact-hour')).toContainText('10:00');
  await expect(page.getByTestId('fact-streak')).toContainText('3 days');
  await expect(page.getByTestId('fact-streak')).toContainText('3 Mar to 5 Mar');
  await expect(page.getByTestId('fact-chat')).toContainText('3 messages');
  await expect(page.getByTestId('fact-since')).toContainText('1 Jun 2024');
  // The clock by its name, not its ID: older ones read "Asia/Calcutta" in Chrome.
  await expect(page.getByTestId('clock')).toHaveText(
    `Years, dates and your busiest month, day and hour follow this device’s clock: Korean Standard Time. ${KEY_STEP}`,
  );
  await expect(page.getByTestId('clock').getByRole('link')).toHaveCount(EXPORT_OPEN ? 1 : 0);
  if (EXPORT_OPEN)
    await expect(page.getByTestId('clock').getByRole('link')).toHaveAttribute('href', '/export/');
  const apps = page.getByTestId('apps');
  await expect(apps.locator('[data-app=chatgpt] td')).toHaveText(['3', '6', '4', String(4 + 3 + 3 + 3)]);
  await expect(apps.locator('[data-app=claude] td')).toHaveText(['1', '2', '1', '16']);
  await expect(page.getByTestId('notes')).toHaveCount(0);

  // The other year in the files, and back.
  await page.locator('input[name=year][value="2024"]').check();
  await expect(stats).toHaveAttribute('data-year', '2024');
  await expect(page.getByTestId('sum-chats')).toHaveText('1');
  await expect(page.getByTestId('sum-words')).toHaveText('2');
  await expect(page.getByTestId('sum-keys')).toHaveText('0');
  // None written that year, two in the files: still something to do.
  await expect(page.locator('.sum-keys .sum-sub')).toHaveText('2 outside 2024');
  await expect(page.getByTestId('clock')).toContainText(KEY_STEP);
  // The ring follows focus however the chip got it: Safari drops :focus-visible after an arrow key, and
  // Chrome never sets it on a click.
  expect(await ringOf(page, 'year', '2024')).toBe('solid');
  await page.locator('input[name=year][value="2024"]').press('ArrowRight');
  await expect(stats).toHaveAttribute('data-year', '2025');
  expect(await ringOf(page, 'year', '2025')).toBe('solid');

  // Both cards, at the size each one is for.
  const wide = await saveCard(page, 'wide');
  expect(wide.name).toBe('faxeum-my-2025-in-ai-1200x675.png');
  expect(pngSize(wide.bytes)).toEqual([1200, 675]);
  expect(await decoded(page, wide.bytes)).toEqual([1200, 675]);
  const tall = await saveCard(page, 'tall');
  expect(tall.name).toBe('faxeum-my-2025-in-ai-1080x1350.png');
  expect(pngSize(tall.bytes)).toEqual([1080, 1350]);
  // A screen reader hears every fact the tall card draws, not only the wide card's six.
  await expect(page.getByTestId('card').getByRole('img')).toHaveAttribute(
    'alt',
    'Your 2025 card: 4 chats (ChatGPT 3, Claude 1), prompts 5, words written 29, keys found 2, busiest month March, busiest day Monday, busiest hour 10:00, longest streak 3 days, longest chat 3 messages, with AI since 1 Jun 2024, and a square for each day.',
  );

  // Nothing from a chat was ever drawn or shown: not a title, not a word, not a key.
  const drawn = await drawnText(page);
  expect(drawn).toContain('My 2025 in AI'.toUpperCase());
  for (const title of FIRST.titles) expect(drawn).not.toContain(title);
  for (const word of ['Zebra', 'zebra', 'migration', 'otters', 'pasta', 'backup', 'Deploy', 'Wallet'])
    expect(drawn).not.toContain(word);
  await expectNoChatShown(page, FIRST);

  // The same chats under other titles and other words, same counts: the cards come out pixel for pixel the
  // same, so neither one can hold a title or a word.
  // On 2024 first: a new read opens on 2025, so the cards below can only be the new ones.
  await page.locator('input[name=year][value="2024"]').check();
  await expect(stats).toHaveAttribute('data-year', '2024');
  await page.getByTestId('file-input').setInputFiles(await exportsOf(SECOND));
  await expect(stats).toHaveAttribute('data-year', '2025');
  await expect(page.getByTestId('sum-words')).toHaveText(String(4 + 3 + 3 + 3 + 4 + 12));
  expect((await saveCard(page, 'tall')).bytes).toEqual(tall.bytes);
  expect((await saveCard(page, 'wide')).bytes).toEqual(wide.bytes);
  await expectNoChatShown(page, SECOND);

  await expectNothingSent(page, watcher);
});

test('/year/ tries the sample, says plainly when a file holds no AI chats or was cut off, and stops a long read', async ({
  page,
}) => {
  await recordCanvasText(page);
  const watcher = await watch(page);
  await open(page, '/year/');
  watcher.start();

  await page.getByTestId('sample').click();
  await expect(page.getByTestId('result')).toContainText('Sample');
  await expect(page.getByTestId('stats')).toHaveAttribute('data-year', '2026');
  await expect(page.getByTestId('pick-year').getByRole('radio')).toHaveCount(3);
  await expect(page.getByTestId('sum-keys')).toHaveText('2');
  // The sample's card says it is one, in the picture and in its file name, wherever it ends up.
  const sample = await saveCard(page, 'wide');
  expect(sample.name).toBe('faxeum-sample-2026-in-ai-1200x675.png');
  const drawn = await drawnText(page);
  expect(drawn).toContain('SAMPLE 2026 IN AI');
  expect(drawn).toContain('A sample card, made from made-up chats.');
  expect(drawn).not.toContain('MY 2026 IN AI');
  await expect(page.getByTestId('card').getByRole('img')).toHaveAttribute('alt', /^The sample 2026 card: /);

  // A Telegram export holds no AI chats: it says so in plain words, and there is no card.
  await page.getByTestId('file-input').setInputFiles({
    name: 'result.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      telegramExport({
        userId: 1,
        chats: [
          {
            id: 1,
            type: 'saved_messages',
            messages: [{ id: 1, date: '2025-03-14T10:00:00', from: 'Test', fromId: 'user1', text: 'hi' }],
          },
        ],
      }),
    ),
  });
  // A Telegram export is named as one, and the person is told which exports this page reads.
  await expect(page.getByTestId('failure').locator('.fail-title')).toHaveText('This is a Telegram export.');
  await expect(page.getByTestId('failure').locator('.hint')).toHaveText(
    'Only ChatGPT, Claude or Gemini exports are read here.',
  );
  await expect(page.getByTestId('card')).toHaveCount(0);

  // Chats opened and left empty, or holding only a photo: nothing to count, so no year of empty chats.
  await page.getByTestId('file-input').setInputFiles({
    name: 'conversations.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      claudeExport([
        { uuid: 'empty', created: '2025-04-01T10:00:00Z', turns: [] },
        { uuid: 'photo', created: '2025-04-02T10:00:00Z', turns: [{ sender: 'human', text: '' }] },
      ]),
    ),
  });
  await expect(page.getByTestId('failure').locator('.fail-title')).toHaveText(
    'No ChatGPT, Claude or Gemini chats in this file.',
  );

  // A download that stopped early: what it is, and what to do about it.
  const [whole] = await exportsOf(FIRST);
  await page.getByTestId('file-input').setInputFiles({ ...whole, buffer: Buffer.from(cutOff(whole.buffer)) });
  await expect(page.getByTestId('failure').locator('.fail-title')).toHaveText('This ZIP is incomplete.');
  await expect(page.getByTestId('failure').locator('.hint')).toContainText(
    'Download it again. Its end is missing',
  );

  // A big export, made in the page: progress counts the chats, and Stop ends the read.
  await page.getByTestId('choose').focus();
  await page.evaluate(() => {
    const words = 'lorem ipsum dolor sit amet '.repeat(120);
    const chats = Array.from({ length: 20_000 }, (_, i) => ({
      id: `big-${i}`,
      title: `Chat ${i}`,
      create_time: 1_700_000_000 + i * 600,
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
  // A file dropped now is not read: the page says so instead of leaving it out in silence.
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

test('/year/ reads past a broken time, and a heavy year fits a 360 px phone and its card', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await recordCanvasText(page);
  const watcher = await watch(page);
  await open(page, '/year/');
  watcher.start();

  // A path to an export wraps here: each line ends on its "›", so the step that starts a line starts with
  // its own words.
  const leading = await page.locator('.path:not(.path-none) > span').evaluateAll((steps) =>
    steps.flatMap((step) => {
      const words = document.createRange();
      words.selectNodeContents(step);
      const gap = words.getBoundingClientRect().left - step.getBoundingClientRect().left;
      return gap > 1 ? [step.textContent] : [];
    }),
  );
  expect(leading).toEqual([]);

  // A time no export holds (1e20 seconds) once left the page counting for good. It is no time at all.
  await page.getByTestId('file-input').setInputFiles({
    name: 'conversations.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      chatgptExport([
        { id: 'broken', title: 'Broken', created: 1e20, turns: [{ role: 'user', text: 'lost', time: 1e20 }] },
        {
          id: 'fine',
          title: 'Fine',
          created: s('2025-02-02T02:00:00Z'),
          turns: [{ role: 'user', text: 'kept', time: s('2025-02-02T02:00:00Z') }],
        },
      ]),
    ),
  });
  await expect(page.getByTestId('stats')).toHaveAttribute('data-year', '2025');
  // Once the page stops scrolling, step 2 starts where the fixed nav leaves room, not under it.
  const landing = await page.evaluate(async () => {
    let last = Number.NaN;
    for (let still = 0; still < 12; ) {
      await new Promise((done) => requestAnimationFrame(done));
      still = window.scrollY === last ? still + 1 : 0;
      last = window.scrollY;
    }
    const section = document.querySelector('section[aria-labelledby="stats-title"]');
    const room = Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop);
    return Math.round((section?.getBoundingClientRect().top ?? 0) - room);
  });
  expect(Math.abs(landing)).toBeLessThanOrEqual(4);
  await expect(page.getByTestId('sum-chats')).toHaveText('1');
  await expect(page.locator('.sum-keys .sum-sub')).toHaveText('Nothing to revoke');
  await expect(page.getByTestId('undated')).toHaveText(
    '1 message has no date in the export, so no year counts it.',
  );

  // A heavy year, made in the page: 10,000 chats, 40 of them a 300,000-word paste.
  await page.evaluate(() => {
    const paste = 'w '.repeat(300_000);
    const chats = Array.from({ length: 10_000 }, (_, i) => {
      const time = Date.UTC(2025, 0, 1) / 1000 + i * 3000;
      const node = (id: string, role: string, text: string, parent: string | null, children: string[]) => ({
        id,
        parent,
        children,
        message: { author: { role }, create_time: time, content: { content_type: 'text', parts: [text] } },
      });
      return {
        id: `heavy-${i}`,
        title: `Heavy ${i}`,
        create_time: time,
        mapping: {
          a: node('a', 'user', i < 40 ? paste : 'a b', null, ['b']),
          b: node('b', 'assistant', 'ok', 'a', []),
        },
      };
    });
    const input = document.querySelector<HTMLInputElement>('[data-testid=file-input]');
    const files = new DataTransfer();
    files.items.add(new File([JSON.stringify(chats)], 'conversations.json'));
    if (!input) return;
    input.files = files.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(page.getByTestId('sum-words')).toHaveText('12,019,920', { timeout: 30_000 });
  await expect(page.getByTestId('apps').locator('[data-app=chatgpt] td')).toHaveText([
    '10,000',
    '20,000',
    '10,000',
    '12,019,920',
  ]);
  // Every number fits its cell, and the table fits the screen: nothing cut off, no sideways scroll.
  const fit = await page.evaluate(() => {
    const table = document.querySelector('[data-testid=apps]')?.getBoundingClientRect();
    return {
      sideways: document.documentElement.scrollWidth - window.innerWidth,
      cut: [...document.querySelectorAll('.sum-cell, .when-cell')].flatMap((cell) =>
        cell.scrollWidth > cell.clientWidth ? [cell.textContent] : [],
      ),
      tablePastScreen: Math.max(0, Math.ceil((table?.right ?? 0) - window.innerWidth)),
    };
  });
  expect(fit).toEqual({ sideways: 0, cut: [], tablePastScreen: 0 });

  // The comma in 10,000 hangs below the line: on both cards the words under it stay 8 px clear of its tail.
  await expect(page.locator('[data-testid=card][data-size=wide][data-drawn]')).toBeVisible();
  expect(await heroClearance(page)).toBeGreaterThanOrEqual(8);
  const tall = await saveCard(page, 'tall');
  expect(pngSize(tall.bytes)).toEqual([1080, 1350]);
  expect(await heroClearance(page)).toBeGreaterThanOrEqual(8);
  // One app, one bar: it sits midway between the words and the days, not over an empty band.
  expect(await emptyBand(page, tall.bytes)).toBeLessThan(120);
  expect(await drawnText(page)).toContain('10,000');

  await expectNothingSent(page, watcher);
});

test('/year/ opens on a year without a key and still points to the keys written before it or on no date', async ({
  page,
}) => {
  const watcher = await watch(page);
  await open(page, '/year/');
  watcher.start();

  await page.getByTestId('file-input').setInputFiles({
    name: 'conversations.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      chatgptExport([
        {
          id: 'seed',
          created: s('2025-11-11T11:11:00Z'),
          turns: [
            { role: 'user', text: `is this safe to keep? ${TEST_SEED}`, time: s('2025-11-11T11:11:00Z') },
          ],
        },
        {
          id: 'spring',
          created: s('2026-02-03T01:00:00Z'),
          turns: [{ role: 'user', text: 'plan the week', time: s('2026-02-03T01:00:00Z') }],
        },
        {
          id: 'summer',
          created: s('2026-05-05T01:00:00Z'),
          turns: [{ role: 'user', text: 'plan the trip', time: s('2026-05-05T01:00:00Z') }],
        },
        // No date anywhere: in no year, and its key still counts.
        { id: 'undated', created: null, turns: [{ role: 'user', text: `my key ${KEY}` }] },
      ]),
    ),
  });

  // It opens on 2026, which holds no key: the keys written in 2025 and on no date are not "nothing to revoke".
  const stats = page.getByTestId('stats');
  await expect(stats).toHaveAttribute('data-year', '2026');
  await expect(page.getByTestId('sum-keys')).toHaveText('0');
  await expect(page.locator('.sum-keys .sum-sub')).toHaveText('2 outside 2026');
  await expect(page.getByTestId('clock')).toContainText(KEY_STEP);
  await expect(page.getByTestId('undated')).toHaveText(
    '1 message has no date in the export, so no year counts it.',
  );
  // The card counts its own year.
  await expect(page.getByTestId('card').getByRole('img')).toHaveAttribute(
    'alt',
    /, keys found 0, and a square/,
  );

  await page.locator('input[name=year][value="2025"]').check();
  await expect(stats).toHaveAttribute('data-year', '2025');
  await expect(page.getByTestId('sum-keys')).toHaveText('1');
  await expect(page.locator('.sum-keys .sum-sub')).toHaveText('Revoke or move funds');

  await expectNothingSent(page, watcher);
});
