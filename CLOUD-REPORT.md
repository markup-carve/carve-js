# Cloud report: shared generated cases, part 2 (comments 81 to 157), carve-js

Base: `origin/main` at `2feb4fb`. Branch: `cloud/b13-js-shared2`. 14 commits, one per cause, each with its test.
Paths in this report leave out `/children` where they start with a number only.

## What changed

| Comments | Commit | Change |
|---|---|---|
| 104, 107 (CC-9407, CC-9408) | Write a no-break space at the end of a cell or before a line feed as the character | `write-trim.ts` |
| 103, 107 (CC-9401, CC-9404 to CC-9406), 108 | Keep the escapes of a span beside a lost break, blank or empty text | `write-own-escapes.ts`, `write-without-losses.ts` |
| 89 | Write an id or class with a line feed as a space and leave out an invalid language | `write-attributes.ts` |
| 82 | End a changed table caption at its own end tag, not at one of raw HTML in it | `render-diff.ts` |
| 99 | Write a reference to a heading in a left-out note as unresolved | `profile.ts` |
| 102 | Export a denied autolink under the comment profile as its text | `export/*` |
| 84 | Flatten a claimed list table in a Markdown cell as an unclaimed one | `export/list-table.ts` |
| 155, item 2 | Separate the lines of a line block in a Markdown cell with a break | `export/markdown.ts` |
| 117, 128, 139 | Report a lost break with attributes once, and every field of a break that stays | `write-unhosted-fields.ts`, `write-lost-breaks.ts` |
| 126 | Report a raw block in a caption once | `write-flatten.ts` |
| 124 | Report an include with an empty path at the include | `write-blocks.ts` |
| 127, second tree | Report raw text with a format that no marker holds at the node | `write-inline.ts` |
| 133 | Drop the report of an extension that its source gives back beside another loss | `write-source-readback.ts`, `write.ts` |
| 122 | Compare the blocks behind a paragraph that reads back as nothing with their own | `write-repair-stageb.ts` |

`scripts/corpus-held.ts` no longer holds CC-9340, CC-9341, CC-9344, CC-9345, CC-9401 and CC-9404 to CC-9408: they pass now.

### Changelog lines

- The writer keeps a no-break space at the end of a table cell or before a line feed instead of writing an escaped space.
- The writer keeps a span beside a lost break, blank or empty text instead of losing it with too few escapes.
- An id or a class with a line feed is written with a space, and an invalid language is left out. Neither loses its node any more.
- The change view no longer writes the end of a table caption twice when the caption holds a raw `</caption>`.
- Under the `comment` profile, a reference to a heading in a left-out footnote is written as an unresolved reference, not as a dead link.
- Under the `comment` profile, the Markdown and ANSI exports write an autolink with a denied scheme as plain text.
- The Markdown export writes a list table inside a table cell as one line of text, with and without `carve.listTable`.
- The Markdown export separates the lines of a line block in a table cell with `<br>`.
- The writer reports a lost break with attributes once, at the break, and reports every attribute, language and direction that a kept break loses.
- The writer reports a raw block in a caption once.
- The writer reports an include with an empty path at the include.
- The writer reports raw inline content whose format no marker can hold, also when it has attributes.
- The writer no longer reports an inline extension as lost when its source reads back beside another loss.
- The writer no longer reports links and other nodes behind an empty paragraph as lost when they read back.

## Tests

| Check | Result |
|---|---|
| `test/writer-shared-losses-8736.test.ts` (new) | 30 passed |
| `test/shared-output-8736.test.ts` (new) | 8 passed |
| Whole root vitest suite, 4 shards, with the pinned spec | 24,227 passed, 40 skipped, 0 failed |
| `npm run test:lint` | 973 passed |
| CLI suite, in slices | 242 passed, 2 skipped. `cli/test/cli.test.ts` needs 343 seconds here, so it ran alone |
| `tsc` for the root, `proptest` and `upgrade/engine-0.1` | clean |
| `npm run lint` (eslint) | clean |
| `scripts/check-type-ratchet.ts` | passes |
| `scripts/check-runtime-cycles.mjs` | no new cycle |
| `npm run build` | passes |

