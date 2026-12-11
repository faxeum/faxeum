[![Faxeum's home page: the headline "AI keeps a file on you. Keep yours." next to the Faxeum mark, drawn from rows of a made-up person's saved facts with names and numbers shown as bars](.github/readme/home.png)](https://faxeum.com)

<p align="center">
  <a href="https://github.com/faxeum/faxeum/actions/workflows/ci.yml"><img src="https://github.com/faxeum/faxeum/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <a href="https://github.com/faxeum/faxeum/blob/main/LICENSE"><img src="https://img.shields.io/badge/licence-MIT-blue" alt="Licence: MIT"></a>
  <a href="#does-anything-leave-the-tab"><img src="https://img.shields.io/badge/CSP-connect--src%20%27none%27-ffe600" alt="Content Security Policy: connect-src 'none'"></a>
</p>

Ask ChatGPT, Claude, Gemini and Meta AI what they keep about you, paste their answers into Faxeum, and it sorts
every fact into one file you keep, masking the seed phrases, private keys and API keys it recognises
([the list](src/engine/keys/scan.ts)) on the way. It all happens inside your browser tab, on a page whose security
policy blocks uploads and whose tests fail if it sends even one request.

[faxeum.com](https://faxeum.com) | [Policy watch](https://faxeum.com/watch/) | [How to check it](#does-anything-leave-the-tab) | [Code map](#reading-the-code) | [Security policy](SECURITY.md)

## What's in it

- [The audit](https://faxeum.com/audit/): sorts every fact ChatGPT, Claude, Gemini and Meta AI say they keep
  about you into ten topics, and gives you your own copy as Markdown and JSON.
- [The key finder](https://faxeum.com/keys/): finds seed phrases, private keys and API keys in text you paste,
  masks them and tells you what to do next.
- [The policy watch](https://faxeum.com/watch/): what ten AI apps say about training, retention, human review,
  ads and more, quoted word for word from their own terms and rebuilt every day.
- [The 0-bytes meter](#the-network-panel): in the top bar of every page, it counts requests, bytes sent and
  refusals from the moment the page has loaded.
- [The board](https://faxeum.com/board/): what is live, what comes next, what is planned and what Faxeum won't
  do, all from one file, [`src/data/board.json`](src/data/board.json).

## Does anything leave the tab?

### The header

```sh
curl -sI https://faxeum.com | grep -i content-security-policy | tr ';' '\n'
```

```text
content-security-policy: default-src 'none'
 script-src 'self'
 style-src 'self'
 img-src 'self' data: blob:
 font-src 'self'
 worker-src 'self' blob:
 connect-src 'none'
 base-uri 'none'
 form-action 'none'
 frame-ancestors 'none'
 object-src 'none'
```

`connect-src 'none'` makes the browser refuse `fetch`, XHR, `sendBeacon`, WebSocket and EventSource to any
address, this site's own included, and `form-action 'none'` refuses form posts. The other directives allow this
site's own files or nothing, so the page can't load anything from another server either.

The policy is written once, in [`src/engine/policy.ts`](src/engine/policy.ts).
[`scripts/headers.ts`](scripts/headers.ts) (`npm run headers`) copies it into [`public/_headers`](public/_headers),
the file Cloudflare Pages reads its headers from, and [`scripts/headers.test.ts`](scripts/headers.test.ts) fails
if the two differ or if the policy ever allows `unsafe-inline`, `unsafe-eval`, a wildcard or an `http:` or
`https:` source.

### The Network panel

Open [faxeum.com/audit/](https://faxeum.com/audit/) with your browser's developer tools on the Network tab. When
the pill at the top says "Live", press "Try Sam's file", or paste the answers from your own apps and press
"Read it". No request leaves the page. The only new rows are `data:` images from the page's own stylesheet, a
checkbox tick and a drop-down arrow, which the browser decodes in memory (Chrome's "Hide data URLs" filter hides
them). Sam is made up, and Sam's answers ship with the page.

Click the pill to see the page's own count of requests, bytes sent and refusals, and the policy it runs under:

<img src=".github/readme/meter.png" width="633" alt="The meter panel after reading Sam's file: 0 requests, 0 bytes sent and 0 blocked, above the Content Security Policy the page runs under">

Extensions can add requests and styles of their own to any page, so a private window with extensions off gives
the cleanest reading. A style or script that an extension injects shows up in the meter as refused, with nothing
sent.

### The test suite

CI runs the suite on every push to `main` and on every pull request.
[![ci](https://github.com/faxeum/faxeum/actions/workflows/ci.yml/badge.svg)](https://github.com/faxeum/faxeum/actions/workflows/ci.yml)

With Node 22.18+, 24 or 26:

```sh
git clone https://github.com/faxeum/faxeum.git
cd faxeum
npm ci
npx playwright install --only-shell chromium
npm run e2e
```

`npm run e2e` builds the site, serves the build with the production headers and runs the Playwright specs in
[`e2e/`](e2e/). Each one opens a page, compares its security headers with `policy.ts`, uses the tool, and fails on
a single network request after the page has loaded, a policy violation, or a console error or warning. The shared
check is in [`e2e/support.ts`](e2e/support.ts), and [`e2e/audit.spec.ts`](e2e/audit.spec.ts) runs a whole audit
under it. `LIVE=https://faxeum.com npx playwright test` runs the same specs against the deployed site.

Browsers don't apply the policy to WebRTC or to the page navigating away, and the policy has to let the page load
the site's own files. The meter in [`src/engine/meter/index.ts`](src/engine/meter/index.ts) wraps
`RTCPeerConnection` and counts it as a request, and the tests expect the meter to read zero. They also fail on any
network request once the page has loaded, navigations and the site's own files included. Only `data:` and `blob:`
URLs, which the browser builds in memory, are let through.

A way out that these checks miss counts as a vulnerability, and [SECURITY.md](SECURITY.md) says how to report one
without making it public.

## Where pasted text goes

```mermaid
sequenceDiagram
    actor You
    participant Page as Page<br/>src/ui/pages/audit.tsx
    participant Worker as Web Worker<br/>src/engine/worker.ts
    participant Server as Any server

    Note over Page,Worker: both load before the pill says Live,<br/>then the meter counts every request
    You->>Page: paste an answer, press Read it
    Page->>Worker: postMessage with the text
    Note over Worker: src/engine/scan.ts<br/>1. find and mask keys (keys/scan.ts)<br/>2. read the facts (audit/parse.ts)<br/>3. sort them into ten topics (audit/classify.ts)
    Worker-->>Page: facts and masked findings
    Page-->>You: your copy as .md and .json (copy/index.ts)
    Page-xServer: fetch, XHR, sendBeacon, WebSocket, EventSource
    Note over Page,Server: refused by connect-src 'none' (src/engine/policy.ts)
```

Everything the page needs, the Worker and the fonts included, loads before the pill says Live (the `ready` promise
in [`src/ui/pages/audit.tsx`](src/ui/pages/audit.tsx) waits for both), so reading an answer downloads nothing.
[`src/engine/scan.ts`](src/engine/scan.ts) masks keys before any fact is read, so no fact carries a key it found.
The key finder uses the same Worker and stops after the first step. Your copy is saved through a `blob:` URL, which
the browser builds in memory.

## Where the policy quotes come from

[![The policy watch: what ten AI apps say, with the biggest change in 90 days, Gemini keeping chats with History off for around two months instead of 72 hours, shown word for word](.github/readme/watch.png)](https://faxeum.com/watch/)

The [policy watch](https://faxeum.com/watch/) quotes, word for word, what the terms of ChatGPT, Claude, Gemini,
Meta AI, Copilot, Grok, DeepSeek, Perplexity, Qwen Chat and Vibe say about training, retention, human review, ads
and more. The quotes are built into the page, so it fetches nothing either.

1. A scheduled workflow, [`watch.yml`](.github/workflows/watch.yml), runs daily at 05:30 UTC, after Open Terms
   Archive's overnight run, and clones three of its public repositories: the recorded document versions, the
   tracking results and the declarations.
2. [`scripts/watch/build.ts`](scripts/watch/build.ts) looks for each quote in
   [`scripts/watch/anchors.json`](scripts/watch/anchors.json), one per app and question, across every recorded
   version of its document. It writes [`src/data/watch.json`](src/data/watch.json) and
   [`src/data/watch-changes.json`](src/data/watch-changes.json), the word-level diffs of the last 90 days.
3. A quote missing from the latest version is marked changed, with a link to the commit that removed it. A
   document Open Terms Archive failed to fetch is marked unreachable. A quote found in no version stops the build.
4. If either file changed, the workflow commits it, runs the end-to-end tests and deploys, and a failing test stops
   the deploy. The test and deploy steps run only where the repository holds its Cloudflare deploy secrets.

Last run:
[![watch](https://github.com/faxeum/faxeum/actions/workflows/watch.yml/badge.svg)](https://github.com/faxeum/faxeum/actions/workflows/watch.yml).
If the newest record is more than 48 hours old when you open the page, it says so and warns that the answers may
be out of date.

## Reading the code

| Folder                                                     | Inside                                                                                                                                                                       | Start with                           |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| [`src/engine/`](src/engine/)                               | Everything that reads your text: the key finder, the audit's parser and classifier, your copy, the meter and the security policy. Unit tests sit next to the code they test. | [`scan.ts`](src/engine/scan.ts)      |
| [`src/ui/`](src/ui/)                                       | The React pages, the shell every page shares (nav, meter pill, footer) and the styles. [`home/scene.ts`](src/ui/home/scene.ts) draws the home page's mark with three.js.     | [`shell.tsx`](src/ui/shell.tsx)      |
| [`src/data/`](src/data/)                                   | The JSON the pages read: the board, the policy watch, the key finder's rules and the vendors' own help steps, plus the seed-phrase word list.                                | [`board.json`](src/data/board.json)  |
| [`scripts/`](scripts/)                                     | Node scripts, run as TypeScript: the headers file, the watch builder, and [`open.ts`](scripts/open.ts), which moves a built tool from Soon to Live on the board.             | [`headers.ts`](scripts/headers.ts)   |
| [`e2e/`](e2e/)                                             | The Playwright specs, every page held to the same zero-request check.                                                                                                        | [`support.ts`](e2e/support.ts)       |
| [`public/`](public/)                                       | Files served as they are: the generated `_headers`, the fonts and their licences, the icons.                                                                                 | [`_headers`](public/_headers)        |
| [`.github/workflows/`](.github/workflows/)                 | CI on pushes to `main` and on pull requests, the daily watch rebuild, and a release for each version tag with notes taken from the board's changelog.                        | [`ci.yml`](.github/workflows/ci.yml) |
| `index.html`, `audit/`, `keys/` and the other page folders | One HTML entry per page for Vite. A page still under Soon on the board is built and tested, but nothing links to it, it carries `noindex` and it stays out of the sitemap.   | [`vite.config.ts`](vite.config.ts)   |

## Running it locally

Node 22.18+, 24 or 26. Node runs the `.ts` files in `scripts/` directly.

```sh
npm ci
npm run dev         # dev server with live reload
npm test            # unit tests (Vitest)
npm run lint        # Biome; a warning fails it
npm run typecheck
npm run build       # writes public/_headers, typechecks, builds dist/
npm run preview     # serves dist/ with the production headers
npm run e2e         # build, then the Playwright specs
```

The dev server loosens the policy for Vite's live reload: it allows inline styles and a socket back to itself.
`preview` and the tests serve the production headers. To rebuild the policy watch, clone the three Open Terms
Archive repositories the way `watch.yml` does and run `OTA_DIR=<folder holding the clones> node scripts/watch/build.ts`.

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) covers setting up, the rules every change follows, and the steps for common
changes such as adding a key format or correcting a quote on the policy watch. Issues start from one of the
[issue forms](https://github.com/faxeum/faxeum/issues/new/choose), and everyone taking part follows the
[Code of Conduct](CODE_OF_CONDUCT.md). Security problems are reported privately, as [SECURITY.md](SECURITY.md)
explains.

## Licensing

MIT, see [LICENSE](LICENSE). Faxeum is independent of the companies whose apps it names and quotes.

- Policy data: [Open Terms Archive](https://opentermsarchive.org), under ODC-By 1.0. The watch files contain
  information from the GenAI Governance Archive (Platform Governance Archive, ZeMKI, University of Bremen),
  collected with Open Terms Archive, which is made available under the ODC Attribution License.
- Fonts: Mozilla Headline and Mozilla Text (The Mozilla Headline and Mozilla Text Project Authors) and Intel One Mono
  (The Intel One Mono Project Authors), under the SIL Open Font License 1.1. The licences are in
  [`public/fonts/`](public/fonts/). Intel One Mono ships as Intel's unmodified release files, as its Reserved Font
  Name requires.
- Key finder patterns: some are adapted from [gitleaks](https://github.com/gitleaks/gitleaks) (MIT, Copyright (c)
  2019 Zachary Rice), as [`src/data/rules.json`](src/data/rules.json) records.

[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) lists everything the site ships from others, with its licence
and copyright line where there is one.
