# Generated edge cases of carve 8736, carve-js part (1 of 2)

Base: `origin/main` e05c01c. Spec: `markup-carve/carve` main (clone of this session) and the pinned submodule b95d5dd1.
Comment numbers are those of the task text. "Seen" is the output of the base.

## What changed

Twelve commits, one cause each, each with its test.

| Comment | Commit | Clause | Changelog line |
|---|---|---|---|
| 3 | Import: keep whitespace that is not ASCII in the values of a pasted style | C2-M-102 | Import: a pasted style keeps a no-break space, a vertical tab or an ideographic space beside a value. |
| 77 | Import: read a raw span among blocks as inline content | C2-H-186 | Import: a raw span alone in a list item, quote or description stays raw HTML. It was written as a raw block that showed its tags as text. |
| 28, second part | Writer: keep every hard break that starts a caption | C2-W-117, C2-W-003 | Writer: a caption keeps every hard break at its start. `fmt` refused such a document. |
| 72, second part | Writer: leave out a mark around a ruby without pairs | C2-W-116, C2-W-117, C2-W-057 | Writer: a mark around a ruby without pairs is left out. It was written as `{**}`. |
| 21 | Writer: report a note in an inline note beside any other loss | C2-W-117, C2-I-089 | Writer: a note inside an inline note is reported also beside another loss. |
| 8, 13.1 | Diff: keep the carriers of a snippet use, and mark no note for their numbers alone | C2-H-215, C2-H-222, C2-H-219, C2-H-220 | Diff: with `roundtrip`, a snippet use keeps `data-carve-snippet`, and a note is not marked when only its number changed. |
| 63.1 | Diff: lay out an item or description that starts with a comment as render does | C2-H-221, C2-H-019 | Diff: an item or description behind a comment is laid out as `render` does. |
| 66 | Place a dropped attribute of an included file at the attribute | C2-W-138, C2-N-063 | Render: `carrier-attribute-dropped` in an included file points at the attribute, not at its node. |
| 70 | Lint: read an abbreviation as part of the text around it | C2-I-049 | Lint: `**HTML**` and `~~HTML~~` are reported and fixed also where `HTML` is an abbreviation. |
| 51, second part | Markdown export: fence a code block in a container so that no line behind a tab closes it | outside the spec (C2-T-003) | Markdown export: a code block in a list item, quote or note gets a fence that a line of a tab and backticks does not close. |
| 35 | Markdown export: leave out the empty lines at the start of raw HTML | outside the spec (C2-T-003), 0.1 is the reference | Markdown export: raw HTML that starts with empty lines adds no blank lines. |
| 38 | Markdown export: test a delimiter row against the line written above it | outside the spec (C2-T-003), 0.1 is the reference | Markdown export: `:-:` behind a dropped first line has no backslash. |

Notes on these:

- 77: the cause was in the HTML reader, so HTML input is fixed too. A roundtrip render of a description with a raw span now reads
  back as the same source, and a raw span in another format (`latex`) is no longer turned into an HTML block.
- 70: the fix is in the text runs that 14 lint rules read, so the other rules for foreign marks see through an abbreviation too.
- 8 and 13.1 were two effects of one missing link between the diff and the numbers of snippet uses.

## Repro

Save as `repro.mjs`, then run `npx tsx repro.mjs <checkout>` after `npm ci` in the checkout and in `import/`.