The `spec` submodule is empty in this container. For the tests it was filled from a public clone at the pinned commit `b95d5dd1`, and emptied again.
Not run: the separate suite of `import/`, and the browser, perf, stress, proptest, migrate, package and archive scripts. Nothing in `import/` changed.

### Changed expectations

| Test | New expectation | Reason |
|---|---|---|
| `writer-table-comments-6952` (cell with a no-break space), `writer-table-reports-6948` | the character instead of `\ ` at a cell end | C2-W-022, CC-9345, comment 104 |
| `profile-refused-link-text` | `[a b][h]` instead of a link | C2-H-177; comment 99 names this assertion |
| `export-markdown-extension-headings-8736` | the inner table is `X` | it pinned the escaped inner table that comment 84 calls wrong |
| `writer-escapes-beside-losses-8916`, soft break with attributes | one report at the break | C2-W-124, comment 117 |
| `writer-escapes-beside-losses-8916`, empty text with attributes | the reports that the base gives when the break has no attributes | C2-W-124 |
| `writer-table-comments-6952`, break in the caption | `dir` is reported beside `attrs` | C2-W-117, comment 139 |

### Output of the spec repository

HTML, `format` with its reports, the writer on the parsed tree, Markdown, and HTML under `comment`, for 2,644 `.crv` and `.md` files (the spec at the pinned commit and at its latest `main`): **no difference** before and after. 16 of the 13,220 calls throw, with the same error before and after.

Of the 732 clause cases that write a tree, in the latest spec, 11 change: the 10 that were held and pass now, and CC-9402 (see below).

### Time

Median of 7 runs in milliseconds.

| Input, 128 KB | Before | After |
|---|---|---|
| ordinary, `format` | 115.8 | 112.8 |
| ordinary, writer | 85.2 | 76.1 |
| ordinary, Markdown | 107.9 | 103.5 |
| ordinary, ANSI | 87.8 | 89.2 |
| ordinary, HTML under `comment` (90 KB, below its length limit) | 28.4 | 28.6 |
| ordinary, `renderDiff` | 189.4 | 166.2 |
| span and soft break, writer | 2518.3 | 2160.8 |
| no-break space and line feed, writer | 2642.2 | 2416.6 |
| id with a line feed, writer | 1197.8 | 485.8 |
| break with a class, writer | 4992.2 | 3932.1 |
| quote with an empty paragraph, writer | 1665.6 | 1577.1 |
| refused autolink, Markdown | 58.2 | 59.4 |
| nested list table, Markdown | 93.5 | 93.7 |
| line block in a cell, Markdown | 81.6 | 79.7 |
| raw caption, `renderDiff` (16 KB against 40 KB) | 194.1 | 199.0 |

The repeated inputs of comments 124, 126, 127, 133 and 99 were not timed.

## Repro

Save the script below as `repro.mjs`, run `npm run build`, then `node repro.mjs`. It takes another `dist` folder as its argument.

<details><summary>repro.mjs</summary>

