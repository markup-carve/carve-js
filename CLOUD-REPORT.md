# Cloud report: GFM import reports excess table cells (9004)

Base: `main` at `076149d`. The bug was still there: exit 0 and an empty `diagnostics` list.

## What changed

- `import/src/gfm-table-excess.ts` (new) finds the body rows with more cells than their header in the parse that also gives the table, so the cells are counted as the table reads them. Each such row gives one loss: code `import-structure-repaired`, `foreignType` `tableRow`, the range of the whole row in UTF-8 bytes of the input, and the message of C2-T-085.
- `import/src/hub-markdown.ts` records these losses for GFM. The written table is unchanged.
- `import/src/kit.ts`: `importDocument` with `strictLosses` throws `CarveRenderError` for this loss, also when `maxLosses` hides it. `allowLosses` still accepts it. See "Choices to confirm".
- `import/fixtures/carryover-01.json`: case `corpus/48-markdown-a-table-row-is-fitted-to-the-header` now expects `["import-structure-repaired"]` in place of `[]`. Its first body row has three cells below a header of two, so C2-T-085 decides it. Source and HTML of the case are unchanged.

Tests: `import/test/table-excess-cells-9004.test.ts` (new, 16 tests) and one new test in `cli/test/strict-losses.test.ts`.

## Tests

Node 22.24.0. The first version of the new import test file had 15 tests: 12 failed before the fix, and the 3 that pin "nothing is reported" passed. The test for `maxLosses` and `allowLosses` and the CLI test were written after the fix.

| Command | Result |
|---|---|
| import suite (`npm --prefix import test`, run as four shards) | 254 files, 3,751 tests passed |
| `npm --prefix import run test:boundary` | 2 files, 9 tests passed |
| `npm run test:cli` on the built `dist/cli.js` | 26 files passed, 1 skipped; 224 tests passed, 2 skipped |
| the 137 files of `test/` that name the importer, GFM or `strictLosses`, among them `shared-import-fixtures.test.ts` | 136 files passed, 1 skipped; 3,654 tests passed, 6 skipped |
| the six 9004 cases of the spec branch `cloud/b1-spec`, and `ticket-carve-7851-strict`, with a script outside the repository: tree, source, and losses with ranges | 7 of 7 pass |
| `npm run lint` (eslint, whole repository) | ok |
| `tsc -p tsconfig.json --noEmit`, `npm --prefix import run typecheck` | ok |
| `npm run build`, type ratchet, runtime cycles, mock isolation | ok |

The import suite was run before the fixture change too; the case named above was its only failure. The CLI and `test/` runs came before that fixture change, which they do not read.

Not run: `npm run test:lint` (no lint code or lint data changed), the rest of `test/`, the `proptest` and `upgrade/engine-0.1` type checks of `npm run typecheck`, and the stress, perf, fuzz and mutation jobs.

## Time on 128 KB

`importDocument` from GFM, median of 7 runs in ms, base and change measured in turn, four rounds:

| Input | Base | Change |
|---|---|---|
| table whose rows fit | 631, 647, 673, 659 | 644, 642, 643, 621 |
| table with an excess cell in every row | 654, 694, 716, 688 | 672, 704, 687, 690 |
| prose without a table | 379, 365, 392, 406 | 383, 383, 395, 355 |

The difference is within the noise. A row with 128 KB of spaces inside a dropped cell takes 14 ms, as before.

## Repro

`t.md` is the table of the issue.

```sh
carve import --from gfm --strict-losses t.md; echo "exit $?"
```

Before:

```text
|= a |= b |
| 1 | `x |
exit 0
```

After:

```text
carve[render-loss]: t.md: the import lost content
t.md:3:1: error import-structure-repaired Table row 2 has more cells than its header; dropped: y`
exit 1
```

Without `--strict-losses` the same line is a warning, the table is written as before, and the exit status is 0.

## Choices to confirm

- Two shared GFM fixtures disagree on `strictLosses` in the library call. `ticket-carve-7851-strict` expects a result with the loss in it; `ticket-carve-9004-strict` expects the refusal `render-loss`. Both pass because only the shared loss of C2-T-085 refuses; every other GFM loss is returned as before. carve-php needs the same rule. If all GFM losses should refuse, 7851 has to change in the spec first.
- For a row whose only dropped cell is empty, the message ends in `dropped: ` with nothing behind it. The clause gives no other wording.

## Points of the task that did not match

- The spec pin of this repository (`b95d5dd1`) does not hold C2-T-085 or its fixtures. They are on the spec branch `cloud/b1-spec`, which was not merged. I did not move the pin; the new test file holds the inputs of the six cases.
- The issue text says that the loss code still needs a line in the import rules. C2-T-085 is that line.

## Still open

- When the pin moves to a spec with these fixtures, `shared-import-fixtures.test.ts` fails until the five entries leave `expectedFails.js` in the spec, or stand in `resolvedImportCases` until then. They cannot be listed there now, because a test refuses names that the pin does not hold.
- `data/lint-rules.json` gets its new trigger text for `import-structure-repaired` with that pin too.
- The same change in carve-php and carve-rs.

## Changelog line

- GFM import reports each table row with more cells than its header, with the dropped text, and `--strict-losses` fails on it (C2-T-085).

DONE
