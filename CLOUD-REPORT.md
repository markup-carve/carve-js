# Report: open comments of the writer collection

Base: `origin/cloud/b11-js-gen` (`7908400`). Branch: `cloud/b14-js-gen2`. Numbers are the comments of the issue.
Short paths leave out the `children` steps. S is `structure-unspellable`, F is `field-unspellable`.

Of the open list, 15 causes are fixed: wrong source in 8, 18, 21, 23, 44.2, 47.2, 55, 76.2, 81, 82 and 88, and wrong
reports in 11, 43 (first half), 62 and 63 (first two rows). Many report-only cases are still open (see the end).

## What changed

One changelog line per fix, with its clause and its output before and after.

| Comment | Changelog line | Clause | Before | After |
| --- | --- | --- | --- | --- |
| 81 | `fmt`: a text that spells an inline extension beside a lost one of its name is escaped | C2-W-117 | `u:k[c]:k[a] b` | `u:k[c]\:k[a] b` |
| 82 | `fmt`: a text whose backticks form a code span over the marks between texts is escaped beside a loss | C2-W-117 | missing backslashes | ``\/a/\`a``!`\{.x}`` and ``:: \`c\`é 1. *%% note\{% xy %} \`c`*`` |
| 88 | `fmt`: a section that writes nothing counts as no block, so the frontmatter behind it gets its short fence | C2-B-161, C2-W-018, C2-W-057 | `---yaml` | `---` |
| 47.2 | `fmt`: a `footer-rows` count in the attributes no longer turns the last body row into a foot | C2-W-136 | `{footer-rows=1}` | `{footer-rows=0}` |
| 55 | `fmt`: the space of a lost soft break in front of a hard break that ends a cell is kept | C2-W-067 | `\| \  \|` | `\|  \  \|` |
| 21 | `fmt`: text in lost small caps takes only the backslashes that it takes without them | C2-A-175, C2-W-088 | `\*x* \*` | `\*x* *` |
| 8 | `fmt`: a line comment no longer takes in the backslash of a lost hard break | C2-W-117 | `%% c\` | `%% c` |
| 8 | `fmt`: an image alt in a title, a reference or a caption of an aligned table gets no needless backslashes | C2-W-097, C2-W-088 | needless backslashes | none |
| 76.2 | `fmt`: a text whose backtick pairs with one in the source of an extension is escaped, so the extension stays | C2-W-117 | ``\`c`:wiki[`c`]``, extension lost | ``\`c\`:wiki[`c`]``, extension kept |
| 44.2 | `fmt`: the attribute block of an extension whose class holds a line end stays markup | C2-W-117 | `\{class="a b"}` | `{class="a b"}` |
| 23 | `fmt`: the text behind a split reference whose key no full label spells stays in the cell | C2-W-067, C2-W-117 | `[a][a %% z]\`, `[z][a %% z]q` | `[a][]\`, `[z][]q` |
| 18 | `import`: an escaped bracket at the end of a Djot label is part of the label | C2-I-077 | `[a][]` | `\[a][\[^n] []` |
| 62 | `fmt`: the name of a tag is no column mark, so a `<` that stands has no report | C2-W-117 | S tag, F `../2/span` | S tag |
| 11 | `fmt`: the language of a first term is reported at the term alone | C2-W-117 | F `/0`, F `/0/0/lang` | F `/0/0/lang` |
| 63, row 2 | `fmt`: a comment in a table without rows writes no empty line | C2-L-036 | empty line in the fence | none |
| 43, first half | `fmt`: a node that stands behind the split line of a line block is not reported | C2-W-117, C2-W-124 | S math, S emphasis | S math |
| 63, row 1 | `fmt`: the bodies of a table without rows are compared with their own ones behind a lost comment | C2-W-117, C2-L-036 | also F `/0/1/rowHeadColumns` | not there |

Notes for the review:

- **One existing expectation changed**, in `test/writer-copied-sources-8952.test.ts` ("a code span in front of the
  copy"). It pinned the exact output that comment 76 calls wrong, for the same tree. The comment asks for "an escape for
  the second backtick, which keeps the extension" (C2-W-117).
- The commit `c395067` holds three causes (47.2, 88, 55) together, each with its own test.
- The last source commit, `f5a31c2`, repairs a mistake of the first one. The repair for 82 ran too early, which left false
  reports and once hid a true one. It now runs after the step that writes blocks with stray backticks again. A test pins it.
- The fix for 43 also takes back other false reports of a mark that stands in the next line of a line block.
- No part of `src/index.ts` or of the exports changed. The source diff is 193 added and 65 removed lines in 16 files.

## Points that did not match

- **82**: the comment has a backslash at more backticks. One at the first of a pair is enough, so C2-W-088 decides.
- **47.2**: the comment names `/0/attrs`. The report stands at `/0/attrs/keyValues/0`, as `test/table-keys.test.ts` pins it.
- **23**: the source and the text behind the link are right. The comment also wants a report of the key and the target of
  the link. There is the one report at the link, as for a key with an escaped pipe, which the code already left that way.
- **35**: the base no longer leaves the first two rows unchanged. It writes `*b* *[{*_N_*}]: abbr` and `*N{*]*}`, not the
  `*b* *[*_N_*]: abbr` and `*N*]*` of the comment. I left both. The two `:kbd` rows are still unchanged with a warning.
- **63**, row 2: the empty line is gone. The report at the body stays, next to the one at the comment.
- **CR in 44.2**: the written line holds the CR and a space, since the line feed of the value becomes a space.

## Already right on the base

| Comment | Output on the base |
| --- | --- |
| 47.1 | `{table body-rows=0}` with an empty `csv` fence, report F `/0/columns` only |
| 44.1 | `> ::foo[q]{class="a b"}`, reports S `/0/0` and F `/0/1/attrs` |
| 44.2, U+0000 | the block stays markup, report F `/0/attrs` |
| 19, first part | `\*a*` is escaped, reports S `/0/0` and F `/0/1/0/value` |
| 17, first input | no report, the source is stable |

## Still open

Wrong source or text. None of these needs a ruling as far as I saw.

- **1**: the image is lost at 110 groups in all five inputs, and at 100 groups in two. It is right at 3 and 50. The cause is
  the bounded read of the inline scanner (`readContent` and `readInParts` in `src/inline-scan.ts`, `src/alt-images.ts`).
  I judged it too large for a small change, and did not measure the lines.
- **9**: the second `fmt` still writes `(\/u`. **17**, second input: the arrow is still lost.
- **12**: still `^[^[[\^](/u)`. The caret escape of a link is set up front, and in a block with a loss it is not taken back.
- **44.3**: the second source is still written as its fallback (`q{:de}`).
- **48**: still `| |` above `|  :a b: |`.
- **73**: still `[![i][ref]]\[ref]`. The comment itself shows that the near check breaks a later link repair.
- **35**: the `:kbd` rows, and `HTML_x_` with both `djot-*-underscore` rules on. Both are unchanged, with a warning.
- **Not in a comment**: `header-rows=1` in the attributes of a table without a head turns its body row into a head.

Reports only:

- Looked at, not fixed:
  - **4**: the second hard break is still reported.
  - **49**: both spans are still reported. The reports are made while the run still reads as a raw node, and the later escape
    does not renew them.
  - **60.1**, **65.1**, **68**, **72**: still as in the comments.
  - **77**: still no report for the empty text.
  - **19**, second part: the snippet is still reported beside its two texts.
- Not worked on for lack of time, so the status is that of the earlier report: **20**, **37**, **41**, **43** second half,
  **50**, **54.1**, **54.2**, **60.2**, **63** row 3, **64**, **65.2**, **74**, **80**, **84**, **87**, and the first half of
  **76** (the text in a block quote).
- **45** and **75** have no input tree. **57** gave no report in the earlier run.
- **40**, **59**, **67** and the second part of **38** were left out as asked.

## Tests

All on the final source, except where noted.

| Check | Result |
| --- | --- |
| `vitest run`, two shards | 24,199 passed, 40 skipped, 0 failed (1,010 files) |
| `npm run test:lint` | 970 passed |
| `npm run test:cli` | 236 passed, 2 skipped |
| `npm test` in `import/` | 3,773 and 9 passed |
| `npm run test:proptest` | 82 passed |
| `tsc -p tsconfig.json --noEmit`, `npm run lint` | no error |
| `scripts/check-type-ratchet.ts` | at the baseline (899, 793, 2230) |
| `scripts/check-runtime-cycles.mjs` | no new cycle |
| `npm run build` | passed |

New tests: 20 in `test/writer-supplied-trees-b14.test.ts`, 4 in `test/image-alt-slots-b14.test.ts`, 3 rows in
`import/test/djot-unresolved-escapes-6511.test.ts`. With the source of the base, 20 of the first 24 fail. The other
four are three guards (a reference with a record, and the keys `a\]z` and `a z`) and the case of stray backticks, which only an
earlier state of this branch broke. Of the three import rows, one fails with the source of the base.

Not run: `test:stress`, `test:perf`, `test:browser`, `test:streaming`, `test:migrate`, `test:package`, `test:archive`.

## Comparison with the base

- All 1,322 `.crv` and `.md` files of the specification repository: HTML, formatted source, the source and the reports of a
  tree write, and the parse reports. **No difference.**
- 6,000 generated trees: 25 differ. Ten differ in the source alone. In the others I compared each changed report with what
  the source reads as. The new ones name lost nodes. Those taken back name a node that stands.

## Time

Best of two or three runs in ms, base and this branch, inputs of 128 KB. "Capped" inputs are repeated 300 to 2,000 times
instead, since the base is already slow on many lossy tables and extensions.

| Input | Base | Now |
| --- | --- | --- |
| ordinary document, `format` | 48 | 44 |
| ordinary document, tree write | 29 | 29 |
| 81 | 1038 | 1208 |
| 82, many paragraphs | 2478 | 2585 |
| 82, one paragraph | 1129 | 1474 |
| 21 | 2270 | 2180 |
| 88 | 712 | 88 |
| 11 | 1135 | 1046 |
| 63 | 296 | 347 |
| 18, import | 1229 | 409 |
| 23, capped | 741 | 458 |
| 62, capped | 424 | 532 |
| 43, capped | 418 | 424 |
| 8 comment, capped | 379 | 385 |
| 8 title, capped | 24 | 26 |
| 47, capped | 356 | 339 |
| 55, capped | 159 | 125 |
| 76, capped | 189 | 196 |
| 44, capped | 389 | 359 |

The growth in 81, 82 and 62 is only in documents with a loss. A write without a loss does not take these steps.

## Repro

```console
$ npx vitest run test/writer-supplied-trees-b14.test.ts test/image-alt-slots-b14.test.ts test/writer-copied-sources-8952.test.ts
 ✓ test/image-alt-slots-b14.test.ts (4 tests)
 ✓ test/writer-supplied-trees-b14.test.ts (20 tests)
 ✓ test/writer-copied-sources-8952.test.ts (64 tests)
 Test Files  3 passed (3)
      Tests  88 passed (88)

$ printf '[a][[^n] \\[]\n' > /tmp/d.dj && npx tsx cli/main.ts import --from djot /tmp/d.dj 2>/dev/null
\[a][\[^n] []
```

DONE
