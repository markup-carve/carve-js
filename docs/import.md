# Importing Markdown, Djot, BBCode and HTML

`@markup-carve/carve/import` turns a Markdown, GFM, Djot, BBCode or HTML document into a Carve 0.2 tree and
writes its Carve source with the engine writer. The core entry `@markup-carve/carve` never loads it, so the
Markdown and Djot libraries load only when a host imports this entry.

```js
import { importDocument } from '@markup-carve/carve/import'

const { tree, source, diagnostics } = importDocument('# Hello *world*\n', { from: 'gfm' })
// source === '= Hello /world/\n'
```

| Option | Values | Meaning |
|---|---|---|
| `from` | `markdown`, `gfm`, `djot`, `bbcode`, `html` | The input format. Required. |
| `rawHtml` | boolean, default `false` | HTML only: keeps comments and raw elements as raw nodes (C2-M-065). |
| `labels` | typed core keys and qualified extension keys to text | HTML only: identifies generated accessible names from the renderer (C2-M-101). A misspelled core key is rejected as a `CarveOptionError`; extension keys use a qualified name such as `carve.details`. |
| `adapter` | `generic` (default), `tiptap`, `prosemirror`, `ckeditor`, `tinymce`, `word`, `google-docs` | HTML only: the editor that wrote the HTML (C2-M-102). `word` and `google-docs` read a word processor's notes, a reference and a note linked to each other, as footnotes, and CSS page breaks as a `{.page-break}` thematic break (C2-M-122); the other values read the HTML as `generic` does, which also reads a Tiptap task item (the box in a leading `<label>`, `data-checked`, `data-type`) as a task. |
| `listTable` | boolean, default `false` | HTML only: a table with a cell of two or more blocks, or of one block that is not a paragraph, becomes a `::: list-table` div (C2-M-112). Off, the blocks are flattened into the cell, and one message per table names the option. |
| `math` | boolean, default `false` | Markdown and GFM only: convert `$x$` and `$$` math. Dollar text stays literal unless this is true (carve#7026). |
| `highlight` | boolean, default `false` | Markdown and GFM only: read `==x==` as a highlight (`{=x=}`). Off, the pair stays text. |
| `superscript` | boolean, default `false` | Markdown and GFM only: read `^x^` as a superscript (`{^x^}`). Off, the pair stays text. |
| `fencedDivs` | boolean, default `false` | Markdown and GFM only: a line of three or more colons followed by a space or the line end is a div fence, read as Carve reads it (`::: note` opens an admonition, a bare run closes the innermost div it is long enough for). Off, the line stays text. |
| `attributes` | boolean, default `false` | Markdown and GFM only: a `{...}` list Carve reads as attributes, alone on a line directly above a block or glued behind an inline element, and `[text]{...}` as a span. Off, the list stays text. |
| `inlineFootnotes` | boolean, default `false` | Markdown and GFM only: read `^[body]` as an inline footnote. Off, it stays text. |
| `abbreviations` | boolean, default `true` for `gfm` and `false` for `markdown` | Markdown and GFM only: read `*[ABBR]: expansion` as an abbreviation definition. Off, the line stays text. |
| `maxNodes` | nonnegative integer | HTML only: refuse an import whose nodes, including generated table cells, exceed this caller budget. |
| `maxDepth` | nonnegative integer | HTML only: refuse an import whose elements nest deeper than this; an element of the body's top level stands at depth 1, and text and comments do not count. |
| `preserveHeadingIds` | list of ids | Markdown and GFM only: the anchors of the published page, one per heading in document order. Each id the renderer would not generate becomes the heading's authored id (`{#legacy-hello}` above `= Hello World`). A list of another length throws `ImportInputError`. |
| `alignmentClasses` | map, default `{}` | HTML only. Map `left`, `center` or `right` on paragraphs, headings and divs to class names, for example `{ right: 'align-right' }`. An empty map leaves alignment unchanged. Table cells keep their structural alignment (C2-M-121). |
| `allowLosses` | list of loss codes, default `[]` | Omit these codes from diagnostics and strict checks. |
| `maxLosses` | nonnegative integer, default `100` | Keep the first losses up to this limit and count the rest in `suppressedDiagnostics`. |
| `strictLosses` | boolean, default `false` | Makes each loss of the import an error (C2-M-082). |
| `constructs` | boolean, default `false` | Markdown, GFM and Djot: adds `constructs` to the result, a record of each construct of the input. |

The result holds `tree` (the validated tree), `source` (the writer's Carve text) and `diagnostics`. An input
the importer cannot read throws `ImportInputError`; exceeding `maxNodes` or `maxDepth` throws `ImportLimitError`
before returning a tree: `option` names the budget (`maxNodes` or `maxDepth`) and `limit` is the number the caller
gave (C2-M-114, C2-T-080). HTML nested past the engine's own depth limit (616) is always refused, and the parse stops
there: the error is `ImportLimitError` when the part read by then exceeds a budget, else `ImportInputError`. An unknown option throws `CarveOptionError`. The package root `@markup-carve/carve` accepts
`from: 'html'` and `from: 'bbcode'` (C2-T-076). For `markdown`, `gfm` or `djot`, import `importDocument`
from `@markup-carve/carve/import` instead.

Strict Markdown import may escape text that GFM import leaves bare. For example, the strict Markdown rendering
of strike-like text can yield `\~\~gone~~ https://example.com` in Carve source; GFM recognizes the strike
construct and has different output. Compare the returned `source` bytes when updating old import snapshots.

Attributes on a Djot footnote definition have no Carve spelling. djot.js drops them, and each one is reported as
`import-attribute-dropped` with the `sourceLine` and range of the attribute line.

A Djot block attribute applies only to the next block in its own container (carve#7402). djot.js 0.3.2 carries a
pending attribute past the close of a div, quote, list item, definition or footnote onto the next block outside; the
importer drops it at the close instead. A group that a container close, a blank line or the end of the document leaves
without a block is reported as `import-attribute-dropped` with `foreignType` `block_attributes`, ranging from its `{`
to the end of its line. A group that sets no class, id or key, such as comments only, is not reported.

Spaces and tabs after the destination of a Djot link definition are dropped (carve#7495). djot.js 0.3.2 reads such a
line as text. `[r]: /u ` and an indented `/v` on the next line define `/u/v`.

On the command line:

```sh
carve import --from markdown README.md > README.crv
carve import --from gfm --math equations.md > equations.crv
carve import --from gfm --highlight --superscript notes.md > notes.crv
carve import --from djot notes.djot > notes.crv
carve import --from bbcode post.txt > post.crv
carve import --from html --adapter word export.html > export.crv
carve import --from html --list-table page.html > page.crv
```

## Construct records

GFM diagnostics also assess each construct with a source line, fidelity, severity and confidence. Loss diagnostics remain in the same array. With `constructs: true`, a Markdown, GFM or Djot import also lists what
it read, so a host can show a receipt for each construct:

```js
import { importDocument } from '@markup-carve/carve/import'

const { constructs } = importDocument('**Hello**', { from: 'markdown', constructs: true })
// [{ construct: 'strong', node: 'strong', status: 'preserved', range: { startOffset: 0, endOffset: 9 } }]
```

Each record names the construct as its library does (a micromark token type such as `strong`, `atxHeading` or
`codeFenced`, or a djot.js node tag such as `emph`), the Carve node type it imports as, and its range in UTF-8 bytes
of the input. Records come in input order. The status is decided per node type: the constructs that import as a type
are `preserved` when the tree holds exactly as many nodes of that type and no diagnostic names the HTML element the
type is read from; otherwise every one of them is `unverified`. Emphasis inside an image's alternative text, for
example, has no node in the tree, so the emphasis records of that import are `unverified`.

HTML and BBCode imports give no records: their diagnostics already point into the input.

## How it works

HTML is the one import hub. Markdown and GFM are rendered to HTML with micromark (CommonMark 0.31, `cmark-gfm`
0.29.0.gfm.13), Djot with djot.js 0.3.2, and BBCode with the engine's own BBCode reader. The 0.2 HTML importer
(`spec/0.2/import-html.md`) reads that HTML, and the writer spells the tree. None of the routes walks a foreign
syntax tree, so every format gets the same tree rules.

The hub step adds what library HTML cannot carry on its own:

- Raw HTML of Markdown and raw content of Djot stay raw nodes, with their format.
- A tight list stays tight when an item holds a second block (`data-carve-tight`, C2-M-033).
- Markdown frontmatter (YAML or TOML), opt-in math (`$x$`, `$$`), container directives and GitHub alerts
  (`> [!NOTE]`) become frontmatter, math, admonitions and divs.
- A Djot list that starts at `0` keeps its start, and the section ids djot.js generates are left to the
  Carve renderer.
- Djot reads with the parser fixes of djot.js main that 0.3.2 lacks: a blank line detaches block attributes, an
  escaped `$` before a code span is text, brackets before an invalid attribute block stay text, a task list ends
  where its bullet changes, and a delimiter inside a link destination closes no emphasis outside the link.

The libraries' own line breaks around tags are not reported as whitespace normalization, and the diagnostics of
the HTML importer name no byte range, since the HTML they point into is not the caller's input.

## What differs from the 0.1 importers

In a GFM abbreviation definition, a code span that crosses a quote or list line now follows GFM's code-span rules.
The container prefix is removed, the line ending becomes a space, and an extra authored space after a quote marker
remains. The 0.1 importer could split code inside a list quote or drop that extra space. GFM also removes one space
from each end of a padded code span. The 0.1 importer kept both original spaces in some multiline definitions;
the 0.2 import keeps the GFM content instead.

A Djot footnote label defined twice keeps only its last definition, the one djot.js renders. The 0.1 importer wrote
both, and Carve renders the first.

Measured over the CommonMark 0.31 (652 examples), GFM (648) and djot.js (253) test suites, each route rendered
by its own engine and compared with the suite's HTML (`import/scripts/hub-gaps.ts`):

| Suite | Same as reference, 0.1 | Same as reference, 0.2 |
|---|---:|---:|
| CommonMark | 574 | 568 |
| GFM | 561 | 546 |
| Djot | 191 | 190 |

The remaining differences are known losses of the 0.2 language, not of the hub:

| Construct | Result | Why |
|---|---|---|
| A loose list with one item | tight | A list of one item is tight (C2-B-062, C2-M-033). |
| A Djot definition list with paragraphs | the description is written bare | `definition_list` has no spacing. |
| An empty heading | dropped; reported `import-structure-repaired`; at the root of a Djot document the report is `structure-unspellable` | It needs content (C2-M-069, C2-W-116). |
| A paragraph after the first block of an item in a tight list | `<p>` | A paragraph is bare only as the first block of a tight item (C2-H-034). |
| A link title that holds a line break | the line breaks become spaces, reported `import-whitespace-normalized` | A link tail stands on one line (C2-I-069). |
| A code span whose value starts with a space and a backtick, as ``` `  ``  ` ``` | the edge spaces are lost, reported `field-unspellable` | A space between the delimiter and a backtick is padding (C2-I-016, C2-W-077). |
| An unclosed Djot verbatim at the end of a paragraph | one backtick stays as text, a longer run is dropped | A code span needs content (C2-M-069, C2-W-116). |
| Spaces at the start or end of a Djot paragraph | removed | A paragraph holds no edge whitespace (C2-M-018, C2-I-002). |
| Djot reference links and definitions | inline links with the same target and title | HTML holds the resolved link (C2-M-050). Markdown and GFM keep the reference form. |
| A code fence info string after the language | dropped, reported `import-attribute-dropped` with its range (carve#7851) | HTML keeps the language only (C2-M-030). |
| Djot smart punctuation | the glyph as text | HTML holds the glyph, not the kind or the source (C2-A-098). |
| A Djot ordered list delimiter `(1)` | `.`, reported `import-element-mapped` once per list | Carve has no such delimiter; `)` is kept. |

## BBCode

BBCode is read by the engine, not by a library, with the tag set of the 0.1 `bbcodeToCarve`:

| Tags | Carve |
|---|---|
| `[b]`, `[i]`, `[u]`, `[s]`, `[sup]`, `[sub]` | strong, emphasis, underline, strike, superscript, subscript |
| `[c]`, `[icode]`, `[code]`, `[code=LANG]` | code and code blocks; a leading `=` of the language is cut |
| `[url]`, `[url=...]`, `[email]`, `[img]`, `[youtube]` | links and images; a YouTube id becomes a link to the video |
| `[quote]`, `[quote=...]` | block quote; the attribution is a `name (date) #id` caption |
| `[list]`, `[list=1]`, `[list=a]`, `[*]` | bullet and ordered lists |
| `[table]`, `[tr]`, `[th]`, `[td]` | table; a first row of header cells is the head |
| `[hr]`, `[spoiler]`, `[center]`, `[left]`, `[right]` | thematic break, a `spoiler` div, an aligned div |
| `[color]`, `[size]`, `[font]` | their text |
| `[noparse]` | its content as text |

An unknown tag keeps its content and is reported with `import-element-mapped`. An unclosed known opener and a stray
closer stay visible with their brackets. Styling wrappers retain their content and report the discarded style; unsupported
quote fields also produce a diagnostic. An input over `BBCODE_MAX_INPUT_LENGTH` (262144 UTF-8 bytes) throws `BbcodeInputTooLargeError`,
an `ImportInputError`. Bytes that are not valid UTF-8 throw `ImportInputError` too; `carve import --from bbcode` refuses
them as `import-input-invalid` with status 2.
