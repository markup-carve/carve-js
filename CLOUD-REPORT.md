# Cloud report: aw-js-export2

Base: `b4a577c` (main of carve-js, 0.2.5). Branch: `cloud/aw-js-export2`. One commit per issue. Each bug was reproduced
first, and each new test failed before its fix.

## What changed

| Issue | Commit | Files |
|---|---|---|
| carve-js 7075 | `611e948` | `src/write-check.ts` |
| carve 8927 | `f31f439` | `src/export/markdown-inline.ts` |
| carve 8930 | `7e02151` | `src/export/markdown.ts` |
| carve-js 7079 | `d7f830c` | `data/lint-model-ahead.json`, `lint/data-tables.ts` (generated) |

None of these files is touched by `fix/held-after-0.2.4`.

- **7075**: each repair round escaped one bare colon line of a line block, and the rounds are few. With three or more such
  lines the writer gave up and kept the authored lines, long fence included. One round now escapes all of them (C2-B-123,
  C2-W-092), so one run settles (C2-W-003).
- **8927**: an empty destination in front of a title is written as `<>`, in one shared helper for links, images and autolinks.
- **8930**: the loss is reported only where a cell of the row is a header cell. The Markdown output is unchanged.
- **7079**: where the continuation brings the row to the width of the first row, the warning names the count from before the
  continuation. The rule is generated from the pinned spec model, so the change is an entry in `data/lint-model-ahead.json`.

## Changelog lines

