# Cloud report: abbreviation definitions in Markdown (8934), tab in an ANSI cell (8936)

Base: `2bbc41de`, that is `origin/cloud/b1-js-export~1`. Its commits are kept. Both bugs still existed there.

## What changed

### 8934, Markdown export (`src/export/markdown.ts`, `markdown-inline.ts`, `common.ts`, `text.ts`)

- An abbreviation definition writes no line. If a use took its expansion, there is no loss.
- A definition that is never used is reported once:
  - code: `structure-unspellable` (channel `render-loss`, severity `warning`)
  - path: the definition node, for example `/children/1`, with its byte range
  - message: `Dropped an abbreviation definition with no use in Markdown`
  - `strictLosses` throws, and `carve render --to markdown --strict-losses` ends with status 1.
- `text.ts` changes only in that its key helper moved to `common.ts`, so both writers share it.
- `docs/export.md`: the loss table, the list of what Markdown cannot express (with the cost for Markdown that is read
  back into Carve), and the table of differences to 0.1.

Why this code: it exists in the render-loss catalog, and C2-W-117 uses it for a node that a writer leaves out. The other
export codes name one construct each. The catalog text speaks of Carve source, so the export has its own message.

### 8936, ANSI export (`src/export/text.ts`)

- Each tab in a table cell becomes one space, with and without colors. Plain text and text outside tables keep the tab.

## Changelog lines (CHANGELOG.md is not touched)

- The Markdown export leaves out abbreviation definitions, which readers saw as text. A definition that is never used is reported as `structure-unspellable`, so `--strict-losses` fails.
- The ANSI export writes a tab in a table cell as one space, so the table borders line up.

## Choices the issue does not spell out (compare with carve-php)

- A definition whose only uses were refused by the derived-text budget gets no second report. `derived-text-budget` already
  reports it, and the existing test `test/export-budget-6918.test.ts` expects that one code alone.
- A definition whose only use stands in a span with its own `abbr` value is reported: no `<abbr>` carries its text.
- Of two definitions of one key with different expansions, the one no use takes is reported.
- A profile that does not admit definitions (`comment`, `minimal`) leaves them out with no report of their own, as before.
- The `roundtrip` option leaves definitions out too. The issue names no exception for it.

## Tests

The new tests were written first and failed on the base: 14 of the 15 (the other one guards behavior that stays).

| Run | Result |
|---|---|
| `test/export-markdown-abbreviation-definitions-8934.test.ts` | 11 passed |
| `test/export-ansi-cell-tab-8936.test.ts` | 4 passed |
| `npx vitest run`, whole suite in 4 shards | 981 files passed, 1 skipped; 23,809 tests passed, 40 skipped |
| `npm run test:cli`, in 4 shards | 26 files passed, 1 skipped; 223 tests passed, 2 skipped |
| `npm run test:lint` | 54 files, 967 tests passed |
| `tsc` on the root, `proptest` and `upgrade/engine-0.1` configs | passed |
| `eslint --max-warnings=0` on every path of `npm run lint`, in 3 parts | passed |
| type ratchet, runtime cycles, mock isolation | passed |

No existing test, fixture or snapshot changed, and no test was skipped by this work. A first run of the CLI suite in one
piece, beside two other suites, hit a time limit of 580 seconds; the 4 shards then covered all of it.

Not run: `test:perf`, `test:stress`, `test:browser`, `test:package`, `test:migrate`, `test:proptest`, and the full
`npm run build` (only `node cli/build.mjs`, for the commands below).

## Repro

```console
$ printf '*[CPU]: central processing unit\n\nCPU\n' | node dist/cli.js render --to markdown --strict-losses
<abbr title="central processing unit">CPU</abbr>
$ echo $?
0
$ printf '*[CPU]: central processing unit\n\nHello.\n' | node dist/cli.js render --to markdown --strict-losses
carve[render-loss]: <stdin>: 1 render losses under --strict-losses
<stdin>:1:1: error structure-unspellable Dropped an abbreviation definition with no use in Markdown
$ echo $?
1
$ printf '| a\tb | c |\n| abcdefgh | z |\n' | node dist/cli.js render --to ansi --no-color
┌──────────┬───┐
│ a b      │ c │
│ abcdefgh │ z │
└──────────┴───┘
```

## Time on a 128 KB input

Median of 60 calls in milliseconds, base and new code in turns in one process. Two runs, with the load order swapped.

| Input | Call | Base | New |
|---|---|---|---|
| used definitions | `toMarkdown` | 46.3 / 48.8 | 45.3 / 46.6 |
| prose | `toMarkdown` | 55.7 / 56.4 | 56.3 / 56.5 |
| only unused definitions | `toMarkdown` | 25.5 / 25.3 | 28.3 / 26.7 |
| table cells with tabs | `toAnsi` | 140.4 / 114.8 | 131.7 / 113.3 |
| table cells without tabs | `toAnsi` | 111.4 / 108.2 | 112.7 / 111.5 |

## Points of the task that did not match

- "Must not get slower" does not hold for a document of nothing but unused definitions and short lines: about 1.4 to
  2.8 ms more (5 to 11 percent). That input has thousands of definitions, and each is now a loss that needs a path and a
  range. The base reported none of them. The other inputs differ by no more than the runs differ from each other.

## Still open

- The spec checkbox of 8934 and the changes in carve-php and carve-rs. The three engines need the same loss code and the
  same choices as above; I did not see the other session's work.
- `docs/export.md` says the exports match 0.1 for about 92% of the corpus documents in Markdown. I did not measure that again.

DONE
