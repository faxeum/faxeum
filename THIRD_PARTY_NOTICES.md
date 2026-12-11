# Third-party notices

Faxeum's own code is under the MIT licence in [LICENSE](LICENSE). The site built from this repository also
contains work by others, listed here with each licence and, where there is one, the copyright line from the
project's own licence file.

## JavaScript libraries

Bundled into the site's scripts, at the versions pinned in [`package.json`](package.json) and
[`package-lock.json`](package-lock.json).

- [react](https://github.com/react/react), on every page: Copyright (c) Meta Platforms, Inc. and affiliates.
- [react-dom](https://github.com/react/react), on every page: Copyright (c) Meta Platforms, Inc. and affiliates.
- [scheduler](https://github.com/react/react), on every page as a dependency of react-dom: Copyright (c) Meta Platforms, Inc. and affiliates.
- [three](https://github.com/mrdoob/three.js), for the mark on the home page: Copyright © 2010-2026 three.js authors
- [lenis](https://github.com/darkroomengineering/lenis), for smooth scrolling on the home page: Copyright (c) 2024 darkroom.engineering

All five are under the MIT License, with the same terms for each:

```text
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Fonts

The font files in [`public/fonts/`](public/fonts/) are served from the site itself, next to their licence files.
All three families are under the SIL Open Font License 1.1, and each licence file holds its full text.

- Mozilla Headline ([`OFL-mozilla-headline.txt`](public/fonts/OFL-mozilla-headline.txt)): Copyright 2025 The Mozilla Headline Project Authors (https://github.com/mozilla/mozilla-headline-type)
- Mozilla Text ([`OFL-mozilla-text.txt`](public/fonts/OFL-mozilla-text.txt)): Copyright 2025 The Mozilla Text Project Authors (https://github.com/mozilla/mozilla-text-type)
- Intel One Mono ([`OFL-intel-one-mono.txt`](public/fonts/OFL-intel-one-mono.txt)): Copyright 2023-2026 The Intel One Mono Project Authors (https://github.com/intel/intel-one-mono), with Reserved Font Name 'Intel'

Intel One Mono ships as Intel's unmodified release files, as its Reserved Font Name requires.

## Key finder patterns

Some of the patterns in [`src/data/rules.json`](src/data/rules.json) are adapted from
[gitleaks](https://github.com/gitleaks/gitleaks), and the `credits` entry in that file lists which ones. gitleaks
is under the MIT License (the terms above), Copyright (c) 2019 Zachary Rice.

## Seed phrase word list

[`src/data/bip39-english.txt`](src/data/bip39-english.txt) is the English word list published with the BIP-39
specification, and the key finder uses it to recognise seed phrases. The specification states that it falls
under the MIT License (the terms above).

## Policy watch data

[`src/data/watch.json`](src/data/watch.json) and [`src/data/watch-changes.json`](src/data/watch-changes.json)
are built from the records of [Open Terms Archive](https://opentermsarchive.org), under the
[Open Data Commons Attribution License 1.0](https://opendatacommons.org/licenses/by/1-0/) (ODC-By 1.0). The watch
files contain information from the GenAI Governance Archive (Platform Governance Archive, ZeMKI, University of
Bremen), collected with Open Terms Archive, which is made available under the ODC Attribution License.

The quotes in those files are the app makers' own words, and the policy watch links each one to its source.
The steps, notes and settings labels in [`src/data/fixes.json`](src/data/fixes.json) are quoted from the help
pages of ChatGPT, Claude, Gemini and Meta AI. The policy watch and the key finder link each one to its help page
and say when it was read. Faxeum is independent of the companies whose apps it names and quotes.

## Map data

The dot map in [`src/ui/photo/map.tsx`](src/ui/photo/map.tsx) is drawn from
[Natural Earth](https://www.naturalearthdata.com)'s 1:110m land polygons, which are in the public domain.
