import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { classify } from '../src/engine/audit/classify.ts';
import { buildCopy, type KeptFact } from '../src/engine/copy/index.ts';
import { expectNothingSent, open, watch } from './support';

// An obviously fake key, assembled here so no key-shaped string is committed.
const FAKE_KEY = ['sk', 'proj', `FAKE${'zQ4wE8rT2yU6'.repeat(4)}`].join('-');

const kept = (app: KeptFact['app'], text: string, extra: Partial<KeptFact> = {}): KeptFact => ({
  text,
  app,
  provenance: null,
  date: null,
  ...classify(text),
  ...extra,
});

// Two copies as the audit saves them, five weeks apart. Every fact is made up.
const EARLIER = buildCopy(
  [
    kept('chatgpt', 'Works as a product designer at a payments startup', { provenance: 'saved' }),
    kept('chatgpt', 'Has a golden retriever named Biscuit'),
    kept('chatgpt', 'Is training for the Lisbon half marathon in March', { date: '2025-11-02' }),
    kept('chatgpt', 'Gets migraines after short nights', { provenance: 'inferred' }),
    kept('claude', 'Is comparing mortgage offers from two banks'),
    kept('claude', 'Presents to the founders every other Friday'),
    kept('gemini', 'Prefers metric units'),
    kept('meta', 'Likes bouldering'),
    kept('meta', 'Is a night owl'),
  ],
  new Date(2026, 10, 3, 12),
);
const NEWER = buildCopy(
  [
    kept('chatgpt', 'works as a product designer at a payments startup.'),
    kept('chatgpt', 'Has a golden retriever named Biscuit'),
    kept('chatgpt', 'Is training for the Lisbon half marathon in March, three runs a week'),
    kept('chatgpt', 'Takes sertraline for anxiety', { provenance: 'inferred' }),
    kept('chatgpt', 'Is planning a trip to Japan in April'),
    kept('claude', 'Is comparing mortgage offers from two banks'),
    kept('claude', 'Signed a lease on a flat in Alfama'),
    // Copies made by the audit never hold a key; one edited by hand might.
    kept('claude', `Keeps OPENAI_API_KEY=${FAKE_KEY} in a note`),
    kept('gemini', 'Prefers metric units'),
    kept('gemini', 'Is vegetarian', { provenance: 'inferred' }),
  ],
  new Date(2026, 11, 8, 12),
);

type Copy = ReturnType<typeof buildCopy>;
type Dropped = { name: string; type: string; text: string; saved?: number };
const json = (copy: Copy) => ({ name: `${copy.name}.json`, type: 'application/json', text: copy.json });
const markdown = (copy: Copy) => ({ name: `${copy.name}.md`, type: 'text/markdown', text: copy.markdown });
const upload = (file: { name: string; type: string; text: string }) => ({
  name: file.name,
  mimeType: file.type,
  buffer: Buffer.from(file.text),
});

/** Drops files on a box the way a person drags them in from their desktop, `saved` being the file's time. */
async function drop(page: Page, box: number, files: Dropped[]) {
  const transfer = await page.evaluateHandle((list) => {
    const data = new DataTransfer();
    for (const file of list)
      data.items.add(new File([file.text], file.name, { type: file.type, lastModified: file.saved }));
    return data;
  }, files);
  await page.getByTestId('slot').nth(box).locator('label').dispatchEvent('drop', { dataTransfer: transfer });
}

const app = (page: Page, id: string) => page.locator(`[data-testid=since-app][data-app=${id}]`);
const changedSection = (page: Page) => page.locator('section[aria-labelledby="changed-title"]');

/** How far step 2's top sits from where scrolling to it should leave it: just under the fixed nav. */
const offTarget = (page: Page) =>
  changedSection(page).evaluate((section) =>
    Math.abs(
      section.getBoundingClientRect().top -
        Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop),
    ),
  );

