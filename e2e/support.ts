import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { SECURITY_HEADERS } from '../src/engine/policy.ts';

type Probe = Window & { violations: string[] };
export type Watcher = Awaited<ReturnType<typeof watch>>;

// Headless Chrome's GPU driver notes its own read-back of a WebGL canvas (the home page's mark). The page
// itself never reads pixels, so this one message is not the page's problem.
const GPU_NOTE = /^\[\.WebGL-\w+\]GL Driver Message \(OpenGL, Performance/;

/** Records requests once started, console errors and warnings, uncaught errors and CSP violations. */
export async function watch(page: Page) {
  const requests: string[] = [];
  const problems: string[] = [];
  let counting = false;
  page.context().on('request', (request) => {
    if (counting && !/^(?:data|blob):/.test(request.url())) requests.push(request.url());
  });
  page.on('console', (message) => {
    if (GPU_NOTE.test(message.text())) return;
    if (message.type() === 'error' || message.type() === 'warning') problems.push(message.text());
  });
  page.on('pageerror', (error) => problems.push(error.message));
  await page.addInitScript(() => {
    (window as unknown as Probe).violations = [];
    document.addEventListener('securitypolicyviolation', (event) =>
      (window as unknown as Probe).violations.push(`${event.effectiveDirective} ${event.blockedURI}`),
    );
  });
  return {
    requests,
    problems,
    start: () => {
      counting = true;
    },
    violations: () => page.evaluate(() => (window as unknown as Probe).violations),
  };
}

/** Opens a page, checks every security header, and waits until everything it will ever need has loaded. */
export async function open(page: Page, path: string) {
  const response = await page.goto(path);
  expect(response?.status()).toBe(200);
  const headers = response?.headers() ?? {};
  for (const [name, value] of Object.entries(SECURITY_HEADERS))
    expect(headers[name.toLowerCase()]).toBe(value);
  await expect(page.getByTestId('ready')).toBeVisible();
  await page.waitForLoadState('networkidle');
}

/** No request since the watcher started, no policy violation, no console error or warning. */
async function expectClean(watcher: Watcher) {
  expect(watcher.requests).toEqual([]);
  expect(await watcher.violations()).toEqual([]);
  expect(watcher.problems).toEqual([]);
}

/** expectClean, and the page's own meter agrees: counting, and nothing sent or refused. */
export async function expectNothingSent(page: Page, watcher: Watcher) {
  await expect(page.getByTestId('meter-state')).toHaveText('Counting since the page finished loading.');
  await expect(page.getByTestId('meter-requests')).toHaveText('0');
  await expect(page.getByTestId('meter-bytes')).toHaveText('0');
  await expect(page.getByTestId('meter-blocked')).toHaveText('0');
  await expectClean(watcher);
}

export const WORDLIST = readFileSync(new URL('../src/data/bip39-english.txt', import.meta.url), 'utf8')
  .trim()
  .split('\n');

/** A phrase whose checksum passes, the same on every run: built here, so no phrase sits in the source. */
export function phrase(n: number): string[] {
  const entropy = createHash('sha256').update(`clean e2e ${n}`).digest().subarray(0, 16);
  const check = createHash('sha256').update(entropy).digest()[0] ?? 0;
  const bits = [...entropy, check].map((byte) => byte.toString(2).padStart(8, '0')).join('');
  return Array.from(
    { length: 12 },
    (_, i) => WORDLIST[Number.parseInt(bits.slice(i * 11, i * 11 + 11), 2)] ?? '',
  );
}
