# Report: open cases of the generated edge case list

Base: `origin/main` at `f7bfff9`. Comment numbers are those of the issue text in the task.
The list is not done: 22 entries are fixed here in whole or in part, about 45 stay open (see "Still open").

## What changed, with one changelog line per fix

| Comment | Changelog line | Clause | Test |
|---|---|---|---|
| 89.1 | GFM import: a table whose delimiter row has fewer than three hyphens keeps the text behind an escaped pipe. | | `import/test/gfm-short-delimiter-6847` |
| 89.2 | HTML import: a second `language-` class of a code block is reported as `import-attribute-dropped`. | C2-M-082 | same file |
| 90 | A table row whose quoted attribute value holds an escaped pipe is read as a row. | C2-B-166 | `test/evidence-defects` |
| 14, 38 (first part) | Export: a reference in an unused note resolves by its own file, also from a snippet and below a quote. | C2-N-092, C2-A-109 | `test/export-unused-note-references-6847` |
| 56 | Markdown export: a refused link or autolink of the `comment` profile is written as text, and a mark before it still closes. | C2-H-163 | `test/loss-order-6847` |
| 79 | `fmt`: text behind a mark that a blank line in its text splits keeps its escapes. | C2-W-117 | `test/writer-supplied-trees-6847` |
| 22 | `fmt`: a div title whose last comment stands in front of an empty text stays a title. | C2-W-040 | same file |
| 16 and its variant | `fmt`: a no-break space at a line end is written as U+00A0 and reported, also in front of nodes that are not written. | C2-W-022, C2-W-151 | same file |
| 7 | `fmt`: a soft break at the end of a line of a line block adds no empty line. | C2-W-117 | same file |
| 78 (first tree) | `fmt`: a mark around a ruby without pairs is left out, and both are reported. | C2-W-116, C2-W-124 | same file |
| 69 | `fmt`: the `dir` of a paragraph is reported beside the loss of its content. | C2-W-117 | same file |
| 83 | `fmt`: a braced comment that a line comment in a mark takes in is reported. | C2-W-117 | same file |
| 44.1, 51.2 | `fmt`: a class with a space is reported beside another loss. | C2-I-042, C2-W-117 | same file |
| 54.3 | `fmt`: the same loss is reported once. | C2-W-117 | same file |
| 71 | HTML: a column that the table does not declare takes no vertical mark from the head. | C2-A-089 | `test/loss-order-6847` |
| 27 | Image fence: the image carries `data-source-line`. | C2-H-016 | `test/loss-order-6847` |
| 2, 33 | The losses of an element's own attributes are reported before those of its content, so `maxLosses` keeps the right ones. | C2-H-205 | `test/loss-order-6847` |
| 85 | `carve fix` fixes findings in the caption of a code block or table. | C2-T-049 | `test/fix-caption-definition-6847` |
| 36 | `carve fix` keeps a byte order mark. | C2-T-049 | same file |
| 52 | `fixEdits` gives no edit that breaks a link definition which names a heading id. | | same file |

Each fix is one commit, with these exceptions: 78, 69, 83, 44.1, 51.2 and 54.3 share one commit and one new file, `src/write-lost-parts.ts`, with their tests in the commit after it; 2 and 33 have one cause; some lint and expectation follow-ups are commits of their own. The regression tests of 14/38, 89, 90 and the writer were first seen failing or compared with the base output. Most of them were written after the fix, not before it, with the base output of the same input at hand. I did not run every single new assertion against the base.

## Existing expectations that changed. Please check these

- `test/evidence-defects.test.ts`: two assertions and a title. Comment 90 names them (C2-B-166).
- `test/fence-options-8344.test.ts`: the byte order mark. Comment 36 names it.
- `test/silent-content-changes.test.ts`: one assertion, the same mark. Comment 36 names the behavior but not this file.
- `test/render-colspan-cost-7016.test.ts`: one assertion. It had a table with one declared column and expected `valign` from the head on the second and third column. Comment 71 and C2-A-089 ask for the opposite. **The task does not name this test, and it no longer shows that the columns stay apart behind the huge count.** If you prefer the old reading, revert the commits "Table: take no vertical mark from the head ..." and "Keep a table expectation in line ...".
- `scripts/corpus-held.ts`: CC-9192 and CC-9344 are no longer held, because both pass now. This makes the gate stricter.

## Conflicts between a comment and an existing test, left open