/** What the two copies above add up to, however they came in. */
async function expectTheChanges(page: Page) {
  await expect(page.getByTestId('since-total')).toHaveText('+5 added, 2 gone, 1 changed');
  await expect(page.getByTestId('since-span')).toHaveText(
    'Between 3 Nov 2026 and 8 Dec 2026, 35 days apart. ChatGPT, Claude and Gemini compared: 4 facts kept, 1 changed.',
  );
  await expect(page.getByTestId('since-app')).toHaveCount(3);
  await expect(page.getByTestId('app-counts')).toHaveText([
    '+2 added 1 gone 1 changed 2 kept',
    '+2 added 1 gone 1 kept',
    '+1 added 0 gone 1 kept',
  ]);

  const chatgpt = app(page, 'chatgpt');
  await expect(chatgpt.getByTestId('added')).toHaveCount(2);
  const sertraline = chatgpt.getByTestId('added').first();
  await expect(sertraline).toContainText('Takes sertraline for anxiety');
  await expect(sertraline).toContainText('Sensitive: health');
  await expect(sertraline.locator('.chip-dash')).toHaveText('inferred');
  await expect(chatgpt.getByTestId('gone')).toHaveCount(1);
  await expect(chatgpt.getByTestId('gone')).toContainText('Gets migraines after short nights');
  // the reworded fact is one change, its new words marked, not one gone and one added
  await expect(chatgpt.getByTestId('changed')).toHaveCount(1);
  await expect(chatgpt.getByTestId('changed').locator('ins')).toHaveText('three runs a week');
  // underlined, not told by colour alone
  await expect(chatgpt.getByTestId('changed').locator('ins')).toHaveCSS('text-decoration-line', 'underline');

  const claude = app(page, 'claude');
  await expect(claude.getByTestId('added')).toHaveCount(2);
  await expect(claude.getByTestId('added').first()).toContainText('Signed a lease on a flat in Alfama');
  await expect(claude.getByTestId('gone')).toHaveCount(1);
  await expect(claude.getByTestId('gone')).toContainText('Presents to the founders every other Friday');
  await expect(app(page, 'gemini').getByTestId('gone')).toHaveCount(0);
  await expect(app(page, 'gemini')).toContainText('Nothing gone.');

  await expect(page.getByTestId('not-compared')).toContainText(
    "Meta AI is only in your earlier copy, with 2 facts, so it isn't compared.",
  );
  await expect(page.getByTestId('since-flags')).toContainText('1 added fact is sensitive: health.');
  await expect(page.getByTestId('since-flags')).toContainText('2 added facts are inferred');
  await expect(page.getByTestId('since-flags')).toContainText('1 sensitive fact is no longer listed.');
  await expect(page.getByTestId('since-flags')).toContainText(
    'A key or seed phrase was inside these copies.',
  );

  // The key shows masked, never whole.
  await expect(claude.getByTestId('added').nth(1)).toContainText('Keeps OPENAI_API_KEY=sk-proj-');
  const shown = (await page.locator('main').allInnerTexts()).join('\n');
  expect(shown).not.toContain(FAKE_KEY);
  expect(shown).not.toContain(FAKE_KEY.slice(12, 28));
}

