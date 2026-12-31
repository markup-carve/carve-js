# Report: b9-js-br

Base: `fix/included-files-writer-lint` at `90d0f8a7`. Branch: `cloud/b9-js-br`. One commit per part, then this file.

## What changed

### Part 1: `<br>` in the code of an HTML import

- `codeValue` in `import/src/html-elements.ts` writes one line feed for each `<br>` in `<pre>`, with or without `<code>` and at any depth, and one space in a code span (C2-M-030, C2-M-022, C2-M-045, C2-M-046). Nothing is reported.
- The walk keeps a stack of its own instead of calling itself.
- With `rawHtml` on, the text of a raw element inside code is kept, as before. A `<br>` in it follows the same rule ("at any depth").
- `import/test/fixtures/html-code-line-break-9018.json` holds copies of the eleven fixtures with the cause `html-code-line-break` and the control `ticket-carve-9018-last`. All twelve match.

### Part 2: `carve ast` and `carve flatten` on a deep chain of includes

Where each one called itself once per level:

| Command | Place | Now |
|---|---|---|
| `ast`, `ast --no-positions`, `ast --view render` | `canonicalJson` in `src/ast-json.ts` | recursion to depth 256, a stack of its own below it |
| `ast --envelope` | the built-in `JSON.stringify` | the same writer takes over when the built-in one has no stack left |
| `flatten` | `spliced` and `withSplicedSlots` in `src/flatten.ts` | `writeNested`, the existing helper for this |
| reader of AST JSON (`--from-ast`) | the function that `JSON.parse` calls per value in `decodeTree` | a plain `JSON.parse`, then a loop when the text holds an escaped U+0000 |

- The first version of the JSON writer used its own stack from the root. It was slower on 128 KB (about 190 ms against 125 ms), so recursion stays for the first 256 levels.
- The last row is not named in the task. Without it the reader refuses the JSON that `ast` now writes, with the message "not JSON".
- A tree that holds itself was refused by the stack overflow. `encodeTree` now refuses it with a `CarveTreeError`.

**`flatten` still writes no file for the chains of 5 and of 17 files, and cannot.** Each included file counts its nesting from 0, and a parser reads at most 200 nested blocks in one file. The 995 quotes of 5 files have no spelling in one file. Both chains now end with status 1 and `flatten-changed`, the category C2-T-048 gives a flattened source that would render differently. Before, they ended with `ast-json-invalid` (5 files) and status 70 (17 files). A chain whose sum fits in one file is flattened as before.

**No depth error was needed for the JSON.** `JSON.parse` of Node has no depth limit of its own and reads the output of 17 files, and the validator allows no longer chain. Parsers of other languages may have a lower default limit; the chain of 4 files that already worked is deep as well.

## Changelog lines

- HTML import: a `<br>` in `<pre>` is a line feed and a `<br>` in a code span is a space (C2-M-030, C2-M-022); the lines were joined without a report.
- `carve ast` writes, and `--from-ast` reads, the tree of a chain of included files that is deeper than the call stack; it ended with an internal error.
- `carve flatten` refuses a chain of included files that is nested deeper than one file can be with `flatten-changed`; it ended with an internal error or with `ast-json-invalid`.

## Existing tests whose expectation changed

Only `test/shared-import-fixtures.test.ts`, for two rows of the pinned specification that expect the joined text of a code span. C2-M-022 decides both. They go through the table `correctedExpectations` of that test, which fails once the pin holds the new text, so the entries have to go then:

- `test-html-8484e8b355`: `cd` is now `c d`.
- `test-html-a3482dcc8f`: `<code><br></code>` in a line block is now a code span with one space on its own line.

No other existing test failed. `import/test/html-br-attributes-7250.test.ts` has the first input, but checks the losses only.

## Tests

New: `import/test/html-code-line-break-9018.test.ts` (21), `test/deep-json-and-flatten.test.ts` (12), `cli/test/deep-include-chain.test.ts` (6). With the old import code, 20 of the 21 import tests fail; the other one is the empty `<pre>`. For part 2 the failure was reproduced with the commands before the fix, not by running the new tests on the old code.

| Command | Result |
|---|---|
| `npx vitest run` | 24162 passed, 40 skipped, 0 failed |
| `npx vitest run` in `import/`, without the two Djot boundary files | 3785 passed |
| the two Djot boundary files with `CARVE_DJOT_MOCK=1`, as `import/package.json` runs them | 9 passed |
| CLI tests with the built `dist/cli.js` as the entry | 242 passed, 2 skipped |
| `cli/test/deep-include-chain.test.ts` from source | 6 passed |
| lint tests (`lint/vitest.config.mjs`) | 970 passed |
| `npx tsc --noEmit`, `npm run typecheck` (with the whole lint) | ok |
| `npx tsx scripts/check-type-ratchet.ts` | ok, at the baseline |
| `node scripts/check-runtime-cycles.mjs` | ok |
| `npm run build` | ok |

The CLI suite from source did not finish within 5 minutes here, so it ran with the built entry.

Old and new code were compared on 1322 `.crv` and `.md` files of the specification, each with two includes added: the bare JSON, the envelope and the JSON read back and written again. For the 1281 files under 20,000 characters `flatten` was compared too. No difference.

### Time

Medians in ms, old and new code in turn, three runs.

| Import | Old | New |
|---|---|---|
| 128 KB `<pre>`, `<br>` on every line | 10.4 to 11.4 | 11.8 to 12.1 |
| 128 KB `<pre>`, line feeds | 10.1 to 10.5 | 8.9 to 10.4 |
| 130 KB of ordinary HTML | 48.6 to 50.7 | 47.9 to 49.3 |

One run on a document of 126,560 bytes (JSON of 6.7 MB, same hash):

| Step | Old | New |
|---|---|---|
| `encodeTree` | 121 | 118 |
| `encodeEnvelope` | 20 | 22 |
| `decodeTree` | 172 | 61 |
| `flatten` | 252 | 265 |

The spread between runs of the same code was larger than these differences, except for `decodeTree`.

## Repro

```console
$ printf '<pre>a<br>b</pre>\n' | node dist/cli.js import --from html -
```

````text
```
a
b
```
````

The chain: `l0.crv` to `l16.crv`, each with 199 `> ` before `leadN` and before `{{ lN+1.crv }}`.

```console
$ node dist/cli.js ast l0.crv | wc -c
529229
$ node dist/cli.js flatten l0.crv; echo $?
carve[flatten-changed]: l0.crv: one file would render differently; the included files together are nested deeper than one file can be
1
```

Before: status 70 for both, with `RangeError: Maximum call stack size exceeded`.

## Points of the task that did not match

- `flatten` refused the chain of 4 files too, not only that of 5.
- `ticket-carve-9018-last` is listed under the cause but passed before, so the cause has twelve cases and eleven failures.
- "Existing tests that pin the joined text" are two pinned fixtures of the specification, not tests of this repository.

## Still open

- The next pin of the specification has to drop the two entries of `correctedExpectations`.
- As the task says, not changed: a `<br>` in a math node, two `<code>` in one `<pre>`, and a loss hint for a `<br>` in a code span.
- `migrate-ast` writes an envelope with the built-in `JSON.stringify`. It was not tested with a deep tree.

DONE
