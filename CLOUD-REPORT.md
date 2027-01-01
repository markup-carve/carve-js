# Cloud report: cells that span rows and columns, text beside code, include sections

Base: `main` of carve-js. Spec read at carve commit 2fcd4fe17611762a10ee272f52132705cc00b922. The spec pin did not move.

## What changed

Point 1, carve#8906 (`Let a table cell span rows and columns at once`; C2-B-172, C2-B-174, C2-A-092, C2-A-093, C2-W-145)
- A `^` in the first column of a wider cell joins it when the run of `<` behind it covers exactly the other columns. Changed: parser and head test, tree reader (a count that contradicts the marks is refused), column grid, writer, table preservation, migration of 0.1 trees.
- The writer spells a cell with both counts. A row span ends where a wider cell of a later row covers its column.
- `table-span-marker-blocked` needed no edit: it fires on marks that stay text, and the new shape has none.
- No file under `src/write-table*.ts` or `src/write-repair*.ts` was touched.

Point 2, carve#8933 (`Report the text beside code in a pre and keep every code child`; C2-M-030)
- The value is the text of all `<code>` children with the whitespace between them. Other text is dropped with one `import-structure-repaired` for the `<pre>`. `import/docs/coverage.md` has a row for it.

Point 3, carve#9010 (`Let an include name a section outside ASCII`; C2-B-203, C2-N-089)
- A section name takes every character at or above U+0080. Option keys, region names, tags, snippet names and `{#name}` stay ASCII.
- Parser, writer, escapes and `flatten` all read the section through `src/include.ts`, so one change covers them. The only other patterns were the two in the lint model (`empty-include-path`, `reserved-syntax`). They come from `data/lint-model-ahead.json`, since `data/line-shapes.json` and `data/lint-model.json` are copies of the pin.

Two small follow-up commits belong to point 1 and came from the CI checks. They are separate because the branch was already pushed and I did not rewrite it:
- `Read the cells of a joined row without new non-null assertions`: the type ratchet failed (2237, limit 2231); now 2230.
- `Expect no caret below a wider cell in the command line test`: see "Changed expectations".

## Changelog lines

- A table cell can span rows and columns at once: `^` followed by `<` marks for the other columns extends a wider cell down.
- The writer ends a row span where a wider cell of a later row covers its column, and no longer adds a `^` that reads back as text.
- HTML import keeps the text of every `<code>` in a `<pre>`, and reports other text beside them as `import-structure-repaired`.
- An include can name a section with characters outside ASCII, such as `{{ project.crv #Übersicht }}`.

## Repro

Run in the root after `npm ci` and `npm ci --prefix import`:

```sh
c() { npx tsx cli/main.ts "$@"; echo "status $?"; }
printf '| North | < | 1 |\n| ^ | < | 2 |\n' > /tmp/t.crv
c render /tmp/t.crv; c lint /tmp/t.crv
printf '<table><tr><td colspan="2" rowspan="2">a</td><td rowspan="2">b</td><td>c</td></tr><tr><td>d</td></tr></table>' | c import --from html
printf '<pre>$ <code>npm test</code>\nDone.</pre>' | c import --from html --strict-losses
printf '<pre><code>line 1</code>\n<code>line 2</code></pre>' | c import --from html --strict-losses
mkdir -p /tmp/i; printf '= Project\n\n== Übersicht\n\nText.\n' > /tmp/i/project.crv; printf '{{ project.crv #Übersicht }}\n' > /tmp/i/main.crv
c flatten --include-root /tmp/i /tmp/i/main.crv
printf '{{ #über }}\n' | c lint
```

Output on main:

~~~~
<table>
  <tbody>
    <tr><td colspan="2">North</td><td>1</td></tr>
    <tr><td colspan="2">^</td><td>2</td></tr>
  </tbody>
