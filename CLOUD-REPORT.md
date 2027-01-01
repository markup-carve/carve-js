# One cell that a pipe table cannot hold makes the whole table slow

Branch `cloud/b39-js-table`, base main `6bd4dde`. Spec repository at `4f082e1`, and at the pinned `b95d5dd` for the test suite.

## Result

The ticket reproduces on main. At 800 rows one such cell added about 97 ms of CPU time on main and about 23 ms in 0.2.3. It now adds 25 to 30 ms. The written source and the reports are byte for byte those of main in every comparison below.

## Cause

The cause is not the table repair. In the ticket's table, `TableRepair.repair` and `finish` take 0.0 ms, on main too: no row is written again there. Two other steps did work over the whole document. `node --cpu-prof`, 800 equal rows, mean of 40 imports, inclusive ms per import:

| Step | 0.2.3 | main | branch |
|---|---|---|---|
| `importHtml` | 66.8 | 127.8 | 57.8 |
| `withoutLiveText` (looks for texts that read back as markup) | not there | 40.6 | 10.3 |
| `recoverStructuralLoss` (second write, looks for a source without losses) | 27.6 | 31.3 | 0.0 |
| `withLossReports` | not there | 9.4 | 8.1 |
| `withSettledCells` | not there | 2.9 | 2.6 |
| garbage collector | 16.2 | 24.8 | 11.9 |

- `withoutLiveText` ran twice over the same unchanged source, because the source holds a backtick. Each run parsed it and compared all letters of the tree and the source.
- `recoverStructuralLoss` wrote the whole document again. The blocks of a cell are written as their text on each path, so that write always lost the same cell and was thrown away. 0.2.3 does this too.

Work for each row, counted by the new test:

| | without the cell | main, one cell | branch, one cell |
|---|---|---|---|
| writes | 1 | 2 | 1 |
| reads | 1 | 4 | 2 |
| comparisons of its letters | 0 | 4 | 0 |
| writes, rows with `~x~ =x= _x_` | 5 | 8 | 5 |
| reads, rows with `~x~ =x= _x_` | 3 | 8 | 4 |

## What changed

1. **Write a table once where a cell holds blocks that its source cannot hold** (`src/write.ts`, `src/write-flatten.ts`). The second write is left out where a flattened cell makes its loss certain. It still runs where the document has joined texts or line feeds in attribute values, because those are counted over both writes.
2. **Compare no letters of a lossy write whose source reads as its tree** (`src/write-live-text.ts`, `src/write-live-constructs.ts`, new `src/write-live-count.ts`). If the source holds no construct more often than the tree, and no text, reference or extension could stand for one, the counts settle it. Otherwise the old comparison runs unchanged. The second search takes the parse of the first.

Changelog lines:

- Importing or writing a table with a cell that a pipe table cannot hold no longer writes the whole document a second time.
- Writing a document with a loss no longer compares all its letters with its source where the source reads as the tree.

## Tests

New tests, by counts and not by time. Each commit's cost test fails before its fix and passes after:

- `test/writer-one-lost-cell-cost.test.ts`, 8 tests: writes per row (4, commit 1; before: 2 instead of 1, and 8 instead of 5), reads and comparisons per row (4, commit 2; before: 3 reads instead of at most 2, and 5 instead of at most 4).
- `test/writer-live-count.test.ts`, 13 tests: where the counts may decide and where they may not.

No existing test, fixture or snapshot changed.

| Check | Result |
|---|---|
| `vitest run`, 3 shards | 24,435 passed, 40 skipped, 0 failed |
| `npm run typecheck` (includes lint), `npm run build` | pass |
| type ratchet, runtime cycles, mock isolation, public types, ledger refs (2) | pass |
| `test:cli` | 256 passed, 2 skipped |
| `test:lint` | 973 passed |
| import package: typecheck, lint, test, stress, measure and mutate samples | pass (3,824 and 9 tests) |
| `test:migrate` | 99 passed |
| `test:proptest` | 83 passed |
| `check:migration-matrix` | 16 passed |
| `test:browser`, `test:package`, `test:archive` | pass |
| `test:streaming`, 2 shards | 91,330 plans passed |
| `mutation-gate.mjs --base=origin/main` | 18 of 18 killed (its mutants are in the parser and renderer, not in the changed files) |

Not run: the jobs of `engine.yml` and `engine-smoke.yml`, `upgrade.yml`, coverage, the spec pin ancestry check, and the `perfIt` timing tests (`test:perf`).

## Comparison with main

| Input | Compared | Differences |
|---|---|---|
| 1,322 `.crv` and `.md` files of the spec repository | HTML, formatted source, lint, reports; import of their own HTML; write of that tree | 0 |
| 20,800 generated tables, 12,015 with a lost structure | import (tree, source, reports), write, `format` of the imported source; every fourth also with `alignTables` | 0 |

