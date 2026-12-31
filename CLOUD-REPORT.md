# HTML of a long chain of deeply nested includes (8983, carve-js part)

## Changelog line

- HTML: a chain of included files that nests deeper than the call stack renders in full, up to the top-level document and 16 included files at the nesting limits; it stopped with an internal error (C2-A-171).

## Measured on the base: which walks are recursive

Containers: block quotes, 199 per file, and the other kinds in the table below. "Fails from" is the first chain length tried that overflowed.

| Walk | Recursive on the base | Fails from | Now |
|---|---|---|---|
| HTML block writers (`html-blocks.ts`) | yes, `yield*` chain | 4 files, running the source with tsx (the issue reports 5 with the CLI) | a new call stack every 128 levels |
| Resolve, with references (`resolve.ts`) | yes for a parsed tree without snippets | 5 files | the explicit stack it already had for snippets, used when the source holds an include |
| Note bodies | they go through the two walks above | - | covered |
| Tree reader (`ast-validate.ts`), for a supplied tree and a transformed view | yes | 17 files | the checks of every third file are deferred to a list |
| Extension declarations (`extensions/claims.ts`), with any registered extension | yes | 17 files | explicit stack |
| Document transforms, heading shift, `cloneTree`, loss report, profile | no overflow seen | - | unchanged |
| Markdown writer | yes | 4 files, below its own limit of 1000 levels | fewer frames per level, see below |
| Markdown heading anchors (`markdown-slugs.ts`) | yes | 17 files | explicit stack |
| Plain text and ANSI writers | yes | refused at 5 files; nested lists overflowed at 17 | fewer frames per level, see below |
| Copy of the tree for an export (`structuredClone`) | native recursion | 17 files | falls back to the copy without recursion |

A document whose blocks stay below 128 levels and that holds no include takes the same paths as before.

## Repro

The script of the issue, with the built `dist/cli.js`:

```
$ carve main.crv > out.html; echo "exit $?"
exit 0
$ grep -o "<blockquote>" out.html | wc -l
995
$ grep -c INNERMOST out.html
1
```

17 files give 3383 quotes and `INNERMOST`. A reference and a note in the innermost file resolve and number.

Tried with 4 and 17 files of quotes, bullet lists, ordered lists, task lists, divs and admonitions (the full 199 or 99 levels per file), and with shallow definition lists: `render`, `renderWithDiagnostics`, `roundtrip`, the `article` profile, `headingShift`, bytes, a supplied tree, a document transform, a registered extension, `renderView`, `parseWithLayout` and `renderDiff`. All hold the innermost text. Main thread with the default stack size, and the same in a worker thread.

## Exports

| Files | toMarkdown | toPlainText, toAnsi |
|---|---|---|
| 2 to 4 | written | written |
| 5 and more, quotes | refused: `CarveOptionError`, nested deeper than 1000 levels, or than the call stack holds | refused: nested deeper than 1000 levels |

- On the base `toMarkdown` ended with a `RangeError` from 4 files on. It now writes 4 files, and an overflow is refused as a `CarveOptionError`.
- The limit of 1000 levels stays. **No clause of the spec sets it.** C2-A-171 speaks of readers, and a test of the repository pins the limit for snippets.
- The Markdown writer does not count the levels of nested lists, so there the refusal comes from the stack and depends on its size: 17 files of bullet lists were refused in the main thread and written in a worker.

## Tests

New: `test/deep-includes-8983.test.ts`, 7 tests, each in a new process or a worker. On the base 6 of them fail, all with `RangeError`; the seventh checks a chain the base could render. It passes on both.

| Run | Result |
|---|---|
| `npx vitest run` | 23726 passed, 39 skipped, 5 failed, and 2 files not loaded, all 6 files for want of the `spec` submodule |
| those 6 files with the submodule at its pinned commit, the new test and `deep-snippets` | 5456 passed, 1 skipped |
| `npm run test:lint` (its vitest config) | 967 passed |
| `npm run test:cli` (its vitest config) | 223 passed, 2 skipped |
| `tsc -p tsconfig.json` | clean |
| eslint on the changed files | clean |
| `scripts/check-type-ratchet.ts` | unknown 899, assertions 793, nonNull 2231: no count rose |
| `check-runtime-cycles`, `check-public-types` | clean |

Not run: the stress, performance, browser, package and property tests.

## Time, 128 KB input

Six processes per side, taken in turn, 20 timed runs each after 12 warm-up runs. Median of the medians in ms, with the range over the processes.

| Input | Before | After | Change |
|---|---|---|---|
| mixed document, `render` | 29.53 (27.57-33.19) | 30.38 (26.21-31.03) | +2.9% |
| prose with a note | 11.19 (10.48-12.44) | 11.11 (10.58-13.01) | -0.7% |
| nested quotes and lists | 30.49 (27.86-31.92) | 31.02 (26.17-38.17) | +1.7% |
| 64 KB that includes 64 KB | 31.28 (28.58-34.68) | 32.51 (27.83-40.48) | +3.9% |
| `render` of a tree | 42.71 (37.96-48.98) | 41.51 (38.97-47.45) | -2.8% |
| `toMarkdown` | 106.81 (102.80-109.40) | 106.85 (103.18-116.09) | 0.0% |
| `toPlainText` | 86.12 (84.76-90.14) | 88.09 (85.85-106.03) | +2.3% |
| `validateTree` | 15.69 (13.98-17.46) | 16.03 (15.73-31.23) | +2.2% |

Every change is smaller than the spread between processes of one side. The machine was noisy, so a slowdown of a few percent could not be seen. After these runs only one type and one helper function were named and one constant line reordered in the changed files.

## What did not match the task

- The HTML failed from 4 files on in a process that runs the source, not from 5.
- The refusal of the exports rests on no clause of the spec.
- The early version was pushed before its test, then replaced by the single commit with the test (a forced push of this branch only).

## Open

- `carve lint` on the reproduction still stops with an internal error (exit 70). Its own walks in `lint/includes.ts` and `lint` are recursive (`walkReferences`, `noteFiles`). It writes no HTML, so it is not changed here.
- Whether the exports should write the whole chain, which the spec does not decide.
- `renderDiff` of two chains of 17 files of quotes that differ in the outermost paragraph took about 10 s. The result was complete. The cause was not looked into.

DONE
