# Contributing to Faxeum

Faxeum's tools read what people paste inside their own browser tab, and the code is built so that nothing they
paste can leave it. Every change keeps that.

- A way for pasted text to leave the page is reported privately, as [SECURITY.md](SECURITY.md) explains, and
  never in an issue or a pull request.
- Anything else starts as an issue from one of the [forms](https://github.com/faxeum/faxeum/issues/new/choose),
  so the approach can be agreed before you write code. A typo or a broken link can go straight to a pull request.
- Check [the board](https://faxeum.com/board/) before proposing something new, and send questions to
  [@faxeum on X](https://x.com/faxeum).

## Requirements

- Node 22.18+, 24 or 26, with npm. Node runs the TypeScript in `scripts/` directly, which needs 22.18 or later.
  CI uses Node 24, and [`.nvmrc`](.nvmrc) says 24 for `nvm use`.
- Playwright's headless Chromium, for the end-to-end tests.

## Setup

Fork the repository on GitHub, then:

```sh
git clone https://github.com/<your-name>/faxeum.git
cd faxeum
npm ci
npx playwright install --only-shell chromium
npm run dev
```

## Scripts

| Command                       | What it does                                                                                                          |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`                 | Vite's dev server with live reload. It loosens the policy for Vite: inline styles and a socket back to itself.        |
| `npm test`                    | The unit tests (Vitest): every `*.test.ts` under `src/` and `scripts/`. `npm test -- src/engine/keys` runs a folder.  |
| `npm run lint`                | Biome: lint rules, formatting and import order. A warning fails it.                                                   |
| `npm run format`              | Biome again, writing its formatting and safe fixes into the files.                                                    |
| `npm run typecheck`           | `tsc` over `src/` with `tsconfig.json`, then over `scripts/`, `e2e/` and the configs with `tsconfig.node.json`.       |
| `npm run headers`             | Writes `public/_headers` from `src/engine/policy.ts`.                                                                 |
| `npm run build`               | `headers`, then `typecheck`, then `vite build` into `dist/`.                                                          |
| `npm run preview`             | Serves `dist/` with the production headers.                                                                           |
| `npm run e2e`                 | `build`, then the Playwright specs in `e2e/` against the built site.                                                  |
| `node scripts/open.ts <id>`   | Moves a built tool from Soon to Live on the board. See [Releases](#releases-and-the-daily-watch-job).                 |
| `node scripts/watch/build.ts` | Rebuilds the policy watch from Open Terms Archive clones. See [below](#correct-a-quote-or-label-on-the-policy-watch). |

`E2E_PORT=4180 npm run e2e` runs the end-to-end tests on a port other than 4173, and
`LIVE=https://faxeum.com npx playwright test` runs them against the deployed site.

## The rules

### No network request, ever

The site loads nothing from another server and sends nothing anywhere: no CDN, analytics, error reporting,
third-party font or script. Fonts are in `public/fonts/`, stylesheets in `src/ui/`, and every script is
bundled from this repository.

- [`src/engine/policy.ts`](src/engine/policy.ts) sets `default-src 'none'` and `connect-src 'none'`, and allows
  scripts, styles and fonts only from the site itself. Inline `<script>` and `<style>` are refused as well.
- [`scripts/headers.test.ts`](scripts/headers.test.ts) fails if the policy ever allows `unsafe-inline`,
  `unsafe-eval`, a wildcard or an `http:` or `https:` source.
- The e2e specs use [`e2e/support.ts`](e2e/support.ts) on every page. It fails a test on a single request after
  the page has loaded, on any policy violation, on any console error or warning, and when the page's own meter
  reads anything but zero.

Everything in `dependencies` ends up in visitors' browsers, so propose a new package in an issue first.

### One source for the security headers

The headers are written once, in `src/engine/policy.ts`. [`public/_headers`](public/_headers), the file
Cloudflare Pages reads them from, is generated: change `policy.ts`, run `npm run headers` and commit both files.
A second copy kept by hand would drift, and these headers are what anyone can check with `curl`.

- `scripts/headers.test.ts` fails if `public/_headers` differs from what `policy.ts` generates.
- `open()` in `e2e/support.ts` compares the headers every page is served with against `SECURITY_HEADERS`.
- `policy.ts` must not import anything: `scripts/headers.ts` loads it with plain Node.

### Tests sit next to the code they test

`src/engine/keys/scan.ts` is tested in `src/engine/keys/scan.test.ts`, in the folder a reviewer already has
open. Vitest only collects `*.test.ts` under `src/` and `scripts/` ([`vite.config.ts`](vite.config.ts)), so a
test kept anywhere else never runs. Browser behaviour goes in `e2e/<page>.spec.ts`, and `e2e/board.spec.ts`
fails if a Live item on the board names a spec that doesn't exist.

### Biome, with warnings as errors

`npm run lint` runs `biome check --error-on-warnings .`, and CI runs it on every push to `main` and on every pull
request. [`biome.json`](biome.json) sets 2 spaces, single quotes and 110 columns, and
[`.editorconfig`](.editorconfig) gives other editors the same settings. `npm run format` fixes most of what lint
reports. Failing on warnings keeps the output empty, so a new warning gets noticed.

### TypeScript, strict

[`tsconfig.json`](tsconfig.json) turns on `strict`, `noUnusedLocals`, `noUnusedParameters` and
`noFallthroughCasesInSwitch`. `npm run typecheck` runs it, and so does `npm run build`, which makes a type error
fail `npm run e2e` in CI. Two more settings change how code is written:

- `verbatimModuleSyntax`: types are imported with `import type`.
- `erasableSyntaxOnly`: no `enum`, `namespace` or constructor parameter properties, because Node runs
  `scripts/*.ts` by stripping the types and can only strip syntax that does nothing at run time.

### Time limits in tests go through `budget()`

Some tests time a scan of a large paste, to catch code that slows down sharply as the input grows. The limits
were set on a fast laptop, and CI runners are about five times slower. Wrap each limit in `budget()` from
[`src/engine/budget.ts`](src/engine/budget.ts), which multiplies it by five when `CI` is set:

```ts
import { budget } from '../budget';

const started = performance.now();
await findSecrets(paste);
expect(performance.now() - started).toBeLessThan(budget(1_000));
```

## Common changes

### Add or fix a key pattern

1. Edit the rule in [`src/data/rules.json`](src/data/rules.json), or add one. The file's `about` field explains
   the rule fields: `pattern` is a JavaScript regular expression, and `prefix` marks the public part a masked
   preview may show. `revoke` is the page where the key is revoked, and the test in step 2 requires it to start
   with `https://`. Earlier rules win when two match the same text, so a specific pattern goes before a
   general one.
2. In [`src/engine/keys/scan.test.ts`](src/engine/keys/scan.test.ts), add a fake key for the rule's `id` to
   `FAKE_KEYS`, or to `IN_CONTEXT` when the rule needs words around the secret. Build it at run time with
   `fake()` or `fakeHex()`, so no key-shaped string sits in the source for secret scanners to flag. The test
   "every rule is well formed and has a test key" fails until the rule has one.
3. For text the key finder flags wrongly, add a test that the text produces no finding.
4. If the pattern is adapted from gitleaks, add its `id` to the gitleaks entry under `credits`, which the key
   finder page reads to credit gitleaks.
5. Run `npm test -- src/engine/keys`, then `npm run e2e`.

### Correct a quote or label on the policy watch

The quotes are chosen by hand in [`scripts/watch/anchors.json`](scripts/watch/anchors.json), one cell per app
and question. In each cell, `doc` names the document in Open Terms Archive and `quote` holds words that appear in
a recorded version of it: case and punctuation must match, while spacing and Markdown don't count. `label` is
the short answer the matrix shows, and `url` is needed only when the document is put together from several
pages. A cell set to `null` shows as "Not stated".

1. Edit the cell. The document's recorded versions are in
   [genai-eu-versions](https://github.com/OpenTermsArchive/genai-eu-versions).
2. A new label needs its chip in `CHIPS` in [`src/ui/watch/model.ts`](src/ui/watch/model.ts). The test "every
   quoted label has its own chip" fails without one.
3. Rebuild the watch from local clones, as [`watch.yml`](.github/workflows/watch.yml) does:

   ```sh
   mkdir -p ../ota
   git -C ../ota clone --filter=blob:none --no-checkout https://github.com/OpenTermsArchive/genai-eu-versions.git
   git -C ../ota clone --filter=blob:none https://github.com/OpenTermsArchive/genai-eu-tracking-results.git
   git -C ../ota clone --depth 1 https://github.com/OpenTermsArchive/genai-eu-declarations.git
   OTA_DIR=../ota node scripts/watch/build.ts
   ```

   The build stops and lists every cell whose quote is in no recorded version, or whose `url` isn't one of its
   document's sources.
4. Commit `anchors.json` with the rebuilt `src/data/watch.json` and `src/data/watch-changes.json`, and run
   `npm test` and `npm run e2e`. If the daily job has changed those two files in the meantime, rebase and rebuild
   them instead of merging the JSON by hand.

### Improve how the audit sorts facts

[`src/engine/audit/classify.ts`](src/engine/audit/classify.ts) sorts each fact into a topic.
[`classify.corpus.ts`](src/engine/audit/classify.corpus.ts) holds facts worded the way the AI apps word them,
labelled one per line as `topics | location | sensitive | text`.

1. Add the fact the audit gets wrong to the `DEV` set, with the labels it should get. A row looks like
   `health | - | health | Takes insulin twice a day for type 1 diabetes.`
2. Change the rules in `classify.ts` until the new fact is sorted right.
3. Run `npm test -- src/engine/audit/classify.test.ts --silent=false` to see each set's scores. The test fails
   when a set drops below its floor in `classify.test.ts`.
4. Leave `BLIND3` alone: it scores the rules on facts they were never tuned on, so don't tune on it or edit it.
5. Put the scores from before and after your change in the pull request.

### UI changes

The pages are in `src/ui/pages/`, the nav, meter pill and footer they share are in
[`src/ui/shell.tsx`](src/ui/shell.tsx), and each page's stylesheet is in `src/ui/styles/`. The styles several
tools share are in `src/ui/keys/tool.css` and `src/ui/clean/out.css`.

1. Work with `npm run dev`. Then run `npm run build` and look again under `npm run preview`, which serves the
   production policy: the dev server allows inline styles, and the production policy doesn't.
2. Look at the change at a phone width (390 px) and a laptop width (1440 px). Many e2e specs check layout at 360
   and 390 px, and some at 1024 and 1440 px as well.
3. Run `npm run e2e`, and add before and after screenshots at both widths to the pull request.

## Pull requests

A pull request that is quick to review:

- does one thing, says what it changes and why, and links the issue it fixes;
- brings its tests with it, and a bug fix includes a test that failed before the fix;
- passes `npm run lint`, `npm test` and `npm run e2e`, which CI runs again;
- adds no network request and no third-party code;
- changes `public/_headers`, `src/data/watch.json` and `src/data/watch-changes.json` only through the scripts
  that generate them.

## Releases and the daily watch job

A maintainer opens a tool once it is built and tested under Soon on the board:

1. `node scripts/open.ts <id>` moves it to Live with today's UTC date, a changelog entry made from its
   `changelog` line in [`src/data/board.json`](src/data/board.json), and the next minor version after the
   newest release: the launch is v1.0, so the next tool gets v1.1, then v1.2.
2. Lint, unit tests and end-to-end tests pass, and the change is committed.
3. A version tag pushed to GitHub, such as `git tag v1.1 && git push origin v1.1`, runs
   [`release.yml`](.github/workflows/release.yml). It publishes a GitHub release titled with the version and the
   tool, and its notes are that version's changelog entry from the board. A tag with no changelog entry fails.

The policy watch updates itself. [`watch.yml`](.github/workflows/watch.yml) runs every day at 05:30 UTC. When
either watch file changed, it commits the change to `main` as `github-actions[bot]` with the message "Update the
watch from Open Terms Archive". Those commits reach `main` without a pull request. If the repository holds the
Cloudflare deploy token, the job then runs the e2e suite and deploys. A run started by hand from the Actions tab
tests and deploys even when nothing changed.

## Security

Security problems go to **Report a vulnerability** on the repository's **Security** tab, never into an issue or
a pull request. [SECURITY.md](SECURITY.md) says what to include; use only public test vectors and fake keys.

## Code of Conduct

Everyone taking part in this project follows the [Code of Conduct](CODE_OF_CONDUCT.md) (Contributor Covenant
2.1). Reports go to [@faxeum on X](https://x.com/faxeum) by direct message.

## Licence

Contributions are accepted under the MIT licence in [LICENSE](LICENSE), the same as the rest of the code.
