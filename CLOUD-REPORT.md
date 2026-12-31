# Writer fixes 8994, 8911 and 8961

Base: `main` at `b4a577c`. Specification: 0.2.4 (`b95d5dd1`, the pin of `spec/`). All three bugs still existed on the base.
I checked the verdicts against C2-W-016, C2-W-117, C2-W-088, C2-W-166, C2-I-016 and C2-I-047 and agree with all three.

## What changed

| Issue | Commit subject | Change |
| --- | --- | --- |
| 8994 | Writer: keep a code span whose edge space the reader drops | `src/write-code-line-feed.ts`: a line feed that becomes a space at the edge of the span, beside a backtick, is padding for the reader (C2-I-016). No candidate read back exactly, so the original value was written and the span was lost. The nearest value is now accepted, as the last resort, where only that space is missing. |
| 8911 | Writer: escape a reported kind beside a lost caption or field | `src/write-without-losses.ts`: the lost caption made every candidate fail, so the writer fell back to the reported openers alone. An empty caption is now taken out before the write and reported as before. A group with a lost field that needed escapes is written once more without that field. This also repairs a lost `spacing` of a list. |
| 8961 | Writer: keep a paragraph bare behind one whose line opened a block | `src/write-block-openers.ts`, `src/write-check.ts`, `src/write-check-stageb.ts`: the marker line gives the bare parse one more block, and the next paragraph was compared with that block. The comparison now goes on at the parsed paragraph that starts where the next one was written. It covers a first paragraph that keeps its authored source and one that takes the backslash. |

## Changed expectation

`test/writer-interrupted-inline-6642.test.ts`, "still escapes the following footnote block after an explicit break":
`\{.x}` became `{.x}`, and the test was renamed to match. It pinned the defect of 8961: a second paragraph of a footnote
behind a paragraph with a marker line. C2-W-166 decides it ("adds no backslash there" for text that reads back bare, with
text taken as the lines between two blank lines), with the leaf block as the unit of a kind in C2-W-088. The base already
writes `{.x}` bare there when the marker line is missing. No other existing expectation changed.

## Changelog lines

- HTML import and the writer keep a code span whose first line feed cannot be written and stands before a backtick; the text of the span was lost.
- The writer escapes every opener of a reported kind also in a block with an empty caption or a list with a lost `spacing`, so a second format changes nothing.
- The writer no longer adds a backslash to a paragraph of a footnote, list item or description behind a paragraph that holds a list marker line.

## Tests

New tests: 4 for 8994, 6 for 8911 and 10 for 8961. Run against the base, 5 of the 6 for 8911 fail. For 8961, 8 of the first 9
fail there; the tenth case was added later and not run on the base. The tests for 8994 were written first and failed before the
fix; their cases were then adjusted (see below).

| Command | Result |
| --- | --- |
| `npx vitest run` in two shards | 23768 passed, 40 skipped, 0 failed; 978 files passed, 1 skipped |
| `test:lint` configuration | 966 passed |
| `test:cli` configuration | 222 passed, 2 skipped |
| Import suite in `import/`, with its boundary part | 3735 and 9 passed |
| `npx tsx scripts/conformance.ts` | exit 0; clause cases write 709 of 725 (16 held), format 494 of 494, import 486 of 486 |
| `tsc` for the root, `proptest`, `upgrade/engine-0.1` and `import` | no errors |
| `eslint` on `src/**/*.ts` and `test/writer-*.ts` | no errors, no limit raised, no rule disabled |
| Runtime cycles, type ratchet, mock isolation | pass |

The type ratchet failed once on a cast of mine. I replaced the cast with a check on the property. After that last edit I ran
the root `tsc`, eslint on that file, the ratchet and 28 test files (5849 tests, the clause corpus and the shared import fixtures
included), but not the complete suites again.

Not run: `test:perf`, `test:stress`, `test:proptest`, `test:migrate`, `test:browser`, `test:package`, eslint on the folders
other than those named, and any comparison with carve-php or carve-rs.

## Repro

`npx tsx repro.mts <checkout>` calls `importDocument(html, { from: 'html' })` for 8994 and 8911 and `formatWithDiagnostics`
for 8961, and prints the source as JSON with the codes and paths.

