# Report: cloud/b7-js-lint

Base: `origin/cloud/b1-js-lint~2` (`ed3464c1`). Its last two commits are the fixes for references to a heading with a snippet value and for plus bullets, as the task says. The commit "Lint: compare where ordered markers end" is not in this branch.

Both bugs were still present on the base.

## What changed

1. **8926**, commit "Fix: write a braced strong where the single star would not make strong".
   - `markdown-strong-double-star` writes `{*car*}` where the bare star stands next to a word character (C2-I-047, C2-I-048), or where the parsed result has no strong at that place, as behind an open star in `*x y-**(b)**`.
   - `djot-emphasis-underscore` is the only other rule that writes a bare mark. It does the same with `{/a/}`. The other pair rules already write the braced form.
   - Where neither form makes the span, as before a combining mark, the source stays, the finding is kept and every other fix is made (C2-T-049).
   - `fixEdits` returns the braced form too.
2. **8986**, commit "Layout: count columns from a quote mark on the marker line of an item".
   - The layout reads the quote marks behind the marker of an item (with attributes or a task box), a description or a footnote on the same line. `markerColumn` and `contentColumn` then count from behind the innermost quote mark (C2-B-003).
   - The rule data is unchanged.

### What else reads these columns

- `continuationStyle` compares a line with `contentColumn`. The inner item of `- > - a` above `  >   b` was `lazy` and is now `indent`.
- `markerColumn` of a heading or a definition on such a line had the same error and is right now.
- `quote-fence-ends-the-quote-above` (`lint/data-rules.ts`) compared the fence with the item inside the quote. It now compares with the item around the quote, as carve-php does. **This is a small lint change and adds a finding**: `- > - a` above `  ::: >` was not reported, although `- > a` above `  ::: >` was.
- The writer reads neither column.
- The count of blank lines around a block does not use the new reading: `- >` below `> a` is no blank line of that quote. A test holds this.

## Changelog lines

- 8926: `lint --fix` writes `{*car*}s` for `**car**s`, where a single star would be plain text. A pair that makes no strong in either form stays as written and is still reported.
- 8986: Lint no longer reports aligned markers as uneven when the list starts behind a quote mark on the marker line of a list item. The source layout counts the columns of such a list from the quote mark.

## Tests

All on the final code.

| Command | Result |
| --- | --- |
| `vitest run test/fix-strong-inside-word-8926.test.ts` (new) | 26 passed; 22 of them failed on the base |
| `vitest run test/layout-quote-on-marker-line-8986.test.ts` (new) | 24 passed; 18 of them failed on the base |
| `test/*.test.ts` with lint, layout, fix, plus, clauses, corpus, findings, public, ast2, rulings, incremental, runtime, cycle or source-patch in the name | 124 files, 8508 passed, 7 skipped |
| every other `test/*.test.ts` | 842 files passed, 1 skipped; 14744 tests passed, 33 skipped |
| the suite of `npm run test:lint` | 54 files, 966 passed |
| the suite of `npm run test:cli`, in two shards | 25 files passed, 1 skipped; 222 tests passed, 2 skipped |
| `tsc -p tsconfig.json` | clean |
| `eslint` on the changed files | clean |
| `scripts/check-type-ratchet.ts` | passes: unknown 896, assertions 793, nonNull 2231 |
| `scripts/check-runtime-cycles.mjs`, `lint/generate-data-tables.ts --check` | no new cycle; tables up to date |

`tsc` and the CLI suite need the bundled 0.1 engine and `dist`, so I built both first.

### Changed expectations, both in `test/fix-api.test.ts`

- "fixes two-star pairs next to letters even when the replacement stays text": now expects the braced form, as the task names it.
- "withholds a partial double-star fix when another pair on the line cannot hold": **the task does not name this one.** Its source `**_**a_b**_**` expected no change, because the bare form does not hold there. In the braced form both pairs hold (C2-I-055), and the result is `{*_*}a_b{*_*}`, the output of carve-php. The case where a pair holds in neither form is in the new test file.

## Repro

```text
$ carve lint --fix s.crv
{*car*}s and *bus*
s.crv: fixed markdown-strong-double-star 2
$ carve lint --fix s.crv 2>/dev/null | carve render
<p><strong>car</strong>s and <strong>bus</strong></p>

$ printf -- '- > - ok\n  > - ok2\n' > a.crv; carve lint a.crv
(no finding, status 0)
$ printf -- '- >  - a\n  > - b\n' > u.crv; carve lint u.crv
u.crv:2:5: warning uneven-list-indent This marker stands left of every open list and continues the list above it. Align it with the markers of that list.
```

The other three aligned shapes in the table of the issue give no finding either.

## Compared with carve-php (`cloud/b3-php-lint`)

- **Fix, default rules**, 9000 generated sources: 8 differ, none in a strong. In all 8 carve-php writes a braced strike that does not read as a strike, such as `{~` before a combining mark, and carve-js leaves the source.
- **Fix, with `djot-emphasis-underscore` on**, the same sources: 25 differ. Besides those strikes, carve-js fixes `_**_` to `{/**/}` where carve-php leaves it, and a few sources with crossing marks get other fixes because the two engines try them in another order.
- **Layout and lint**, 8000 generated sources: the same findings, and the same `markerColumn` and `contentColumn` in every entry this branch changes. `continuationStyle` differs in 3 of those entries, where carve-js gave the same value before.

## Time on 128 KB

CPU time in ms, the least of each process, 3 processes per side (5 for `parseWithLayout`), base and branch in turn.

| Input | Before | After |
| --- | --- | --- |
| `fix`, pairs between spaces | 283, 219, 255 | 217, 229, 239 |
| `fix`, half of the pairs inside words | 268, 328, 296 | 448, 360, 411 |
| `fix`, all pairs inside words | 165, 212, 196 | 274, 250, 265 |
| `lint`, lists in quotes in items | 529, 538, 509 | 492, 478, 491 |
| `lint`, lists in quotes | 463, 411, 426 | 445, 417, 412 |
| `parseWithLayout`, lists in quotes in items | 104, 103, 104, 107, 102 | 102, 99, 117, 104, 103 |

**`fix` is slower on pairs inside words, by about a third.** It lints and parses its own output, and that output now holds real strong nodes. The unchanged linter of the base needs 119 to 131 ms for `a{*b*}c` against 74 to 78 ms for the wrong `a*b*c`, and its parser 13 to 15 ms against 8 ms. The fixer makes no additional attempt on these inputs.

## Did not match the task

- The time limit, for `fix` on pairs inside words, as above.
- One expectation changed that the task does not name, as above.
- 8986 also needed the change to `quote-fence-ends-the-quote-above`, though the task says not to fix the lint.
- I amended the first commit after its first push, to keep one commit per issue, so this branch was force-pushed. The report commit was amended the same way. No other branch was touched.

## Open

- A comment on the marker line, as in `- > %% c`, still has no `markerColumn`. C2-L-045 gives it the column of the quote mark. The issue does not name it, and carve-php leaves it too.
- Not run: the repository-wide `npm run lint`, `npm run test:migrate`, `test:proptest`, `test:package`, `test:browser` and `test:perf`.

DONE