- 59: a soft break with attributes at the end of a paragraph. `test/writer-escapes-beside-losses-8916.test.ts` ("keeps the report of the attributes of a soft break") pins the field report. I built the change and took it back.
- 67: a mark around two soft breaks. `test/writer-break-after-break-6618.test.ts` pins "inside emphasis the loss is the soft break, not the emphasis" (C2-W-124), and two more tests agree. Taken back too.
- 38, second part: `test/parser-6179-6212.test.ts` pins that no duplicate is reported. Not changed.

## Repro command with its output

`bash repro.sh <cli.js>`, run with the built CLI of the base and of this branch. The commands in it:

```sh
printf '| a |{title="x\\|y"}\n' | node dist/cli.js render -
printf '%s\n' '```img' '<svg xmlns="http://www.w3.org/2000/svg"/>' '```' | node dist/cli.js render --source-lines --extensions '["carve.imgFence.img"]' -
printf '*a.*[/b/](javascript:1)\n\n<javascript:2>\n' | node dist/cli.js render --profile comment --to markdown -
printf '```\nx\n```\n^ a **b** c\n' | node dist/cli.js fix -
printf '\xef\xbb\xbf**b**\n' | node dist/cli.js fix - | od -c
printf '<pre><code class="language-a language-b">x</code></pre>\n' | node dist/cli.js import --from html -
node dist/cli.js import --from gfm c89.md          # the table of comment 89
node dist/cli.js render --to markdown root.crv     # the two files of comment 14
node dist/cli.js render --to markdown m.crv        # the two files of comment 38
```

Output:

````text
######## base f7bfff9
## 90 row
<p>| a |{title="x\|y"}</p>
## 27 fence
<img src="data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%2F%3E" alt="">
## 89.1 again, the input of the comment
|= a |
| c:\dir\\ |
## 56 md
**a.**b

[javascript:2]()
## 85 caption
```
x
```
^ a **b** c
## 36 bom
0000000   *   b   *  \n
0000004
## 89.2 html
```a
x
```
## 14
x

[^n]: note [l\][r\]
## 38
> x [s](/x)

[^a]: n [u\][ref\]
######## this branch
## 90 row
<table>
  <tbody>
    <tr title="x|y"><td>a</td></tr>
  </tbody>
</table>
## 27 fence
<img src="data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%2F%3E" alt="" data-source-line="1">
## 89.1 again, the input of the comment
|= a |
| c:\dir\|x |
## 56 md
<strong>a.</strong>b

javascript:2
## 85 caption
```
x
```
^ a *b* c
## 36 bom
0000000 357 273 277   *   b   *  \n
0000007
## 89.2 html
<stdin>:1:6: warning import-attribute-dropped Code element attributes other than language dropped
```a
x
```
## 14
x

[^n]: note [l](/c)
## 38
> x [s](/x)

[^a]: n [u](/x)
````

The supplied-tree cases run with `npx vitest run test/writer-supplied-trees-6847.test.ts`.

## Tests and checks

| Check | Result |
|---|---|
| `npx vitest run` in three shards (1008 files) | 24,173 passed, 40 skipped, 2 failed: the two held corpus cases that now pass |
| `test/corpus.test.ts` after the held list changed | 5,363 passed |
| the 416 `test/*writ*` files, again after the last source change | 5,659 passed, 20 skipped |
| import suite | 3,772 passed, 7 failed |
| lint suite (`npm run test:lint`) | 970 passed |
| CLI suite (`npm run test:cli`) | 236 passed, 2 skipped |
| `npm run test:proptest` | 82 passed |
| `tsc -p tsconfig.json --noEmit` | no error in `src`, `lint`, `import`, `extensions` or `test`; before the build it cannot find the built engine and packages that `cli/run.ts` and `scripts` import |
| eslint on `src`, `lint`, `import/src`, the new tests and the changed script | clean |
| `scripts/check-type-ratchet.ts` | `unknown` 899, `assertions` 793, `nonNull` 2230 (baseline 2231) |
| `scripts/check-runtime-cycles.mjs` | no new cycle |
| `npm run build` | passed |

The 7 import failures are in `djot-event-boundary.test.ts` and `djot-tree-6153.test.ts`. The same 7 fail on the base in this container. I did not look for the cause.

The full suite was not run again as a whole after its last two changes (the held list and one function in `src/write-lost-parts.ts`), only the files above. Not run: `npm run lint` over the whole repository, `npm run test:perf`, the stress, browser, package and migrate tests. carve-php and carve-rs were not run; their outputs are those of the comments.

## Spec repository, before and after

All 1,322 `.crv` and `.md` files of the spec repository, with HTML, HTML under `comment`, formatted source, tree write with its reports, parse reports, Markdown and plain text: **0 differences**. The `.md` files were read as Carve, not imported.

