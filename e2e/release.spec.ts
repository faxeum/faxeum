import { readFileSync } from 'node:fs';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { lines, lone } from './lines';
import { expectNothingSent, open, watch } from './support';

// board.json is the release switch: a built tool under Soon is hidden, an open one is linked and indexed.
type Item = { id?: string; title: string; text: string; href?: string | null };
const board: { live: Item[]; soon: Item[] } = JSON.parse(
  readFileSync(new URL('../src/data/board.json', import.meta.url), 'utf8'),
);
const CORE = ['/', '/audit/', '/keys/', '/watch/', '/board/'];
const NAV = ['/audit/', '/keys/', '/watch/', '/board/'];
const built = (items: Item[]) => items.filter((item) => item.id && item.href);
const waiting = built(board.soon);
const opened = built(board.live).filter((item) => !NAV.includes(item.href ?? ''));
const SIZES = [
  [1440, 900],
  [1024, 768],
  [390, 844],
  [360, 740],
] as const;

const hrefs = (links: Locator) => links.evaluateAll((all) => all.map((link) => link.getAttribute('href')));
const footerTools = (page: Page) =>
  page.locator('.foot div').filter({ has: page.getByRole('heading', { name: 'Tools' }) });

for (const tool of waiting)
  test(`${tool.href} waits: noindex, a preview bar first, no link to it`, async ({ page }) => {
    const watcher = await watch(page);
    await open(page, tool.href ?? '');
    watcher.start();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
    await expect(page.getByTestId('preview-bar')).toBeVisible();
    // Right after the skip link, so the keyboard and a screen reader meet it before the tool.
    await expect(page.locator('.skip + .preview-bar')).toHaveCount(1);
    expect(await hrefs(page.locator('.nav a, .foot a'))).not.toContain(tool.href);
    // On a small phone it keeps to one line, so it covers as little of the tool as it can.
    await page.setViewportSize({ width: 360, height: 740 });
    expect(await lines(page.getByTestId('preview-bar'))).toHaveLength(1);
    await expectNothingSent(page, watcher);
  });

for (const tool of opened)
  test(`${tool.href} is open: indexed, no preview bar`, async ({ page }) => {
    await open(page, tool.href ?? '');
    await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
    await expect(page.getByTestId('preview-bar')).toHaveCount(0);
    // In the More tools menu its own item shows by its canary name, without the nav links' underline.
    await page.locator('.more-tools summary').click();
    const current = page.locator('.more-panel a[aria-current="page"]');
    expect(await current.evaluate((link) => getComputedStyle(link, '::after').content)).toBe('none');
  });

test('the sitemap, the More tools menu and the footer follow the board', async ({ page, request }) => {
  const sitemap = await (await request.get('/sitemap.xml')).text();
  const listed = [...sitemap.matchAll(/<loc>https:\/\/faxeum\.com([^<]*)<\/loc>/g)].map((match) => match[1]);
  expect(listed).toEqual([...new Set([...CORE, ...built(board.live).map((item) => item.href)])]);
  await open(page, '/board/');
  expect(await hrefs(page.locator('.more-panel a'))).toEqual(opened.map((item) => item.href));
  expect(await hrefs(footerTools(page).locator('a'))).toEqual([...NAV, ...opened.map((item) => item.href)]);
});

// The layout once the last tool opens, checked from launch day on: each tool still waiting is added to the menu
// and the footer the way the Shell lists the open ones.
async function openEveryTool(page: Page) {
  await page.evaluate((tools) => {
    const links = document.querySelector('.links');
    // Before the first tool opens there is no menu yet: drawn here as MoreTools in src/ui/shell.tsx draws it.
    if (!links?.querySelector('.more-tools'))
      links?.insertAdjacentHTML(
        'beforeend',
        '<details class="more-tools"><summary><span class="long">More tools</span><span class="short">More</span></summary><ul class="more-panel"></ul></details>',
      );
    const panel = document.querySelector('.more-panel');
    const footer = document.querySelector('.foot ul');
    for (const tool of tools) {
      const item = document.createElement('li');
      const link = item.appendChild(document.createElement('a'));
      link.href = tool.href ?? '';
      link.appendChild(document.createElement('b')).textContent = tool.title;
      link.appendChild(document.createElement('span')).textContent = tool.text;
      panel?.append(item);
      const listed = footer?.lastElementChild?.cloneNode(true) as HTMLElement;
      const name = listed.querySelector('a') as HTMLAnchorElement;
      name.href = tool.href ?? '';
      name.textContent = tool.title;
      footer?.append(listed);
    }
  }, waiting);
}

/** Nothing past the nav's padding edge, and nothing hidden in the phone's scrolling strip of links. */
async function expectNavFits(page: Page, width: number) {
  const { past, hidden } = await page.evaluate(() => {
    const nav = document.querySelector('.nav') as HTMLElement;
    const strip = document.querySelector('.links') as HTMLElement;
    const edge = innerWidth - Number.parseFloat(getComputedStyle(nav).paddingRight);
    // The links row counts by its links: on a phone it is a strip as wide as the screen.
    const right = [...nav.querySelectorAll(':scope > :not(.links), .links > *')]
      .map((element) => element.getBoundingClientRect())
      .filter((box) => box.width > 0)
      .reduce((most, box) => Math.max(most, box.right), 0);
    // Only a phone's strip scrolls; on a laptop the row is as wide as its links.
    const scrolls = getComputedStyle(strip).overflowX !== 'visible';
    return { past: Math.round(right - edge), hidden: scrolls ? strip.scrollWidth - strip.clientWidth : 0 };
  });
  expect(past, `${width} px: past the edge`).toBeLessThanOrEqual(0);
  expect(hidden, `${width} px: hidden in the strip`).toBe(0);
}

test('the nav and its More tools menu hold every built tool, at every size', async ({ page }) => {
  await open(page, '/board/');
  await openEveryTool(page);
  await expect(page.locator('.more-panel a')).toHaveCount(opened.length + waiting.length);

  for (let width = 861; width <= 1440; width += 10) {
    await page.setViewportSize({ width, height: 900 });
    await expectNavFits(page, width);
  }

  const menu = page.locator('.more-tools');
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await expectNavFits(page, width);
    await menu.locator('summary').click();
    const panel = await menu.locator('.more-panel').boundingBox();
    expect(panel?.x, `${width} px`).toBeGreaterThanOrEqual(0);
    expect((panel?.x ?? 0) + (panel?.width ?? 0), `${width} px`).toBeLessThanOrEqual(width);
    expect((panel?.y ?? 0) + (panel?.height ?? 0), `${width} px`).toBeLessThanOrEqual(height);
    // The last tool can be reached, scrolling the menu if it has to.
    const last = menu.locator('.more-panel a').last();
    await last.scrollIntoViewIfNeeded();
    const box = await last.boundingBox();
    expect((box?.y ?? 0) + (box?.height ?? 0), `${width} px`).toBeLessThanOrEqual(height);
    await menu.locator('summary').click();
  }
});

test('the footer names every built tool without leaving a word alone', async ({ page }) => {
  await open(page, '/board/');
  await openEveryTool(page);
  await expect(footerTools(page).locator('a')).toHaveCount(NAV.length + opened.length + waiting.length);
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    for (const item of await page.locator('.foot li').all())
      expect(lone(await lines(item)), `${width} px: ${await item.textContent()}`).toBe(false);
  }
});
