# carve-js

[![CI](https://github.com/markup-carve/carve-js/actions/workflows/ci.yml/badge.svg)](https://github.com/markup-carve/carve-js/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![npm](https://img.shields.io/npm/v/@markup-carve/carve)](https://www.npmjs.com/package/@markup-carve/carve)
[![Downloads](https://img.shields.io/npm/dm/@markup-carve/carve)](https://www.npmjs.com/package/@markup-carve/carve)
[![Node.js version](https://img.shields.io/node/v/@markup-carve/carve)](package.json)

carve-js is the Carve 0.2 reference engine for TypeScript and JavaScript applications and command line users. It parses, renders, formats, and lints Carve; see the [Carve documentation](https://markup-carve.github.io/carve/) for the language.

## Install

```sh
npm install @markup-carve/carve
```

Node.js 20.19 or later is required in Node environments.

## Usage

```ts
import { format, lint, parse, render } from '@markup-carve/carve'

const html = render('= Hello /Carve/')
const document = parse('= Hello /Carve/')
const source = format('=  Hello /Carve/')
const diagnostics = lint('See [x][nope].')
const localized = lint('= Alpha\n\nSee [a](#alpha).', { headingIds: 'lower' })
```

## Semantic Git diffs and merges with carve-js

With the carve-js executable on your PATH, run `carve git --help` to check availability. Add this line to the repository's `.gitattributes` (or to `.git/info/attributes` for a private setup).

```gitattributes
*.crv diff=carve merge=carve
```

Run these commands once in each clone. Installing Carve or committing attributes alone does not configure Git to run a program.

```sh
git config --local diff.carve.command 'carve git diff'
git config --local merge.carve.driver 'carve git merge --markers %O %A %B %P'
```

Try `git diff -- "chapter one.crv"`. Git supplies the path and two file, object ID and mode triples. The driver treats a missing side as empty and prints ordered tree changes with short previews. Rewrapping prose or changing indentation without changing the tree produces no output. Hard breaks, link targets and code whitespace still count. Both equal and changed comparisons return 0. Git still tracks bytes for status, exit codes and storage. Hosting sites keep their own diffs. Use `git diff --no-ext-diff` for a text patch.

Git passes the base, ours, theirs and display path as `%O %A %B %P`. Independent edits merge automatically. The driver preserves our bytes if the result already matches, otherwise it checks that canonical source reparses to the merged tree before replacing `%A`. Only core syntax participates.

A conflict returns 1 and reports the reason and tree path. With `--markers`, the file contains both complete versions between Git markers. Omit that option to leave our file intact. Inspect the base, ours and theirs with `git show ":1:chapter one.crv"`, `git show ":2:chapter one.crv"` and `git show ":3:chapter one.crv"`. Resolve the content, remove any markers, then run `git add -- "chapter one.crv"` and `git merge --continue`. Driver errors return 2 and leave our file intact.

## Documentation

- [Carve documentation](https://markup-carve.github.io/carve/)
- [Playground](https://markup-carve.github.io/carve/playground)
- [JavaScript guides](docs/README.md)
- [Library API](docs/api.md)
- [Command line](docs/cli.md)
- [CI and pre-commit](docs/ci.md)
