import type { Locator } from '@playwright/test';

/** The words on each line of an element's text, as the browser broke it. Hidden text is left out. */
export function lines(element: Locator): Promise<string[][]> {
  return element.evaluate((root) => {
    const rows: { top: number; words: string[] }[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      for (const match of (node.textContent ?? '').matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        const box = range.getClientRects()[0];
        if (!box) continue;
        const row = rows.find((line) => Math.abs(line.top - box.top) < box.height / 2);
        if (row) row.words.push(match[0]);
        else rows.push({ top: box.top, words: [match[0]] });
      }
    }
    return rows.sort((a, b) => a.top - b.top).map((row) => row.words);
  });
}

/** True when the text's last line holds a single word under other lines: the lone word the site never shows. */
export const lone = (text: string[][]) => text.length > 1 && text.at(-1)?.length === 1;
