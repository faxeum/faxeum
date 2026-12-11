import { expect, test } from '@playwright/test';
import { lines } from './lines';
import { expectNothingSent, open, watch } from './support';

test('on a phone, the change source keeps "Open Terms Archive" on one line', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, '/');
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 800 });
    const line = (await lines(page.locator('a.diff-src'))).find((words) => words.includes('Archive'));
    expect(line, `${width} px`).toEqual(expect.arrayContaining(['Open', 'Terms', 'Archive']));
  }
});

test("the home page draws Sam's file and scrolls to the end without a single request", async ({ page }) => {
  const watcher = await watch(page);
  await open(page, '/');
  watcher.start();

  // the opening plays, then the page shows itself
  await expect(page.locator('body')).not.toHaveClass(/opening/);
  await expect(page.locator('canvas.stage')).toHaveCount(1);
  await expect(page.locator('#file-title')).toContainText('39 facts');
  await expect(page.locator('.rows li')).toHaveCount(9);
  await expect(page.locator('.find')).toHaveCount(2);
  const shown = (await page.locator('main').textContent()) ?? '';
  for (const word of ['winner', 'sausage', 'yellow']) expect(shown).not.toContain(word);

  // read the file topic by topic, then on to the end of the page
  const end = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  for (let y = 0; y <= end; y += 400) {
    await page.evaluate((top) => window.scrollTo(0, top), y);
    await page.waitForTimeout(30);
  }
  await expect(page.locator('.rows li.on')).toHaveCount(0);
  await expect(page.getByTestId('meter-bytes')).toHaveText('0');
  await expectNothingSent(page, watcher);
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('every text field is at least 16px, so a phone does not zoom the page in on focus', async ({
    page,
  }) => {
    for (const path of ['/keys/', '/audit/', '/clean/', '/hidden/', '/wallets/']) {
      await open(page, path);
      expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
      const fields = page.locator('.paste, .select, .word-input');
      expect(await fields.count(), path).toBeGreaterThan(0);
      for (const size of await fields.evaluateAll((all) => all.map((el) => getComputedStyle(el).fontSize)))
        expect(Number.parseFloat(size), path).toBeGreaterThanOrEqual(16);
    }
  });
});