</table>
status 0
/tmp/t.crv:2:2: warning table-span-marker-blocked The "^" span marker cannot extend a cell. The cell above it spans more than one column. It is a cell that holds "^" as text; escape it as "\^" to say so, or remove it.
status 1
<stdin>: warning field-unspellable Carve source cannot spell the field rowspan of a table_cell node here
<stdin>: warning field-unspellable Carve source cannot spell the field rowspan of a table_cell node here
<stdin>: warning field-unspellable Carve source cannot spell the field value of a text node here
| a | < | b | c |
| ^ | d |
status 0
```
npm test
```
status 0
```
line 1
```
status 0
{{ project.crv #Übersicht }}
status 0
<stdin>:1:1: warning empty-include-path This "{{ #über }}" looks like an include directive with no path, so it renders as literal text. Add a path (for example {{ chapter.crv }}) or remove the braces.
status 1
~~~~

Output on this branch:

~~~~
<table>
  <tbody>
    <tr><td rowspan="2" colspan="2">North</td><td>1</td></tr>
    <tr><td>2</td></tr>
  </tbody>
</table>
status 0
status 0
| a | < | b | c |
| ^ | < | ^ | d |
status 0
carve[render-loss]: <stdin>: the import lost content
<stdin>:1:1: error import-structure-repaired Text beside the code element of a pre dropped
status 1
```
line 1
line 2
```
status 0
== Übersicht

Text.
status 0
<stdin>:1:1: warning reserved-syntax This "{{ #über }}" is reserved and renders as literal text. Write \{{ to keep the text.
status 1
~~~~

The input of carve#8864 (a tree, three columns) wrote `| x | ^ | y |` as its last row on main. It now writes `| a | r |`, `| w | < |`, `| x | y |` and reports `field-unspellable` at `/children/0/columns` and at `/children/0/children/0/children/0/children/1/rowspan`, as the ticket asks.
The input of carve-js#7080 is above: no `^` text and no loss. With `listTable` there is no stray `^` either.

## Tests

New tests, read from the clause cases at the commit above:
- `test/table-spans-8906.test.ts`: 45, of which 23 fail on main
- `import/test/pre-code-text-8933.test.ts`: 22, of which 16 failed before the fix
- `test/include-section-9010.test.ts`: 23, of which 18 failed before the fix

Runs on the final code:

| check | result |
|---|---|
| root vitest, 3 shards | 24,503 passed, 40 skipped, 0 failed |
| import suite with boundary tests | 3,859 passed |
| CLI suite | 229 passed, 2 skipped, and `cli.test.ts` 47 passed |
| mutation gate against main | 18 of 18 killed |
| upgrade suite | 4,239 passed, 2 skipped |
| lint suite | 973 passed |
| `tsc` of root, proptest, import, migrate, upgrade, extensions | clean |

Run after point 3 and before the two follow-up commits: eslint of all folders in the lint script, `tsc` of engine-0.1, runtime cycles, mock isolation, action version, public types, ledger refs, pin ancestry. All pass.

After them, eslint on the changed files and of `extensions` and the type ratchet ran again, all clean.

Also run after the follow-up in `src/`: build, test:proptest (83), test:migrate (99), test:browser, test:package, check:migration-matrix (16), test:archive, test:streaming in both shards (3,018 sources, 91,330 plans), import stress, import measure sample, release notes test. All pass.

Two first attempts failed for reasons of the run, not of the code: the CLI suite ran while `test:package` reinstalled `import/node_modules`, and streaming without shards passed 2,300 sources and then hit my 10 minute limit. Both passed when run as above.

Not run: the scheduled engine gates (`engine.yml`: enumerate, stress, fuzz, writer gates, scaling, benchmark), `test:perf`, coverage, the import mutation sample, `check-spec-pin-is-tag.sh`.

## Changed expectations

- C2-W-145 (a row span gets no mark below a wider cell, a cell with both counts is spelled): `writer-table-column-spans-6998`, `writer-colspan-limit-8944`, `writer-spans-pairs`, and one case of `cli/test/cli.test.ts`. That case expected `| b | ^ |` below `| w | < |`; main renders this `^` as text.
- C2-B-172, C2-B-184: `table-continuation-order-6691`.
- Pinned cases held in `scripts/corpus-held.ts`: CC-1456, CC-9491.
- Pinned import cases corrected in `test/shared-import-fixtures.test.ts`: test-html-8495b8fdcf, test-html-a08e375c45, test-html-daf1ab6a11.

## Comparison with main

- 1,322 `.crv` and `.md` files of the spec clone, each read as one Carve document: no difference in HTML, formatted source with reports, lint or tree.
- 10,000 generated tables without a `^` below a wider cell: no difference.
- 5,000 generated tables with such marks (1,847 with a cell that has both counts): parse, write, parse gives the same tree; render and HTML import give the same spans. 0 failures.
- 50,117 Carve strings in the JSON files and the `crv` samples of the spec clone, and 7,104 HTML inputs: the 31 differences below. Includes ran here without a resolver.

### Documents of the spec corpus whose output changes

HTML and formatted source or its reports, all from C2-B-172:
- CC-1456, CC-9491, CC-9669, CC-9670, CC-9671, CC-9672, CC-9673, CC-9677, CC-9678, CC-9679, CC-9680
- the example with the id efc41c3fcd94: `^` with `<` below "spans 4 cells" now joins
- plus-449614ab5736, plus-a5948bf0283d: the second `| ^ | < |` joins the first
- test-html-8495b8fdcf, its Carve text
- `docs/cheatsheet.md` sample 31, `docs/table-preservation.md` sample 1

HTML and formatted source or its reports, from C2-B-203:
- CC-9687 (`{{ a.crv#Über@shift:1 }}` is an include)

Lint only without a resolver, from C2-B-203 and C2-N-089: CC-9684, CC-9685, CC-9686, CC-9690, CC-9691, CC-9692. With their files, CC-9684 to CC-9686 also change their HTML.

HTML import:
- C2-M-030: `docs/html-import-contract.md` samples 41 and 43
- C2-W-145, the lost row span is now written: test-html-52d306cac6, test-html-8495b8fdcf, test-html-a08e375c45, `tests/upgrade-replay/examples/edge-cases/0579-a-span-never-covers-another-cell.md` sample 2, `tests/upgrade-replay/examples/edge-cases/0589-an-explicitly-delimited-row-of-blank-cells-is-a-table.md` sample 72

"Sample n" counts the `crv`, `carve` and `html` fences of the file.

## Cost

Exact call counts on an ordinary table of 2,000 rows are equal to main: render 1,306,043, parse 1,324,921, format 5,499,020, lint 3,043,219.

Rows of `^ <` below one cell, median ms at 500, 1,000, 2,000 and 4,000 rows: parse 1.6, 2.6, 6.6, 13.7; render 3.0, 4.0, 6.2, 11.1; format 12.7, 14.1, 29.2, 57.5; lint 11.1, 14.2, 28.7, 67.4. Linear.

128 KB inputs, median of 7 in ms, main then branch (the machine is noisy, about 20 %):

| input | render | format | lint |
|---|---|---|---|
| ordinary document | 60, 56 | 233, 213 | 293, 231 |
| repeated joined tables | 55, 41 | 176, 143 | 252, 196 |
| one joined table | 48, 30 | 232, 147 | 263, 157 |
| repeated includes | 10, 14 | 64, 49 | 79, 34 |
| repeated `{{ #über }}` | 14, 14 | 77, 72 | 153, 151 |

| HTML import | main | branch |
|---|---|---|
| ordinary document | 71 | 59 |
| repeated table of carve-js#7080 | 1532 | 100 |
| repeated `<pre>` with text beside code | 25 | 32 |
| one `<pre>`, a `<code>` per line | 11 | 16 |
| one `<pre>`, text and `<code>` per line | 12 | 17 |

The `<pre>` inputs take longer because every `<code>` is now kept or its neighbor text reported; main dropped them.

## Points that did not match

- CC-9678 states column 11 for the second mark. Its cell starts at column 10 by C2-A-149, the rule that the first mark of the same case follows. The test holds this case with that reason. The spec case needs a correction.
- CC-9710 (`<pre><code>one</code> + <code>two</code></pre>`) does not state the value. The branch keeps both spaces around the lost `+`: `one  two`.
- The ticket carve-js#7080 expects nothing exact; the output is the one that C2-W-145 gives.
- No document, CLI help or editor data of this repository stated the old table or section rule, so none changed for points 1 and 3.

## Open

- CC-9678 in the spec (above), and a sentence about the value in CC-9710.
- The held and corrected cases leave their lists when the pin moves.

DONE