```js
const root = process.argv[2] ?? process.cwd()
const { parse, renderDiff, renderWithDiagnostics, writeWithDiagnostics, format, lint } = await import(`${root}/public/index.ts`)
const { toMarkdown } = await import(`${root}/src/export/index.ts`)
const { importDocument } = await import(`${root}/import/src/index.ts`)
const show = (name, f) => { let v; try { v = f() } catch (e) { v = `refused: ${e.message.slice(0, 70)}` } console.log(`${name}: ${JSON.stringify(v)}`) }
const text = (value) => ({ type: 'text', value })
const write = (...children) => { const r = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }] }); return [r.source, r.diagnostics.map((d) => d.path)] }
show('3', () => importDocument('<p>x <span style="font-weight:&nbsp;bold">b</span></p>', { from: 'html', adapter: 'google-docs' }).source)
show('77', () => importDocument('- <button></button>\n', { from: 'gfm' }).source)
show('28b', () => format('![](a)\n^ \\\n  \\\n  x\n', { normalize: true }))
show('72b', () => write(text('a'), { type: 'strong', children: [{ type: 'ruby', pairs: [] }] }, text('b')))
show('21', () => write({ type: 'inline_footnote', children: [{ type: 'inline_footnote', children: [text(' ')] }, { type: 'small_caps', children: [{ type: 'code', value: 'q' }] }] }))
show('8', () => renderDiff(parse('{$v}: [k](/w)\n\na {{ $v }}\n'), parse('{$v}: [k](/w)\n\nn a {{ $v }}\n'), { roundtrip: true }))
show('13.1', () => renderDiff(parse('{$v}: k\n\na[^1]\n\n[^1]: {{ $v }}\n'), parse('{$v}: k\n\nn {{ $v }} a[^1]\n\n[^1]: {{ $v }}\n'), { roundtrip: true }).replace(/^(?:<template.*\n)?<p>.*<\/p>\n/, ''))
show('63.1', () => renderDiff(parse('- {% c %}\n\n  x'), parse('- {% c %}\n\n  y')))
show('66', () => renderWithDiagnostics('{{ e.crv }}\n', { includes: { resolver: () => ({ id: 'e.crv', text: '{a=b data-carve-raw=x}\np\n' }) } }).diagnostics.map((d) => [d.code, d.file, d.range]))
show('70', () => lint('**HTML**\n\n*[HTML]: H\n').map((d) => [d.code, d.range]))
show('51b', () => toMarkdown({ type: 'document', astVersion: '3.0', children: [{ type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight', children: [{ type: 'list_item', children: [{ type: 'code_block', value: '\t```\nx\n' }] }] }] }).output)
show('35', () => toMarkdown(parse('a\n\n```=html\n\n\n<b>\n```\n\nb\n')).output)
show('38', () => toMarkdown(parse('`y`{=latex}\n:-:\n')).output)
```

Base:

```text
3: "x *b*\n"
77: "- ```=html\n  <span>&lt;button&gt;</span>\n  ```\n\n  ```=html\n  <span>&lt;/button&gt;</span>\n  ```\n"
28b: "refused: the writer cannot return this source without a loss report"
72b: ["a{**}b\n",["/children/0/children/1/children/0"]]
21: ["^[^[ ]`q`]\n",["/children/0/children/0/children/1"]]
8: "<template data-carve-snippets>{$v}: [k](/w)</template>\n<p><ins class=\"carve-diff\">n </ins>a <a href=\"/w\">k</a></p>"
13.1: "<del class=\"carve-diff\">\n  <section role=\"doc-endnotes\" aria-label=\"Footnotes\">\n    <hr>\n    <ol>\n      <li>\n        <p>k<a href=\"#fnref1\" role=\"doc-backlink\" aria-label=\"Back to reference\">↩</a></p>\n      </li>\n    </ol>\n  </section>\n</del>\n<ins class=\"carve-diff\">\n  <section role=\"doc-endnotes\" aria-label=\"Footnotes\">\n    <hr>\n    <ol>\n      <li id=\"fn1\" data-carve-footnote-label=\"1\">\n        <p data-carve-snippet=\"2:block:$v\">k<a href=\"#fnref1\" role=\"doc-backlink\" aria-label=\"Back to reference\">↩</a></p>\n      </li>\n    </ol>\n  </section>\n</ins>"
63.1: "<ul>\n  <li>\n    <p><del class=\"carve-diff\">x</del><ins class=\"carve-diff\">y</ins></p>\n  </li>\n</ul>"
66: [["carrier-attribute-dropped","e.crv",{"startOffset":0,"endOffset":24}]]
70: []
51b: "- ```\n  \t```\n  x\n  ```\n"
35: "a\n\n\n\n&lt;b&gt;\n\nb\n"
38: "\\:-:\n"
```

This branch:

```text
3: "x [b]{style=\"font-weight:  bold\"}\n"
77: "- `<button>`{=html}`</button>`{=html}\n"
28b: "![](a)\n^ \\\n  \\\n  x\n"
72b: ["ab\n",["/children/0/children/1"]]
21: ["^[^[ ]`q`]\n",["/children/0/children/0/children/0","/children/0/children/0/children/1"]]
8: "<template data-carve-snippets>{$v}: [k](/w)</template>\n<p><ins class=\"carve-diff\">n </ins>a <a href=\"/w\" data-carve-snippet=\"1:inline:$v\">k</a></p>"
13.1: "<section role=\"doc-endnotes\" aria-label=\"Footnotes\">\n  <hr>\n  <ol>\n    <li id=\"fn1\" data-carve-footnote-label=\"1\">\n      <p data-carve-snippet=\"2:block:$v\">k<a href=\"#fnref1\" role=\"doc-backlink\" aria-label=\"Back to reference\">↩</a></p>\n    </li>\n  </ol>\n</section>"
63.1: "<ul>\n  <li><del class=\"carve-diff\">x</del><ins class=\"carve-diff\">y</ins></li>\n</ul>"
66: [["carrier-attribute-dropped","e.crv",{"startOffset":5,"endOffset":21}]]
70: [["markdown-strong-double-star",{"startOffset":0,"endOffset":8}]]
51b: "- ````\n  \t```\n  x\n  ````\n"
35: "a\n\n&lt;b&gt;\n\nb\n"
38: ":-:\n"
```

## Tests and checks

All on the final code of the branch (before this report file):

| Check | Result |
|---|---|
| `vitest run`, root, in 3 shards | 1012 files passed, 1 skipped; 24,208 tests passed, 40 skipped, 0 failed |
| `vitest run` in `import/` | 3,797 passed, 7 failed in `djot-event-boundary` (5) and `djot-tree-6153` (2). The same 7 fail on the base in this container |
| `vitest run --config lint/vitest.config.mjs` | 55 files, 970 tests passed |
| `vitest run --config cli/vitest.config.ts` | 29 files passed, 1 skipped; 242 tests passed, 2 skipped |
| `npm run build` | passed |
| `npm run lint` (eslint) | passed |
| `tsc -p tsconfig.json`, `-p proptest/tsconfig.json` | passed |
| `tsx scripts/check-type-ratchet.ts` | passed: unknown 899, assertions 793, nonNull 2228 |
| `node scripts/check-runtime-cycles.mjs` | no new cycle |

New tests: 9 new files with 53 tests, and 2 cases added to `import/test/clipboard-comments-8687.test.ts`. Copied to the
base, every new file fails there in at least one test. Two of these files were reduced or split after that run (the note tests, the Markdown
tests), without a change to the tests that stayed. No existing test, fixture or expectation was changed.

Not run: the browser tests, the property tests, the migration tests in `test/extension-migration` as a separate command, any CI workflow, any codex
review.

### All .crv and .md files of the spec repository

1,322 files, base against branch: HTML, roundtrip HTML, `fmt`, normalized `fmt`, lint findings, Markdown export, GFM import, and
the HTML import of the roundtrip render, each with its diagnostics. **No difference.** So these changes only reach generated shapes.

### Time

Median of 5 runs in ms, two separate processes. The ordinary document is `docs/validation.md` (128 KB).

| Measured | Base | Branch |
|---|---|---|
| `fmt`, ordinary | 110 | 102 |
| `fmt` normalized, ordinary | 75 | 83 |
| Markdown export, ordinary | 43 | 43 |
| lint, ordinary | 84 | 91 |
| render, ordinary | 15 | 15 |
| diff with `roundtrip`, ordinary | 141 | 152 |
| HTML import, ordinary | 114 | 113 |
| `google-docs` import, ordinary | 128 | 119 |
| 3, input repeated to 128 KB | 52 | 58 |
| 77, repeated to 128 KB | 472 | 434 |
| 63.1, repeated to 128 KB | 729 | 535 |
| 8, repeated to 8 KB only | 60 | 56 |
| 51, 35 and 38, repeated to 128 KB | 102 | 76 |
| 70, repeated to 128 KB | 65 | 57 |
| 28, repeated to 128 KB | 737, refused | 114 |
| 66, repeated to 125 KB in the included file, 5 runs | 145, 66, 48, 43, 30 | 155, 81, 49, 44, 41 |
| 72, 2,000 paragraphs | 644 | 70 |
| 21, 2,000 paragraphs | 795 | 588 |

Differences of about 10 % in either direction are noise: a second series of the same commands had them the other way round. Comment 8
was not measured at 128 KB.

## Cases for the spec

I found no shared case for these shapes. Input and expected output are those of the repro above ("This branch").

| Comment | Input | Expected | Clause |
|---|---|---|---|
| 3 | `google-docs`: `<p>x <span style="font-weight:&nbsp;bold">b</span></p>` | `x [b]{style="font-weight: ` + U+00A0 + `bold"}` | C2-M-102 |
| 77 | HTML with raw HTML on: `<p>a</p><span data-carve-raw="latex">\x</span><p>b</p>` | `a`, blank line, `` `\x`{=latex} ``, blank line, `b` | C2-H-186 |
| 28b | `![](a)⏎^ \⏎  \⏎  x` | `fmt` gives the same source, no report | C2-W-003 |
| 72b | tree: `a`, `strong` around a `ruby` with `pairs: []`, `b` | `ab`, `structure-unspellable` at `/children/0/children/1` | C2-W-116, C2-W-117 |
| 72b in an item | item of that `strong` alone, then item `z` | `- %%⏎- z` | C2-W-057 |
| 21.1 | tree: note of (note of one space, `small_caps` of code `q`) | ``^[^[ ]`q`]``, reports at `/children/0/children/0/children/0` and `/children/0/children/0/children/1` | C2-W-117 |
| 21.2 | tree: ruby `c`/`r`, then a note of a note of one space | `c(r)^[^[ ]]`, reports at `/children/0/children/0` and `/children/0/children/1/children/0` | C2-W-117 |
| 8 | diff with `roundtrip`, sources in the comment | output above | C2-H-215, C2-H-222 |
| 13.1 | diff with `roundtrip`, sources in the comment | the section unmarked, with `2:block:$v` | C2-H-219, C2-H-220 |
| 63.1 | diff of `- {% c %}⏎⏎  x` and `- {% c %}⏎⏎  y` | the two marks directly in `<li>` | C2-H-221 |
| 66 | `{{ e.crv }}` with `{a=b data-carve-raw=x}⏎p` | the finding at `e.crv` 1:6 | C2-W-138, C2-N-063 |
| 70 | `**HTML**⏎⏎*[HTML]: H` | `markdown-strong-double-star` at 1:1 | C2-I-049 |

The Markdown export cases (35, 38, 51) are outside the spec.

## Points that did not match the task

**Clause or shared case against the comment.** The clause was followed, nothing was changed:

- 2: C2-M-102 writes every kept name in lower case and has no exception for `--`. Seen: `x *b*{style="--brand: red; color: var(--Brand)"}`. The comment itself says that the clause needs the exception first.
- 6: seen `== {*a⏎   \| x \|⏎   \| x \|⏎   y*}` without a diagnostic. Nothing is lost, but the spelling has braces and closing escapes, the comment has neither.
- 16: a lone CR in a text is content (C2-B-010). It is written raw and reads back, so nothing is lost.
- 25: seen the report at `/children/0/children/2/value` only. The blank text in front of it is dropped without a loss by C2-W-151.
- 29: CC-9147 pins the outer mark alone. This also decides the "both are reported" part of 72, so the fix reports the outer mark only.
- 30: CC-9127 pins the report at the break, not at the text.
- 33: seen `[Head](#head)`. An existing test for a later ruling (a footnote adds nothing to the anchor) pins it. The comment expects `#head1`.
- 43: seen ` y`, and the next `fmt` gives `y`. CC-8658, CC-8730, CC-9504 and CC-9522 pin a leading blank in the written source, so the expected output of the comment contradicts them.
- 44: decided by C2-W-151: dropped without a report, as seen.

**37, second row: fixed first, then taken back.** With the report moved from the paragraph to the empty text, three existing tests
(`writer-copied-sources-8952`, `writer-empty-text-coalesce`, `writer-table-comments-6952`) and the shared import fixture
`test-djot-8cfc70f69b` failed, which pin the report at the node around it. The comment reads C2-W-117 and C2-W-124 the other way. This needs a decision in the spec.

**Process.** The run took about 70 minutes instead of 45, mostly for the full test suites. The branch was pushed early and its
commits were regrouped once with a force push to this branch only.

## Fixed on the base already

| Comment | Seen on the base |
|---|---|
| 10 | `ab`, report at the `strong` |
| 11 | `:: [a⏎   \| /x/ \|⏎   text]{.k}⏎: d`, no finding |
| 12 | the output of the comment, stable |
| 13.2 | the section unmarked, `data-source-line="5"` on its `<p>` |
| 14 | one `<template data-carve-abbreviations>` |
| 15 | the section at the directive |
| 17 | the two code spans and the cell value are reported, all as `field-unspellable`. The spans are written with spaces now, and the table stands |
| 18 | `[\^a]`, and the link is reported now. The better form `[\^a][]` is not done |
| 20 | `b` without a report; in a snippet value the blank stays |
| 26 | an empty index |
| 27 | the table reads back, since the code span is written as `` `a  ```  b` ``. One report, at the value of the span |
| 31 | `> A`, `%% m`, `%% p` |
| 36 | the link text `X` without a link |
| 39, 40 | the spans are written with spaces, so the fence takes nothing: the list stays loose, the caption stays |
| 41, 42 | `- a⏎- %%⏎- c` |
| 46 | `^\[a]` on the first write |
| 47 | `data-wikilink=""` |
| 49 | `[X](#x)` |
| 53 | `a \[a](b)` |
| 54 | `<del class="carve-diff">[one][H]</del><ins class="carve-diff">[two][H]</ins>` |
| 55 | `<p>a[^1] one</p>` |
| 56 | `- z⏎- a`, the break is reported |
| 57 | `: \*b*`. Still not stable: the second `fmt` adds a blank line behind `%% c` |
| 58 | `:: %%⏎: a` |
| 59 | `\[a](u)` |
| 60 | `<p>p k n o x q</p>` and `<p>p k w x q</p>` |
| 61 | the loss of the soft break only, for both inputs |
| 64 | the document unchanged, the rule still reported |
| 67 | each copy names its own include (the form the comment suggests); the ruling is open |
| 69 | `render` links, and `lint` has no `unresolved-reference-link` any more |
| 72, first part | `- b⏎- z`, and `- %%` for the ruby alone |
| 74 | the comment and the spacing are reported, not the description |
| 76 | `+ \[z](u) \|` |
| 80 | `duplicate-link-reference-definition` at `f.crv` 5:1 |
| 62, 6th item | a raw inline with a code span, then ` [c](d)`: written as ` \[c](d)`. The single backtick variant was not measured |
| 62, 8th item | `` *`a⏎⏎b`{=html}* \[^n] \/z/ ``: nothing forms |
| 62, last item | the three reports that the comment expects |
| 48 | says done; 36 confirms it |

## Still open

Lost or changed content:

- 1.2: behind 150 groups the image is right, behind 200 and 300 it is lost (`x ![a⏎y</p>`). The allowance for long reads has to be reworked; this needs more than 150 lines.
- 22: input 1 gives 1 image, input 2 gives 1, input 3 gives 34, all right. Input 4 gives 94 instead of 93. Same area and size as 1.2.
- 51, first part: the import writes `| a | b | c |⏎| d |⏎| e | f | ^ |`, so the last cell gets the text `^`. The comment names two allowed outputs; the mark has to be withdrawn when a short row ends the span.
- 78: no `duplicate-footnote-definition` for a file that only an unused note includes. Not fixed for lack of time.

Reports:

- 4: one report too many, at `.../children/2/value`.
- 19: only the comment is reported, not the empty text beside it.
- 37, second and third row: see above; in the empty cell only the `strong` is reported. The first row is right.
- 45: reports at `/children/0/children/0` and `/children/0/children/1/children/0`. The comment expects the second at `/children/0/children/1`.
- 62: the 4th item (a raw inline in strong text is reported at the document), the 5th (the soft break is reported though it reads back), the 9th (the first span is reported as well) and the 10th (second span at its node) are as described.
- 71: the finding still stands at `t.json:1:1`. The command line has no text for `p.crv`, so line and column have to come from the tree.
- 73, 79: other engines only.

Spelling and links:

- 7: `\![\]*b*[^](u)`. Every spelling reads back.
- 24: `/x/{/\{//}`, and `fmt` of the second input leaves it unchanged, as the comment says for carve-js. No clause picks a spelling.
- 28, first part: `ftp://` is not linked, and `xmpp:a@b.c` becomes a mail link. No clause decides it. It needs new tokens in the GFM reader, which another session works on.
- 34: `` > \`(` ``; the next `fmt` adds the second backslash.
- 65: the second `fmt` removes the indent of the `+` row. No text is lost.

Need a ruling or a sentence in the spec, left alone: 9, 13.3, 52 (C2-H-081 does not name wikilinks), 67, 68, 69 (the sentence only), 75.

Not measured: 23, 32 (the second item was tried only as `:: ` + CR, which keeps the escape: `: \*b*`), and items 1 to 3 and 7 of 62, which name carve-php only.

Not carve-js: 1.1, 5, 50, 63.2, 73, 79.

DONE
