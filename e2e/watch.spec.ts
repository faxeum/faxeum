import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { expectNothingSent, open, watch } from './support';

const { checkedAt } = JSON.parse(readFileSync(new URL('../src/data/watch.json', import.meta.url), 'utf8'));
const HOUR = 3_600_000;

test('/watch/ shows what 10 AI apps say, quote by quote, without a single request', async ({ page }) => {
  const watcher = await watch(page);
  await open(page, '/watch/');
  watcher.start();

  await expect(page.getByTestId('matrix-app')).toHaveCount(10);
  await expect(page.locator('[data-testid=matrix] tbody th[scope=row]')).toHaveCount(12);
  await expect(page.getByTestId('lead')).toContainText('72 hours');
  await expect(page.getByTestId('lead')).toContainText('around two months');
  await expect(page.getByTestId('credit')).toContainText('Open Terms Archive');
  await expect(page.getByTestId('credit').getByRole('link', { name: 'ODC-By 1.0' })).toBeVisible();

  // One quote is open from the start; choosing another answer shows its quote instead.
  const detail = page.locator('[data-testid=matrix] [data-testid=detail]');
  await expect(detail).toHaveCount(1);
  await page.getByRole('button', { name: /^Gemini, How long chats are kept:/ }).click();
  await expect(detail).toHaveCount(1);
  await expect(detail).toContainText('Gemini');
  await expect(detail.locator('blockquote')).toBeVisible();
  await expect(detail.getByRole('link', { name: 'Archived copy' })).toHaveAttribute('href', /^https:\/\//);

  await expect(page.locator('[data-testid=activity] li')).toHaveCount(10);
  await expect(page.getByTestId('notable')).toHaveCount(10);
  expect(await page.getByTestId('change').count()).toBeGreaterThan(0);

  await page.getByRole('tab', { name: 'Claude' }).click();
  await expect(page.getByRole('tab', { name: 'Claude' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('fix')).toHaveCount(4);
  await page.getByRole('tab', { name: 'Meta AI' }).click();
  await expect(page.getByTestId('fix').getByRole('link').first()).toBeVisible();
  // The keyboard moves between the tabs too: Home, End and the arrows, wrapping round.
  await page.keyboard.press('Home');
  await expect(page.getByRole('tab', { name: 'ChatGPT' })).toBeFocused();
  await expect(page.getByRole('tab', { name: 'ChatGPT' })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('tab', { name: 'Meta AI' })).toBeFocused();
  await expect(page.getByRole('tab', { name: 'Meta AI' })).toHaveAttribute('aria-selected', 'true');

  await expect(page.getByTestId('meter-bytes')).toHaveText('0');
  await expectNothingSent(page, watcher);
});

test('/watch/ says how old the answers are, and warns once they are 48 hours old', async ({ page }) => {
  await page.clock.setFixedTime(Date.parse(checkedAt) + 2 * HOUR);
  await open(page, '/watch/');
  await expect(page.getByTestId('checked')).toContainText('Checked 2 hours ago');
  await expect(page.getByTestId('checked')).not.toHaveClass(/is-stale/);

  await page.clock.setFixedTime(Date.parse(checkedAt) + 72 * HOUR);
  await open(page, '/watch/');
  await expect(page.getByTestId('checked')).toHaveClass(/is-stale/);
  await expect(page.getByTestId('checked')).toContainText('Last checked 3 days ago');
  await expect(page.locator('[data-testid=matrix] [data-testid=detail]')).toContainText('over 48 hours old');
});

test('/watch/ on a phone: one card per app, every quote one tap away', async ({ page }) => {
  const watcher = await watch(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, '/watch/');
  watcher.start();

  await expect(page.getByTestId('matrix')).toBeHidden();
  const cards = page.getByTestId('matrix-card');
  await expect(cards).toHaveCount(10);
  const answer = cards.first().locator('details').first();
  await answer.locator('summary').click();
  await expect(answer.getByTestId('detail')).toBeVisible();
  await expect(answer.locator('blockquote')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await expectNothingSent(page, watcher);
});