test('/since/ shows what each app added and dropped between two copies dropped together', async ({
  page,
}) => {
  // A desktop the size people use, where the two boxes set the height of step 1.
  await page.setViewportSize({ width: 1440, height: 900 });
  const watcher = await watch(page);
  await open(page, '/since/');
  await expect(page.getByTestId('file').first()).not.toHaveAttribute('accept');
  watcher.start();

  // The newer copy first: the dates inside decide the order, not the drop. A long name wraps in its box.
  const long = 'faxeum-copy-2026-11-03-from-the-old-laptop-before-the-move.json';
  await drop(page, 1, [json(NEWER), { ...json(EARLIER), name: long }]);
  await expect(changedSection(page)).toBeFocused();
  // The glide aims at where step 2 is once both boxes are drawn, not where it was before.
  await expect.poll(() => offTarget(page)).toBeLessThan(2);
  await expect(page.getByTestId('slot').first()).toContainText('3 Nov 2026');
  await expect(page.getByTestId('slot').first()).toContainText(
    '9 facts from ChatGPT, Claude, Gemini and Meta AI',
  );
  await expect(page.getByTestId('slot').nth(1)).toContainText('8 Dec 2026');
  // Both boxes read from the top, so the dates sit level whatever is under them.
  const dateTops = await page
    .locator('.slot-date')
    .evaluateAll((dates) =>
      dates.map(
        (date) =>
          date.getBoundingClientRect().top - (date.closest('.drop') as Element).getBoundingClientRect().top,
      ),
    );
  expect(dateTops).toHaveLength(2);
  expect(Math.abs((dateTops[0] ?? 0) - (dateTops[1] ?? 0))).toBeLessThan(1);
  await expectTheChanges(page);
  // A date never breaks across two lines.
  expect(await page.getByTestId('since-span').textContent()).toContain(
    'Between 3\u00a0Nov\u00a02026 and 8\u00a0Dec\u00a02026,',
  );

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('download').click()]);
  // The button says so, and screen readers hear which file it was.
  await expect(page.getByTestId('download')).toHaveAttribute('data-state', 'done');
  await expect(page.getByTestId('download').getByRole('status')).toHaveText(
    'faxeum-changes-2026-11-03-to-2026-12-08.md saved to your device',
  );
  expect(download.suggestedFilename()).toBe('faxeum-changes-2026-11-03-to-2026-12-08.md');
  const file = await readFile(await download.path(), 'utf8');
  expect(file).toContain('# What changed between 2026-11-03 and 2026-12-08');
  expect(file).toContain('## ChatGPT\n\n2 added, 1 gone, 1 changed, 2 kept.');
  expect(file).toContain('- Takes sertraline for anxiety (Health, inferred, sensitive: health)');
  expect(file).toContain('  Now: Is training for the Lisbon half marathon in March, three runs a week');
  expect(file).toContain('- Meta AI is only in the copy from 2026-11-03 (2 facts).');
  expect(file).toContain('Keeps OPENAI_API_KEY=sk-proj-');
  expect(file).not.toContain(FAKE_KEY);
  expect(file).not.toContain(FAKE_KEY.slice(12, 28));

  await expectNothingSent(page, watcher);
});

test('/since/ gives the same result in swapped order, read from the Markdown copy', async ({ page }) => {
  const watcher = await watch(page);
  await open(page, '/since/');
  watcher.start();

  // The new copy goes in the earlier box, as Markdown, and the earlier one in the new box.
  await page
    .getByTestId('file')
    .first()
    .setInputFiles(upload(markdown(NEWER)));
  // Which one it is isn't known yet, so the page doesn't guess.
  await expect(page.getByTestId('status')).toHaveText('Now drop your other copy.');
  await expect(changedSection(page).locator('.empty')).toContainText('One copy in, from 8 Dec 2026.');
  expect(await changedSection(page).locator('.empty').textContent()).toContain('8\u00a0Dec\u00a02026');
  await page
    .getByTestId('file')
    .nth(1)
    .setInputFiles(upload(json(EARLIER)));
  await expect(page.getByTestId('status')).toHaveText(
    'Swapped them: the copy from 3 Nov 2026 is the earlier one.',
  );
  await expect(page.getByTestId('slot').first()).toContainText('faxeum-copy-2026-11-03.json');
  await expect(page.getByTestId('slot').nth(1)).toContainText('faxeum-copy-2026-12-08.md');
  await expectTheChanges(page);

  // Taking a copy out leaves the other one waiting, and focus on the empty box.
  await page.getByRole('button', { name: 'Remove your new copy' }).click();
  await expect(page.getByTestId('since-app')).toHaveCount(0);
  await expect(page.getByTestId('file').nth(1)).toBeFocused();
  await expect(page.locator('section[aria-labelledby="changed-title"] .empty')).toContainText(
    'One copy in, from 3 Nov 2026.',
  );

  await expectNothingSent(page, watcher);
});

