# carve-js

[![CI](https://github.com/markup-carve/carve-js/actions/workflows/ci.yml/badge.svg)](https://github.com/markup-carve/carve-js/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![npm](https://img.shields.io/npm/v/@markup-carve/carve)](https://www.npmjs.com/package/@markup-carve/carve)

carve-js is the Carve 0.2 reference engine for TypeScript and JavaScript applications and command line users. It parses, renders, formats, and lints Carve; see the [Carve documentation](https://markup-carve.github.io/carve/) for the language.

## Install

```sh
npm install @markup-carve/carve
```

Node.js 20 or later is required in Node environments.

## Usage

```ts
import { format, lint, parse, render } from '@markup-carve/carve'

const html = render('= Hello /Carve/')
const document = parse('= Hello /Carve/')
const source = format('=  Hello /Carve/')
const diagnostics = lint('See [x][nope].')
const localized = lint('= Alpha\n\nSee [a](#alpha).', { headingIds: 'lower' })
```

## Documentation

- [Carve documentation](https://markup-carve.github.io/carve/)
- [Playground](https://markup-carve.github.io/carve/playground)
- [JavaScript guides](docs/README.md)
- [Library API](docs/api.md)
- [Command line](docs/cli.md)
- [CI and pre-commit](docs/ci.md)
