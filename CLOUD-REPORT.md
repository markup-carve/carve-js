# Report: metadata blocks in the Markdown export, lint of deep include chains, list-table counts

Base: `origin/cloud/base-js` (c67100a0). Branch: `cloud/b8-js-meta`. Three commits, one per point, and this file.

## What changed

### 1. Metadata blocks in the Markdown export (C2-T-086, ticket 8932)

The bug was there on the base. The export now writes only a leading frontmatter, the first child of the document. Every
other metadata block, each one of an expanded include too, is left out and reported once as `markdown-metadata-dropped`:
severity `warning`, channel `render-loss`, range of the block from its attribute lines on. `strictLosses` fails on it.
No later block moves to the top.

- `src/export/markdown.ts`, `src/export/common.ts`, `src/export/note-labels.ts`: the rule.
- `data/diagnostic-extra-codes.json`, the generated `src/diagnostic-codes.ts`, `EXPORT_LOSS_CODES` and `docs/export.md`:
  the code, in the places the change for C2-T-084 used.
- The leading block is read before a profile runs. Under `article`, an empty raw block above a later metadata block left
  nothing behind, and the later block became the first child and moved to the top.
- A metadata block of a file that an unwritten (repeated) note definition includes is reported too.
- Where a profile does not admit `frontmatter` (`comment`, `minimal`), the block keeps its one report
  `profile-construct-degraded`, as before.

### 2. `carve lint` on a deep chain of includes

Three walks over the expanded tree in `lint/includes.ts` called themselves once per level. They now share one walk with a
stack of its own (`walkWithin`), in the same order.

### 3. `count()` in `src/export/list-table.ts`

The export could name the wrong number and write wrong text, so it is fixed: the limit is gone. C2-X-078 has none: the
keys take a decimal integer above 0, and at most the rows there are.

What reads such a count: the `carve.listTable` extension claims at most 10,000 rows, so its row counts never pass the
limit. A div `list-table` that no extension claims has no such bound, and the Markdown export makes a table of it. Past
10,000 the base did this:

- `header-rows=10003` with 10,003 rows: 9,999 reports of `table-header-row-demoted` in place of 10,002.
- a `^` in row 10,001 of a head: written as the text `^`, not joined, and no `table-span-flattened`.
- `footer-rows=10001` with 10,002 rows: the foot began one row late, so a `^` in its first row joined the body row above.

A count too large for a number reads as every row there is.

## Changelog lines

- Markdown export: a metadata block that is not the leading frontmatter is left out and reported as `markdown-metadata-dropped`, and never moves to the top.
- Lint: a chain of deeply nested includes no longer ends with an internal error.
- Markdown export: `header-rows`, `header-cols` and `footer-rows` of a list table above 10,000 are read as written.

## Repro commands

Input `a.crv` is the first document of ticket 8932.

```
$ node dist/cli.js render --to markdown --strict-losses a.crv
carve[render-loss]: a.crv: 1 render losses under --strict-losses
a.crv:7:1: error markdown-metadata-dropped Dropped a metadata block that is not the leading frontmatter in Markdown
(status 1, nothing on standard output; before: status 0 and the output without a report)
```

17 files `f0.crv` to `f16.crv`, each with 199 nested quotes, an undefined reference and an undefined footnote:

```
$ node dist/cli.js lint c17/f0.crv
before: carve: internal error: RangeError: Maximum call stack size exceeded (status 70)
after: 34 findings, status 1, 0.3 s
```

The 34 findings, without the include chain behind them, are the same lines as those of the 17 files linted one by one
(`include-no-resolver`, which a file gives only on its own, left out).

## Tests

Every new bug test failed before its fix.

| Command | Result |
|---|---|
| `test/export-markdown-metadata-blocks-8932.test.ts` (new) | 16 passed |
| `lint/deep-include-chain.test.mjs` (new; quotes, lists, snippets; each in a new process) | 3 passed |
| `test/export-list-table-counts.test.ts` (new) | 4 passed |
| `npx vitest run` on the export, list-table, deep-includes, metadata, diagnostic, public, generated, clause-case and table-preservation files | 90 files, 907 passed, 2 skipped |
| `npm run test:lint` (its vitest command, 2 workers; before the commit of point 3, which changes no lint file) | 55 files, 970 passed |
| `npm run test:cli` (its vitest command, in two halves) | 28 files passed, 1 skipped; 236 passed, 2 skipped |
| CC-9615 to CC-9617, CC-9619 to CC-9621 of the spec `main`, read from the case file by a script | 6 of 6 pass |
| CC-9618 (CLI) | run by hand, output above |
| `tsc -p tsconfig.json --noEmit` | clean |
| `eslint` on the changed files | clean |
| `scripts/check-type-ratchet.ts` | passes; unknown 899, assertions 793, nonNull 2230 (one fewer than before point 2) |
| `--check` of the generators for codes, lint data tables and rule scopes; runtime cycles | clean |

The skipped tests were skipped before; none was added, changed or removed. The full `npx vitest run` was not run.

## Time, before and after (median in ms, two runs each)

| Input | Base | Branch |
|---|---|---|
| Markdown export, 128 KB without metadata blocks | 110, 107 | 108, 110 |
| Markdown export, 131 KB with about 2,000 later metadata blocks | 87, 85 | 92, 93 |
| lint, 131 KB, no includes | 226, 202 | 217, 197 |
| lint, 131 KB, includes on, one file | 234, 189 | 203, 187 |
| lint, 131 KB over 8 files | 270, 245 | 271, 251 |
| Markdown export of a list table with 4,000 rows | 218, 224 | 205, 217 |

The second row is about 7 % slower. That document now gives a report per block where the base gave none.

## What did not match the task

- The task says that render works on the chain. It does for HTML. `ast` and `flatten` still end with status 70 on the
  17 files (see below).
- `data/conformance` follows the pinned specification, which is older than C2-T-086. The pin was not moved, so the new
  cases are not in the repository; the tests name them by id.

## Open

- `carve ast` and `carve flatten` end with status 70 on the 17-file chain (call stack). `flatten` refuses a chain of 5
  such files with `ast-json-invalid`. Not part of the task, not changed.
- `extensions/blocks/list-table.ts`, `headerCount()`, has the same limit. It matters only for `header-cols` in a claimed
  table with more than 10,000 columns: with `header-cols=10002` and 10,002 cells, HTML writes 10,000 `<th>` and 2 `<td>`.
  C2-X-078 names no limit. Not changed, since the task names the export only.
- C2-T-086 names no order of the entries. A block in a note is reported behind the blocks of the body, because the export
  writes the notes last. Other losses do the same.

DONE