Only 18 of the spec files lose a structure on import, so the generated tables are the stronger check. They hold all the cells and texts that the task names. `format` changes the imported source of 1,554 of them, with the same result on main, so none is new.

## Time

CPU ms, lowest of 21 runs (3 rounds of 7, versions in turn). Each pair is without / with one such cell. Another test job ran beside a part of this, so small differences are noise.

| Rows | Version | import | write | format |
|---|---|---|---|---|
| 200 equal | main | 23 / 59 | 5 / 31 | 12 / 6 |
| | branch | 36 / 38 | 5 / 13 | 9 / 7 |
| | 0.2.3 | 15 / 23 | 4 / 10 | 10 / 5 |
| 200 varied | main | 10 / 39 | 4 / 29 | 5 / 5 |
| | branch | 7 / 21 | 6 / 12 | 5 / 5 |
| | 0.2.3 | 6 / 15 | 3 / 10 | 4 / 4 |
| 400 equal | main | 32 / 87 | 8 / 59 | 18 / 13 |
| | branch | 40 / 45 | 8 / 25 | 19 / 11 |
| | 0.2.3 | 31 / 35 | 7 / 20 | 13 / 10 |
| 400 varied | main | 18 / 81 | 9 / 57 | 12 / 9 |
| | branch | 18 / 35 | 8 / 24 | 10 / 10 |
| | 0.2.3 | 16 / 31 | 7 / 19 | 8 / 8 |
| 800 equal | main | 42 / 128 | 16 / 104 | 24 / 21 |
| | branch | 38 / 63 | 15 / 42 | 27 / 20 |
| | 0.2.3 | 38 / 49 | 13 / 33 | 24 / 16 |
| 800 varied | main | 31 / 128 | 16 / 103 | 19 / 19 |
| | branch | 30 / 60 | 16 / 44 | 20 / 19 |
| | 0.2.3 | 27 / 50 | 12 / 35 | 18 / 18 |
| 1,600 equal | main | 81 / 277 | 34 / 227 | 51 / 49 |
| | branch | 68 / 116 | 32 / 88 | 44 / 44 |
| | 0.2.3 | 61 / 101 | 26 / 68 | 48 / 43 |
| 1,600 varied | main | 67 / 254 | 34 / 213 | 44 / 45 |
| | branch | 61 / 114 | 34 / 88 | 44 / 45 |
| | 0.2.3 | 59 / 102 | 27 / 74 | 41 / 42 |

| 128 KB | main | branch | 0.2.3 |
|---|---|---|---|
| ordinary text: format / write / import | 78 / 33 / 82 | 78 / 31 / 87 | 58 / 23 / 77 |
| the ticket's table: import | 315 | 142 | 122 |

An ordinary document has no loss and runs neither changed step.

## Repro

`node repro.mjs <root with dist/>`, 800 equal rows, lowest of 25:

```js
const m = await import(process.argv[2] + '/dist/index.js')
const row = '<tr><td><code>employee_0</code></td><td>Name 0: <b>bold</b> text</td></tr>\n'
for (const c of ['a', '<p>a</p><p>b</p>']) {
  const h = `<ul><li>x</li></ul>\n<table>\n<tr><td>${c}</td><td>x</td></tr>\n${row.repeat(800)}</table>\n`
  let best = 1e9
  for (let i = 0; i < 25; i++) {
    const t = process.cpuUsage(); m.importDocument(h, { from: 'html' }); const d = process.cpuUsage(t)
    best = Math.min(best, (d.user + d.system) / 1e3)
  }
  console.log(c.padEnd(18), best.toFixed(0) + ' ms')
}
```

```
main:
a                  35 ms
<p>a</p><p>b</p>   125 ms
branch:
a                  36 ms
<p>a</p><p>b</p>   60 ms
0.2.3:
a                  33 ms
<p>a</p><p>b</p>   49 ms
```

## Points of the task that did not match

- The likely place, `src/write-table-repair.ts`, is not the cause here and is unchanged. The carve-php and carve-rs repairs were not looked at.
- `format` does not slow down: the imported source has no loss left, so main takes the same time with and without the cell.
- The task text describes several cases with comments and clauses. The ticket holds one case, so there is no list of cases that were fixed before.

## Still open

- One such cell still adds a little more than in 0.2.3: 48 to 53 ms instead of 40 to 43 ms at 1,600 rows. The rest is one parse of the source and the walks of the report steps (`withLossReports`, `withSettledCells`), which 0.2.3 does not have.
- The full comparison still runs where the counts cannot decide: references with a key, extensions or citations in the document, or attributes, raw formats or targets in the source beside a text with `<`, `{`, `[`, `]` or a backtick. Such tables gain from the first change alone.

DONE