## Time in ms, best of up to five runs

128 KB inputs (`_ord` is an ordinary document), or 300 to 5,000 nodes for supplied trees:

| Job | Base | Branch |
|---|---|---|
| render_ord | 29 | 27 |
| fmt_ord | 107 | 111 |
| write_ord | 102 | 109 |
| md_ord | 134 | 133 |
| fix_ord | 151 | 144 |
| row_pipe | 8 | 22 |
| row_one | 3 | 7 |
| row_quotes | 10 | 10 |
| md_denied | 86 | 85 |
| order | 40 | 41 |
| caption_fix | 156 | 271 |
| table_valign | 53 | 61 |
| w79 | 126 | 138 |
| w16 | 66 | 51 |
| w78 | 95 | 13 |
| w7 | 16 | 45 |
| w_comments | 14 | 14 |
| w22 | 58 | 65 |
| w69 | 24 | 25 |
| notes | 89 | 93 |
| imp_html | 22 | 24 |

Growth over one, two and four times the size:

| Job | Base | Branch |
|---|---|---|
| w7 | 34 32 62 | 52 70 136 |
| row_one | 2 3 7 | 4 7 9 |
| row_pipe | 6 6 12 | 10 18 38 |
| w83 | 21 25 45 | 21 25 47 |
| caption_fix | 33 48 101 | 50 84 182 |
| gfm_short | 144 231 567 | 226 386 860 |
| html | 21 21 36 | 22 21 50 |
| gfm_ord | 351 737 1525 | 347 727 1579 |

No job grows faster than its input. An ordinary document is as fast as before within the noise of this machine. `row_pipe` and `caption_fix` are slower because the table is now built and the fixes are now made. `gfm_short` is slower because the whole table is now read. `w7`, a line block of nothing but such lines, takes about twice as long; I did not look for the cause.

## Already right on the base

Supplied trees: written source, then the reports (`S` structure, `F` field; `/0/1` stands for `/children/0/children/1`). Some of these still have an extra report, which the output shows.

```text
c6  "`a  b`\n\n{table}\n```csv\nA,B\n1,\"b\nc\"\n```\n"
    F /0/0/value | S /1/1/0/0
c15  "> ::: |\n> a\n> b\n%% x\n> :::\n"
    F /0/0/0/0/value
c24  "- %%\n"
    S /0/0 | S /0/0/0/0
c25  "\n\\*b*\n"
    F /0/0/value | S /0/1
c26  "> :: t\n>\n> %% c\n> ^[{-\\*c*\n> b-}]\n"
    S /0/0 | S /0/1/0
c29a  "![x](a\n\nb\\) \\*x* \\[c](d)\n"
    S  | S /0/0
c29b  "![a\n\nb](u) \\*x* \\[c](d)\n"
    S /0/0
c29c  "[q](a\n\nb\\) \\*x* \\[c](d)\n"
    S  | S /0/0
c29d  ":a\n\nb: \\*x* \\[c](d)\n"
    S
c29e  "/a\n\nb/ \\*x* \\[c](d)\n"
    S /0/0/2
c30a  ":: `a\n\n   b`{=html} \\*x*\n: d\n"
    S /0/1
c30c  "![i](u)\n^ `a\n\n  b`{=html} \\*x*\n"
    S
c32  ": > | %% c k |\n  >\n  > [a](u)\n"
    S /0 | F /0/0/0/0/0/0/0/0/0/value | S /0/0/0/0/0/0/0/0/1 | F /0/0/0/0/0/0/0/0/2/value
c42  "| /q \\%% z/ |\n"
    S /0/0/0/0/0/0/1 | S /0/0/0/0/0/0/2 | S /0/0/0/0/0/0/2/0
c46  "| | w |\n"
    S /0/0/0/0/0/0
c47a  "{table body-rows=0}\n```csv\n```\n"
    F /0/columns
c49b  "g\n\n\\{.x}\njk`ln`{.x}\n"
    F /0/0/value | S /0/2
c57  "| `<b>`{=html} %% k |\n"

c58  "\\[k][] [p](a b)\n\n[k]: /u\n"
    S /0 | S /0/fallback/0/1
c61  "\\<\\=\\=\\=\\>\n"
    S /0/0
c66  "> x\n>\n> y\n>\n> ====== !=\\!=\n"
    S /0/0/2 | F /0/1/level
c70  ":wiki[m\n\nn[OK](ka)]:wiki[[OK](zz)]:wiki[m[OK](kb)]:wiki[[OK](zz)]\n"
    S /0/0 | F /0/0/0/value
