import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { lines, lone } from './lines';
import { expectNothingSent, open, watch } from './support';

// Tools opened after launch join the four core ones, in board order.
type Item = { id?: string; title: string; text: string; href?: string | null };
const board: { live: Item[]; soon: Item[] } = JSON.parse(
  readFileSync(new URL('../src/data/board.json', import.meta.url), 'utf8'),
);
const CORE = ['audit', 'keys', 'watch', 'board'];
const opened = board.live.filter((item) => item.id && item.href && !CORE.includes(item.id));
const waiting = board.soon.filter((item) => item.id && item.href);

// Cloudflare Pages serves 404.html for every address without a page.
test('the 404 page leads to every tool, without a single request', async ({ page }) => {
  const watcher = await watch(page);
  await open(page, '/404.html');
  watcher.start();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Nothing on file here.');
  await expect(page.locator('.lost-tools a')).toHaveText([
    /^Audit/,
    /^Key finder/,
    /^Policy watch/,
    /^Board/,
    ...opened.map((item) => new RegExp(`^${item.title}`)),
  ]);

  // The meter closes like a menu: Escape hands focus back to it, a click elsewhere just closes it.
  const meter = page.locator('details.meter');
  await meter.locator('summary').click();
  await expect(meter).toHaveAttribute('open', '');
  await page.keyboard.press('Escape');
  await expect(meter).not.toHaveAttribute('open');
  await expect(meter.locator('summary')).toBeFocused();
  await meter.locator('summary').click();
  await page.locator('.foot-legal').click();
  await expect(meter).not.toHaveAttribute('open');
  // So does focus moving on past it (Tab, but Safari's Tab skips links): left open, a menu would cover the next
  // field on a phone.
  await meter.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(meter).toHaveAttribute('open', '');
  await page.getByRole('navigation', { name: 'Tools' }).getByRole('link').first().focus();
  await expect(meter).not.toHaveAttribute('open');

  await expectNothingSent(page, watcher);
});

test('every built tool fits on the 404 page: no word alone in a name, no card alone on a row', async ({
  page,
}) => {
  await open(page, '/404.html');
  const list = page.locator('.lost-tools');
  // A card left alone on the last row takes the whole row; a phone shows one card per row anyway.
  const expectNoLoneCard = async () => {
    for (const width of [1440, 1024]) {
      await page.setViewportSize({ width, height: 900 });
      const { count, alone, full } = await list.evaluate((ul) => {
        const cards = [...ul.children].map((card) => card.getBoundingClientRect());
        const last = cards.at(-1) as DOMRect;
        const row = cards.filter((card) => Math.abs(card.top - last.top) < 1);
        const whole = ul.getBoundingClientRect().width;
        return { count: cards.length, alone: row.length === 1, full: Math.abs(last.width - whole) < 1 };
      });
      expect(!alone || full, `${count} cards at ${width} px`).toBe(true);
    }
  };
  await expectNoLoneCard();
  // The tools still waiting get the card they will have once open, copied from the last one, one at a time.
  for (const tool of waiting) {
    await list.evaluate((cards, next) => {
      const card = cards.lastElementChild?.cloneNode(true) as HTMLElement;
      (card.querySelector('a') as HTMLAnchorElement).href = next.href ?? '';
      (card.querySelector('b') as HTMLElement).textContent = next.title;
      (card.querySelector('span') as HTMLElement).textContent = next.text;
      cards.append(card);
    }, tool);
    await expectNoLoneCard();
  }

  for (const [width, height] of [
    [1440, 900],
    [1024, 768],
    [390, 844],
    [360, 740],
  ] as const) {
    await page.setViewportSize({ width, height });
    for (const name of await list.locator('b').all())
      expect(lone(await lines(name)), `${width} px: ${await name.textContent()}`).toBe(false);
  }
});