test('/since/ refuses files that are not Faxeum copies, in plain words, then tries the sample', async ({
  page,
}) => {
  const watcher = await watch(page);
  await open(page, '/since/');
  watcher.start();

  const chats = { name: 'conversations.json', type: 'application/json', text: '[{"title":"Trip ideas"}]' };
  await page.getByTestId('file').first().setInputFiles(upload(chats));
  const first = page.getByTestId('slot').first();
  await expect(first.getByTestId('problem')).toContainText(
    "This JSON file isn't a Faxeum copy. Drop the .json copy you saved in step 4 of the audit.",
  );
  await expect(page.getByTestId('status')).toContainText("conversations.json: This JSON file isn't");
  // The same file again is said again: the live region empties, then fills, so screen readers speak.
  const status = page.getByTestId('status');
  await status.evaluate((region) => {
    const seen = { changes: 0 };
    new MutationObserver((records) => {
      seen.changes += records.length;
    }).observe(region, { childList: true, characterData: true, subtree: true });
    Object.assign(window, { seen });
  });
  await page.getByTestId('file').first().setInputFiles(upload(chats));
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { seen: { changes: number } }).seen.changes))
    .toBeGreaterThan(1);
  await expect(status).toContainText("conversations.json: This JSON file isn't");

  const photo = { name: 'IMG_2041.png', mimeType: 'image/png', buffer: Buffer.from([137, 80, 78, 71, 0, 1]) };
  await page.getByTestId('file').nth(1).setInputFiles(photo);
  await expect(page.getByTestId('slot').nth(1).getByTestId('problem')).toContainText(
    "This isn't a Faxeum copy. Drop the .json or .md copy you saved in step 4 of the audit.",
  );
  const newer = { ...JSON.parse(EARLIER.json), version: 2 };
  await page
    .getByTestId('file')
    .first()
    .setInputFiles(
      upload({ name: 'faxeum-copy-2027-01-05.json', type: 'application/json', text: JSON.stringify(newer) }),
    );
  await expect(first.getByTestId('problem')).toContainText('This copy was saved by a newer Faxeum.');
  await expect(page.getByTestId('since-total')).toHaveCount(0);

  await drop(page, 0, [json(EARLIER), json(NEWER), markdown(NEWER)]);
  await expect(page.getByTestId('status')).toHaveText(
    'Drop two copies at most: your earlier one and your new one.',
  );

  // The sample: Sam is made up, and so are both copies.
  await page.getByTestId('sample').click();
  await expect(page.getByTestId('since-total')).toHaveText('+5 added, 6 gone, 2 changed');
  await expect(page.getByTestId('slot').first()).toContainText('sample-faxeum-copy-');
  await expect(page.getByTestId('since-app')).toHaveCount(3);
  await expect(page.getByTestId('changed')).toHaveCount(2);
  await expect(page.getByTestId('not-compared')).toContainText(
    'Meta AI is only in your earlier copy, with 6 facts',
  );

  await expectNothingSent(page, watcher);
});

test('/since/ says when two copies hold the same facts, and lets two from one day be swapped', async ({
  page,
}) => {
  const watcher = await watch(page);
  await open(page, '/since/');
  watcher.start();

  // The .md and the .json of one run: nothing changed, and the page says which copy to drop instead.
  await drop(page, 0, [json(NEWER), markdown(NEWER)]);
  await expect(page.getByTestId('since-total')).toHaveText('+0 added, 0 gone');
  await expect(page.getByTestId('since-span')).toHaveText(
    'Both copies are from 8 Dec 2026 and hold the same 10 facts. To see what changed since last time, drop a copy from an earlier day in place of one of them.',
  );
  await expect(page.getByTestId('swap')).toHaveCount(0);
  // With no topic row, the table keeps its distance from the lines above it.
  const gap = await page
    .locator('.since-apps')
    .evaluate(
      (apps) =>
        apps.getBoundingClientRect().top -
        (apps.previousElementSibling as Element).getBoundingClientRect().bottom,
    );
  expect(gap).toBeGreaterThan(20);
  await page.getByRole('button', { name: 'Remove your earlier copy' }).click();
  await page.getByRole('button', { name: 'Remove your new copy' }).click();

  // Two runs on one day, as named by the audit: the file saved first is the earlier one.
  const morning = buildCopy(
    [kept('chatgpt', 'Has a golden retriever named Biscuit')],
    new Date(2026, 11, 8, 9),
  );
  const evening = buildCopy(
    [
      kept('chatgpt', 'Has a golden retriever named Biscuit'),
      kept('chatgpt', 'Is planning a trip to Japan in April'),
    ],
    new Date(2026, 11, 8, 21),
  );
  const saved = Date.UTC(2026, 11, 8, 12);
  await drop(page, 0, [{ ...json(evening), saved: saved + 3_600_000 }]);
  await drop(page, 1, [{ ...json(morning), saved }]);
  await expect(page.getByTestId('status')).toHaveText(
    'Swapped them: both copies are from 8 Dec 2026, so the one saved first is the earlier one.',
  );
  await expect(page.getByTestId('since-total')).toHaveText('+1 added, 0 gone');
  await expect(page.getByTestId('since-span')).toHaveText(
    'Both copies are from 8 Dec 2026, so the one saved later counts as new. ChatGPT compared: 1 fact kept.',
  );

  // Copying a file can change its time, so the person can swap the two back, from the keyboard too.
  await page.getByTestId('swap').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('since-total')).toHaveText('+0 added, 1 gone');
  await expect(page.getByTestId('since-span')).toContainText(
    'Both copies are from 8 Dec 2026, so the one in “Your new copy” counts as new.',
  );
  await expect(page.getByTestId('status')).toHaveText('Swapped the two copies.');
  // the button stays where it was, so focus isn't lost
  await expect(page.getByTestId('swap')).toBeFocused();

  await expectNothingSent(page, watcher);
});