- Formatter: a line block with a long fence and three or more bare colon lines settles in one run (carve-js#7075).
- Markdown export: a link or image with a title and no destination is written with `<>` as its destination (carve#8927).
- Markdown export: `table-header-row-demoted` is reported only for a row that has a header cell (carve#8930).
- Lint: `table-row-cell-count` names the count of the short row when a continuation row completes it (carve-js#7079).

## Tests

New or changed test files, all passing:

- `test/format-long-line-block-fence-7075.test.ts`: 8 tests, new
- `test/export-markdown-title-without-destination-8927.test.ts`: 12 tests, new
- `test/export-markdown-header-row-demoted-8930.test.ts`: 8 tests, new
- `cli/test/strict-span-loss-8930.test.ts`: 1 test, new
- `lint/port-7117.test.mjs`: 2 tests, 1 of them new
- `test/export-markdown-list-table-span-7178.test.ts`: 3 tests, two expectations changed (see below)

Runs on the finished code:

| Command | Result |
|---|---|
| vitest on the corpus, generated-file, clause-case, `format-`, `export`, `writer` and `line-block` filters | 487 files, 11710 passed, 22 skipped |
| lint suite (`lint/vitest.config.mjs`) | 54 files, 967 passed |
| CLI suite (`cli/vitest.config.ts`), in two shards | 26 files passed, 1 skipped; 223 passed, 2 skipped |
| `npm run typecheck`, `npm run lint`, `npm run build` | exit 0 |
| `check-type-ratchet`, `check-runtime-cycles`, `check-mock-isolation` | exit 0 |

The first CLI run hit a limit of 400 seconds that I had set, with no result; the two shards are the complete rerun.
No test was skipped or weakened by this branch; the skips were there before.

Not run: the rest of the main vitest suite, `test:proptest`, `test:migrate`, `check:extension-migration`, `test:perf`,
`test:browser`, `test:package`.

Random check for 7075: 12000 line blocks (bare, in quotes, lists and divs). Not stable after one run: 1482 with 0.2.4,
0 now. The HTML was the same before and after formatting in all of them.

## Repro

After `npm run build`:

```sh
printf '[x]( "tip")\n' | node dist/cli.js render --to markdown; echo "status $?"
printf '![x]( "tip")\n' | node dist/cli.js render --to markdown; echo "status $?"
printf '| a |\n| ^ |\n' | node dist/cli.js render --to markdown --strict-losses --allow-loss table-span-flattened; echo "status $?"
printf '|= A |= B |\n| a |\n+ d | 4 |\n' | node dist/cli.js lint; echo "status $?"
node -e 'const s=":".repeat(120)+" |\n:::\n:::\n::::"; import("./dist/index.js").then(({format})=>{const a=format(s);console.log(a+"stable",format(a)===a)})'
```

This branch:

```text
[x](<> "tip")
status 0
![x](<> "tip")
status 0
|  |
| --- |
| a |
|  |
status 0
<stdin>:3:1: warning table-row-cell-count This table row has 1 cells; the first row has 2. Add or remove a cell to match the table.
status 1
::: |
\:::
\:::
\::::
:::
stable true
```

Published 0.2.4:

```text
[x]( "tip")
status 0
![x]( "tip")
status 0
carve[render-loss]: <stdin>: 1 render losses under --strict-losses
<stdin>:2:1: error table-header-row-demoted Wrote a header row as an ordinary row in Markdown
status 1
<stdin>:3:1: warning table-row-cell-count This table row has 2 cells; the first row has 2. Add or remove a cell to match the table.
status 1
:::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::: |
:::
:::
\::::
stable false
```

## Time on 128 KB inputs

Median in ms of three alternating processes, each the median of nine calls:

| Case | Before | After |
|---|---|---|
| `toMarkdown`, links and images with titles | 101.2 | 94.9 |
| `toMarkdown`, table with spans | 370.7 | 359.6 |
| `lint`, continued short rows | 534.8 | 529.2 |
| `format`, canonical line blocks | 278.1 | 222.1 |
| `format`, line blocks with three bare runs | 885.2 | 247.4 |
| `format`, one open line block | 903.0 | 486.5 |

## Points of the task that did not match

- **The sample of 7075 does not reproduce the bug**, neither on main nor on published 0.2.4: it settles in one run. The file
  the issue names, `syntax_test_wide_far.crv` of sublime-carve, does. Reduced from it, the bug needs at least three bare
  colon lines that stay text. The fence can be as short as four colons, and it can be closed.
- **8930 contradicts an existing test.** `export-markdown-list-table-span-7178.test.ts` expected
  `table-header-row-demoted` for a list table row of only `^` and `<`. That row has no header cell, so by the Expected
  section of 8930 the code is gone from both expectations there, and the suppressed count is 1 instead of 2.
- **7079 has no Expected section** and allows two results. See below.

## Cases the issues leave open, with the choice made (for carve-php)

8927:

- A title from a `title` attribute, `[x](){title="tip"}`, also gives `[x](<> "tip")`.
- A destination the URL policy denies counts as empty: `[x](javascript:a "tip")` gives `[x](<> "tip")`. Without a title it
  stays `[x]()`.
- An autolink with a denied destination and a title: `[javascript:a](<> "tip")`.
- An empty title, `[x]( "")`, gives `[x](<> "")`.

8930:

- A row of only span marks in the table head (`|= a |` above `|= ^ |`, or `header-rows=2`) is not reported: its cells are
  not header cells in the tree.
- A list table row of only span marks is not reported, also under `header-rows=2`.
- A header cell beside a span mark (`| ^ |= c |`, `|= c | < |`) is still reported.
- Severity is unchanged: `warning` in the API result, printed as `error` under `--strict-losses`.

7079:

- The warning still fires for a row that the continuation completes, because the pinned rule reports every continuation row
  that adds a cell past the last column. It says 1 and 2 for the sample.
- A row that still differs from the first row after the continuation keeps its final count (3 and 2, for example).
- The wording "1 cells" comes from the catalog text of the spec and is unchanged.

## Side effect

`write` of a tree without its source used to give `\:\:\:` for the third bare colon line and those behind it. It now gives
`\:::`, as for the first two.

## Still open

- `data/lint-model-ahead.json` holds the 7079 rule until the spec model states it. The generator refuses the entry as stale
  once the pin has the same rule. carve-rs and carve-php carry the same pinned rule, so they need the change from the spec.
- 8927 and 8930 in carve-php and carve-rs are not part of this branch.

DONE