```js
const dist = process.argv[2] ?? `${process.cwd()}/dist`
const carve = await import(`${dist}/index.js`), exports = await import(`${dist}/export.js`)
const text = (value) => ({ type: 'text', value }), soft = { type: 'soft_break' }
const paragraph = (...children) => ({ type: 'paragraph', children })
const link = (href) => ({ type: 'link', href, children: [text('x')] })
const span = { type: 'span', attrs: { classes: ['c'] }, children: [text('^{t="^["}^[a]')] }
const row = (...cells) => ({ type: 'table', columns: cells.map(() => ({ type: 'table_column' })), children: [{ type: 'table_body', children: [
  { type: 'table_row', children: cells.map((children) => ({ type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children }] })) }] }] })
const wiki = { type: 'inline_extension', name: 'a.b', version: '1', children: [], fallback: [text('q')], source: { form: 'inline', name: 'wiki', body: 'm' } }
const show = (name, out) => console.log(`${name}\n  ${JSON.stringify(out)}`)
const write = (name, ...children) => {
  const extensions = JSON.stringify(children).includes('inline_extension') ? [{ name: 'a.b', version: '1', required: false, slots: [] }] : undefined
  const { source, diagnostics } = carve.writeWithDiagnostics({ type: 'document', astVersion: '3.0', ...(extensions && { extensions }), children })
  show(name, [source, ...diagnostics.map(({ code, path }) => `${code} ${path}`)])
}
show('82', carve.renderDiff(carve.parse('| a |\n^ y'), carve.parse('| a |\n^ x `</caption>`{=html} w'), { rawHtml: true }))
show('84', exports.toMarkdown(carve.parse('::: list-table\n- - ::: list-table\n    - - a\n      - b\n    :::\n:::', { extensions: (await import(`${dist}/extensions.js`)).listTable().extensions })).output)
write('89 id', { type: 'div', attrs: { id: 'i\nj' }, children: [paragraph(text('x'))] })
write('89 language', { type: 'div', lang: 'a b', attrs: { id: 'i' }, children: [paragraph(text('x'))] })
show('99', carve.render('q[^f] [a][h]\n\n[^f]: = h', { profile: 'comment' }))
show('102', exports.toMarkdown(carve.parse('<javascript:1>'), { profile: 'comment' }).output)
write('103', { type: 'heading', level: 1, children: [text('\t'), text('x'), span] })
write('104', row([text('x'), { type: 'non_breaking_space' }]))
write('108', paragraph(text('x'), span, text('')))
write('117', paragraph(text('w'), { ...soft, attrs: { classes: ['x'] } }))
write('122', { type: 'block_quote', children: [paragraph(), paragraph(link('u'), text(' '), link('v')), paragraph(text('word'))] })
write('124', { type: 'include', path: '' })
write('126', { type: 'block_quote', children: [paragraph(text('k'))], caption: { type: 'caption', children: [{ type: 'raw_block', format: '=1', value: 'a' }] } })
write('127 second tree', paragraph({ type: 'raw_inline', format: '=1', value: '<b>', attrs: { classes: ['c'] } }))
write('128', { type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight', children: [{ type: 'list_item', children: [paragraph({ ...soft, attrs: { id: 'q' } }, text('x'))] }] })
write('133', row([wiki], [text('a\n\nb')]))
write('139', paragraph(text('q'), { type: 'hard_break', attrs: { classes: ['x'] }, lang: 'en' }, text('w')))
show('155.2', exports.toMarkdown(carve.parse('::: list-table\n- - ::: |\n    a\n    b\n    :::\n:::')).output)
```

</details>

Output on the base:

```text
82
  "<table>\n  <caption><del class=\"carve-diff\">y</del><ins class=\"carve-diff\">x </ins><ins class=\"carve-diff\"></caption></ins><ins class=\"carve-diff\"> w</ins></caption> w</caption>\n  <tbody>\n    <tr><td>a</td></tr>\n  </tbody>\n</table>"
84
  "|  |\n| --- |\n| \\|  \\|  \\| \\| --- \\| --- \\| \\| a \\| b \\| |\n"
89 id
  ["{id=\"i\nj\"}\n:::\nx\n:::\n","structure-unspellable /children/0"]
89 language
  ["\\{\\#i :a b}\n:::\nx\n:::\n","field-unspellable /children/0/lang","field-unspellable /children/0/attrs"]
99
  "<p>q[^f] <a href=\"#h\" rel=\"nofollow ugc\">a</a></p>"
102
  "[javascript:1]()\n"
103
  ["= \tx[\\^{t=\"^[\"}^[a\\]]{.c}\n","field-unspellable /children/0/children/0/value"]
104
  ["| x\\  |\n","structure-unspellable /children/0/children/0/children/0/children/0/children/0/children/1"]
108
  ["x[\\^{t=\"^[\"}^\\[a]]{.c}\n","field-unspellable /children/0/children/1/children/0/value"]
117
  ["w\n","field-unspellable /children/0/children/1/attrs"]
122
  ["> [x](u) [x](v)\n>\n> word\n","structure-unspellable /children/0/children/0","structure-unspellable /children/0/children/1/children/0","structure-unspellable /children/0/children/1/children/2"]
124
  ["{{ \"\" }}\n","field-unspellable /children/0","field-unspellable /children/0/path"]
126
  ["> k\n^ `a`{==1}\n","structure-unspellable /children/0/caption/children/0","structure-unspellable /children/0/caption/children/0"]
127 second tree
  ["`<b>`{==1}\n","field-unspellable /children/0/children/0/attrs"]
128
  ["- x\n","structure-unspellable /children/0/children/0/children/0/children/0"]
133
  ["| :wiki[m] | a  b |\n","structure-unspellable /children/0/children/0/children/0/children/0/children/0/children/0","field-unspellable /children/0/children/0/children/0/children/1/children/0/children/0/value"]
139
  ["q\\\nw\n","field-unspellable /children/0/children/1/attrs"]
155.2
  "|  |\n| --- |\n| a\\ b |\n"
```

