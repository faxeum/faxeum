import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { CSP, headersFile, SECURITY_HEADERS } from '../src/engine/policy.ts';

test('public/_headers matches the policy constant', () => {
  const onDisk = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8');
  expect(onDisk).toBe(headersFile());
});

test('the CSP blocks every way out', () => {
  expect(CSP).toContain("default-src 'none'");
  expect(CSP).toContain("connect-src 'none'");
  expect(CSP).toContain("form-action 'none'");
  expect(CSP).not.toMatch(/unsafe-(inline|eval)|https?:|\*/);
  expect(SECURITY_HEADERS['Referrer-Policy']).toBe('no-referrer');
});