test('/since/ asks to check the copies when no fact is in both, and says how it counts', async ({ page }) => {
  const watcher = await watch(page);
  await open(page, '/since/');
  watcher.start();

  await expect(page.locator('.notes')).toContainText(
    'When nearly all the words match, the two show up as one changed fact.',
  );
  await expect(page.locator('.way').first()).toContainText(
    'Each app is compared with itself, so a fact two apps keep counts once for each.',
  );
  await expect(page.locator('.way').nth(1)).toContainText(
    'A short fact with one new word, like a new age, shows as one gone and one added.',
  );

  // Two people's copies, made up: not one fact in common.
  const riley = buildCopy(
    [kept('chatgpt', 'Name is Riley Okafor'), kept('chatgpt', 'Lives in Leeds')],
    new Date(2026, 10, 20, 12),
  );
  const jordan = buildCopy(
    [kept('chatgpt', 'Name is Jordan Vale'), kept('chatgpt', 'Works night shifts as a nurse')],
    new Date(2026, 11, 8, 12),
  );
  await drop(page, 0, [json(riley), json(jordan)]);
  await expect(page.getByTestId('since-total')).toHaveText('+2 added, 2 gone');
  await expect(page.getByTestId('since-flags').locator('li').first()).toHaveText(
    'No fact is in both copies. Unless you cleared what these apps keep about you, check that both copies are yours.',
  );

  await expectNothingSent(page, watcher);
});

test('/since/ passes its scan line over the result on a phone too', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const watcher = await watch(page);
  await open(page, '/since/');
  watcher.start();

  // Counts the frames in which the canary line is on screen, below the fixed nav, while the page glides.
  await page.evaluate(() => {
    const result = { frames: 0, done: false };
    Object.assign(window, { result });
    const covered = Math.max(
      0,
      ...[...document.querySelectorAll('body *')]
        .filter((element) => ['fixed', 'sticky'].includes(getComputedStyle(element).position))
        .map((element) => element.getBoundingClientRect())
        .filter((box) => box.top <= 1)
        .map((box) => box.bottom),
    );
    const start = performance.now();
    const tick = () => {
      const scan = document.querySelector('.scan');
      if (scan?.parentElement) {
        const line = scan.getBoundingClientRect().bottom - 1;
        const sweep = scan.parentElement.getBoundingClientRect();
        const shown = Number(getComputedStyle(scan).opacity) > 0.05;
        if (shown && line >= sweep.top && line <= sweep.bottom && line > covered && line < innerHeight)
          result.frames++;
      }
      if (performance.now() - start < 2000) requestAnimationFrame(tick);
      else result.done = true;
    };
    requestAnimationFrame(tick);
  });
  await page
    .getByTestId('file')
    .first()
    .setInputFiles([upload(json(EARLIER)), upload(json(NEWER))]);
  type Sampled = { result: { frames: number; done: boolean } };
  await page.waitForFunction(() => (window as unknown as Sampled).result.done);
  expect(await page.evaluate(() => (window as unknown as Sampled).result.frames)).toBeGreaterThanOrEqual(4);
  // and the glide ends with step 2 just under the nav, where the boxes drawn since put it
  await expect.poll(() => offTarget(page)).toBeLessThan(2);

  await expectNothingSent(page, watcher);
});
