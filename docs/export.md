# Exports: Markdown, plain text and ANSI

`@markup-carve/carve/export` writes a Carve 0.2 tree as Markdown, as plain text, or as text styled with ANSI escape
sequences for a terminal. It is an entry of its own: `@markup-carve/carve` never loads it.

Each format has one call. It takes a tree from `parse` (or one that `validateTree` passes) and returns the text and
the losses of the run in one result. The tree is not changed.

```ts
import { parse } from '@markup-carve/carve'
import { toAnsi, toMarkdown, toPlainText } from '@markup-carve/carve/export'

const tree = parse('= Notes\n\nSee *this* and </#Notes>.\n')
const markdown = toMarkdown(tree)
if (markdown.output !== '# Notes\n\nSee **this** and [Notes](#notes).\n') throw new Error(markdown.output)
if (toPlainText(tree).output !== 'Notes\n\nSee this and Notes.\n') throw new Error('plain')
if (!toAnsi(tree).output.includes('\x1b[1mthis\x1b[0m')) throw new Error('ansi')
```

## Options

All three calls take the same options, `toMarkdown` also takes `headingShift`, `social` and `roundtrip`, and `toAnsi` also takes `useColors`.
An unknown option is refused with
`CarveOptionError`.

| Option | Default | Effect |
|---|---|---|
| `smartTypography` | `true` | Writes the glyph of smart punctuation (`–`, `…`, `“`); `false` writes the characters as typed. |
| `strictLosses` | `false` | Throws `CarveExportError` (with `diagnostics` and `suppressedDiagnostics`) instead of returning a result that lost something. It counts every loss, also those `maxLosses` does not keep. |
| `maxLosses` | `100` | Keeps the first losses in `diagnostics` and counts the rest in `suppressedDiagnostics`; the output does not change. Replaces the 0.1 `maxRenderLosses` (C2-H-205). |
| `urlPolicy` | `{}` | `{ deny }` or `{ allow }` lists of schemes. A denied destination is written empty and reported. |
| `profile` | `full` | `article`, `comment`, or `minimal` degrades constructs outside the profile before export and reports each degradation. This works for all three targets. |
| `extensions` | `[]` | Registered extension definitions, as the render option takes them. The quote glyphs of `smartQuotes()` apply while `smartTypography` is on: `{ extensions: withExtensions(smartQuotes({ openDoubleQuote: '"', closeDoubleQuote: '"', openSingleQuote: "'", closeSingleQuote: "'" })).extensions }` writes straight quotes and keeps the other substitutions. The CLI passes its `--extensions` here. |
| `headingShift` | `0` | Markdown only: moves every heading down by 0 to 5 levels, as the render option does. A level above 6 is written as `######` and reported once as `heading-shift-above-6`. `toPlainText` and `toAnsi` refuse it, whatever its value (C2-H-209). |
| `social` | none | Markdown only: writes a mention or a tag as a link where the option gives it a URL, as the render option does. |
| `roundtrip` | `false` | Markdown only: carries flattened containers in HTML comments ([below](#differences-to-the-01-writers)). |
| `useColors` | `true` | ANSI only: `false` keeps terminal layout, including heading rules and table borders, without SGR color or style sequences. The CLI spelling is `render --to ansi --no-color`. |

## Losses

`diagnostics` holds entries of the `render-loss` channel, each with the pointer of its node (`path`) and, where the
tree has positions, its byte `range`. The codes:

| Code | Target | What was lost |
|---|---|---|
| `markdown-container-flattened` | markdown | a div: its blocks are written without the container |
| `markdown-caption-flattened` | markdown | a caption: written as a paragraph after its host |
| `markdown-attributes-dropped` | markdown | the attributes of a block |
| `fence-title-dropped` | markdown | the title of a code block without a language |
| `raw-html-escaped` | markdown | raw HTML, written escaped so it cannot become live markup |
| `table-header-row-demoted`, `table-header-cell-demoted` | markdown | a header row or cell after the first row |
| `markdown-abbreviation-dropped` | markdown | an abbreviation definition that no abbreviation uses, left out |
| `markdown-metadata-dropped` | markdown | a metadata block that is not the leading frontmatter of the document, left out |
| `list-style-dropped` | markdown | an ordered list style other than decimal |
| `table-span-flattened` | all | a cell spanning rows or columns |
| `raw-format-dropped` | all | raw content in a format the target does not write (ANSI shows it dimmed instead) |
| `ruby-flattened`, `editorial-comment-flattened` | plain, ansi | ruby annotations in parentheses, an editorial comment as text |
| `destination-denied` | all | a destination the URL policy denies |
| `include-unresolved` | all | an include that was not expanded, written as its source line |
| `derived-text-budget` | all | abbreviation expansions and cross-reference labels past the derived-text budget |
| `heading-shift-above-6` | markdown | a heading that `headingShift` moved above level 6, written at level 6 |
| `profile-construct-degraded` | all | a construct outside the selected profile, written in its degraded form |

## What Markdown cannot express

The Markdown target is CommonMark with the GFM tables, task lists, strikethrough and footnotes, as in 0.1.

- Underline, superscript, subscript, highlight, insertions, small caps, ruby and abbreviations are inline
  HTML: `<u>`, `<sup>`, `<sub>`, `<mark>`, `<ins>`, `<span class="smallcaps">`, `<ruby>`, `<abbr>`.
- An abbreviation definition is left out. Each use carries the expansion in its `<abbr>`, so a used definition is no
  loss; one that is never used is reported as `markdown-abbreviation-dropped`. Markdown read back into Carve therefore has no
  definition, and a use of the term added to the Markdown file later gets no expansion.
- A leading frontmatter, the first block of the document, becomes the frontmatter of the file. Any other metadata block
  is left out and reported as `markdown-metadata-dropped`, each one of an included file too. A later block never moves to
  the top.
- Deletions are written `~~d~~`, as strikethrough is. Either becomes `<del>` where the tildes would not read back, such
  as beside another deletion.
- A code span is written with backticks. It becomes `<code>` beside another code span, and in a table cell where it
  holds `\|`, which GFM readers split differently. The GFM import reads the `<code>` that the export writes as a code span.
- Admonitions and directives write their title as a bold line and then their blocks; a div does the same and is
  reported. A definition list writes each term as a bold paragraph followed by its descriptions.
- Headings have no ids. A link or cross-reference to a heading uses the slug GFM derives from the heading text. Some
  headings get another anchor than on GitHub, as in 0.1: a footnote, an emoji shortcode and raw HTML add nothing to it, an
  image adds its alt text, and a reference without a definition adds only its label.
- A caption follows its host as a paragraph; a figure group writes each panel's caption emphasized and its own
  caption bold at the end.
- A line block joins its lines with hard breaks. Math is `$x$` or `$$x$$`.
- Two lists in a row keep apart by alternating their bullet (`-`, `*`) or delimiter (`.`, `)`).
- An item number past 999999999 is written as `1`: a marker holds nine digits, and Markdown counts from the first item.
- A footnote label keeps its spelling where GFM reads it. One with a space, a bracket, a backslash, a backtick, `&`,
  `<` or `>`, one longer than 999 characters, and one GFM would take for another, such as `A` beside `a`, is written
  as `note_1`, `note_2` and so on. Of two such labels the note that is referenced first keeps its own (C2-N-098).

## The writer registry

The exports register on the writer registry under the reserved targets `markdown`, `plain` and `ansi`. No other
writer may take those names. `toMarkdown`, `toPlainText` and `toAnsi` are the direct export calls.
For a dynamic target, `registerExports(createWriterRegistry())` gives the writer registry the three exports,
and its `write` call refuses an unknown target with a message listing the known ones. The command line uses
those same targets (`carve render --to markdown|plain|ansi`). `EXPORT_TARGETS` lists the three export formats,
and `exportWriters` holds their writers for a host that registers one of them.

```ts
import { createWriterRegistry, parse } from '@markup-carve/carve'
import { registerExports, toPlainText } from '@markup-carve/carve/export'

const writers = registerExports(createWriterRegistry())
if (writers.targets().join() !== 'html,carve,markdown,plain,ansi') throw new Error(writers.targets().join())
if (toPlainText(parse('*a*')).output !== writers.write('plain', parse('*a*')).output) throw new Error('plain')
```

## Differences to the 0.1 writers

On the 0.1 corpus, for every document the upgrade tool rewrites with unchanged HTML, the 0.2 exports write the same
text as the 0.1 writers for about 92% of the documents in Markdown and 97% in plain text and ANSI. What differs is
intended:

| Node type | 0.2 export | Reason |
|---|---|---|
| `xref`, `link` to a heading | the resolved text, as in HTML | 0.1 left some references unresolved that its HTML resolved |
| `caption_number` | the number the caption takes | 0.1 wrote `#` where its HTML wrote the number |
| `text` (Markdown) | `_` and `[` are escaped by fixed rules | 0.1 decided them on the written line; both read back as text |
| `footnote` | definitions in source order, the first of each key | 0.1 ordered some definitions differently |
| `heading` (ANSI) | the rule takes the grapheme width (spec 0.2 C2-W-119) | 0.1 counted code points |
| `autolink` | the text as written, `mailto:` kept where the source had it | 0.1 dropped `mailto:` from the shown text |
| `abbreviation_def` (Markdown) | left out; reported where it has no use | 0.1 wrote the line, which Markdown readers show as text |
| `frontmatter` (Markdown) | written only where it leads the document; any other block is left out and reported | a later block describes a part of the document, not the whole file |
| `list_item` (Markdown) | an empty item writes its bare marker | 0.1 kept a trailing space |
| `strong`, `emphasis`, `strike`, `delete` (Markdown) | the HTML element where a run beside a symbol or emoji does not flank for cmark-gfm, CommonMark 0.31 and micromark alike | 0.1 wrote `a😀**!b**`, which GitHub reads as literal asterisks |

The opt-in `roundtrip` option carries flattened colon-fence containers in HTML comments containing their canonical Carve opener and closer. GFM import restores admonition carriers. Other container carriers remain comments when imported by the current 0.2 GFM importer. Inside an admonition, the exporter leaves out unsupported inner carriers and reports their loss so that GFM import can still restore the admonition.