c76a  "> *a\n>\n> b*\n>\n> c\n"
    S /0/0/0 | F /0/0/0/0/value
c78b  "\n"
    S /0
```

- 3: `<p>a<span data-carve-raw="html">xy</span></p>`.
- 5: the first and the second `fmt` both give `> 3) {%⏎>     %}\`/[⏎. {⏎ `/`.
- 17, first input: no report. 19, first part: `\*a*`.
- 28: `<p>x [Sec][] <del ...>one</del><ins ...>two</ins></p>`.
- 34: only `profile-construct-degraded`.
- 35, rows 1 and 2: `*b* *[{*_N_*}]: abbr` and `*N{*]*}`. They are fixed, in a braced form that differs from the other engines.
- 86: `- - {title="**a**"}`.
- 51.1: the link has its report. 53: the field it names no longer exists.
- 6: the cell has no report any more, as comment 10 says. The code span is reported at `/value`, where comment 6 lists the whole node.
- 91: the row is written back as it is, without a report.
- 10, 13, 31, 39: done by the changes that the comments name. I did not check them one by one.

## Still open

Wrong text or source first:

- 1: at 110 groups all five inputs still lose the image; with three groups they keep it.
- 81, 82 (both trees): the backslashes are missing. The cause is in `src/write-live-text.ts`.
- 23, 73, 76.2, 44.2, 44.3, 47.2, 55: source as in the comments.
- 17, second input: still loses the smart arrow.
- 18: still `[a][]` with `field-unspellable`.
- 8: the comment still takes the backslash. The title form still gets needless backslashes. The reference and table caption forms were not checked.
- 9: the second `fmt` still writes `(\/u`.
- 35: `:kbd` rows and `HTML_x_` unchanged.
- 40: the fragment is still `unresolved`. Not worked on.
- 12, 21: needless backslashes. 88: `---yaml` is still written.
- 48: not checked. 19, second part: not checked.

Reports only: 4, 11, 20 (the source is now right, the report stays), 37 (no report for `q`), 41, 43, 49, 50, 54.1, 54.2, 60, 62, 63, 64, 65, 68, 72, 74, 77, 80, 84, 87, and 38 second part, 59, 67 as above.

Without an input tree in the comment, so not reproduced: 45, 75. For 57 I tried a raw node in front of a comment in a cell, which gives no report.

Nothing here was found to need a ruling of the spec. These cases are open for lack of time, not because one was shown to need more than 150 lines. Present output of the supplied trees:

```text
c4  "::: |\n*a\nb*\n\\\n:::\n"
    S /0/0/0 | S /0/0/0/1 | S /0/0/1 | S /0/0/2
c8  "::: \\\n%% c\\\n:::\n"
    S /0/0/0 | S /0/0/2
c11  "{:de}\n:: t\n: x\n"
    F /0 | F /0/0/lang
c12  "^[^[[\\^](/u)\n"
    S /0/1/0
c21  "\\*x* \\*\n"
    S /0/0
c21b  "\\/a/ \\/\n"
    S /0/0
c23  "| [a][a %% z]\\ |\n+ [z][a %% z]q |\n\n[a %% z]: /u\n"
    S /0/0/0/0/0/0 | S /0/0/0/0/0/0/1 | F /0/0/0/0/0/0/2/value | F /0/0/0/0/0/1/value
c37  ": | \\_u_ |\n: | \\%% z{/ %% c /}^[n]q |\n"
    S /0 | F /0/1/0/0/0/0/0/1/0/value | S /0/1/0/0/0/0/0/1/1 | F /0/1/0/0/0/0/0/2/value
c43a  "::: |\n$`c\nd`/y/\n:::\n"
    S /0/0/0 | S /0/0/1
c43b  "::: |\n$`c\n:::\nd`\n\\:::\n"
    F /0/0/0/value
c44b  "::foo[q]\\{class=\"a\r b\"}\n"
    F /extensions | F /0/attrs
c44c  "a :foo[q]{class=\"a b\"} {:de}\n"
    S /0/1 | F /0/2/attrs | S /0/4
c47b  "{footer-rows=1}\n| b |\n"
    F /0/attrs | S /0/0 | S /0/1
c49  "x\n\n`ab`\\{=html} `ab`{=html}\n"
    F /0/0/attrs | S /1/0 | S /1/1
c49c  "xyz\n\n::: \"`<b>`\\{.x}\"\ni\n:::\n"
    F /0/0/attrs | S /1 | S /1/title/1
c54a  ": %% c\n  | a |\n\nw\n"
    S /0 | S /1/0
c54b  "| [[](a`b)\\`w\\`](a`b) %% k | [ z`](u) |\n"
    F /0/columns | S /0/0/0/1 | S /0/0/0/1/0/0 | S /0/0/0/1/0/0/0
c55  "| \\  |\n"
    S /0/0/0/0/0/0
c59  "w\n"
    F /0/1/attrs
c60a  "| #a | < | | w |\n"
    F /0/columns | F /0/0/0/0/0/0/name | F /0/0/0/1/span
c60b  "| x | < | w |\n| ^ | p | q |\n"
    F /0/0/0/0/rowspan | S /0/0/0/1/0 | F /0/0/0/2/0/0/value | F /0/0/1/0/0/0/value | F /0/0/1/1/0/0/value
c62  "| #< | x | < | \\< |\n"
    S /0/0/0/0/0/0 | F /0/0/0/2/span | S /0/0/0/2/0 | F /0/0/0/3/0/0/value
c63a  "{table body-rows=0,0 body-header-cols=1,2}\n```csv\n```\n"
    F /0/columns | S /0/0 | F /0/1/rowHeadColumns
c63b  "{table body-rows=0}\n```csv\n\n```\n"
    F /0/columns | S /0/0 | S /0/0/0
c63c  "> {% c %}\n>\n> > {table body-rows=0}\n> > ```csv\n> >\n> > ```\n"
    S /0/0 | S /0/1/0/0/0
c64  "- a\n"
    F /0/0/0/1/attrs | S /0/0/1/0 | F /0/0/1/0/attrs | S /0/0/1/1 | S /0/0/1/2
c65a  "| [l](a`b) | [l](a`b) | w | < | x |\n| p | q | r | s | t |\n"
    S /0/0/0/0/0 | S /0/0/0/1 | S /0/0/0/1/0/0 | F /0/0/0/2 | S /0/0/0/3 | S /0/0/0/3/0
c65b  "| [l](a`b) | [l](a`b) | c | d |\n| p | q | ^ | r |\n"
    S /0/0/0/0/0 | S /0/0/0/1/0/0 | S /0/0/0/3 | F /0/0/1/2/span | S /0/0/1/2/0 | F /0/0/1/3/0/0/value
c67  "*a\n\nb*\n"
    S /0/0/2
c68  ":: %%\n: a\n:: a\n"
    S /0/0 | S /0/2 | S /0/2/0
c72  "> \r\n>\n> == \ra\r\n"
    F /0/0/0/value | S /0/0/1 | F /0/1/0/value | F /0/1/1/value
c73  "`ab`!\\[[x][a b][^Q]\\[ab][![i][ref]]\\[ref]\n\n[ref]: u\n\n[ab]: v\n\n[^q]: n\n"
    S /0/1 | F /0/2/value | F /0/3/key | F /0/3/refForm | S /0/4
c74  "!===>\n"
    S /0/0
c74b  ">===>\n"
    S /0/0
c76b  "a\n\nb and \\`c`:wiki[`c`]\n"
    F /0/0/value | S /0/2
c77  "*ab* c\n"

c80  ":::\n| a |\n^ %% qc d a\n\n  b\n:::\n"
    S /0 | S /0/0/caption | F /0/0/caption/0/0/value | S /0/0/caption/1/0 | F /0/0/caption/1/1/value
c81  "a\n\nb u:k[c]:k[a] b\n"
    F /0/0/value | S /0/2
c82a  "a\n\nb [c](#)\\/a/`a``!`\\{.x}\n"
    F /0/0/value
c82b  ":: \\`c`é 1. *%% note\\{% x y %} \\`c`*\n: a\n\n  b\n"
    F /0/1/0/0/value
c84  "!\\[z][a][[![](u v)][ \\@a]](legit)\n\n[![](u v)][ @a]\n\n[@a]: u\n\n[a]: u\n"
    S /0/0 | S /0/1 | S /0/1/0/0 | S /1/0 | S /1/0/0
c87a  "== a\n\n   z\n"
    S /0
c87b  "== a\n\n   z\n"
    S /0
c87c  "== a\n\n   z\n"
    S /0/3
c87d  "== a\n\n   z\n"
    S /0 | S /0/1
c87e  "\n"
    S /0 | S /0/0
c88  "---yaml\na: b\n---\n\nd\n"
    S /0 | F /1/value
```

## Points of the task that did not match

- Some entries are fixed on the base, as listed above.
- The spec submodule was not checked out in the container. I initialized it at the pinned commit for the tests.
- The aim of 45 minutes was passed by a few minutes.

DONE
