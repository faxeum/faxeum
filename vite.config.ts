import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import BOARD from './src/data/board.json' with { type: 'json' };
import { DEV_HEADERS, SECURITY_HEADERS } from './src/engine/policy.ts';

const page = (path: string) => resolve(import.meta.dirname, path);

const CORE = ['/', '/audit/', '/keys/', '/watch/', '/board/'];
// `title` keeps this type from being all-optional: once every tool is open, no Soon item has an href, and
// TypeScript refuses a list that shares no property with an all-optional type.
export const hrefs = (items: readonly { title: string; href?: string | null }[]) =>
  items.flatMap((item) => item.href ?? []);

/**
 * board.json decides what is open. A built tool still under Soon gets noindex and stays out of the sitemap;
 * `node scripts/open.ts <id>` moves it to Live, and the next build lists it.
 */
function release(): Plugin {
  const soon = new Set(hrefs(BOARD.soon));
  const listed = [...new Set([...CORE, ...hrefs(BOARD.live)])];
  return {
    name: 'faxeum-release',
    transformIndexHtml(html, context) {
      const path = context.path.replace(/index\.html$/, '');
      return soon.has(path)
        ? html.replace('</head>', '  <meta name="robots" content="noindex" />\n  </head>')
        : html;
    },
    generateBundle() {
      const urls = listed.map((path) => `  <url><loc>https://faxeum.com${path}</loc></url>`).join('\n');
      this.emitFile({
        type: 'asset',
        fileName: 'sitemap.xml',
        source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
      });
    },
  };
}

export default defineConfig({
  plugins: [release()],
  server: { headers: DEV_HEADERS },
  preview: { headers: SECURITY_HEADERS },
  build: {
    target: 'es2022',
    // The polyfill preloads modules with fetch(), which connect-src 'none' forbids.
    modulePreload: { polyfill: false },
    // font-src has no data:, so every asset ships as its own file.
    assetsInlineLimit: 0,
    // three.js is most of the home page's script (about 145 kB gzipped); the tool pages never load it.
    chunkSizeWarningLimit: 700,
    rolldownOptions: {
      input: {
        home: page('index.html'),
        audit: page('audit/index.html'),
        keys: page('keys/index.html'),
        watch: page('watch/index.html'),
        board: page('board/index.html'),
        lost: page('404.html'),
        // Built tools, opened one by one (see board.json).
        clean: page('clean/index.html'),
        hidden: page('hidden/index.html'),
        photo: page('photo/index.html'),
        since: page('since/index.html'),
        export: page('export/index.html'),
        telegram: page('telegram/index.html'),
        wallets: page('wallets/index.html'),
        year: page('year/index.html'),
      },
    },
  },
  test: {
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
  },
});
