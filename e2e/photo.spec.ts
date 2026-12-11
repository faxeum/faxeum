import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import {
  exifSegment,
  gpsEntries,
  heifFile,
  pngFile,
  readStoredZip,
  textChunk,
  tiff,
  tinyJpeg,
} from '../src/engine/photo/build.ts';
import { crc32 } from '../src/engine/photo/crc32.ts';
import { readTiff, TAG } from '../src/engine/photo/exif.ts';
import { expectNothingSent, open, watch } from './support';

// Every photo here is built in code: a made-up camera, and positions on public landmarks.
const CAMERA = tiff({
  ifd0: [
    [TAG.make, 2, 'Faxeum'],
    [TAG.model, 2, 'Test Camera'],
  ],
  exif: [
    [TAG.dateTimeOriginal, 2, '2026:12:05 09:41:07'],
    [TAG.bodySerial, 2, 'FXM-0042-TEST'],
  ],
  gps: gpsEntries(48.8584, 2.2945),
});
const JPEG = tinyJpeg({ width: 24, height: 16, segments: [exifSegment(CAMERA)] });
const PNG = pngFile({
  width: 3,
  height: 2,
  before: [textChunk('Author', 'Sam Sample'), textChunk('Comment', 'Shot from the balcony at home')],
});
const HEIC = heifFile({
  items: [
    { id: 1, type: 'hvc1', data: new Uint8Array(64).fill(7) },
    {
      id: 2,
      type: 'Exif',
      data: new Uint8Array([
        0,
        0,
        0,
        0,
        ...tiff({ ifd0: [[TAG.model, 2, 'Phone Test']], gps: gpsEntries(35.6586, 139.7454) }),
      ]),
    },
  ],
});

// The official BIP-39 test vector and an obviously fake key, assembled here so no key-shaped string is committed.
const SEED = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const FAKE_KEY = ['sk', 'proj', `FAKE${'zQ4wE8rT2yU6'.repeat(4)}`].join('-');
// A seed in a caption, and a key as the name of a text chunk: both shown masked, both gone from the copy.
const KEYS_PNG = pngFile({
  before: [textChunk(`OPENAI_API_KEY=${FAKE_KEY}`, 'from my notes'), textChunk('Comment', `backup ${SEED}`)],
});

/** How many TIFF blocks anywhere in the bytes hold a GPS directory. A clean copy has none. */
function gpsDirectories(bytes: Uint8Array): number {
  let found = 0;
  for (let at = 0; at + 8 <= bytes.length; at++) {
    const [a, b, c, d] = bytes.subarray(at, at + 4);
    const header =
      (a === 0x49 && b === 0x49 && c === 42 && d === 0) || (a === 0x4d && b === 0x4d && c === 0 && d === 42);
    if (header && (readTiff(bytes.subarray(at))?.gps.size ?? 0) > 0) found++;
  }
  return found;
}

const has = (bytes: Uint8Array, text: string) => Buffer.from(bytes).includes(text);

async function downloaded(page: Page, click: () => Promise<void>) {
  const [download] = await Promise.all([page.waitForEvent('download'), click()]);
  return { name: download.suggestedFilename(), bytes: new Uint8Array(await readFile(await download.path())) };
}

/** Loads the bytes into an <img> in the page, from a blob URL, and returns the decoded size. */
const decode = (page: Page, bytes: Uint8Array, type: string) =>
  page.evaluate(
    async ({ data, type }) => {
      const url = URL.createObjectURL(new Blob([new Uint8Array(data)], { type }));
      try {
        const image = new Image();
        image.src = url;
        await image.decode();
        return [image.naturalWidth, image.naturalHeight];
      } finally {
        URL.revokeObjectURL(url);
      }
    },
    { data: [...bytes], type },
  );