```ts
const root = process.argv[2]
const { importDocument } = await import(root + '/import/src/index.ts')
const { formatWithDiagnostics } = await import(root + '/src/index.ts')
const show = (n: string, r: any) => console.log(n, JSON.stringify(r.source), r.diagnostics.map((d: any) => `${d.code} ${d.path ?? ''}`.trim()))
show('8994', importDocument('<p><code>\r```\r</code>\r</p>', { from: 'html' }))
show('8911', importDocument('<figure><blockquote><p>*<sub>s</sub> .*[<em>i</em></p></blockquote><figcaption></figcaption></figure>', { from: 'html' }))
show('8961', formatWithDiagnostics('[^a]: a\\---->\n- (*\n\n  -= {{ $v }} [a](javascript:a) +\n'))
show('8961 minimal', formatWithDiagnostics('[^a]: a\\---->\n- b\n\n  -= x\n'))
```

Base:

```
8994 "`\n```\n`\n" [
  'import-whitespace-normalized',
  'field-unspellable /children/0/children/0/value'
]
8911 "> \\*{,s,} .*[/i/\n" [ 'structure-unspellable /children/0/caption' ]
8961 "[^a]: a\\---->\n- (*\n\n  \\-= {{ $v }} [a](javascript:a) +\n" []
8961 minimal "[^a]: a\\---->\n- b\n\n  \\-= x\n" []
```

Branch:

```
8994 "` ```\n`\n" [
  'import-whitespace-normalized',
  'field-unspellable /children/0/children/0/value'
]
8911 "> \\*{,s,} .\\*[/i/\n" [ 'structure-unspellable /children/0/caption' ]
8961 "[^a]: a\\---->\n- (*\n\n  -= {{ $v }} [a](javascript:a) +\n" []
8961 minimal "[^a]: a\\---->\n- b\n\n  -= x\n" []
```

## Time on 128 KB inputs

The limit "must not get slower" is not fully met for 8961: two shapes cost about 5 and 10 percent more. Milliseconds. The first
three rows are the minimum of 2 to 5 runs. The last three are the mean of four medians of 13 interleaved runs each, with the
order of the two versions swapped between them. A control of the base against itself differed by up to 11 percent.

| Input | Base | Branch |
| --- | --- | --- |
| 8994, many short spans (import) | 2780 to 2983 | 2265 to 3153 |
| 8911, many figures with an empty caption (import) | 576 to 588 | 430 to 454 |
| 8911, one long quote with an empty caption (import) | 2682 to 2875 | 2351 to 2522 |
| 8961, one marker line, then many `-= x` paragraphs (format) | 216 | 227 |
| 8961, marker lines and `-= x` paragraphs in turn (format) | 313 | 345 |
| One marker line, then ordinary prose in the footnote (format) | 155 | 153 |

The extra time comes from comparing the paragraphs behind the first additional block, where the base stopped. It is linear: a
first version took 4371 ms on the second 8961 shape because it split the source once per paragraph, and that is fixed.

## Points of the task that did not match

- The HTML block of 8911 was not in the task text. I rebuilt it from the expected output. The test input gives the reported bytes
  on the base, the expected bytes on the branch, and the caption loss as its only report, but it may differ from the original.
- 8911 speaks of the caption only. The same defect stood beside a lost list `spacing`, so the fix covers that too.
- 8994: three of my first test cases expected more than the fix does. `\n````\nb` keeps the spelling of the base, which joins the
  next line instead and keeps the span, and so does a value with two fences, for which an exact spelling with other joins exists.
  The third is the first open point below.
- The branch was force-pushed once, with a lease and before this report, and again with it, to keep one commit per issue. It held
  only commits of this session.

## Still open

- A code value whose closing run would open a fence, such as ``a`b``c` `` with a line feed at its end, still reports
  `structure-unspellable` at the span and writes the closing run as text. The writer never reports the value there, so the
  repair of 8994 does not start. Same output as the base.
- A list item with the lines `a` and an escaped fence of three backticks, a blank line, `  -= x` still takes the needless `\-=`. The fence swallows the second paragraph in the bare
  parse, so no parsed paragraph stands at its place. By C2-W-166 it should stay bare. Same output as the base.
- Beside a lost leading soft break or an empty block, the openers that only the bulk step would escape stay bare. Four existing
  expectations pin that (CC-9160 among them), so I left it.
- carve-rs (8994, 8911) and carve-php (8961) need their own fixes.

DONE
