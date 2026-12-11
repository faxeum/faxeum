// The one source of the site's security headers. public/_headers, the preview server and the
// dev server all read from here, and the page can show CSP to prove what it is held to.
// This file must stay import-free: scripts/headers.ts loads it with plain Node.

const directives = (overrides: Record<string, string> = {}): string =>
  Object.entries({
    'default-src': "'none'",
    'script-src': "'self'",
    'style-src': "'self'",
    'img-src': "'self' data: blob:",
    'font-src': "'self'",
    'worker-src': "'self' blob:",
    'connect-src': "'none'",
    'base-uri': "'none'",
    'form-action': "'none'",
    'frame-ancestors': "'none'",
    'object-src': "'none'",
    ...overrides,
  })
    .map(([name, value]) => `${name} ${value}`)
    .join('; ');

export const CSP = directives();

// Every name here must be one Chrome knows on every desktop system: an unknown one puts an error in the console of
// every page. That is why `bluetooth` is not listed: Chrome on Linux ships without Web Bluetooth and rejects the
// name. The page never calls it, and it needs a click and a device picked in the browser's own chooser anyway.
export const PERMISSIONS_POLICY = [
  'accelerometer',
  'autoplay',
  'browsing-topics',
  'camera',
  'clipboard-read',
  'display-capture',
  'encrypted-media',
  'fullscreen',
  'geolocation',
  'gyroscope',
  'hid',
  'idle-detection',
  'local-fonts',
  'magnetometer',
  'microphone',
  'midi',
  'otp-credentials',
  'payment',
  'picture-in-picture',
  'publickey-credentials-create',
  'publickey-credentials-get',
  'screen-wake-lock',
  'serial',
  'storage-access',
  'sync-xhr',
  'usb',
  'window-management',
  'xr-spatial-tracking',
]
  .map((feature) => `${feature}=()`)
  .concat('clipboard-write=(self)')
  .join(', ');

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'Content-Security-Policy': CSP,
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Permissions-Policy': PERMISSIONS_POLICY,
  'Cross-Origin-Opener-Policy': 'same-origin',
};

// HTTPS only: browsers ignore it over plain HTTP (the local preview) and keep it out of their cache,
// so only the deployed site sends it.
const HSTS = 'max-age=31536000; includeSubDomains';

// Vite's dev server injects <style> tags and talks to its own HMR socket. Never served in production.
export const DEV_HEADERS: Readonly<Record<string, string>> = {
  ...SECURITY_HEADERS,
  'Content-Security-Policy': directives({
    'style-src': "'self' 'unsafe-inline'",
    'connect-src': "'self'",
  }),
};

/** The Cloudflare Pages `_headers` file, byte for byte. */
export function headersFile(): string {
  const lines = Object.entries({ ...SECURITY_HEADERS, 'Strict-Transport-Security': HSTS }).map(
    ([name, value]) => `  ${name}: ${value}`,
  );
  return [
    '# Generated from src/engine/policy.ts by `npm run headers`. Edit that file, not this one.',
    '/*',
    ...lines,
    // Vite names every file in /assets/ after its content, so a changed file always gets a new URL.
    '/assets/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '',
  ].join('\n');
}