test('/photo/ shows where a photo was taken and hands back a copy without it, pixels untouched', async ({
  page,
}) => {
  expect(gpsDirectories(JPEG)).toBe(1);
  const watcher = await watch(page);
  await open(page, '/photo/');
  await expect(page.getByTestId('file')).not.toHaveAttribute('accept');
  watcher.start();

  // What the page says the copy leaves out matches what the cleaner does, limits included.
  const formats = page.locator('.formats li');
  await expect(formats).toHaveCount(4);
  for (const line of await formats.allTextContents()) expect(line).toContain('Content Credentials');
  await expect(formats.first()).toContainText('An HDR photo comes back in standard range');
  await expect(page.locator('.cautions')).toContainText("The copy keeps the photo's file name");

  // Focus moves to the results once the first card shows them, so a screen reader lands on what was found.
  const found = page.locator('[aria-labelledby=found-title]');
  await found.evaluate((section) =>
    section.addEventListener('focus', () => section.setAttribute('data-seen', section.textContent ?? ''), {
      once: true,
    }),
  );
  await page
    .getByTestId('file')
    .setInputFiles({ name: 'IMG_2041.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(JPEG) });
  const card = page.getByTestId('photo');
  await expect(card).toHaveAttribute('data-state', 'done');
  await expect(found).toBeFocused();
  await expect(found).toHaveAttribute('data-seen', /Shows where it was taken\./);
  // The finished read is said once, where a screen reader hears it.
  await expect(page.getByTestId('read-done')).toHaveText(
    '4 details found in 1 photo. 1 photo shows where it was taken. 1 clean copy ready.',
  );
  await expect(card.getByRole('heading', { level: 3 })).toHaveText('Shows where it was taken.');
  await expect(card.getByTestId('where')).toHaveText('48.8584° N, 2.2945° E');
  await expect(card.getByTestId('map')).toHaveAttribute(
    'aria-label',
    'World map with a dot at 48.8584° N, 2.2945° E',
  );
  const fields = card.getByTestId('fields');
  await expect(fields).toContainText('Faxeum Test Camera');
  await expect(fields).toContainText('FXM-0042-TEST');
  await expect(fields).toContainText('5 Dec 2026, 09:41:07');
  await expect(card.getByTestId('outcome')).toContainText('left out of your copy. Pixels untouched.');
  await expect(page.getByTestId('photo-summary')).toContainText('1 photo shows where it was taken.');

  const { name, bytes } = await downloaded(page, () => card.getByTestId('download').click());
  expect(name).toBe('IMG_2041-clean.jpg');
  expect(gpsDirectories(bytes)).toBe(0);
  for (const text of ['Faxeum', 'Test Camera', 'FXM-0042-TEST', '2026:12:05'])
    expect(has(bytes, text)).toBe(false);
  // Only the Exif segment is gone: every other byte, the image data included, is the same.
  expect([...bytes]).toEqual([...tinyJpeg({ width: 24, height: 16 })]);
  expect(await decode(page, bytes, 'image/jpeg')).toEqual([24, 16]);

  await expectNothingSent(page, watcher);
});

test('/photo/ shows and removes the text chunks of a PNG', async ({ page }) => {
  const watcher = await watch(page);
  await open(page, '/photo/');
  watcher.start();

  await page
    .getByTestId('file')
    .setInputFiles({ name: 'screenshot.png', mimeType: 'image/png', buffer: Buffer.from(PNG) });
  const card = page.getByTestId('photo');
  await expect(card).toHaveAttribute('data-format', 'png');
  await expect(card.getByRole('heading', { level: 3 })).toHaveText('Names who took it.');
  await expect(card.getByTestId('detail')).toHaveText('Sam Sample');
  await expect(card.getByTestId('fields')).toContainText('Shot from the balcony at home');
  await expect(card.getByTestId('outcome')).toContainText('2 details left out of your copy.');

  const { name, bytes } = await downloaded(page, () => card.getByTestId('download').click());
  expect(name).toBe('screenshot-clean.png');
  expect(has(bytes, 'tEXt')).toBe(false);
  expect(has(bytes, 'Sam Sample')).toBe(false);
  expect([...bytes]).toEqual([...pngFile({ width: 3, height: 2 })]);
  expect(await decode(page, bytes, 'image/png')).toEqual([3, 2]);

  // Keys in a photo's text show masked, never whole, and the clean copy holds none of them.
  await page.getByTestId('clear').click();
  await page
    .getByTestId('file')
    .setInputFiles({ name: 'backup.png', mimeType: 'image/png', buffer: Buffer.from(KEYS_PNG) });
  const keys = page.getByTestId('photo');
  await expect(keys.getByRole('heading', { level: 3 })).toHaveText('Holds a key.');
  await expect(keys.getByTestId('fields')).toContainText('Seed phrase (12 words)');
  await expect(keys.getByTestId('fields')).toContainText('OPENAI_API_KEY=sk-proj-FA…');
  const shown = (await page.locator('main').allInnerTexts()).join('\n');
  expect(shown).not.toContain(FAKE_KEY);
  expect(shown).not.toContain(FAKE_KEY.slice(12, 28));
  for (const word of ['winner', 'sausage', 'yellow']) expect(shown).not.toContain(word);
  const copy = await downloaded(page, () => keys.getByTestId('download').click());
  expect(has(copy.bytes, FAKE_KEY.slice(12, 28))).toBe(false);
  expect(has(copy.bytes, 'sausage')).toBe(false);
  expect([...copy.bytes]).toEqual([...pngFile()]);

  // An empty file says so.
  await page
    .getByTestId('file')
    .setInputFiles({ name: 'empty.jpg', mimeType: 'image/jpeg', buffer: Buffer.alloc(0) });
  await expect(page.getByTestId('photo').nth(1).getByTestId('outcome')).toContainText('This file is empty.');

  // On a phone, a card with no preview gives its file name the whole width.
  await page.setViewportSize({ width: 390, height: 844 });
  const empty = page.getByTestId('photo').nth(1);
  const [media = 0, meta = 0] = await Promise.all(
    ['.photo-media', '.photo-meta'].map((part) =>
      empty.locator(part).evaluate((element) => element.getBoundingClientRect().width),
    ),
  );
  expect(meta).toBeCloseTo(media, 0);

  await expectNothingSent(page, watcher);
});

test('/photo/ reads many photos dropped at once, zips the clean copies, and tries the sample', async ({
  page,
}) => {
  const watcher = await watch(page);
  await open(page, '/photo/');
  watcher.start();

  const files = [
    { name: 'tower.heic', type: 'image/heic', bytes: [...HEIC] },
    { name: 'IMG_2041.jpg', type: 'image/jpeg', bytes: [...JPEG] },
    { name: 'party.gif', type: 'image/gif', bytes: [...Buffer.from('GIF89a'), 1, 0, 1, 0, 0, 0, 0, 59] },
    { name: 'plain.png', type: 'image/png', bytes: [...pngFile()] },
  ];
  const transfer = await page.evaluateHandle((list) => {
    const data = new DataTransfer();
    for (const file of list)
      data.items.add(new File([new Uint8Array(file.bytes)], file.name, { type: file.type }));
    return data;
  }, files);
  await page.getByTestId('drop').dispatchEvent('drop', { dataTransfer: transfer });

  const cards = page.getByTestId('photo');
  await expect(cards).toHaveCount(4);
  await expect(page.locator('[data-testid=photo][aria-busy]')).toHaveCount(0);
  const heic = cards.nth(0);
  await expect(heic).toHaveAttribute('data-format', 'heic');
  await expect(heic.getByTestId('where')).toHaveText('35.6586° N, 139.7454° E');
  await expect(heic.getByTestId('no-preview')).toContainText('HEIC');
  await expect(cards.nth(2)).toHaveAttribute('data-state', 'error');
  await expect(cards.nth(2).getByTestId('outcome')).toContainText("GIF files aren't supported yet.");
  await expect(cards.nth(3).getByRole('heading', { level: 3 })).toHaveText('Nothing hidden found.');
  await expect(page.getByTestId('photo-summary')).toContainText(
    "2 photos show where they were taken. 3 clean copies ready. 1 file couldn't be read.",
  );

  const zip = await downloaded(page, () => page.getByTestId('download-all').click());
  expect(zip.name).toBe('photos-clean.zip');
  const entries = readStoredZip(zip.bytes);
  expect(entries.map((entry) => entry.name)).toEqual([
    'tower-clean.heic',
    'IMG_2041-clean.jpg',
    'plain-clean.png',
  ]);
  for (const entry of entries) {
    expect(entry.crc).toBe(crc32(entry.data));
    expect(entry.localCrc).toBe(entry.crc);
    expect(gpsDirectories(entry.data)).toBe(0);
  }
  // HEIC is cleaned in place: same size, nothing moved.
  expect(gpsDirectories(HEIC)).toBe(1);
  expect(entries[0]?.data.length).toBe(HEIC.length);
  expect([...(entries[1]?.data ?? [])]).toEqual([...tinyJpeg({ width: 24, height: 16 })]);

  await page.getByTestId('clear').click();
  await expect(cards).toHaveCount(0);
  // Clear goes with the cards, so focus lands on the picker, not on the page.
  await expect(page.getByTestId('file')).toBeFocused();

  // The sample: a drawing made in the page, with made-up details.
  await page.getByTestId('sample').click();
  await expect(cards).toHaveCount(1);
  await expect(cards.getByTestId('where')).toHaveText('38.7075° N, 9.1364° W');
  await expect(cards.getByTestId('fields')).toContainText('SAMPLE-0042');
  const sample = await downloaded(page, () => cards.getByTestId('download').click());
  expect(sample.name).toBe('sam-lisbon-clean.jpg');
  expect(gpsDirectories(sample.bytes)).toBe(0);
  expect(has(sample.bytes, 'Lisbon')).toBe(false);
  expect(await decode(page, sample.bytes, 'image/jpeg')).toEqual([1200, 800]);

  await expectNothingSent(page, watcher);
});
