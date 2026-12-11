import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { day } from '../src/ui/watch/time.ts';
import { expectNothingSent, open, watch } from './support';

const board: { live: { title: string; test: string }[]; changelog: { date: string }[] } = JSON.parse(
  readFileSync(new URL('../src/data/board.json', import.meta.url), 'utf8'),
);

test('every Live item names a test that exists in this repo', () => {
  expect(board.live.length).toBeGreaterThan(0);
  for (const item of board.live) expect(existsSync(new URL(`../${item.test}`, import.meta.url))).toBe(true);
});

test('/board/ lists what is live, next and never, without a single request', async ({ page }) => {
  const watcher = await watch(page);
  await open(page, '/board/');
  watcher.start();

  const columns = page.getByTestId('board-column');
  await expect(columns).toHaveCount(4);
  await expect(columns.locator('h2')).toHaveText(['Live', 'Soon', 'Planned', 'Not doing']);
  for (const column of await columns.all())
    expect(await column.getByTestId('board-item').count()).toBeGreaterThan(0);

  const live = columns.first().getByTestId('board-item');
  await expect(live).toHaveCount(board.live.length);
  await expect(live.first()).toContainText('The audit');
  const tests = columns.first().getByRole('link', { name: 'Its test' });
  await expect(tests).toHaveCount(board.live.length);
  for (const [index, item] of board.live.entries())
    expect(await tests.nth(index).getAttribute('href')).toBe(
      `https://github.com/faxeum/faxeum/blob/main/${item.test}`,
    );

  await expect(page.getByTestId('changelog')).toContainText('v1.0');
  await expect(page.getByTestId('changelog')).toContainText(day(board.changelog[0].date));

  await expect(page.getByTestId('meter-bytes')).toHaveText('0');
  await expectNothingSent(page, watcher);
});

test('each box on the board ends with what it holds, and releases stand apart', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, '/board/');
  // Side by side, a short list must not stretch to the length of the longest one.
  const empty = await page.getByTestId('board-column').evaluateAll((columns) =>
    columns.map((column) => {
      const items = [...column.querySelectorAll('.item')].map((item) => item.getBoundingClientRect().bottom);
      return Math.round(column.getBoundingClientRect().bottom - Math.max(...items));
    }),
  );
  for (const [index, space] of empty.entries()) expect(space, `column ${index + 1}`).toBeLessThanOrEqual(2);
  // A copy of the newest release stands in for the next one.
  const releases = page.locator('.releases');
  await releases.evaluate((list) => list.append(list.firstElementChild?.cloneNode(true) ?? ''));
  const [newer, older] = await releases
    .locator('.release')
    .evaluateAll((cards) => cards.slice(0, 2).map((card) => card.getBoundingClientRect()));
  expect((older?.top ?? 0) - (newer?.bottom ?? 0)).toBeGreaterThanOrEqual(10);
});