Output on this branch:

```text
82
  "<table>\n  <caption><del class=\"carve-diff\">y</del><ins class=\"carve-diff\">x </ins><ins class=\"carve-diff\"></caption></ins><ins class=\"carve-diff\"> w</ins></caption>\n  <tbody>\n    <tr><td>a</td></tr>\n  </tbody>\n</table>"
84
  "|  |\n| --- |\n| a b |\n"
89 id
  ["{id=\"i j\"}\n:::\nx\n:::\n","field-unspellable /children/0/attrs"]
89 language
  ["{#i}\n:::\nx\n:::\n","field-unspellable /children/0/lang"]
99
  "<p>q[^f] [a][h]</p>"
102
  "javascript:1\n"
103
  ["= \tx[\\^\\{t\\=\\\"\\^\\[\\\"\\}\\^\\[a\\]]{.c}\n","field-unspellable /children/0/children/0/value"]
104
  ["| x  |\n","structure-unspellable /children/0/children/0/children/0/children/0/children/0/children/1"]
108
  ["x[\\^\\{t\\=\\\"\\^\\[\\\"\\}\\^\\[a\\]]{.c}\n","structure-unspellable /children/0/children/2"]
117
  ["w\n","structure-unspellable /children/0/children/1"]
122
  ["> [x](u) [x](v)\n>\n> word\n","structure-unspellable /children/0/children/0"]
124
  ["{{ \"\" }}\n","structure-unspellable /children/0"]
126
  ["> k\n^ `a`{==1}\n","structure-unspellable /children/0/caption/children/0"]
127 second tree
  ["`<b>`{==1}\n","structure-unspellable /children/0/children/0"]
128
  ["- x\n","structure-unspellable /children/0/children/0/children/0/children/0"]
133
  ["| :wiki[m] | a  b |\n","field-unspellable /children/0/children/0/children/0/children/1/children/0/children/0/value"]
139
  ["q\\\nw\n","field-unspellable /children/0/children/1/attrs","field-unspellable /children/0/children/1/lang"]
155.2
  "|  |\n| --- |\n| a<br>b |\n"
```

## Points that did not match the task

- **Comments 90, 91 and 136 contradict pinned spec cases.** CC-9480 and CC-9481 list all reports of a strong around two breaks, without the strong. CC-9342 expects `::` with the content on the next line for a term that opens with a break. Both fixes were written, gave the output of the comments, broke those cases and were taken out. The spec has to change first.
- **CC-9402 contradicts CC-9502.** One keeps the blank line of a leading soft break, the other leaves it out. CC-9402 stays held with this reason.
- **Comment 127, second tree:** the comment asks for a report at the raw inline *too*. C2-W-124 and comment 117 let the report of a lost node stand for its fields, so only the node is reported.
- **Comment 99:** only HTML changed. The Markdown export links to every heading that the profile takes out, also outside of notes: `[a][h]` with `= h` gives `[a](#h)`.
- **Comment 128:** the base already reported the break alone inside the item. Outside of an item it reported only the attributes; now both places report the break alone.

## Fixed before, seen on the base

| Comment | Output on the base |
|---|---|
| 83 | `| {/ \%% z/}a |` |
| 92 | the heading is left out, `structure-unspellable` at `/0` |
| 98, first case | only the extension is reported |
| 105 | `- %%` with `import-structure-repaired` |
| 107, CC-9409 | `= x` |
| 111 | `![a](u)`, a blank line, `\[!](u)`; no escape of the image |
| 112 | `{/{% %} %}/}` |
| 114 | not in this engine: `{*[\[a\](u)](u) %% q*}` |
| 116 | the paragraph of two spans reports the second span |
| 118, 121 | the cells and the raw block are reported as comment 123 says |
| 125, `aligns` | the table stays and `columns` is reported |
| 132 | no blank line, in both trees |
| 137 | the group alone is reported |
| 144 | the second break is reported |
| 146 | the break in the section is reported |

## Still open

Text or a field is lost, or a report is missing:

- **85, 86, 87, 88**: order of note definitions, the id in the caption, the double `snippet-unresolved`, and swapped heading ids with `carve.listTable`. The rows and the fallback are resolved apart; 86 and 88 need a change of the resolution.
- **109**: row 1 now reports only the text with the line feed, but the span is still written `[\^{t="^["}^\[a\]]{.c}`. The line block is unchanged.
- **113**: `{%%} %}` is still written beside a repaired backtick (CC-9390 stays held).
- **93** (CC-9308 stays held), **127** first tree, **142**, **145**, **147**: the wrapper, the sign, the `role` or the heading has no report.
- **131**: `k24` loses its row span without a report. **140**: the reports behind a join are at the wrong cells.
- **143**: `{#x}` is followed by a blank line, and the id is lost.
- **95**: a second block extension behind a lost one is reported although it stands in the source. Comment 133 is the inline form of it.
- **135**: the HTML import writes `@u@u\_[^1]`. **152**: a heading beside a marker with a CR has no report.
- **115**: a label with a pipe. C2-N-098 allows the output today.
- **155**, items 1, 3, 4 and 5: importer cases, all still as described.

Order and lint:

- **110**: `carrier-attribute-dropped` comes before `destination-denied` of the tab set.
- **148, 150**: no finding; the pattern is spec data. **149**: each spelling stays as written. **151**: the `path` is an empty string.
- **153**: not checked; the fix option was not found under the name that was tried.
- **138**: not attempted; it is the shared design of the note reader and larger than a small fix.

Needs the spec or a ruling, left alone: 81, 94, 96, 97, 98 (U+0000), 100, 101, 106, 119, 120, 125 (comment with attributes), 130, 141, 154, 156, 157.
Other repositories: 129, 134.

## Cases for the spec

No shared case was found for these. The trees and expected outputs are those of the repro, "Output on this branch".

| Case | Clause | Expected |
|---|---|---|
| 82 | C2-H-221 | ` w` once |
| 84, with and without the extension | none found | `a b` |
| 89, line feed in `id` and in `class`, language `x}` and `a b` | C2-W-117, C2-W-050 | the node stays, only the field is reported |
| 99 | C2-H-177 | `<p>q[^f] [a][h]</p>` |
| 102, Markdown and ANSI | C2-H-163 | `javascript:1` |
| 108, and an empty text between two such spans | C2-W-088, C2-W-117 | the escaped span, `structure-unspellable` at the empty text |
| 117, 128 | C2-W-124 | `structure-unspellable` at the break alone |
| 122, and with `[z](u)` behind the quote | C2-W-117, C2-W-124 | `/children/0/children/0` alone |
| 124 | C2-W-124 | `structure-unspellable` at `/children/0` |
| 126, formats `=1` and `a b` | C2-W-124 | one report |
| 127, second tree | C2-W-124 | `structure-unspellable` at the raw inline |
| 133 | C2-W-117 | only the text is reported |
| 139 | C2-W-117 | `attrs` and `lang` |
| 155, item 2 | none found | `\| a<br>b \|` |

DONE
