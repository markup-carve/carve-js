# Changelog

All notable changes to carve-js are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
This project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Releases up to 0.1.6 are in [CHANGELOG-0.1.md](CHANGELOG-0.1.md).

## [Unreleased]

## [0.2.6] - 2027-01-02

### Fixes

- Markdown, GFM and Djot files with CRLF line ends import in linear time. A file that starts with `---` and never closes it could take seconds at 20 lines and hang at more. The same applied to a link definition between two indented code blocks (#7100).
- An image that spans lines is no longer lost in a long paragraph with many unclosed notes or delimiters (#7107, markup-carve/carve#8723, markup-carve/carve#8743).
- `lint --fix` keeps the document when it moves the line options of a code fence. The attribute line could land in a heading or definition above, or start a second list item. It now also fixes fences in task items and footnotes. Check headings, ids and lists in files that `lint --fix` changed this way (#7112).
- `lint --fix` writes `{*car*}s` for `**car**s`, repairs marks around an abbreviation, keeps a byte-order mark, and goes on when one plus bullet cannot be fixed. Aligned lists in a quote no longer give `uneven-list-indent` (#7086, #7090, #7091).
- `renderDiff` marks every change of a table: rows that are merged away, later bodies and edited captions. Long tables compare much faster (#7111).
- `renderDiff` marks a change inside an included file. Before, the new text appeared without a mark. With `roundtrip`, it writes one template for a run of definitions, as `render` does (#7091, #7092, #7102).
- Headings of included files are numbered and appear in the table of contents. Reports name the included file and the place in it, and long chains of included files no longer end in an internal error (#7086, #7087, #7090, #7091).
- `carve flatten` and the writer handle an included file inside a list, quote, div or note: its definitions move behind the block, an emptied body keeps a comment, and a div keeps its number of colons (#7105, #7108).
- A report path that leads to an included file is refused before anything is written (#7094, markup-carve/carve#9003).
- A quote directly behind `=` opens also in front of punctuation, as in `path="./data"`. Re-check pinned HTML with such quotes (#7094, markup-carve/carve#8989).
- Extension renderers nest at most 256 calls. A renderer that returns its own node gives its fallback and a report instead of a crash (#7094).
- A table row keeps its cells when a code span closes in the row attribute, or when the attribute holds an escaped pipe (#7072, #7088, #7090).
- HTML import: a `<br>` in code is a line feed or a space and no longer joins two lines. A raw span that stands alone in a list item or quote no longer shows its tags as text, and a footnote section keeps its place (#7087, #7091, #7102).
- Markdown and GFM import: a byte-order mark no longer breaks the first task list, alert or autolink, and a table row with too many cells is reported (#7084, #7090, #7100).
- Markdown export: a title without a destination, a false header report, a span mark that joins nothing, email addresses in plain text and fences around code in lists are written right. A leading `---` no longer reads as frontmatter (#7083, #7085, #7090, #7091, #7100).
- Markdown export leaves out abbreviation definitions and metadata blocks behind the start of the document, and reports what is lost. `--strict-losses` can now refuse documents that passed before (#7085, #7086).
- ANSI export writes a tab in a table cell as a space, so the borders line up (#7085).
- The autolink extension reads the scheme of a bare address in any case (#7085).
- The writer keeps more of a supplied tree next to a part it cannot write, and reports each loss once, at the node that is lost. `carve fmt` keeps a long line block fence that is never closed, hard breaks at the start of a caption and at the end of a leaf label (#7083, #7086, #7089, #7090, #7091, #7095, #7101, #7102, #7103, #7104).
- Under the `comment` profile, refused links are written as text that stays text, and references to removed headings are no links (#7090, #7091, #7104).
- The mark of a resolved heading reference survives tree JSON, so host transforms keep the class of `headingReference()` (#7109).
- The line about escaped raw HTML comes from the render itself, so it also covers included files (#7089).
- `broken-crossref` no longer recommends an id that only a snippet value has (#7098).
- CLI help: `fix --help` no longer lists `--llms`, `git` is listed, and `git diff --help` prints its help. `carve render FILE | head` ends quietly (#7072, #7086).
- BBCode that is not valid UTF-8 is refused. `fixEdits` takes the options of `fix` (#7072).
- The library runs without `TextEncoder.encodeInto`, `isWellFormed` and `toWellFormed` (#7088, #7091).

### Improvements

- A table cell can span rows and columns at once: `^` below the first column of a wide cell, then `<` for each further column. Before, this `^` was text, and lint reported it (#7097, markup-carve/carve#8906).
- An include can name a section with letters outside ASCII, as in `{{ a.crv #Übersicht }}` (#7097, markup-carve/carve#9010).
- The HTML import keeps the text of every `<code>` in a `<pre>` and reports other text there (#7097, markup-carve/carve#8933).
- `carve import --from gfm --directory` finds the headings that links such as `#intro-1` mean on GitHub (#7094, markup-carve/carve#8832).
- Tables with one lossy cell, tables whose caption needs a repair, and documents with unexpanded includes are written or parsed faster than in 0.2.5 (#7086, #7096, #7099, #7101).

## [0.2.5] - 2026-12-31

### Fixes

- HTML import and the writer no longer put an attribute line such as `\{widths=,30}` as visible text above a table. It happened in 0.2.4 when a column without a width or alignment stood before a column that has one. The writer leaves such a list out, and the report names the table's `columns` field once. Remove the line from files that 0.2.4 wrote (#7077, #7078).

## [0.2.4] - 2026-12-31

### Breaking

- The package requires Node.js 20.19 or later. `entities`, a dependency of `parse5` 8, needs that version. On Node.js 20.0 to 20.18, npm warns at install, and installing fails with `engine-strict`. Update Node.js before you update the package (#7015, #7049, #7056).
- One expansion reads at most 1,000 includes, refused ones counted too. Past the cap an include stays unexpanded and `include-budget` reports it. The `count` include option lowers the cap and cannot raise it, so split a document that needs more (#6919, markup-carve/carve#8821).
- Reading a tree refuses a registered extension node that lacks a required slot, such as `carve.tabs` without `tabs`. For `carve.tabs` and `carve.tab` this holds without the extension registered too. Add the slot to stored trees that omit it (#6833, #6864).

### Fixes

- A straight quote behind a colon or an equals sign closes when a space, the end of the text or closing punctuation follows, so `"Note:"` no longer ends in an opening quote. Re-check pinned HTML with such quotes (#6862, markup-carve/carve#8734).
- An image keeps percent signs in its alt text, also over several lines, behind an unclosed note and in a long paragraph. Images and notes read the same behind any number of unclosed openers (#6759, #6772, #6783, #6798, #6800, #6817, #6824, #6830, #6836, #6843, #6851).
- A `+` region keeps the attached description lists, lazy lines, comments and quote captions of its target. A standalone `+` ends a code fence or comment block that opens left of the item's content column (#6704, #6710, #6714, #6727, #6740).
- A task box below a marker-line `+`, a caption below bracketed alt text and a table cell with a tab behind its alignment mark read as written. An escaped pipe before a brace block no longer closes a table row (#6699, #6781, #6976).
- Snippets expand once in the caption of an include, deep snippet chains render without overflowing the call stack, and a snippet copy inside an extension keeps its content, attributes and languages (#6675, #6676, #6781, #6788, #6802, #6814, #6832).
- Included content follows the render profile. A profile that refuses raw HTML used to leave a raw block that stood directly in an included file. Included footnotes keep one backlink in their last paragraph, and includes in the definitions outside a selection expand (#6922, #6930).
- Under the comment profile, the text of a refused link follows the profile inside another link too, and keeps its notes (#6944).
- An extension written as its fallback keeps its attributes, language and direction on a wrapping `<div>` or `<span>`. The standard renderers write the direction and language of a node and drop reserved attribute names with a report (#6770, #6802, #6810, #6823, #6832, #6842, #6864).
- The panel of a tab carries the authored id, classes and other attributes of its tab, so a link to the tab has a target (#6967, markup-carve/carve#8880).
- A reference's language wins over the language of its link definition (#6866).
- List tables keep the notes in their cells and their caption where a profile refuses the extension, and resolve their references in every export (#6831, #6937, #6942).
- An `img` fence with `{inline}` writes its alt text as the accessible name of the SVG (#6964).
- A transform can return the node it claimed as a child without overflowing the stack, references and diagnostics follow the view of the active extension, and each copy of a repeated extension has its own reports (#6689, #6776, #6947).
- The index links a term of a snippet definition where the snippet is used, finds footnotes and headings in the right file, and counts everything it writes against its size budget (#6842, #6860, #6868, #6882, #6888, #6890, #6914).
- With `strictLosses`, a render is refused on every loss, also when `maxLosses` is 0 or a claim transform failed (#6986).
- Tree equality compares every `colspan` and `rowspan` that no span mark decides, so an edit that adds a span no longer gives an empty source patch (#6978).
- The writer uses the same rules as the parser for delimiters, brackets, line starts, code runs and punctuation, and adds a backslash only where the text needs one. Text that five default lint rules report keeps exactly one escape. Re-check pinned `carve fmt` output (#6666, #6667, #6670, #6671, #6673, #6680, #6706, #6712, #6719, #6723, #6729, #6752, #6756, #6767, #6794, #6804, #6816, #6863, #6899, #6902).
- `carve fmt` adds no backslash before a star or slash directly behind a mention, a tag, or an abbreviation, where it cannot open (#7053).
- The writer keeps your spelling of captions, titles and other inline slots where it reads back. Where nothing else reads back, it escapes the punctuation of the affected text in one step instead of dropping a node (#6685, #6690, #6747, #6775, #6850, #6865, #6867, #6872, #6875, #6876, #6893).
- A line comment stays on its own line, behind openers and in captions, and is left out and reported in a line block. Formatting no longer moves the lines of a braced comment (#6808, #6811, #6877, #6895).
- A line break in a pipe table cell is written as a continuation row, and HTML import keeps a `<br>` in such a cell as a hard break. A row whose breaks would add more than 10,000 empty cells gets spaces, with a report (#6853, #6874, #6931, markup-carve/carve#8738).
- The writer puts an empty comment into an empty list item, description or term, so the list around it reads back. Blank blocks and line breaks in front of the content no longer end the list (#6844, #6884, #6913, #6928, #6933, #7031, #7039).
- A blank line in a code span is written as spaces, with a report, instead of breaking the span (#6916).
- The writer keeps a heading whose content starts with a line ending, also one split over several nodes, and leaves that line ending out. It leaves out and reports a heading that holds only nodes that write nothing, such as an annotation without pairs (#7051, #7055).
- An inline extension is written in its source form only where that form reads back in its place, and as its fallback otherwise. A field without a spelling no longer costs the whole extension (#6750, #6795, #6940, #6941).
- A supplied `colspan` without span marks is written as at most 1,000 columns, with a report. Rendering one costs time by the size of the tree, not by the count (#7022, #7024, markup-carve/carve#8946).
- The writer reports each lost node, field, line break and text once, at its own place in the tree. Losses beside another loss, behind a line comment, in line blocks and in the document's own fields used to go unreported (#6713, #6742, #6812, #6818, #6828, #6854, #6889, #6891, #6894, #6903, #6949, #6969, #6976, #6987, #7014, #7026, #7035, #7041, #7046).
- It also reports lost references, mentions and tags that an equal one elsewhere hides, and the losses in a caption below a section or behind a lost block (#7019, #7043, #7045, #7047, #7059).
- Table losses are reported at the cell, comment, group or span that is lost, not at the whole table, also where a code span joins two cells. A cell that reads back is not reported (#6858, #6880, #6946, #6950, #6953, #6960, #6992, #7000, #7002, #7013, #7023).
- Text beside a lost node keeps its escapes and no longer reads back as a link, a raw node, a comment, an arrow or an attribute (#6834, #6897, #6905, #6908, #6912, #6921, #6935, #6939, #6945, #6954, #6955, #6956, #6989, #6991, #7007, #7011, #7012, #7017, #7025, #7034, #7050).
- Links, copied citations and copied extension sources stay in place beside another loss, or have a report (#6981, #7021, #7027, #7032, #7037).
- `carve fmt` no longer escapes and reports the items below a first list marker whose only content is a carriage return. Only the lost carriage return is reported (#7061, markup-carve/carve#8978).
- A table cell that holds only soft breaks is written as an empty cell, so a second `carve fmt` gives the same source (#6983).
- `comment-in-reference-label` follows the parser: it reads code spans, notes, images and wrapped lines before it reports a comment (#6715, #6743, #6748, #6749, #6755, #6757).
- Lint checks joined table cells by their source, reads the fallback of an extension in link text, and reports extra words on a CSV or TSV table fence. `formatWithDiagnostics` lists parse findings in source order. Lint control comments and the checks of colon fences follow the source when an extension drops or moves part of what it claims (#6730, #6766, #6776, #6792, #6900, #7069).
- `deprecated-separator-row` no longer reports a row below a head, a colon between hyphens or a no-break space, and it reads a row with an attribute block, and a comment or continuation row above it. A wide row of hyphens with one other cell no longer takes exponential time. `comment-splits-table-row` also reports a comment below the first line of a table that starts a list item, a description or a footnote (#7057, markup-carve/carve#8881).
- `carve fix` leaves out a fix that would break a reference or that another fix turns into code, and keeps stacked fence attributes and a lone dot in its list item (#6665, #6927, #6976, #7048).
- With `djot-plus-bullet` on, `carve fix` rewrites every `+` bullet of a list with uneven markers and a `+` bullet that holds a pasted Markdown table (#7063, #7065).
- `carve upgrade` handles more 0.1 files that it used to leave unwritten: bare underlines at a paragraph's edge, list and footnote marks, collapsed references whose text changes, arrows beside quotes, and unused footnotes. Two rules that write the same text are no conflict (#6785, #6791, #6896, #6912, #6966, #6971, #6973, #6975).
- `renderDiff` marks changed captions, attributes, emptied paragraphs, unresolved references and content outside the profile, and keeps included and shifted headings in their place (#6711, #6723, #6818, #6823, #6842, #6864, #6912, #6920, #6923, #6934, #6974).
- Markdown, plain-text and ANSI exports give each footnote of an expanded document its own label. Markdown export replaces a label that GFM does not read with `note_1`, `note_2` and so on (#6917, #6977, #6984, markup-carve/carve#8823, markup-carve/carve#8900).
- Markdown export writes the right anchor for repeated headings and for headings with footnotes, and no empty lines for dropped content. The exports keep links, list items and code that a reader would merge or lose (#6901, #6904, #6909, #6977, #6982).
- HTML import reads two unpaired low surrogates in a row instead of refusing the document, and reports exact ranges for text before an unfinished tag. The dependency `parse5` moves to 8.1.1, which fixes [GHSA-wp8c-jm64-5g84](https://github.com/advisories/GHSA-wp8c-jm64-5g84) (#7015, #7049).
- With `parse5` 8, the end tag of an SVG or MathML element no longer closes it while an HTML element inside it is open, as the HTML Standard says. For `<svg><title><b>x</title>y</svg>`, what follows stays inside the SVG (#7015, #7049).
- Markdown, GFM and Djot import keep a code span directly before an HTML tag, references around tags, literal term and div openers, and the escape behind a footnote label. They report an empty heading and a Djot `(1)` marker that is lost (#6664, #6799, #6827, #6898, #6911, #6962, #6968, #6974).
- BBCode import finds the closer of a code tag behind a literal bracket and reads many open brackets in linear time (#6974, #6979).
- `--output` keeps its file when a run is refused, and keeps an input of the same name when the run has no result for it (#6990, #6994, markup-carve/carve#8913).
- Snippets nested up to the snippet limits export to Markdown and render in diffs instead of ending in a `RangeError` (#6707, #6988).
- A report path that leads to an input, to `--output` or to the other report is refused with status 2, also through a link. Before, the report replaced that file (#7073, markup-carve/carve#9001).

### Improvements

- The optional `tableChart` extension draws a bar, line or pie chart from a pipe table and keeps the table below it as the accessible data (#7001, #7066, markup-carve/carve#8921).
- The new lint rule `markdown-table-separator-row`, on by default, reports the separator row of a pasted Markdown table when every cell has three or more hyphens. `deprecated-separator-row` stays a migration notice for the shorter runs, and the two never report the same row (#7057, markup-carve/carve#8881).
- Word and Google Docs paste reads CSS page breaks as page breaks and keeps CSS comments, snippet copies and section headings around them (#6809, #6827, #6841, #6871).
- GFM import resolves links to repeated headings by their GitHub anchor (#6918, #6925).
- `lintWithDiagnostics` returns the findings with the number of include failures held back (#6679).
- HTML import names the `listTable` option where it flattens the blocks of a table cell (#6886).
- Repeated openers, comments, claimed divs, wide tags, deep nesting and tables with many losses are read, written and linted in linear time or refused early (#6720, #6782, #6791, #6840, #6938, #6943, #6997, #7010, #7036, #7042).
- Ordinary files parse and format at about the cost of 0.2.3, with less work in rendering, lint and `carve fix`. Tables where both a cell and the caption need a repair still format slower than in 0.2.3 (#6669, #6678, #6717, #6803, #6819, #6873, #6887, #6924, #6980, #6985, #7058, #7064, markup-carve/carve#8781).
- The guides match the engine on commands, fix rules, strict losses and import results, and cover BBCode import, alignment, loss and symbol options (#6697, #6957).

## [0.2.3] - 2026-12-18

### Fixes

- GFM import keeps indented paragraph text, footnote calls, and renamed table notes in order (#6615, #6616, #6617).
- Editing a table preserves untouched rows and comments inside continued rows (#6619, #6621).
- Diagnostics use original byte counts and highlight denied URLs, escaped destinations, and fields lost during formatting. Lint handles initial byte order marks and unusual line separators (#6624, #6625, #6626, #6628, #6630).
- The writer preserves escaped punctuation, literal hyphens, image descriptions, and multiline code. It identifies lost links, wrappers, and blank lines (#6629, #6631, #6644, #6646, #6648).
- The writer keeps stanza code lines and stanza continuations inside quotes and list items, and reports lost stanza code, multiline stanza math, and a missing child of a split block group once, at the lost node (#6657, #6658, #6659, #6660).
- Parsing respects list depth limits, hard breaks after carets, and trailing attributes on div and code fences (#6632, #6634, #6640).
- Lint flags comment-like emphasis only when literal stars appear at both ends (#6635, #6637).
- The Git merge driver keeps local line anchors, deletions, and shared replacements, and reports a replacement that overlaps a deletion as a conflict (#6650, #6655).
- `carve upgrade` keeps 0.1 fence, quote, note, term, and table code boundaries, and leaves an unresolved wrapped reference literal instead of refusing or changing the output (#6651, #6652, #6653, #6654).

### Improvements

- Enable Git diff and three-way merge drivers for Carve documents (#6636).
- HTML round trips preserve frontmatter and later metadata blocks with their attributes (#6633).
- Style checks are opt-in, and six lint checks use more context (#6641).
- Repeated HTML rendering and parsing malformed attributes require less work (#6639, #6643).

## [0.2.2] - 2026-12-14

### Fixes

- Markdown export keeps the same tree after a literal bang before a link, a list item starting with a thematic break, a URL backslash, a code-first item, and nested star marks (#6590, #6591, #6588).
- The writer retains code runs and reports each loss across adjacent code, text, and hard breaks. It also keeps caption escapes and breaks, leaf-attribute openers, and continued image alt lines. Fix and import move recognized fence line options to attributes (#6607, #6604, #6596, #6597, #6552, #6589, #6600).
- GFM import keeps table note repair out of frontmatter. Djot import preserves raw-only list paragraphs, quote boundaries, unresolved destinations, indented code, and terminal fence blanks in containers (#6611, #6564, #6555, #6553, #6554, #6599).
- HTML import preserves escaped output, authored definition language keys, and table-cell alignment from CSS declarations. Word and Google Docs paste keep inherited styles, and unsafe paste nodes are guarded (#6594, #6583, #6592, #6606, #6605).
- Import and lint report dropped fence metadata, BBCode blocks flattened inside inline tags, and empty Djot class groups accurately; include flattening follows declared AST slots (#6585, #6581, #6608, #6580).
- The 0.1 upgrade writes the original characters for a changed arrow run, and lint reports findings inside claimed divs. AST comparison preserves context through nested values, and rule-specific lint pairs follow the spec (#6593, #6546, #6578, #6586).

### Improvements

- `carve merge --keep-layout` retains the source layout of unchanged content in `ours` (#6584).
- Typed tree builders create common paragraphs, headings, lists, tables, links, and code blocks (#6587).
- HTML import can map effective alignment to opt-in classes; Word lists and Google Docs styled paste become semantic Carve content (#6601, #6598, #6613).
- `carve COMMAND --help` explains each command and flag, safe GFM chat import uses fewer instructions, and math import no longer pulls in unused KaTeX code (#6563, #6566, #6579).
- Djot attribute import compatibility is checked against 592 preserved 0.1 outputs (#6561, #6562).

## [0.2.1] - 2026-12-12

### Breaking

- Parse, layout, import and migration results now expose their tree as `tree` rather than `document`. Update consumers before moving their engine pin (#6276).
- The finite tree fields `Marker.char`, `Marker.style`, `Marker.delimiter` and `Task.mark` now use literal unions instead of `string` (#6275). `Diagnostic.code`, including import diagnostics, now uses the exported `DiagnosticCode` union; tree refusal codes are typed (#6278, renamed in #6400).
- A `+` at column 0 directly below a list item or quote now attaches the following block to that item or quote instead of staying paragraph text; escape it as `\+` to keep it literal. Lint reports `plus-attach` and `fix` writes the plus-free form; a sibling block after the attached block ends the attachment (markup-carve/carve#7679, #6316, #6439).
- The Carve writer and `fmt` place escapes by the shared escape procedure of the specification, so some backslashes move or disappear; re-check pinned writer output (#6230, #6244, #6282, #6297, #6332).
- `importDocument` with `strictLosses: true` now throws `CarveRenderError` (`render-loss`) on a loss instead of returning a tree with error diagnostics; `allowLosses` still exempts codes (markup-carve/carve#7720, #6338).
- Every public error extends the new abstract `CarveError`, with `readonly` fields and closed `reason` codes; prose moved to `message`, `CarveTreeError.code` became `reason` and `CarveInputError` keeps `profile` and `limit`. Reason codes and fields follow the specification's error table: tree, patch, layout, option and merge errors use the new codes, and `ImportInputError` and `ImportLimitError` carry `from`, `reason` and `option`. See [Migrating errors in 0.2.1](docs/api.md#migrating-errors-in-0-2-1) (#6400, #6414, #6415).
- `carve import` no longer fails a file for a field or node the writer cannot spell: it writes the nearest source, reports the loss on standard error and exits 0. Pipelines that relied on exit 1 pass `--strict-losses`; a `writer-refused` repair failure still exits 1 (markup-carve/carve#7524, #6411).
- Editor snapshots are deeply read-only; copy a value before editing it (#6299). `writeDocument` checks options against the literal target name in TypeScript (#6321).
- Public types settled for the 0.2.x line: `includes` is `IncludeResolver | IncludeConfig | null`, `allowLosses` and `platforms` take `RenderLossCode` and `LintPlatform`, `fixableRules` is `RuleId[]`, `FixResult.applied` is a plain record, `fixEdits` and upgrade edits return `SourceEdit` (`startOffset`, `endOffset`, `replacement`; `FixEdit` is removed), upgrade record ranges count UTF-8 bytes, `Diagnostic.code` is open to codes later releases add, and `lint` takes only a string or a `prepareLint` handle. See "Migrating to the settled public types in 0.2.1" in [docs/api.md](docs/api.md) (#6402).
- The root entry drops `tryRenderHtmlStreaming` and `StreamOutcome` (use `render`, or `createStreamingSession` for appended input; markup-carve/carve#7842), `flatten` and `Flattened` (`carve flatten` keeps the feature), `LayoutEntry` (pass the `SourceLayout` of `parseWithLayout` as `layout`) and the `NodeHandlers` type; node types are now an explicit list. The root `importDocument` reads `from: 'bbcode'`, both `importDocument` calls take UTF-8 bytes (ill-formed bytes throw `ImportInputError`), HTML-only options on BBCode throw `CarveOptionError`, and the shipped types no longer declare a global `structuredClone` overload for trees (#6401, #6409).
- `validateLayout` leaves the root entry: `write`, `writeWithDiagnostics` and `writeDocument('carve', ...)` check a supplied `layout` themselves and throw `CarveLayoutError` (was `CarveOptionError`) for a malformed record. The named slots of an extension node are ordered by its declaration (#6401, #6419).
- Sessions and tree tools settled: `createIncrementalLintSession(options)` replaces `new IncrementalLintSession(options)` and refuses bad options at once, `EditorSnapshot.ast` is now `tree`, the streaming snapshot tree is read-only, and every tree tool takes `ReadonlyDocumentNode`. See "Migrating sessions and tree tools in 0.2.1" in [docs/api.md](docs/api.md) (#6404).
- Public calls check their arguments and leave caller values unchanged (#6403). `render`, `renderWithDiagnostics`, `renderWithDocumentTransforms` and `renderDiff` resolve a copy of an unfrozen tree instead of filling in its ids and destinations, and `renderDiff` always checks its options and trees. `parseWithLayout` honors `positions: false`; `createEditorSession` refuses it. `stringOffsetOfByte` refuses an offset outside the source, `isUrlAllowed` refuses a policy the `urlPolicy` option refuses, `encodeTree`, `encodeEnvelope` and `includeDependencies` validate the tree, and `DEFAULT_DENIED_SCHEMES` is frozen. Migration: read resolution fields from `parse` or `renderView` rather than from a tree after `render`, and pass offsets in `0..utf8Length(source)`.
- Tree contract 3.0: node identity is a core `id` field on every node instead of `data["carve.identity"]`, `astVersion` is `"3.0"`, and readers refuse 2.x trees. `migrateTree` and `carve migrate-ast` move stored ids; editor sessions, `mergeTree` and patches read `node.id`. `EditorSnapshot.identity` and `NodeIdentitySidecar` are gone (markup-carve/carve#7780, #6386, #6390, #6481).
- Extension renderers return an output node (`element`, `text`, `fragment`, `content` or `raw`) instead of an HTML string, and raw HTML needs `trustedRaw`. Every factory returns an `ExtensionBundle`, document transforms live on definitions, `tabNormalize` takes `{ width }`, and `ExtensionDefinition` drops `semanticKeys`, `quotes` and `apostrophe` (#6405, #6416, #6488).
- The command line: `--version` writes `carve-js 0.2.1`, a first argument that names a command is always that command, `carve fix` is its own command, `carve upgrade --json` counts UTF-8 bytes and uses kebab-case values, an empty or non-directory `--include-root` is refused up front, and uncategorized errors exit 70 (#6406, #6417, #6420).
- `lint` and `carve lint` list entries in source order, with the entries of an included file at its include (#6431).
- Every call refuses an option it does not read with `unread-option`; `renderDiff` no longer accepts `includes` (#6489).
- The inline spoiler keeps its content in `children`, so references inside it resolve, and a heading holding a spoiler gets an id that includes the spoiler text (#6497).
- The 0.2.1 public API settles the shared names (markup-carve/carve#8042, #6515). Root `tabsExtensions` and `tabsRenderer` are gone (use `tabs()` from `@markup-carve/carve/extensions`), as are `exportDocument` and `exportTargets` (use `toMarkdown` or a registered writer, and `EXPORT_TARGETS`). The root `ImportOptions` is `CoreImportOptions`, `RenderOutput` is `RenderResult`, `linkPolicy` takes `allow` and `deny`, source ranges use `startOffset` and `endOffset` in `ByteRange`, cause codes are kebab-case, and labels are a checked `Labels` record. `UPGRADING.md` lists every change.
- Arrows follow the final rule of the specification (markup-carve/carve#8096, #6534, #6538, #6539). `<=>` is now text (0.2.0 rendered ⇔), `<->` stays text, and a bar run longer than a long arrow stays text. The long arrows `--->`, `<---`, `<--->`, `===>`, `<===` and `<===>` render ⟶ ⟵ ⟷ ⟹ ⟸ ⟺ as six new `smart_punctuation` kinds (`long_rightwards_arrow` and the others), so a `switch` over `kind` needs the new cases. `!=`, `<=` and `>=` next to `<`, `>`, `=` or `!` stay text, so `a !== b` no longer renders `≠=` (markup-carve/carve#8098).

### Added

- The opt-in `semanticSpan()` extension renders `[text]{q}` as `<q>` and a valued `cite` beside it as the quote's `cite` attribute (markup-carve/carve#7436, #6243).
- `renderDiff(before, after, options?)` writes a readable HTML change view with insertion and deletion markers; it matches `render(after)` apart from the markers, follows the render profile, keeps live ordinals of `data-value` items, and bounds the alignment work on large documents (markup-carve/carve#6274, #6238, #6453, #6455, #6459, #6460, #6464, #6466, #6469, #6530).
- Restored from 0.1: `mergeTree` and `carve merge`, version 2 source patches, reversible tree patches with `summarizeTreeChanges`, the table preservation report, and BBCode import with ranged loss reports. Change summaries pair cross-parent moves, and `mergeTree` reports moves across an insertion gap and moved-then-deleted nodes as conflicts (#6284, #6306, #6309, #6310, #6361, #6382, #6384).

- Append-only streaming sessions and incremental lint sessions now support editor updates; streaming snapshots track full-context HTML changes (#6241, #6246, #6268, #6279, #6281).
- `smartTypographyTree` transforms a tree on request, including metadata fields of adjacent text nodes; `carve lint --llms` produces a compact rule summary (#6257, #6261, #6377).
- Lint warns about 0.1 semantic name forms such as `:abbr[...]` under `--upgrade` or a `carve: 0.1` declaration, and `fix` writes `[...]{abbr}` (#6383).
- Opt-in HTML and extension identifier prefixes, typed annotation range validation, and prepared parse diagnostics are available (#6248, #6259, #6260, #6258, #6252).

### Fixed

- A first CLI operand named `migrate`, `merge`, `portability` or `trace` renders an existing file of that name; removed-command guidance remains for missing paths (#6224, #6285). The Action now defaults to its matching engine version (#6224). The 0.1 flag spellings `lint --from-djot`, `--portable`, `--caption-hints` and `fmt`/`fix --stdout` stay removed with migration guidance (#6227).
- Mention-shaped brackets stay literal, extension title references resolve, and heading IDs named by raw HTML remain available (#6225, #6239).
- Djot import keeps a footnote after an empty heading, case-variant note IDs, authored heading targets and nested heading references; GFM table footnote calls keep their definition label (#6203, #6262, #6264, #6265, #6127).
- The writer handles escaped attribute quotes, Stage B escape procedures and caption gaps; supplied caption marks are cleared before numbering (#6247, #6244, #6282, #6277). A loss whose spelling splits across parsed nodes is reported at the following atom (#6293).
- Semantic cite lint checks the outer span, and inline attribute and cross-line slash lint rules report their findings (#6250, #6280).
- Header breaks, caption cross-references, task names, and U-448/U-216 comment-before-image upgrades are preserved (#6256, #6269). Unexpected Djot import errors retain their causes (#6271).
- HTML import counts replaced figure attributes, validates reference carriers, and joins the text a line break leaves in a table cell at every depth (#6301, markup-carve/carve#7723, #6338).
- Loading `@markup-carve/carve/import` no longer patches the host's Djot or micromark instances (#6308).
- Parsing a document without a column-0 `+` costs no more instructions than 0.2.0, and `lint` and `fix` drop a second tree walk and a whole-document bracket scan (#6344, #6345).
- BBCode import drops an empty `[c]` or `[icode]` on the direct route, as the HTML route does (#6346).
- A supplied table derives its span counts from its span marks again, and an imported count on a cell that no mark joins stays (markup-carve/carve#7738, #6349).
- GFM import keeps a shortcut reference when the line after it looks like a definition but continues a paragraph (#6131).

- The writer and `fmt` keep the 0.2.0 output again where the new escape procedure had added, moved or lost backslashes: snippet definitions, line blocks with mixed marks, brace lines below escaped fences, lines that open a block, and long runs of braced spans (#6428, #6434, #6445, #6451, #6463, #6471, #6503).
- The writer places escapes correctly for braced closers and openers, tags beside braces, line-start markup, comments and table cells with hard breaks, and `fmt` output is stable on a second pass (#6364, #6368, #6392, #6421, #6422, #6426, #6432, #6438, #6441, #6443, #6446, #6450, #6457, #6468, #6478, #6493, #6498, #6501, #6502, #6507, #6514, #6518, #6522).
- Markdown export keeps nested emphasis as star marks when text or punctuation separates it from the outer mark (#6510, #6519, #6523).
- GFM import keeps table and footnote labels beside lazy lines, loose quoted lists after notes, shortcut references before odd brackets, image references with linked descriptions, and comment runs that open a list item paragraph (#6353, #6354, #6355, #6357, #6396, #6398).
- Djot import keeps note order after an empty comment span, points image references to a heading at its id, reads CRLF as one line ending, pairs note-call attributes by position, and treats an escaped brace as text (#6352, #6363, #6366, #6399, #6425).
- Import keeps an authored comment that looks like an internal placeholder, a BBCode block tag inside a table cell, and shared BBCode, Djot and GFM list forms; HTML import places implied elements at the token that caused them (#6375, #6376, #6391, #6433, #6467, #6529).
- A table placed by span counts uses up a row span on every row it covers (markup-carve/carve#7707, #6362).
- An unclosed note keeps counting toward the inline depth limit, and a cross-reference degraded by a profile counts toward the derived-text budget (#6444, #6470).
- Extension fallbacks resolve their references, and output attributes may start with an underscore (#6527).
- Lint checks empty brace blocks behind non-span hosts once per candidate, masks attribute blocks when pairing brackets, and places findings in snippet copies at the authored source (#6371, #6528, #6387).
- A list marker without the quote mark below a quoted list in a description or footnote stays a lazy line of the quoted item instead of ending the description or footnote (C2-B-020, markup-carve/carve#7636, #6242).
- Heading extensions preserve unresolved reference and cross-reference text when a render profile omits the target heading (markup-carve/carve#7562, #6234).
- `<==>` renders ⇔ instead of ⇐ followed by `>` (#6534).
- Lint `deprecated-bare-highlight` and `fmt` no longer pair the `=` of `<=>`, `>=>`, `<=<` or `=>=` as a legacy highlight mark (markup-carve/carve#8109, #6540).
- The writer keeps a code span whose later line would open a block, writing a space for each line feed it cannot spell and reporting `field-unspellable`. It keeps a first paragraph that would read as another block by starting the output with a blank line, keeps links whose text holds a backtick, and no longer reports a code-value loss in a loose list that keeps the value (markup-carve/carve#7991, markup-carve/carve#8090, markup-carve/carve#8091, #6531, #6536, #6537).

### Improvements

- HTML renders can opt into cross-reference number, title and full display forms with `xrefDisplay: true` (markup-carve/carve#6807, #6236).
- Trees accept declared host-supplied `carve.identity` node ids; patches and editor sessions retain ids on surviving or uniquely matched nodes (markup-carve/carve#6806, #6237).
- `renderView(input, options)` and `carve ast --view render` return the resolved tree before document transforms, with snippet copy origins; lint reports and fixes headings whose generated id changes with a snippet (markup-carve/carve#7414, #6232).
- Under `roundtrip`, HTML carries a reference's definition attributes in `data-carve-ref-attrs` and the importer restores them (markup-carve/carve#7441, #6329).
- Append sessions reuse unchanged locally resolved blocks instead of resolving and rendering the whole document again (#6322, #6326).
- The package declares itself side-effect free, so bundlers drop an unused import entry (#6312).
- Rendering with extensions, abbreviation-heavy documents, CLI renders without includes, GFM prose import, lint attribute scans and the writer's escape rounds do less work on large inputs (#6418, #6424, #6524, #6394, #6373, #6429, #6492, #6506, #6508, #6516, #6517).

## [0.2.0] - 2026-12-04

This release makes the package the Carve 0.2 engine: the 0.2 API moves to the package root, the `carve` command is the 0.2 command line, and `carve upgrade` rewrites 0.1 documents.

### Breaking

- The package is the Carve 0.2 engine and reads Carve 0.2. The 0.1 root API (`renderHtml`, `carveToHtml`, `carveToCarve`, `lintCarve`, `markdownToCarve` and the rest) is replaced by the 0.2 calls (`render`, `format`, `lint`, `importDocument`, ...). [docs/api.md](docs/api.md) maps each 0.1 value and type to its replacement or says it is gone.
- `./node` exports the 0.2 `fileSystemResolver`; `DEFAULT_MAX_FILE_BYTES` is gone (the `maxFileBytes` option lowers the cap), and `allowAbsolute` now defaults to `true`: an absolute include path inside the root is read unless `allowAbsolute: false` is passed.
- `./prettier` formats with the 0.2 `format`. New entries: `./extensions` (the standard extensions, formerly root exports), `./import` (Markdown, GFM, Djot and BBCode import), `./export` (Markdown, plain text and ANSI) and `./upgrade`.
- The `carve` bin is the 0.2 command line. `render --markdown`, `--plain` and `--ansi` become `render --to markdown|plain|ansi`, `migrate` becomes `import`, and `merge`, `portability` and `trace` are removed; [docs/cli.md](docs/cli.md) maps every 0.1 command and flag. `carve upgrade` rewrites 0.1 documents into 0.2.
- `dist/carve.iife.min.js` (the `carve` global, `unpkg` and `jsdelivr`) exposes the 0.2 root entry.
- The GitHub Action drops the `from-djot` and `portable` inputs, and the pre-commit hooks `carve-lint-from-djot` and `carve-lint-portable` are removed: 0.2 has no Djot divergence lint. Turn the `djot-` lint rules on with `carve lint --rules` instead.
- `sourceFingerprint` now uses SHA-256 and returns a `sha256:` value instead of the 0.1 `fnv1a64:` value. Recompute any stored fingerprints before comparing them with 0.2 results.

### Fixes

- HTML import keeps line breaks and references in stanzas, alt text that wraps, image-only captions, whitespace in link destinations and titles, the edge space of a span, a snippet use inside a dropped element, and a `lang` that is no language tag (#6217, #6214, #6188, #6176, #6170, #6140, #6139, #6130, #6123, #6120, #6114, #6095).
- HTML import ignores reference carriers it cannot use, reads a line break in an attribute value as a space and `rowspan="0"` to the end of the row group, reports whitespace lost at the line ends of a line block, and no longer refuses a file for its document `lang` or `dir` (#6197, #6180, #6174, #6159, #6135, #6108, #6093).
- Markdown and GFM import keeps task boxes in any container, complete and authored links, references and note calls in table cells, footnotes and the blocks around them, comments behind nested lists, and lazy lines that start with an HTML tag (#6216, #6185, #6160, #6157, #6152, #6150, #6148, #6126, #6122, #6115, #6109).
- Markdown and GFM import reads CRLF files with HTML blocks and no longer refuses a file for references or note labels that Carve cannot spell (#6184, #6158, #6141).
- Djot import keeps block attributes, div names, links and headings marked like footnotes, span edge whitespace and list spacing, reads link definitions that end in spaces or tabs, and reads repeated headings in linear time (#6213, #6211, #6198, #6196, #6163, #6161, #6154, #6105, #6104).
- The `non-descriptive-link-text` lint also checks formatted text and `aria-label` (#6136).
- Import keeps 0.1-compatible Markdown and GFM forms, including abbreviations, link destinations, alerts, table cells and reference carriers; HTML import keeps empty items and source-owned losses (#6060, #6056, #6016, #5999, #5997, #5971, #5969, #5942, #5895, #5896, #5885, #5872, #5847, #5849, #5706, #5704).
- Markdown and text exports preserve headings, list structure, titles, alignment, inline marks, footnotes and roundtrip carriers; loss reports name unsupported spans (#6061, #6042, #6032, #6022, #6012, #5990, #5973, #5972, #5968, #5943, #5929, #5928, #5884, #5883, #5877, #5876, #5874, #5873, #5869, #5866, #5841, #5752).
- The canonical writer keeps escaped delimiters, references, block ownership and complete loss reports through repair and read-back; repeated work is bounded on large documents (#6078, #6077, #6068, #6058, #6044, #6038, #5998, #5976, #5970, #5963, #5964, #5954, #5922, #5914, #5748, #5806, #5805, #5804, #5803, #5798, #5797, #5796, #5784, #5772, #5769, #5746, #5743, #5740, #5733, #5731, #5730, #5727, #5724, #5718, #5714, #5710, #5707, #5705, #5703, #5699).
- Lint and diagnostics report source-owned positions, profile exclusions, reference losses and fence or attribute findings accurately (#6086, #6018, #6017, #5871, #5857, #5793, #5783, #5756, #5745, #5744, #5742, #5736, #5725, #5702).
- Parsing and rendering preserve leaf extensions, table cell line endings, invisible comments, captions, headings, TOC entries and smart punctuation (#6080, #6073, #6070, #6067, #6050, #6033, #6023, #5933, #5859, #5800, #5791, #5778, #5768, #5728).
- Tree and tooling APIs accept declared annotation data and envelope declarations, keep schema fields within their modes, and count byte-order marks in source positions (#5764, #5726, #5720, #5717).
- Diagram fence titles, CSV include columns and rendering of ordinary text remain correct while complexity and shared limits are enforced (#6024, #5955, #5792, #5780, #5763).
- HTML import preserves endnotes, figures, links, images, comments, source-owned whitespace and diagnostics, including content inside sections and node-budget limits (#6085, #6081, #6079, #6066, #6064, #6040, #6037, #6028, #6025, #6020, #5868, #5912, #5918, #5911, #5886, #5880, #5862, #5842, #5831, #5765).
- GFM import restores reference, footnote, table, list, math and autolink behavior from 0.1, and bounds work on long spans and common tables (#6051, #6036, #6013, #6009, #6008, #6005, #6004, #6003, #6001, #5992, #5965, #5958, #5956, #5951, #5949, #5948, #5941, #5940, #5937, #5934, #5932, #5927, #5925, #5924, #5923, #5919, #5897, #5888, #5870, #5867, #5865).
- Djot import keeps authored labels, attributes, nested links, notes, descriptions, fences and source boundaries (#6074, #6075, #6069, #6065, #6063, #6057, #6052, #6043, #6034, #6021, #6019, #6011, #6010, #6002, #5993, #5978, #5967, #5966, #5957, #5959, #5881, #5930, #5916, #5915, #5882, #5875, #5858).
- BBCode import retains tight lists, strike text and catalog diagnostics (#5926, #5892, #5762).
- Upgrade repairs refused fence closers and line-block comments, and explains changes to paragraph continuations, images and sigil spans (#6084, #5864, #5770, #5741, #5722).
- Import and lint retain spellable reference forms, endnote content, line endings, math and 0.1 dialect options while reporting source losses at the changed node (#6090, #6091, #6088, #6089, #6087, #6082, #6083, #6072, #6071, #6047, #6046, #6000, #5995, #5991, #5977, #5975, #5974, #5913, #5900, #5860, #5856, #5851, #5802, #5786, #5767, #5757, #5713, #5711, #5709).

- Imported line blocks bound repeated copies of inline elements (#6137).
- GFM and Markdown export preserve ordered task boxes, inline footnotes, pipes, and escaped raw HTML (#6111, #6132, #6142, #6186).
- HTML rendering keeps thematic breaks, and import keeps continued image alt text spellable (#6118, #6215).
- Extensions keep claimed captions, marked titles, heading references, and document scope (#6195, #6200, #6202, #6210).
- The canonical writer preserves escapes, captions, inline text, and block boundaries through read-back (#6119, #6134, #6138, #6144, #6149, #6155, #6156, #6162, #6171).
- Parsing, rendering, and source metadata retain typed openers, index text, and ordinary labels (#6107, #6110, #6175).
- Djot import preserves caret paragraphs outside tables (#6220).

### Improvements

- Read glued div names, reject inline extension names ending in `-` or `_` and extensions behind an unescaped colon, and accept empty attribute blocks after inline extensions (#6055, markup-carve/carve#7271).
- Parse, render, write and import Carve 0.2 leaf extension lines (`::name[label]{attrs}`), with block leaf matchers (#6060, #6061, markup-carve/carve#7274).
- Render options `softBreak` (`newline`, `space`, `br`), `allowLosses` and `maxLosses` (default 100), also read by the HTML `importDocument` of the root entry; the command line takes `--soft-break` (C2-H-203 to C2-H-205).
- `positionOf(source, offset)`: the line and column of C2-T-041 for a UTF-8 byte offset.
- `diffTree`, `applyPatch`, `sourceFingerprint`, `treeFingerprint` and `CarvePatchError`: a JSON Patch over the encoded tree, refused when the tree fingerprint differs or the result does not decode; `carve diff [--json]` writes it.
- `@markup-carve/carve/upgrade`: `upgrade(source, { edits })`, the 0.1 to 0.2 upgrade with its report and, on request, the edits as byte ranges with their upgrade rows (#5054).
- `@markup-carve/carve/prettier`: a Prettier 3 plugin on `format`, with `carveAlignTables` and `carveNormalize` (#5063).
- `VERSION`, `SPEC_VERSION`, `NODE_TYPES`, `headingId(text, options)` and `includeRegion(text, name, { code })` (#5059); `includeDependencies(tree, { ranges: true })` gives each directive's byte range.
- `fileSystemResolver(root, { maxFileBytes, allowAbsolute })` from `./node`.
- A resolved reference link or image carries its definition's `tooltip` in the tree, next to `href` or `src` (C2-A-115, markup-carve/carve#6973, #5785). HTML output is unchanged.
- `codeBlockRenderer(node, defaultHtml)` render option for a host syntax highlighter; a result that is neither a string nor `undefined` throws `CarveOptionError` (C2-H-207).
- `prepareLint(source, options)` parses once for lint and exposes the resolved `document`; `lint(prepared)` reuses that parse (#5766).
- `importDocument` from `./import` takes `math`, `highlight` and `superscript` for Markdown and GFM (all off by default, as the 0.1 dialect flags were) and `preserveHeadingIds` to keep the anchors of a published page; the command line takes `--math`, `--highlight` and `--superscript` (#5861, #5878, #5893).
- The exports take `maxLosses` (#5891), `toAnsi` takes `useColors: false` and the command line `render --to ansi --no-color` (#5863), and the Markdown export links a mention or tag that the `social` option resolves (#5901).
- The 0.2 `carve` program brings back 0.1 commands: `carve flatten` writes a document with its includes expanded, `carve fix` (also `carve lint --fix`, with `--write`) rewrites Markdown and Djot habits to the replacement their lint rule names, and `carve upgrade --migrate` respells references that miss their target only by case. `-o/--output` on `render`, `fmt`, `import` and `flatten`, `--strict` on `render` and `lint`, and `lint --ignore FILE-ID` are back too. See [docs/cli.md](docs/cli.md).

### Known issues

- `carve fmt` output, including where escapes go, can differ between engines and may change in any 0.2.x release; pin the exact version where CI runs `carve fmt --check` (markup-carve/carve#6579).
- A task item without text gets an unnamed checkbox (markup-carve/carve#6928).
- HTML import of deeply nested lists takes superlinear time before the depth limit refuses them (markup-carve/carve#7563).

## [0.1.17] - 2026-11-12

This patch release restores the 0.1.15 speed of `carveToHtml` on nested lists after a blank line and fixes the position-free writer around comments in list items.

### Fixes

- `parse`, `lintCarve` and `carveToCarve` are faster on plain prose and on paragraphs with inline attributes again: a paragraph line no longer pays for a code-state scan and host probe it never reads, and bare-pair tables cover only the markers a paragraph holds. Prose was about 3x and attributes 6x to 11x slower in 0.1.16 (#5027, #5021, #5022).
- `renderCarve` keeps the blank line between a delimited comment and a paragraph in a list item when the AST carries no source positions, so the comment no longer joins the paragraph on readback (#5012, #5013).
- A tab-led `{%` or `{` run is measured at its per-frame column in every container, so a run whose continuation misses that column is refused and kept as text instead of dropped (#5008, markup-carve/carve#5874).
- `carveToHtml` renders a list with a blank line before a nested list on its fast path again, as a loose list, instead of sending the document through the full parser; that shape was up to 25x slower in 0.1.16 (#5016, markup-carve/carve#6026).
- `renderCarve` writes an erased `%%` line under the container prefix it wrote for the line's host, so a comment after a re-indented nested list (a task item, a shifted quote) stays in the item that owns it, and an authored comment column no open item takes is kept (#5014, #5017, #5018, #5019).
- Paragraphs with inline attributes parse at about the 0.1.15 speed: a closer scan builds its bare-pair tables only when it reads them, and only for openers that can close before an attribute run (#5022).
- A document with `%%` comments parses faster: the comment pass skips its ownership walk when no line can be erased, and `carveToCarve` parses the source and its candidate once each instead of twice (#5028, part of #5023 and #5024).
- `parse` and `carveToHtml` spend less time in the block ownership walk, the erased-line restoration and the paragraph attribute tracker; rendering `large.crv` peaks at about the memory of 0.1.15 again instead of 1.58x (#5029, #5025, partly #5020).

## [0.1.16] - 2026-11-12

This release follows the spec rulings of the last two weeks: one attach rule for `+`, comment lines erased before layout, refused brace runs read as text, native table headers in the writer, and a large authoring lint set.

### Breaking

- A refused block-position `{` or `{%` run claims no lines: its opener is text and later lines read normally. A multi-line run inside a container takes no lazy lines, and the writer and Djot import escape a refused run as ordinary text (#4888, markup-carve/carve#5830).
- `+` attachment follows the merged ownership table, and a `+` inside a `+`-attached colon block is text (#4814, #4828, #4927, markup-carve/carve#5700, markup-carve/carve#5923).
- A colon line without a term opens no description span, and a term on a list marker line counts as a definition entry (#4882, #4884, markup-carve/carve#5841).
- The November 9 rulings apply to rendered abbreviation boundaries, region markers between list items and editorial comments before failed bracket attribute tails (#4813).
- The HTML importer reads only `data-carve-*` carriers; `data-djot-*` names are ordinary attributes, and the old lint input aliases are gone (#4844, markup-carve/carve#5735).
- Plain text writes nothing for a cell a span covers: `| Summe netto | < |` is `Summe netto`, not `Summe netto |` (#4732, markup-carve/carve#5546, CARVE-P11-082).
- `+` follows one attach rule in every host. A refused `+` is a literal character, continuation markers attach forward only, and a consumed `+` leaves no node (#4035, #4362, #4396, markup-carve/carve#4409).
- A list item or description emptied by its `+` is written with the `{empty}` sentinel (#4387, #4390).
- Single-line comments and other invisible lines are erased before layout, and a paragraph made only of braced comments is dropped (#4364, #4190, markup-carve/carve#5012).
- A `---` opener on the first line claims frontmatter through end of file when it has no closer (#4366, markup-carve/carve#5016).
- `carve fmt` writes every thematic break as `***`; the new `thematic-break-spelling` hint names the other spellings (#4290, markup-carve/carve#4973).
- `carve fmt` writes native `|=` table headers, including empty aligned cells and spanned head rows (#3825, #4281, #4303, #4372).
- Spaced thematic breaks such as `- - -` are read, and an indented one interrupts a paragraph (#4212, #4315).
- A code fence opener always interrupts a paragraph (#3992, markup-carve/carve#4018).
- A definition term is read as one line (#4229).
- Letter list markers such as `a.` need two spaces after the marker (#4191).
- Mention and tag names need an ASCII letter (#4196); bare emphasis uses Unicode word guards (#4185).
- Short arrows are no longer substituted (#4183), and parenthesized `c` and `r` stay text (#4178).
- A class value is split into class tokens, and a typed block merges its classes once (#4013).
- Each glued attribute block may wrap, and a glued run counts as one physical line (#4186, #3998).
- The inline rulings apply: a guard counts where it stands, an unclosed run takes the block, an empty brace group is characters, bare inner delimiters pair as ruled (#3969, #4192, #4036).
- The `raw-block-syntax` lint rule is retired (#4200).

### Fixes

- Semantic values pass the authored-value scheme probe before they become HTML `title` or `datetime` attributes (#4812, markup-carve/carve#5663).
- Brace and comment runs are measured from their written columns in every host, stay in their container, and hold block-shaped and `%%%` lines only while the run is valid (#4749, #4751, #4752, #4766, #4774, #4775, #4776, #4778, #4793, #4843, #4849, #4851, #4852, #4855, #4856, #4859, #4861, #4862, #4863, #4864, #4865, #4866, #4868, #4869, #4870, #4871, #4876, #4883, #4885, #4887, #4893, #4897, #4900, #4901, #4902, #4903, #4906, #4908, #4910, #4918, #4921, #4940).
- Footnote and note `+` lines, losing duplicates, refused followers and quoted note bodies keep their authored owner (#4690, #4699, #4703, #4704, #4706, #4707, #4711, #4712, #4720, #4725, #4726, #4728, #4730, #4731, #4743, #4744, #4746, #4748, #4785, #4789, #4791, #4797, #4819, #4839, #4875, #4894, #4915, #4924, #4951).
- Lists, descriptions and quotes keep their items, siblings, looseness and trailing comments across refused `+`, open fences and comment-only runs (#4698, #4710, #4716, #4723, #4737, #4739, #4757, #4758, #4767, #4773, #4780, #4781, #4782, #4783, #4889, #4891, #4933, #4936).
- Attached fences, line blocks and verse close at their own closers and keep their payload (#4714, #4734, #4735, #4738, #4762, #4763, #4770, #4771, #4794, #4822, #4825, #4827).
- Tab-led lines are measured per frame in markers, ownership, code and verse (#4075, #4833, #4854, #4922, #4925, #4948).
- AST round trips keep erased comment lines, quote markers, transparent hosts and paragraph positions (#4691, #4692, #4694, #4695, #4696, #4697, #4831, #4841).
- AST spans: a note starts at its parent's content column, and host, fence and note spans end at source the author wrote (#4963, #4964, #4969).
- AST JSON round trips keep the last attribute write, and a heading extension receives the id written last (#4973, #4974).
- A description-hosted note keeps its first-block `+` follower, and an indented description starts at its owner's content column (#4972, #4977).
- Inline parsing keeps link tails, attribute runs after references and raw syntax, hard breaks after comments, smart quotes after attributed symbols and nested link attributes in their place (#4784, #4799, #4800, #4803, #4809, #4817).
- Body admonitions and figure note references are numbered in document order (#4801, #4811).
- HTML import reports authored attributes an endnote item cannot keep (#4850, markup-carve/carve#5747).
- Lint reports a refused own-line `+` with the new `refused-continuation-marker` hint, a losing note's marker-line `+` as `continuation-marker-refused`, and an unclosed code fence a host ends at its opener (#4845, #4942, #4950).
- Markdown import drops a destination with a denied scheme and reports where each one was dropped (#4985, #4991, #5000).
- Markdown import reads reference definitions in footnote bodies, list items and item quotes, and ends footnotes, quotes and lazy lines, as cmark-gfm does (#4992, #4994, #4995, #4996, #5001, #5002).

- Lists, descriptions, quotes and attached blocks keep their intended owner and boundaries across nested fences, blank lines, lazy text and continuation markers (#4522, #4523, #4525, #4548, #4571, #4576, #4577, #4581, #4583, #4587, #4591, #4598, #4599, #4603, #4605, #4609, #4610, #4611, #4612, #4616, #4617, #4618, #4619, #4621, #4622, #4625, #4630, #4631, #4634, #4636, #4637, #4640, #4641, #4642, #4643, #4644, #4645, #4646, #4651, #4652, #4653, #4655, #4657, #4662, #4667, #4668, #4670, #4674, #4676, #4677).
- Footnote and definition bodies keep later content, attachments and sibling blocks at their authored boundaries (#4503, #4510, #4514, #4538, #4542, #4544, #4549, #4550, #4556, #4564, #4565, #4568, #4573, #4584, #4590, #4592, #4593, #4632, #4633, #4638, #4654, #4659, #4669, #4678).
- Comment spans and verse blocks preserve their surrounding list, quote and paragraph structure (#4506, #4518, #4520, #4527, #4529, #4530, #4533, #4541, #4555, #4557, #4561, #4562, #4569, #4570, #4574, #4580, #4586, #4684).
- AST spans and source columns follow the authored positions of attached fences, comments, captions, tables and nested containers (#4500, #4513, #4521, #4552, #4553, #4578, #4589, #4672, #4675, #4683, #4686).
- Lint reports setext underlines in footnotes, overlapping table alignment and unclosed colon containers (#4515, #4526, #4563).
- Unresolved references preserve hard and verbatim line breaks (#4517).

- Formatting preserves canonical breaks, colon-fence spans, captions, table boundaries and source-sensitive readbacks (#4413, #4421, #4422, #4424, #4425).
- Comments, refused continuations and braced runs retain their owning container, follower and source columns (#4414, #4416, #4428, #4431, #4435, #4442, #4443, #4444, #4449, #4453, #4457, #4461, #4466, #4468, #4469, #4470, #4471, #4472).
- Markdown export preserves inline HTML attribute order, and Djot import keeps blanks and paragraph forms around nested lists (#4418, #4440, #4445, #4446, #4447).
- Includes and footnote output retain code blocks, comment indentation and the correct escape window (#4462, #4464, #4467).

- Footnote definitions, nested bodies and spans keep the correct owner and source positions across comments and open constructs (#4487, #4494, #4496).
- HTML Markdown alert import, absent description positions, consumed attribute output, quoted lazy attribute columns, definition-shaped code spans and unclosed colon fences retain their intended form and diagnostics (#4475, #4478, #4479, #4484, #4486, #4492).
- Bidi controls are stripped from rendered title and alt text (#4165).
- `+` attachment, first-block followers and continuation markers in lists, quotes, descriptions and notes (#3647, #3727, #3729, #3735, #3928, #3937, #3960, #3982, #4092, #4094, #4097, #4103, #4104, #4108, #4109, #4110, #4118, #4127, #4129, #4141, #4210, #4242, #4244, #4263, #4307, #4309, #4321, #4331, #4332, #4334, #4335, #4337, #4340, #4341, #4345, #4346, #4348, #4350, #4368, #4381, #4393, #4402, #4404, #4409).
- Comment lines, `%%%` spans and invisible lines keep their place and owner in every container (#3637, #3899, #3954, #3988, #4030, #4048, #4073, #4074, #4091, #4106, #4112, #4144, #4146, #4149, #4154, #4157, #4162, #4202, #4203, #4205, #4207, #4217, #4221, #4224, #4225, #4233, #4241, #4272, #4274, #4284, #4298, #4302, #4304, #4305, #4310, #4311, #4316, #4317, #4319, #4320, #4323, #4325, #4326, #4338, #4342, #4377, #4391, #4400).
- List, description, quote and task-item ownership, columns, lazy lines and looseness (#3598, #3603, #3617, #3618, #3620, #3623, #3624, #3625, #3630, #3631, #3639, #3652, #3664, #3723, #3725, #3736, #3759, #3776, #3783, #3786, #3792, #3795, #3799, #3803, #3826, #3848, #3858, #3874, #3945, #3958, #3964, #3977, #3978, #4037, #4056, #4057, #4070, #4072, #4076, #4077, #4079, #4080, #4082, #4084, #4087, #4088, #4089, #4090, #4093, #4099, #4102, #4113, #4114, #4115, #4117, #4125, #4128, #4131, #4133, #4134, #4136, #4137, #4138, #4139, #4140, #4150, #4153, #4158, #4161, #4168, #4177, #4179, #4189, #4197, #4209, #4213, #4245, #4249, #4253, #4262, #4264, #4268, #4271, #4291, #4299, #4313, #4328, #4329, #4339, #4344, #4347, #4351, #4352, #4361, #4369, #4379, #4389).
- Footnote and note bodies: lazy lines, marker-line items and fences, definitions and write-back (#3635, #3777, #3779, #3844, #3927, #3940, #3950, #4067, #4071, #4111, #4116, #4119, #4126, #4130, #4155, #4156, #4169, #4172, #4180, #4193, #4194, #4198, #4222, #4235, #4247, #4287, #4322, #4385, #4397).
- Inline pairing, attributes, links, images, captions, abbreviations and references (#3622, #3644, #3654, #3666, #3669, #3686, #3714, #3719, #3720, #3726, #3766, #3828, #3875, #3889, #3891, #3909, #3930, #3953, #3963, #3997, #4012, #4029, #4032, #4040, #4041, #4049, #4050, #4053, #4078, #4100, #4107, #4122, #4123, #4143, #4164, #4171, #4174, #4182, #4208, #4216, #4220, #4239, #4251, #4261, #4275, #4286, #4330, #4336, #4363, #4374, #4376, #4378, #4395).
- Tables: cell pipes, spans, delimited header and row counts, metadata and captions (#3646, #3649, #3693, #3827, #3906, #4028, #4038, #4042, #4043, #4046, #4060, #4061, #4081, #4083, #4105, #4124, #4147, #4159, #4160, #4163, #4166, #4195, #4388).
- The Carve writer: escapes, refused `+`, attribute slot order, task and note marker lines, tight lists and comment lines (#3947, #3955, #4039, #4062, #4063, #4066, #4068, #4095, #4145, #4152, #4170, #4176, #4215, #4234, #4324, #4343, #4383, #4410, #4411).
- Markdown import and export: emphasis pairing, quoted and empty items, tables, comments, escapes and continuation lines (#3621, #3681, #3682, #3683, #3684, #3685, #3687, #3688, #3689, #3690, #3698, #3716, #3717, #4277, #4279, #4280, #4282, #4283, #4285, #4288, #4292, #4293, #4301).
- Djot import: letter markers, marker lines, joined terms and descriptions (#4260, #4265, #4353, #4358, #4359).
- HTML output and roundtrip carriers: table row base, carrier order, list `+` tails, attribute case, quoted HTML blocks (#3619, #3728, #3768, #4064, #4314).
- Includes: figure groups, standalone code includes, region markers, malformed code includes, line ranges and loss reports naming the included file (#3700, #3713, #3934, #3974, #4058, #4059, #4142).
- Lint: BBCode wrappers, table marker padding, pending block attributes, heading targets, emphasis false positives, wrong-column `+`, overindented openers (#3634, #3642, #3648, #3854, #3870, #3872, #3962, #3965, #4051, #4175, #4236, #4318, #4349).

### Improvements

- A paragraph of lazy `{%` opener lines and a container's comment run parse in linear time (#4898, #4914).
- `carve lint` checks list markers below the content column in linear time (#4970).

- Parsing and formatting avoid repeated ownership walks, blank lookahead and escape readbacks (#4531, #4532, #4582, #4647, #4648, #4650, #4679).

- Formatting and lint avoid repeated readbacks, loose-list walks, escape searches and link-gap scans (#4432, #4437, #4438, #4439, #4441, #4458).
- Djot import and erased-line layout avoid rescanning nested sub-items, definitions and paragraph lines (#4448, #4450, #4452).

- Class attribute parsing remains linear, list position correction skips inline trees, and lint reuses the existing parse for colon-fence inspection (#4463, #4474, #4481).
- New authoring lint rules with suppression comments (`carve-lint-disable-next-line`, `carve-lint-disable-line`, `carve-lint-disable`, `carve-lint-enable`), opt-in rules through `--rule` and `enabledRules`, `--ignore` with `ignoredFiles` and `fileId`, `--caption-hints`, a `Hint` severity, and `filterLintWarnings` (#3746, #3796, #3840, #3975, #4183, #4212, #4290).
- Marked table includes select records and columns (#3806), and block code includes take captions (#3738).
- `carve trace` prints the block decision trace as JSON lines; the API exports `decisionTrace` and `decisionTraceJsonLines` (#3980).
- Markdown import reads GitHub alerts as admonitions and HTML comment blocks as Carve comments, and follows CommonMark 0.31 for info strings, declarations, labels, pointy autolinks and rejected definitions (#3869, #3951, #4181, #4252, #4270).
- The HTML importer's depth limit matches the parser's nesting cap (#4306).
- Block layout and inline scans stay linear on long whitespace runs, opener runs, heading closers and comment lines (#3981, #4027, #4045, #4269, #4399, #4407).

**Full Changelog**: https://github.com/markup-carve/carve-js/compare/0.1.15...0.1.16

## [0.1.15] - 2026-10-25

The parser adds progress and blocked task states. This release also follows recent import, writer and rendering rulings.

### Fixes

- Table header rowspans survive HTML import (#3590).
- Tabs remain content in empty link destinations and comments; Markdown destination parentheses and unmatched closers keep their intended text (#3583, #3575, #3545).
- The writer decides literal backslash spelling by reparsing (#3578, #3574).
- HTML import reads GitHub footnote markers and a lone plain `pre` class (#3542, #3566).
- Markdown import flattens HTML anchors inside link labels and behind longer raw span fences (#3553, #3573).
- Djot import recovers attributes with unsupported shorthand parts, and image styles with integral pixel dimensions survive import (#3546, #3560).
- Markdown conversion and the CLI report dropped titles on fences without a language (#3586).

### Improvements

- Task lists parse progress `[/]` and blocked `[!]` and preserve their authored states through AST and HTML paths. `[_]`, previously read as paused, is now an open alias (#3588).

## [0.1.14] - 2026-10-24

Carve 0.1.14 follows the spec 0.1.12 table, list, and wrapped attribute rulings. It also improves common parsing, rendering, and import paths.

### Fixes

- Table spans retain their intended header alignment, and padded lone span glyphs are read consistently without false diagnostics (#3520, #3525, #3526, #3532, #3533; markup-carve/carve#3573, markup-carve/carve#3576, markup-carve/carve#3586, markup-carve/carve#3587).
- Nested wrapped attributes close at the owning container column, and a separator below an over-indented term stays in that term (#3507, #3537; markup-carve/carve#3592).
- List items and descriptions keep blocks at their proper columns across empty nested items, comments, footnotes, lazy lines, and continuation markers (#3498, #3499, #3500, #3501, #3503, #3504, #3505, #3506, #3514; markup-carve/carve#3548, markup-carve/carve#3551, markup-carve/carve#3570, markup-carve/carve#3572, markup-carve/carve#3575, markup-carve/carve#3578).
- The writer preserves a literal plus below nested fences and writes fences after nested compact lists and quoted raw blocks at the right column (#3502, #3513).
- Markdown import keeps literal definition text, and Djot import preserves heading IDs through collisions and plain quote pairs after forced openers (#3511, #3517, #3519, #3522, #3524).
- HTML output escapes text consistently, and smart quotes close correctly after a trailing slash (#3491, #3496; markup-carve/carve#3555).
- Open constructs parse at their intended boundaries, included content reports accurate problems, and Markdown export reports lost structure (#3492; markup-carve/carve#3553).

### Improvements

- Common HTML output and documents with YAML frontmatter avoid unnecessary AST work (#3528, #3529).
- Wrapped lists, isolated items, inline text, destinations, and plain HTML output take less repeated work (#3478, #3481, #3485, #3486, #3487, #3488, #3493, #3494, #3508).

**Full Changelog**: https://github.com/markup-carve/carve-js/compare/0.1.13...0.1.14

## [0.1.13] - 2026-10-23

### Fixes
- An unclosed fence attached by a list `+` keeps a following list line as payload (`- +` / ```` ``` ```` / `- x`), and a sibling item holding only `+` ends its host quote before an unprefixed line (#3475, markup-carve/carve#3421).
- A nested item's wrapped attribute closed between the outer and nested content columns reads like the one-line form (`- a` / `  - b` / `    {.c` / `  }` / `para`) (#3474, markup-carve/carve#3421).
- A nested item's wrapped attribute block closed below its column reads like the one-line form, so a column-0 line after it leaves the list (`- a` / `  - b` / `    {.c` / `}` / `para`) (#3473, markup-carve/carve#3421).
- A wrapped attribute block that reaches no block after a blank line in a list item loosens the list like its one-line form (`- a` / blank / `  {.c` / `}` / `- s`) (#3472, markup-carve/carve#3421).
- A stacked quote `+` on a sibling item inside a host quote attaches any column-0 block after a lazy line of the previous item (`> - a` / `> b` / `> - > +` / `# h`), and after a wider div closer (#3471, markup-carve/carve#3421).
- A stacked quote `+` inside a host quote attaches any column-0 block after a heading, table, thematic break, invisible line or closed fence or div (`> # t` / `> - > +` / `# h`) (#3468, markup-carve/carve#3421).
- A stacked quote `+` on a sibling item inside a host quote attaches any column-0 block, not only a paragraph (`> - a` / `> - > +` / `# h`) (#3467, markup-carve/carve#3421).
- A stacked quote `+` inside a host quote folds an unprefixed list follower into its text (`> - > +` / `- s`) instead of leaving it after the list (#3465, markup-carve/carve#3534).
- A stacked first-block `+` takes a follower at the column of the quote that owns it at every depth (`- - > +` / `    b` attaches) and refuses an intervening quote's column (`- > > +` / `  b` reads `+ b`); `continuation-marker-refused` reports a document-level `+` before any block (#3464, markup-carve/carve#3421).
- `continuation-marker-refused` reports a document-level `+` before a sibling list (`q` / `+` / `- s`), a `+` in a quote at a column no container owns (`> q` / `>   +`), and a first-block quote `+` whose quoted follower starts right of its line (#3463, markup-carve/carve#3421).
- A stacked first-block `+` behind more than one list marker takes a follower only at column 0, its line's column or the column of a quote its first marker opens: `- - > +` / `  b` now reads `+ b` in the inner quote (#3462, markup-carve/carve#3421).
- A stacked `> - > +` inside a host quote takes a non-list block at document column 0 into its innermost quote, as `- > +` does at document level, instead of ending the quote (#3461, markup-carve/carve#3421).
- A stacked `> > +` opened on its own line in a list item, ordered item or description gives its follower to the inner quote, as at document level, instead of leaving an empty inner quote (#3454).
- A stacked `- > +` takes its follower only at column 0, the line's own column or the quote's column. A follower anywhere else leaves the `+` as quote text that the line folds into, as a letter would, and the lint reports it; a table at the quote's column now attaches to the quote, and a list follower no longer drops the `+` (#3460, markup-carve/carve#3421).
- `continuation-marker-refused` no longer reports a `> +` whose follower is a deeper quote line at its column, such as `> > q` / `> +` / `> > r`: the marker attaches that quote, which nests (#3459, markup-carve/carve#3421).
- A `> +` marker inside a list item reads like its top-level twin: `- > > q` / `  > +` / `  > para` gives the inner quote two paragraphs instead of folding the `+` into `q` (#3455, markup-carve/carve#3421).
- A quote-prefixed `+` needs one space after each `>`: `>+`, `>>+` and `>> +` read as text and get the `blockquote-marker-without-space` lint. A `> +` attaches a following quote to the item, description, note or inner quote at its column, and a refused `+` between a quote and a blank line is linted (#3452; markup-carve/carve#3421).
- Nested open fences end their spans at the last payload newline, along with their containing list items and lists (#3445).
- Unmarked table rows stay in an open quote paragraph, and blocks after a description note no longer keep a document tail inside the description (#3444).
- Nested items keep their owner across open fences, lazy quote lines, and relative continuation markers. Blank lines before an accepted marker stay inside the fence (#3279, #3281, #3282, #3285, #3289, #3291, #3338, #3340).
- Description terms, footnote bodies, and quoted paragraphs stop at their authored columns. Openers that leave a child return to the surviving list or description owner (#3344, #3345, #3346, #3347, #3350, #3351, #3353, #3354, #3360, #3364, #3365, #3366).
- Stacked task items, nested quotes, and tabbed followers retain their source columns and list owners after a footnote or description closes (#3370, #3371, #3372, #3373, #3374, #3375, #3376, #3377, #3378, #3381, #3382, #3386).
- List looseness follows the item that owns each folded fence, unclosed inline span, or blank-separated block. Quoted definitions and descriptions no longer keep closed child items alive (#3397, #3399, #3407, #3410, #3413, #3414, #3420, #3423, #3424).
- AST positions follow authored source boundaries for nested lists, carried closers, admonitions, and interior literal payload newlines; plain HTML conversion omits positions it cannot justify (#3280, #3343, #3394, #3404, #3419).
- Lint reports unclosed fences, refused continuation markers, ordered-list column traps, dropped table cells, and markers below an item's content column; it does not warn on a `+` consumed by an open fence (#3284, #3298, #3300, #3305, #3311, #3363, #3389).
- HTML and Markdown import preserve Unicode letters in borrowed layouts, autolink fallback brackets, destination characters, escaped table pipes, and unlinked bracket text. Table and autolink loss reports cover the affected shapes (#3274, #3275, #3286, #3288, #3296, #3304, #3308).
- Markdown import keeps blanks below nested lists, non-interrupting markers, nested container lines, and quoted tilde fences. Its output uses the canonical Carve writer (#3316, #3336, #3349, #3352, #3383, #3405, #3428).
- Markdown import preserves more fences and HTML blocks inside quotes as blocks rather than inline code, including quotes held by list items. It also normalizes their info strings and body indentation (#3440).
- The writer escapes a lone continuation marker that would attach below a sub-list, lays out dedent-ended nested fences canonically, and keeps a guarded em-dash line as text at every list depth (#3367, #3406, #3427, #3429).
- Carve includes recognize only `%% #region` markers; bare and code-style markers no longer select a region in a Carve file (#3239; markup-carve/carve#3319).
- Nested fences and quotes keep their proper content and end at the right container; an attached caption no longer loosens its list (#3230, #3235, #3262; markup-carve/carve#3305, markup-carve/carve#3364).
- A caption after a `+`-attached code, raw or plain `::: figure` fence stays with that fence. A fence-looking line folded into a child item's paragraph no longer keeps the list tight, and a fence run folded into a child paragraph loosens the outer item (#3268, #3269, #3271; markup-carve/carve#3369, markup-carve/carve#3370, #3267).
- Include selection keeps a code block's final blank line, a later line's BOM, and source positions; a leading BOM no longer hides a region marker (#3246, #3258, #3261; markup-carve/carve#3348, markup-carve/carve#3358, markup-carve/carve#3359).
- A repeated include option is the `include-duplicate-option` warning, a malformed option value is reported once, and a mid-line directive's warning points at its own column (#3255, #3258, #3259; markup-carve/carve#3351).
- Formatting keeps region markers beside definitions and other blocks, preserving the selected content; migration reports the authored fragment (#3251, #3260; markup-carve/carve#3330, markup-carve/carve#3350, markup-carve/carve#3356).
- Markdown migration keeps a link or image destination's brackets and non-ASCII characters as written, and recognizes a lone image as a block image (#3265, #3266, #3270; markup-carve/carve#3378).
- BBCode migration reads quote attribution fields consistently and reports dropped fields as `bbcode-quote-field-dropped` (#3238, #3243, #3263; markup-carve/carve#3341, markup-carve/carve#3357).
- Table alignment measures written escapes, and a CSV or TSV code include with `{table}` renders as a table (#3242, #3247; markup-carve/carve#3335).
- A first-block `+` in a footnote or description leaves a column-zero list at document level. The refused marker stays as text in the footnote, and an empty description stays empty (#3438; markup-carve/carve#3482).
- Lint reports a first-block `+` in a footnote or description that nothing below can attach: a column-zero list, the end of the input, a blank line, or an indented line (#3443, #3446; markup-carve/carve#3482, markup-carve/carve#3519).
- Lint says what a refused first-block `+` leaves behind (an empty item or description, an indented follower placed by the column rules, or text in a note or quote) and reports a refused first-block `> +` (#3449; markup-carve/carve#3524).
- Lint reports a `:` or `::` below the column of the definition list it would continue as `description-separator-below-content-column` (#3442).
- `list-item-block-overindented` no longer fires on a block placed at the content column of a description inside a list item (#3450).

### Improvements
- Code-block includes can select files or regions, and `selectIncludeRegion` exposes the same region lookup to hosts (#3239, #3241; markup-carve/carve#3320).
- `carve lint --include-root` checks included content; `lintIncludes` is available to library callers (#3252; markup-carve/carve#3339).
- Lint warns on near misses of consumed attribute keys with `consumed-key-near-miss` (#3232).
- Markdown migration rewrites unambiguous case-only heading fragments and reports them as `link-fragment-case-rewritten` (#3245, #3248; markup-carve/carve#3323).
- The Carve writer reports `list-tightness-lost` when it writes a nested tight item loose to keep its blocks (#3289).
- Adjacent list items, links, short text, table rows, fence closers, line-block gaps, footnotes, and ordinary list lines avoid repeated parser scans (#3292, #3293, #3294, #3297, #3301, #3307, #3313, #3315, #3348).
- Inline text runs scan plain `)`, `,`, `;`, `?` and single `.` without the per-character path; output is unchanged (#3470).

## [0.1.12] - 2026-10-15

### Breaking
- Empty link destinations are real links: `[text]()` and `![alt]()` parse as a link and an image with an empty URL, and a bare `[r]:` line is an empty reference definition. Escape the opening bracket to keep such text literal. AST JSON carries contract version `1.2`, which adds `resolved: true` on a link or image reference use that resolved to an empty definition, an optional root `astVersion` that `--json` writes, and `comment.form` on comments; older readers refuse trees written by this release (#3112, #3193, markup-carve/carve#2878).
- Markdown, plain text and ANSI rendering report `table-span-flattened` for each merged table cell. Markdown also reports `table-header-row-demoted` for each header row after the first, `table-header-row-hoisted` for a header row it moves above earlier body rows, and `table-header-cell-demoted` for each header cell outside a header row. A `--strict-losses` build with such tables now fails; allow the codes with `--allow-loss` where the change is acceptable (#3119, #3158, #3159, #3144, markup-carve/carve#3202).
- An included file whose bytes are not well-formed UTF-8 is refused as non-text instead of read with replacement characters. Re-encode such files as UTF-8. A custom resolver may return the raw bytes as `source` to get the same check (#3142, markup-carve/carve#3221).

### Fixes
- CSV and TSV fenced tables now parse and render, keep each written record on one row, and carry source positions for rows, cells and text. Empty records have no invented spans (#3163, #3226, #3227, #3228, #3229, markup-carve/carve#3239).
- Plain text and ANSI output write list continuation blocks at the item content column (#3225).
- An emphasis or braced opener followed by a combining mark, spacing mark, variation selector or zero-width joiner is text, so a keycap emoji such as `*️⃣` keeps its star. The writer and every importer drop a span whose text starts with such a character and report `structure-unspellable` (#3134, #3141, #3153, #3149, #3146, #3150, markup-carve/carve#3209).
- The combined bold-italic token `/*x*/` no longer opens after a letter, digit, `_` or `/`, or closes before a letter or digit, so `src/*test*/fixtures` keeps its slashes (#3151, #3154, markup-carve/carve#3217).
- A lone surrogate in an input string becomes U+FFFD in the parser, in AST JSON ingest and in every importer, instead of reaching HTML output and heading ids (#3135, #3139, #3142, #3152, markup-carve/carve#3212).
- An autolink or a cross-reference is atomic to editorial substitution and to the bracket scan: a `~>` inside one is no arrow, and a `]` inside a cross-reference no longer closes a label opened before it (#3168, markup-carve/carve#3244).
- Markdown and HTML import write an unresolved cross-reference back verbatim, including one whose target differs from a converted id only in case, so `</#x~>y>` stays a cross-reference instead of gaining a `\#` and becoming text (#3183, #3182, #3189, #3188).
- An escaped cross-reference such as `\</#id>` stays literal text instead of turning its target into a tag (#3187).
- A `]` inside a nested link's destination no longer closes the image alt, span or link around it, so `![a [x](/u]) b](/i)` is one image (#3180, #3177).
- An unclosed code fence in a `:::` container ends at the container's closer after a comment, block attribute, quoted table row, quoted item comment, or block at an item's content column. A fence under an open quoted paragraph or lazy item text stays text until an interrupting block closes that paragraph; after a comment retains a list item or description, a valid unclosed fence opens a code block there (#3167, #3185, #3191, #3186, #3192, #3190, #3195, #3194, #3197, #3198, #3200, #3199, #3207, #3217, #3222).
- A line after a footnote definition no longer continues its enclosing quote or list item once the definition ends. Definitions in nested items, quotes, descriptions and footnote bodies resolve only where their indentation reaches the right container; a definition-shaped line that remains paragraph text does not register (#3202, #3201, #3207, #3211, #3213, #3214, #3221).
- List items, descriptions and quoted terms keep indented text with the right paragraph or block, and release following lines when a heading, definition, comment or other block ends that paragraph (#3207, #3211, #3213, #3221).
- A caption at a list item's content column attaches to its preceding quote. A caption below its host's column stays paragraph text, including after a description or footnote, and the next line continues that paragraph (#3214, #3215, #3223).
- Comment fences in nested items and footnote bodies hide their payload and keep following content with the right item, description or note. An empty description note ends at a document-level comment (#3218, #3219, #3221, #3222).
- A cross-reference to a heading holding a reference resolved by an empty definition shows the link text instead of the reference's source (#3160, markup-carve/carve#2878).
- Markdown import reads a reference definition whose title wraps onto later lines, inside a block quote too, and an angle destination holding an escaped `<` or `>`, so their uses resolve (#3162, #3165, #3164, #3170, #3169, #3174, #3173).
- Markdown import keeps a bare `[label]:` paragraph literal, or writes it as a link when a later definition resolves it, and lint no longer reports a reference to an empty definition as unresolved (#3136, #3138).
- The BBCode importer keeps a quoted quote name whole even when it spells a field, and an explicit `date` wins over a Unix `time` (#3148, #3145).
- `carve merge` treats a rewrapped paragraph as unchanged, as `carve diff` already did, and both count a line break after a link or emphasis as a space, so removing it is a change (#3125, #3131).
- The BBCode importer reads forum quote attributions: quoted names, phpBB `post_id` and Unix `time`, and vBulletin `name;id` (#3127).
- The GitHub Action reports exit 2 when a check could not run instead of folding it into exit 1, and warns that the `portable` input is deprecated (#3128).
- A `]` inside an autolink no longer closes a link, image or span label opened before it, so `[a <https://x]> b](u)` is one link (#3120, markup-carve/carve#3204).
- A `[` inside an autolink or cross-reference no longer opens a bracket run for emphasis pairing, and a braced closer inside a cross-reference no longer closes the braced span (#3105).
- A cross-reference `</#id>` is opaque to emphasis like an autolink: an earlier bare `/` no longer pairs with the slash inside it (#3100).
- An unclosed code fence inside nested `:::` containers ends at its own container's closer instead of turning the rest of the document into code (#3116).
- An escaped include directive (`\{{ path }}`) stays literal in `expandIncludes`, `findDirectiveSites` and `renderCarve` (#3101).
- `fileSystemResolver` (`./node`) reads only regular files, so an include naming a FIFO, device or directory is denied instead of blocking the process (#3108).
- `renderCarve` refuses a list nested past the parser's nesting cap with `SourceUnspellableError` instead of writing source that reads back differently (#3107, #3109).
- Djot import keeps definition lists intact: empty root definitions, definitions in quotes and list items, block interruptions in terms, literal markers, container ownership and tight descriptions (#3102, #3110, #3113, #3114, #3126).
- Djot import keeps image alternatives and references across multiline labels, deletion spans, quotes and Unicode text, and no longer rewrites reference URL data such as `![a![b](x)](y)` as nested images (#3095, #3106, #3115, #3132).
- Djot import preserves empty nested task items and generic DIV classes (#3083, #3090).
- Markdown import no longer slows down exponentially with deeply nested block quotes (#3096).
- Unresolved references containing NUL no longer select sanitized headings (#3088).
- The `wikilinks()` extension ignores an escaped bracket when finding a closing `]]` (#3092).
- Markdown output preserves representable autolinks (#3093).

### Added
- Includes can select a named source region with `{{ file.crv@region:name }}` from lines between matching `#region name` and `#endregion name` markers, optionally prefixed by `//`. Only spaces and tabs may precede a marker or follow `//`; invalid or missing markers leave the directive literal with a warning (#3208, #3210, #3209).
- `carve migrate --from markdown --directory SOURCE --output TARGET` converts a folder of Markdown files, copies regular assets and writes `migration-report.json`. Local links and images are checked against the output: a `.md` target that resolves is rewritten to `.crv`, and the rest are listed for review. It skips symlinks, refuses an existing target, colliding outputs or an entry changed during the run, replaces ill-formed bytes as single-file migration does, and leaves no partial target on error (#3166, #3179, #3181, #3184).
- Opt-in table alignment: `carveToCarve` and `carve fmt --align-tables` pad table columns to a common width, measured by Unicode grapheme and display width, and the Prettier plugin takes `carveAlignTables`. Canonical formatting stays the default (#3117).

### Performance
- Markdown and Djot import find their internal marker serials in one scan, so a document spelling many such markers no longer imports in quadratic time (#3178).
- Table alignment measures cell width in linear time, so a long run of regional indicators no longer takes quadratic time (#3147, #3143).
- HTML rendering reads reference definitions once per render instead of rescanning the tree, and a reference whose definition was removed from the AST renders unresolved (#3172, #3161).
- Include directive candidates are looked up from an index built once per inline run, so a run with many `{{` candidates scans in linear time (#3104).
- Djot image chains with plain, quoted or Unicode labels convert without reparsing each nested label (#3118, #3130).
- Editor session sidecar collection visits only the fields each node type owns and reuses collected paths (#3103).

## [0.1.11] - 2026-10-14

### Breaking
- Markdown import reads `*[TERM]: expansion` as an abbreviation definition by default, and an `<abbr>` whose title matches a definition folds back to the plain term. Set the `abbreviations` dialect flag to `false` to turn the reading off (#2991).

- `parse()` and HTML import expose `footnote_ref.label` instead of `id`, matching the JSON wire format (#2740).

- A list records `delim` only for `)` and `bulletChar` only for `*`. The default `.` and `-` are absent from the AST, as the schema already stated (#2644).

- AST envelopes carry contract version `1.1`. Readers accept older supported versions and refuse a higher minor version (#2733).

- Image alt text resolves ASCII punctuation escapes, including `\|` in
  tables. Literal backslashes before punctuation must be doubled. Native
  writers preserve the decoded value when formatting (#2578;
  markup-carve/carve#2782).

- A quoted include path resolves ASCII punctuation escapes, as a quoted
  attribute value does: `"a\.crv"` names `a.crv`. A backslash before anything
  else stays path text (#2582; markup-carve/carve#2778).

- The include rename warning reports `include-id-rename`, replacing `include-heading-id-rename`. The pass covers explicit ids on any element, so the old id named only part of what it reported (#2569; markup-carve/carve#2772).

### Fixes
- A fence closer below its authored base is measured after the line's available prefix: a matching run closes the fence and a shorter run stays payload. A payload line below the base no longer ends a nested item's fence (#3011, #3014, #3032).

- HTML import lets an authored id replace a footnote reference id, and reads a backlink target only from a fragment href. An authored id, class or attribute on a footnote reference comes back on import, while generated ids stay implicit (#3014, #3019, #3027, #3033).

- Markdown import preserves HTML code payloads, nested markup and native code where source readback succeeds. Raw HTML fallbacks report their effect on other targets and profiles (#2686).

- Keep adjacent verbatim spans separate when a payload ends in a backslash, including empty siblings and transparent wrappers (#2687).

- Markdown fragment links to headings with hard breaks use GitHub’s text anchor (#2679).

- Markdown export preserves terminal hard breaks and hard breaks in headings with inline HTML. A break-only paragraph stays a paragraph in GFM readers (#2664).

- Markdown code spans preserve significant edge spaces. Empty spans and payloads containing tabs or newlines use an inline HTML fallback that preserves the code text (#2675).

- Document `srcByteLength` counts the original UTF-8 input, including a leading BOM and NUL bytes, before parser normalization (#2671).

- HTML code-block import keeps sibling text, omits active payloads and reports discarded child markup, comments and attributes (#2661).

- Markdown export uses a safe tilde fence for headers and labels containing backticks (#2655).

- Formatting keeps enclosing label brackets balanced around verbatim reference source, including code spans and comments (#2653).

- HTML import reports discarded code-span markup, attributes and comments, and removes active subtree text. Pipe-cell line breaks are folded only when writing source (#2647).

- Formatting preserves literal backslashes in cross-reference targets. Targets with no source spelling are refused (#2645).

- Link and image titles accept a literal backslash before a wrapped line. Unicode line separators also remain title content in block images and reference definitions (#2646).

- Ordered-list formatting and HTML import keep adjacent alphabetic and Roman lists separate. A hard list boundary also ends the dialect lookahead (#2628, follow-up to #2627).

- Markdown import separates front matter from its body and normalizes thematic-break collisions so formatting the imported source leaves it unchanged. A colliding break is written `***`, as the formatter writes it (#2606, #2610).

- A profile that denies raw blocks but allows code blocks keeps the escaped payload in a code block, including its format, attributes and line endings (markup-carve/carve#2801).

- Djot import respects delimiter, brace and attribute boundaries, keeps escaped characters and quoted values, leaves rejected or empty attribute groups literal, and escapes pairs Djot would not read as markup (#2597, #2608, #2611, #2634, #2636, #2640, #2657, #2665, #2672, #2844, #2848).

- Djot import writes Carve that reads back as the same document: list and quote ownership, block attribute owners, multiline comment runs, autolink destinations, table captions, empty footnote bodies, empty list items, task-item code and image alt quotes (#2670, #2683, #2685, #2706, #2728, #2729, #2863, #2970, #3005, #3008, #3010).

- Markdown import keeps links across HTML code boundaries, URL text and emphasis in labels, square brackets in destinations, GFM bare URLs and email autolinks, and authored reference labels (#2701, #2731, #2741, #2779, #2792, #2796, #2803, #2821, #2917).

- Markdown import escapes a slash or percent run only where Carve would read it as markup, pairs tildes by GFM rules, and follows cmark-gfm emphasis flanking around strikes and Unicode symbols (#2693, #2824, #2833, #2863, #2911, #2953).

- Markdown import handles headings whose separator or leading space comes from a character reference, heading-shaped table cells and control characters in setext headings (#2695, #2696, #2700, #2725).

- Markdown import reads `<u>`, `<abbr>`, editorial comments and spellable `<code>` back, tells a deletion from a classed strike, and the Markdown writer keeps attributes on inline HTML fallbacks (#2650, #2651, #2666, #3000).

- Markdown import separates a quoted thematic break and a quoted heading as the formatter does (#2637, #2643).

- Markdown export keeps link and image titles, complete labels, nested emphasis, literal image alt text, authored private-use characters and a footnote's later blocks (#2598, #2599, #2750, #2751, #2754, #2789).

- Carve formatting keeps quoted attributes inside inline scopes, multiline inline code, verbatim continuations, emphasis before an escaped space, standalone image boundaries, nested footnote columns and list looseness around raw blocks, and refuses an unspellable line-block code span (#2630, #2662, #2734, #2738, #2739, #2752, #2753, #2778, #2899).

- List items keep code fence ownership, payload blanks, tab columns and paragraph continuation across nested fences, comments, headings, line blocks and dedented followers (#2709, #2716, #2717, #2773, #2776, #2797, #2799, #2800, #2801, #2807, #2808, #2809, #2815, #2816, #2819, #2887, #2896, #2953, #2963, #3007).

- Marker-line footnote notes keep their fences, comments, quotes, terms and continuation lines in the note, and blank lines in a note no longer loosen the list. A note's tail is released after nested definitions, child lists and fences (#2903, #2942, #2810, #2811, #2813, #2895, #2924, #2937, #2940, #2946, #2957, #2968).

- Quoted lists and colon containers keep ownership across comments, colon closers and nested literals, and an over-indented quote ends its rebase at the block that interrupts it (#2762, #2767, #2780, #2787, #2788, #2817, #2986).

- Definition terms and descriptions keep their lazy lines, fences, nested markers and boundaries after attached blocks and nested leaf blocks (#2723, #2748, #2823, #2836, #2863, #2900, #2911, #2935, #2941, #2968).

- A braced span no longer closes at a delimiter inside a bracket label or a link destination or title, and formatting accepts same-style nesting across bracketed spans (#2625).

- A table span never covers another cell, and continuation text on a span marker joins the cell it resolves into (#2929, #2971, #3002).

- Continuation text joins through a rowspan, a blocked `^` or `<` keeps its continuation text as a cell of its own, and each join into a cell records its own `cell_wrap` (#2969, #3025, #3033, #3059, #3062).

- The Carve writer refuses a thematic break in a table cell instead of dropping it, and writes list continuations bare inside paragraph code spans (#2903, #2997).

- Lint no longer reports a `+` line under a `^` row as outside its table (#3025).

- Imported footnote labels are validated whole, and labels that normalize to the same key no longer drop a note body (#2757).

- With `positions: true`, a list inside a block quote starts its span at its marker (#2854).

- Caret lines, lazy lines, comments, reference definitions and code spans keep their owners in lists, definition terms and nested quotes. The formatter is stable on an unclosed multiline code span, the writer accepts a code span with a leading space, and HTML import reads a line block holding a code span (#3043, #3053).

- A column-0 line after a closed fence in an item div leaves the div, and a dropped composite figure pair drops its caption marker with it (#2942).

- Markdown import keeps a fence inside a quote nested in a list item, and reads reference chains, quoted definition boundaries, multiline list-item titles and raw-newline angle destinations as specified (#2919, #3067, #3069).

- HTML import keeps tabs in div labels (#2903).

- Djot import resolves collapsed image references from child text, keeps literal punctuation in nested image labels, and keeps NUL characters distinct in reference keys and implicit heading references, so an unresolved reference no longer picks another destination (#3026, #3052, #3054, #3057, #3071, #3074).

- Djot import reads compact and tab-separated DIV openers, tab-separated task markers, literal checkbox markers after a wider separator and a leading DIV opener in a definition body as Djot does (#3055, #3076, #3079, #3080).

- Djot import collapses nested image chains in one pass, so deep nesting no longer overflows the stack, and keeps escaped image labels on the bounded path (#3067, #3070).

- Djot import reports a multiline code span that becomes a container, a dropped empty definition term, removed alt-text spaces and a raw format containing U+0085, and guards its rewrites at opaque spans, code fences and footnote chains (#3067, #3068, #3069, #3073).

- HTML import keeps literal tabs in paragraph text (#2911, #2953).

- An include slot needs no whitespace before its marker, so
  `{{ c.crv#Alpha }}`, `{{ "c.crv"#Alpha }}` and
  `{{ c.crv@shift:2@lines:1-2 }}` resolve instead of staying literal with no
  diagnostic. The padding inside `{{ ... }}` is unchanged (#2563, #2567;
  markup-carve/carve#2773).
- A directive naming two sections warns under `include-selection-conflict` and
  stays literal, where the second name used to win silently (#2572, #2573).
- Markdown table import preserves image alt pipes and backslashes, keeps
  pipe-bearing URL and email autolinks in one cell, keeps an unresolved
  pipe-bearing reference literal inside its own cell, and keeps an image
  title's pipes escaped when formatting. Pipe reference definitions are
  inlined only in table cells (#2578, #2580).
- An imported table footnote keeps its identity under a collision-free label,
  and adjacent table references and image-alt flattening are corrected
  (#2586).
- An escaped pipe keeps its table cell boundary across Djot import and
  Markdown export, so a code cell holding a literal backslash before `|`
  survives the round trip, and two entity-bearing footnote ids no longer
  merge into one (#2589).
- Case-only image reference migration preserves authored alt escapes and uses
  the balanced closing bracket before changing the label.
- An include rename no longer rewrites a `</#id>` cross-reference that resolves to nothing when the included file is read on its own. `</#id>` reaches headings, so one naming a renamed paragraph, span or other element is authored literal text and stays as written; link and image destinations still follow the rename, including one that names a numbered caption (#2564, #2570, #2571).
- HTML import of consecutive nested text spans succeeds, carrying both repair
  diagnostics, instead of throwing (#2576).
- Djot import keeps autolink labels opaque while aliasing footnotes and
  converting delimiters, keeps a fence's code and owner after indentation is
  mapped to Carve, leaves reference-definition values literal, and preserves
  IPv6 authority brackets and raw backslashes in URLs (#2592).

### Changed
- New render-loss codes, all accepted by `--allow-loss`: `carrier-attribute-dropped` (#2721), `list-style-dropped` for alphabetic and Roman lists on the Markdown target (#2954), and `list-delimiter-changed`, whose record carries `delim` and `emittedDelim` (#2963, #2979).

- New import diagnostic codes: `frontmatter-synthesized` (#2605, #2631), `raw-span-whitespace-trimmed` (#2639), `raw-code-fallback` (#2686), `djot-footnote-definition-attributes-dropped` (#2649), `carrier-markers-damaged` (#2674, #2684, #2712, #2892) and `carrier-marker-dropped` (#2887).

- HTML import reads `<div class="line-block">` without a `data-carve-line-block` carrier as the `::: line-block` admonition. Only the carrier rebuilds a line block (#2994).

- An ordered list written with `)` renders `<ol data-delim=")">`. Task lists render `class="task-list"` and checked items `data-task-state="x"`. HTML import reads both (#2612, #2704).

- Smart quotes decide direction from more context: after a dash, at the start of a line or after a hard break, and before a letter outside the Basic Multilingual Plane (#2626, #2692, #2697).

- With `allowRawHtml: false`, a raw block renders as a fenced code block of its format instead of escaped text (#2604).

- Markdown import takes a bare `---` block as front matter only when it is mapping-shaped, writes the format token on the opener, accepts only spaces and tabs after dash lines, and spaces the closer as the formatter does (#2603, #2605, #2613, #2616, #2632, #2641).

- Markdown migration reports construct fidelity with `line:N` paths, so fully assessed input passes the loss gate. Dropped destinations, language tokens, blank table rows and flattened cell breaks are reported, and unsupported GFM protocol links stay unassessed (#2602, #2609, #2669, #2673, #2678, #2718).

- A below-column line continues a paragraph only when one is open at the deepest frame. Otherwise the list closes, including after an empty `- ::: d` container and after code in a nested note (#2711, #2830, #2853, #2862, #2885).

- A row with opening and closing pipes is a table row whatever its cells hold. The writer refuses a row with no cells, and HTML import drops one without breaking the header run (#2987, #2989, #2992).

- An attribute block after a braced comment stays literal text (#2765).

- An empty quote takes no caption, and a caret line after it stays bare (#2730, #2742).

- `raw_block.content` keeps the literal final newline of an unterminated raw fence, as `code_block.content` does (#2756).

- Label keys trim and collapse only space runs, a reference definition needs spaces after its colon, include directive padding is a space run, and line-final spaces and tabs are trimmed before a line is read (#2878, #2896).

- `fromAstJson` enforces the schema's `minLength` and `minItems` bounds (#2744, #2878).

- The Markdown, plain-text and terminal writers emit a link definition nothing references, with a denied destination blanked (#2885, #2923).

- The Markdown writer wraps an editorial comment in `<span class="critic-comment">`,
  matching the HTML target. Plain and ANSI output is unchanged, and each flattened
  comment reports a render loss under the new `editorial-comment-flattened` code,
  which `--allow-loss` accepts (#2594; markup-carve/carve#2791).

### Added
- A quote and a footnote body take the `+` first-block form: a lone `+` followed by a line at column 0 makes that line's block the body (#2973).

- New default-on lint rule `table-span-marker-blocked` reports a `^` or `<` that cannot span and says why, including inside a footnote definition's table. A marker under a shorter row reports that no cell is above it, and markers are found across lone CR line breaks (#3078, #3081, #3085).

- Roundtrip HTML export (`{ roundtrip: true }`) writes `data-carve-*` carriers for ids, labels, autolinks, raw content, cross-references, caption numbers, bare divs, line blocks, substitutions, tabs and code groups. HTML import rebuilds them and refuses contradictory pairs. Default output is unchanged (#2721, #2732, #2781, #2783, #2785, #2791, #2837, #2874, #2888, #2899, #2986, #2994).

- Roundtrip Markdown export carries element-less containers, composite figure captions, hosted containers, inline attributes, spans, cross-references, nested definition lists, list styles and reference links in comment markers, and Markdown import reads them back (#2674, #2684, #2712, #2791, #2828, #2892, #2941, #2957, #2980, #2991).

- `smartTypography: { quotes: false }` keeps quotes and apostrophes as written while other substitutions stay on (#2705).

- Braced emphasis nests inside a braced span of the same kind, as in `{*outer {*inner*} tail*}` (#2710, #2713).

- Tables record authored separator widths in `table.separatorWidths` and continuation lines in `cell_wrap` nodes, `continuationLines` and `cellWraps` on verbatim inlines, and canonical output writes them back (#2733, #2986, #3002, #3003, #3007).

### Performance
- Inline runs without `![` skip image-label tracking (#3023).

- Djot migration, Carve formatting and Markdown import avoid repeated rescans and allocations, and short inline words skip the recursive inline parser (#2608, #2611, #2629, #2729, #2770, #2771).

- Replaced repeated whitespace searches in parsing, HTML import, writers, URL checks, lint, migrations and code callouts with linear scans. Leading HTML text nodes are removed in one slice; Djot bullet detection keeps its diagnostic and edit spans while avoiding repeated lookbehind scans (#2560).
- Parser candidate queues drain with a cursor, Markdown quote collection keeps its traversal order, and HTML import indexes backlink siblings, ruby whitespace and heading attribute order (#2565).
- Footnote lookup uses lazy subtree indexes and membership sets, and HTML import compacts sibling cleanup and batches nested-span refusals, empty-code removals and table-section positions (#2576).
- Markdown import bounds footnote masking at the last closing bracket on each line and drops quadratic scans of unfinished link and image labels (#2586).
- Djot import tracks indentation on a stack instead of rescanning preceding lines for each repeated thematic break or parenthesized list marker, and the advisory migration scan reuses a closer index for later backtick runs (#2592).

## [0.1.10] - 2026-10-06

### Compatibility and migration

With the new engine, lint existing documents before deploying their output.
`fmt --migrate` repairs unambiguous case-only reference misses. Review changes
to collapsed link text and image alt text; include selectors, glossary
references and external fragment links need manual review. See the
[migration guide](https://github.com/markup-carve/carve-js/blob/main/docs/cli.md#exact-case-reference-migration).

### Breaking

- Heading cross-references, numbered caption and equation references, and collapsed
  references that fall back to heading text now compare case exactly.
  Link-definition labels, footnote labels and include fragment selectors already
  did in the previous published engine.
  A case-only mismatch is unresolved; `{#Tip}` and `{#tip}` identify separate
  targets. Default heading slug derivation, whitespace normalization and NFC are unchanged (#2520; markup-carve/carve#2732).
- An include renames a colliding explicit id on any element, not only a heading id or a footnote label, and an include fragment selects any block carrying that id. The first occurrence in expanded order keeps the name, each later copy takes its own least free `-N` suffix with a warning, and a reference written in the same inclusion follows the rename (#2512; markup-carve/carve#2727, markup-carve/carve#2729).
- A glossary reference matches its term exactly, under the same comparison as every other name lookup, and a glossary id keeps its case, so two terms differing only in case take two ids and a reference links to the entry it matched (#2524, #2525; markup-carve/carve#2739).
- A destination the URL scheme denylist blanks takes one render-loss row under the new code `destination-denied`, on every target that emits a destination, carrying the normative message `Blanked a denied destination scheme` for a link or an autolink and `Blanked a denied image source` for an image. `RenderLossCode` has a third member, `carve render --strict-losses` fails on a document that holds such a destination, and `--allow-loss` will not waive the code (#2432, #2433, #2435; markup-carve/carve#2679, markup-carve/carve#2681, markup-carve/carve#2686).

### Fixes


- The upgrade guide distinguishes newly exact lookups from labels that already
  matched case exactly, and explains migration limits. Tests keep case-distinct
  numbered captions and equations separate (#2553).

- AST merges and patches intern subtree comparisons once and build paths only for conflicts or operations. Provenance ancestry, line-block boundaries and envelope extension checks use indexes instead of repeated scans (#2551).

- A list item ends on a block the author wrote past its content column. An
  over-indented heading, table row or thematic break classified as prose and
  left an open paragraph, so the flush-left line below folded into the item as
  text; that line is now the document's own paragraph, and a nested marker's
  own content column is no longer read as an authored over-indent
  (#2542, #2548).
- A description body folds a flush-left line below it whatever block kind its nested lead carries (#2534).
- A flush-left line below a description item's content column is the item's lazy continuation and no longer opens a block of the body's own (#2539; markup-carve/carve#2535).
- A description body ends when the quote holding its nested list ends (#2541; markup-carve/carve#2540).
- An over-indented block below a quote that has stopped collecting is no longer read as quoted prose; the quote releases the lines under it (#2538; markup-carve/carve#2536).
- A flush-left fence line below a closed nested fence in a description body is read as the body's content, and a terminated fence at that column ends the body, for a bare run and a language-tagged one alike (#2514, #2516; markup-carve/carve#2741).
- A repeated heading is selected by its deduplicated slug, so a cross-reference to the second heading of the same text reaches it (#2511; markup-carve/carve#2506).
- The fold is recorded for every declared node type outside the vocabulary, not only the types the vocabulary names (#2508; markup-carve/carve#2499).
- The bbcode importer escapes the smart punctuation a post's own text forms, so an authored quote or dash is not re-read as a Carve construct (#2513; markup-carve/carve#2509).
- `fmt --migrate` rewrites a case-only reference against the rendered heading ids rather than the authored text, and treats a reference image's label like a link's, so `![a][Label]` migrates with `[a][Label]` (#2526, #2528; markup-carve/carve#2522, markup-carve/carve#2523).
- `lintCarve` reports a reference image with no matching definition under `unresolved-reference-link`, the rule that already covered reference links. `![alt][label]` and `![alt][]` take the same case-only hint under no new rule id (#2533; markup-carve/carve#2740).
- `lintCarve`'s `broken-fragment-link` rule reads ids off the caller's own render, carrying the extensions passed to the linter, so a link absent from that render is not checked (#2503; markup-carve/carve#2730, markup-carve/carve#2731).
- Canonical Carve output keeps the parentheses and backslashes inside a denied URL scheme, so formatting `[x](javascript:alert(1))` no longer rewrites the destination to `javascript:alert%281%29` (#2438; markup-carve/carve#2685).
- The Carve writer leaves a backslash single inside a quoted attribute value, a quoted title and bibliography metadata when the character after it is not ASCII punctuation, so a title of `t\zu` no longer reads back one character short (#2414).
- The Carve writer preserves bare emphasis inside a link label when the text around the label carries the same emphasis kind (#2424; markup-carve/carve#2522).
- `resolve()` coalesces adjacent text in substitution arms, citation fields, definition-list terms and descriptions, figure targets and short captions, so a tree built in code no longer keeps split text in those places (#2437).
- A verse fence's closer is read in the container that opened it, so a quoted, list-marked, indented or wider literal fence inside a verse stays text instead of registering its lines as reference definitions. A malformed `:::|` opener is no longer accepted (#2439).
- A reference definition's source position is correct after a CRLF or CR line ending and after a leading BOM (#2429).
- `lintCarve` reports `list-item-block-overindented` once, on the block's first line, and a table or quote continuation shares its opener's finding (#2416; markup-carve/carve#2643).
- `lintCarve`'s `unattached-block-attribute` no longer advises deleting a footnote or description body that holds nothing but an attribute block. PART 11 §7d makes the report itself correct there, but a bare marker is not a marker, so deleting the line drops the `<dd>` and turns a footnote definition and its references into text. The message now points at the `{empty}` sentinel that `fmt` writes. Reported lines and columns are unchanged (#2412).
- Markdown import keeps a reference label's raw identity and first-definition priority, keeps a heading, quote, HTML block or interrupting list marker out of a multiline title, accepts an escaped title delimiter, and falls back to the destination when a title on the following line is invalid. A nested quote held by a list item stays intact (#2411; markup-carve/carve#2522, markup-carve/carve#2593).
- Markdown import keeps inline links and references when later paragraph text resembles a reference definition (#2415).
- Markdown import keeps CommonMark emphasis inside a resolved link label, keeps a span that crosses an unresolved bracket, keeps a lazy line in an open quoted paragraph when the line below resembles a setext underline, and classifies a thematic break at the container column it reaches (#2418).
- Markdown import keeps the brackets and destination of an outer link that an inner link deactivates as text, while an image label stays active, and keeps a blank empty list item with its siblings (#2423).
- Markdown import keeps a quote followed by a fence inside its list item without inserting a blank line, and keeps the sibling items after the fence tight (#2419).
- Markdown import keeps the source indentation after an empty list marker, so a heading, fence, nested list or indented code below it keeps its block boundary, and tight siblings keep their spacing (#2425).
- Djot import pairs emphasis by Djot's own delimiter ownership and converts orphan attributes, empty definition fences, image alt text and reference links in their source context, while code, destinations and fenced metadata stay opaque and a paragraph boundary stops delimiter matching (#2427; markup-carve/carve#2522).
- Djot import keeps a code fence opaque when ordinary prose such as `Mr. Smith` precedes an indented fence, recognizes Djot's numeric, single-letter and Roman list markers, and tracks each enclosing quote separately so a quote inside a list keeps the item's ownership (#2428; markup-carve/carve#2522).
- Reserve table head, footer, document, and trailer ids before assigning heading ids in constructed trees (#2490).
- Keep footnote labels and attribute names that match position-field names when positions are disabled (#2489).

- Keep reference definitions inside code samples literal when a mixed backtick/tilde run appears in the payload (#2484).

- Preserve multiple table bodies, intermediate body headers, empty bodies, and per-body row-header counts with positional source attributes. Keep authored conflicts and report partition loss (#2453, #2462, #2463, #2468, #2469, #2470).

- Preserve source-spellable table heads, single bodies, and footers during canonical conversion and HTML import. Diagnose conflicting column attributes and keep fractional widths exact through percentage conversion. Keep decimal percentages precise in HTML output (#2460).
- Report explicit table row groups dropped by canonical source conversion as a `field-unspellable` diagnostic for `rowGroups` (#2457, #2459).
- Share schema child slots across AST conversion, diffs, sidecars, and text coalescing. Diffs report edits inside substitution arms, citation fields, short captions, and extension fallbacks at their child paths. AST depth checks cover singleton children (#2442).
- Keep literal verse definitions consistent through lazy list continuations and attached opaque spans (#2442).
- A colon closer inside a closed code or comment span stays inside verse, matching the executable spec (#2442).
- A list marker payload keeps Unicode separator characters during parsing (#2488).
- A citation group matches its items without treating an escaped character as an item marker, and a citation bracket map stays inside the parse context that built it (#2450, #2452).
- A container whose opener metadata is invalid is recovered instead of dropped, a migrated fence closer is preserved including on a marker line, and an authored Djot fence is classified with its nested structure intact (#2447).
- A header flag dropped on a table span placeholder is reported as a conversion diagnostic instead of being lost silently (#2464).

### Improvements

- Track description-body closers and literal colon lines incrementally instead of repeatedly scanning growing bodies (#2555).
- Speed up editor batches with many edits and empty-include linting across many inline spans (#2544).
- Avoid repeated scans of malformed links, attributes, references and footnotes (#2543).
- Speed up source-layout export, editor attribute mapping and AST merges on large documents, and recognize editor attribute lines after bare CR endings (#2543).
- Bound large AST diff matching while preserving single-move detection. Matching choices can differ for large edits with repeated content (#2543).
- Preserve platform-lint offsets after astral characters (#2543).
- Index list-table spans and imported table groups (#2529).
- Retain delimiter tables across inline frames and index repeated inline scans (#2518).
- Lighten the line-ownership probe and the codepoint position walk (#2501).
- Stop rescanning a deep line's indent in the list-marker tests, which bounds the nesting-cap cost at a constant per level (#2502).
- `carveToHtml` renders a document whose reference definitions sit in one adjacent run through the HTML fast path instead of the full AST pipeline, and reference-definition parsing reuses indexed line starts and successful lexical matches rather than rescanning the preceding lines. A definition line with an escaped title or an unsupported layout still takes the full parser. See the [measurements](reports/reference-definitions.md) (#2429).
- Skip cycle-set and schema lookup work for text-only arrays during document ID collection. IDs added after resolution still participate in collision checks (#2494).

- Extract colon-group extent scanning from list-body rebasing while preserving folded-line ownership, opaque payload tracking, and closer caches (#2481).
- Extract quote and code-fence extent scans from list-body rebasing while preserving scan order, callbacks, and closer caches (#2480).
- Add a separate table-preservation assessment and checked output API. Diagnose merged cells, caption associations, header ordering, and other declared fields without changing the render-loss schema (#2475).
- Skip ordinary inline and block position construction for `positions: false`; copy the remaining position-bearing records without deleting AST fields (#2489).
- Collect document ids through explicit schema child slots and reuse that visitor during heading resolution (#2490, #2492).
- Stop definition ownership scanning after the last candidate, strip container prefixes by offset, and dispatch block opener checks by first character (#2491).

- Reuse failed colon states at every stack depth and skip plain lines through the attachment event index (#2487).
- Share attachment closer indices across indentation columns and borrowed bodies. Reuse failed colon tails, including tails containing balanced containers (#2485).
- Cache attachment fence boundaries and failed code lookahead across repeated `+` blocks. Reject mixed runs as possible code closers (#2484).
- Fast HTML eligibility uses one native ASCII/control scan and avoids repeated heading and paragraph checks (#2467).
- Fast HTML list lookahead skips blank lines by index instead of copying the remaining lines at each list boundary (#2461).
- `lintCarve` reports a fragment link whose target names no element in the document, under the new `broken-fragment-link` rule. The rule reads ids off the rendered HTML, so heading slugs, footnote ids, ids on spans and list items and ids inside raw HTML count exactly as a browser sees them, and a case-only near miss is named in the message. `#`, `#top`, text directives and links into other files are not reported, and the rule stays silent when an extension may generate ids. `broken-crossref` now says when a target id exists on an element a cross-reference cannot reach and suggests a plain link instead of reporting no match (#2497).
- `carve --version` and `carve -V` print `carve-js <version>` and exit 0. Both spellings used to fail as an unknown render option with exit 2, so a package manager or a bug report had no way to ask which engine answered (#2458).
- The fast HTML renderer accepts a list that holds a blank line before a nested bullet, renders plain Unicode and trimmed paragraphs through borrowed strings, and collects the HTML id namespace only when core rendering needs it. Rendered HTML is unchanged (#2456, #2472, #2473).
- Attribute parsing, table span resolution, consecutive attribute folds, combined-span closers and missing comment closer scans are bounded, and failed cross-reference scans are memoized (#2454, #2476, #2493, #2496).
- Nested lexer views defer unused local offsets and share colon fence boundaries and source geometry, and nested colon lines are borrowed through a shared bounded fence lookahead (#2477, #2478, #2483).
- Verse ownership discovery avoids repeated inline callbacks, verse whitespace expansion avoids identity position maps, and gap restoration allocates less (#2443, #2444, #2445).
- Heading id assignment and HTML rendering no longer repeat parser work, and only the affected image branches are copied (#2474).
- Default attribute merging indexes existing classes and attribute slots and
  copies key-value attributes once per node. Markdown reference definitions in
  lists update only their continuation lines instead of copying or searching
  the whole line array for each definition, complex definitions reuse cached
  source offsets and an advancing generated-label cursor, and malformed nested
  labels and whitespace in destinations and titles are scanned once (#2547).

## [0.1.9] - 2026-09-30

### Fixes

- `lintCarve` no longer reports `unattached-block-attribute` on the `{empty}` sentinel, the spelling PART 11 §7b and §7d define for an empty footnote definition body and an empty description body. An attribute block that reaches no block is still reported (#2408).
- Markdown import resolves a reference chain against the definitions that exist, and reads a definition whose label is escaped or spans lines and whose title carries parentheses or spans lines (#2409; markup-carve/carve#2522, markup-carve/carve#2593).
- Markdown import keeps a bracketed autolink's destination and the parentheses inside it, and keeps tab residue and nested quote markers inside a quoted block (#2409; markup-carve/carve#2522).
- An editorial substitution is bounded by the bracket run that encloses it (#2409; markup-carve/carve#2645).

### Improvements

- Reduced position-removal time by visiting children before deleting fields. Container lexers share immutable line arrays, ordinary Unicode text uses the plain-text inline paths, and reference resolution avoids redundant passes and replacement arrays. Short deep-quote scaling guards use longer timing batches without relaxing their threshold. See the [paired measurements](reports/parser-next-five.md) (#2407).
- Reduce position-removal key arrays, definition prepasses on ordinary bracket text, unused container maps and plain-paragraph scanner setup. The [follow-up measurements](reports/parser-followups.md) include CPU and allocation profiles, definition controls and multiple nesting depths (#2390, #2391, #2392, #2393).

## [0.1.8] - 2026-09-29

### Breaking

- `code_block.content` is the payload's literal text, so a nonempty payload keeps the break before its closer and one that ends mid-line keeps none, on every target and in an extension fragment (#2373, #2383).
- The serialized `footnote_ref` target field is `label`, not `id`, and ingest refuses the old wire spelling (#1965; markup-carve/carve#2213).
- `RenderLoss` is discriminated by `code`, its enum closes at `raw-format-dropped` and `ruby-flattened`, and `carve render --allow-loss` accepts two code names where it accepted six (#1972, #1980, #2111; markup-carve/carve#2252).
- A dropped table-section attribute, a flattened table cell's blocks, a dropped math label or number and a flattened section are reported as conversion diagnostics instead (#2111).
- `renderCarve` throws `SourceUnspellableError` for an empty emphasis-family mark instead of writing a brace pair that read back as text; a mark whose content touches whitespace takes the braced form (#1879, #1881).
- `renderCarve`'s minimal form escapes a lone bracket inside span, link or inline note content and drops idle escapes, so documents that already round-tripped emit different bytes (#2118; markup-carve/carve#2358).
- The Markdown writer separates a table cell's blocks with a space instead of joining them with a break tag (#2119, #2126).
- AST ingest refuses a bare table row at the document root, a footnote reference with no target, a citation outside a citation group and a directive without children, and accepts a citation with no position (#1960, #1976, #2097; markup-carve/carve#2197, markup-carve/carve#2333).
- A generated-content `:::` kind decodes and re-encodes as a directive rather than an admonition, over the six kinds the spec names (#2006; markup-carve/carve#2225).
- Every empty block container renders one blank HTML body line (#1934; markup-carve/carve#2184).
- The HTML importer's diagnostics cap reports a truncation row instead of throwing, and the error it threw now covers only the depth and node limits (#2034, #2044).
- An escaped space and a preserved line-block column are their own node kind, and U+E000 is literal content everywhere, so a stored tree using U+E000 for a generated space must be reparsed from source (#2100; markup-carve/carve#2337).
- Twelve runtime symbols that never left their declaring module lost their export; none was reachable through the package's exports map (#1916, #1917).

### Fixes

- Braced formatting spans respect bracket-run boundaries. HTML import now escapes crossing brackets beside reference-link shapes on the first pass, so its output formats to itself (#2400, #2401).
- Reduce HTML eligibility scanning, definition-prepass work, nested lexer allocation and text-position passes (#2389). Long interior whitespace runs no longer trigger repeated regex backtracking. See the [measurements](reports/parser-costs.md).
- A container label's trailing `%%` comment is cut where its own inline run ends, so a `%%` inside a closed construct keeps the construct and the text after it (#2372).
- Markdown import keeps list item shapes, tightness, markers and task boxes as a GFM reader sees them (#1935, #1937, #1941, #1943, #1946, #1947, #1968, #1981, #1982, #2011, #2013, #2026, #2047, #2048, #2050, #2056, #2061, #2295, #2314).
- Markdown import preserves inline text: emphasis, quotes, character references, escaped backticks, terminal backslashes, autolink escapes and the whitespace a heading holds (#2285, #2288, #2290, #2319, #2323, #2324).
- Markdown import preserves links: boundaries, reference targets and fallback, URL encoding, destination parentheses, parenthesized and multiline titles, and case-folded reference labels (#1983, #2294, #2296, #2299, #2321, #2322).
- Markdown import keeps code and fences: payload whitespace, blank lines, line endings in a code span, decoded language labels, and a hint it cannot validate is omitted whole rather than shortened to a different language (#2002, #2017, #2297, #2302, #2331; markup-carve/carve#2522).
- Markdown import reads headings, HTML blocks and inline HTML the way CommonMark does, retaining an empty heading as raw HTML (#2003, #2009, #2303, #2304, #2315, #2320).
- Markdown import writes tables, quotes, thematic runs and reference definitions the way `carve fmt` does, so an imported document passes `fmt --check` (#1918, #1919, #1920, #1921, #1929, #1932, #1952, #1990, #1991, #1992, #1993, #2032, #2037, #2039, #2042, #2049).
- Djot import preserves escaped delimiters in emphasis, attributes attached to words, folded heading continuations and a malformed hashtag attribute as text (#2291, #2303, #2318, #2329).
- HTML import keeps what an element holds: an unsupported wrapper is unwrapped in place, a formula with no TeX is read as its text, and a cell keeps its alignment and its multiline content (#2015, #2054, #2104, #2120, #2122, #2137, #2147, #2160, #2169, #2172, #2175, #2194, #2203, #2309; markup-carve/carve#2255, markup-carve/carve#2341, markup-carve/carve#2361).
- HTML import recognizes explicit code-language hints on code blocks and on Sphinx, GitHub and MediaWiki wrappers, with validated tokens and a deterministic fallback (#2143; markup-carve/carve#2387).
- HTML import reports what it refuses or preserves in one wording at every entry point, over raw-kept elements, retained attributes, style URLs and ordered task checkboxes (#2021, #2024, #2043, #2053, #2058, #2062, #2064, #2206, #2226).
- HTML import leaves a link's or span's edge whitespace outside it, drops an empty list rather than writing an attribute line with no block, drops an empty heading, and joins two adjacent definition lists the source spells as one (#2120, #2127, #2135; markup-carve/carve#2365, markup-carve/carve#2367).
- BBCode import spells formatting tags the way the Carve writer would, escapes what a post's own text forms beside a converted tag, and writes a bare marker for an empty quote line (#1884, #1885, #1893, #1896, #1898, #1904, #2076).
- The Carve writer emits source that reads back as the tree it was given, over text runs, figures, link padding, autolinks, line-block text, attributes inside emphasis and whitespace Carve cannot spell (#2134, #2136, #2145, #2151, #2156, #2171, #2174, #2217, #2244, #2282, #2367).
- The Carve writer escapes a link-shaped run's opening destination parenthesis, including around emphasis, and no longer rescans an unclosed destination to the end of the input (#2114, #2115; markup-carve/carve#2357, markup-carve/carve#2359). Where a bracket pair crosses a formatting span, its opening bracket is escaped and the destination parenthesis is not, whatever spelling the crossed span takes, and a nested crossing pair's closer is escaped too, so the import re-reads as the document it was given (#2397, #2399).
- The Markdown writer emits what a GFM reader reads, over block cells, quote markers, cell breaks, list-tables, frontmatter and a link whose fragment names no heading (#2113, #2116, #2121, #2130, #2138, #2144, #2146, #2149, #2150, #2158, #2166, #2170, #2254; markup-carve/carve#2363).
- The Markdown target keeps every block a list item holds, padding a continuation line from the item's marker and separating a block below a nested list (#2085).
- A comment keeps its payload, its span and its owner inside every container: a list item, a quoted item, a definition term, a description body and a nested marker (#2185, #2202, #2262, #2270, #2280, #2287, #2298, #2300, #2312, #2327, #2335, #2354, #2360, #2376, #2382).
- A fence is measured from the base its own container gives it, so a closer, a payload line and a below-column run land in the block that owns them (#2201, #2208, #2213, #2220, #2223, #2224, #2242, #2256, #2257, #2258, #2265, #2266, #2284, #2361, #2364), and rebasing an item leaves code, raw and comment boundaries alone where an over-indented quote marker follows an opaque head (#2386).
- A fence's closer is searched for only inside the container that opened it, a fenced quote's explicit closer is inside its source span, and a `:::` on an item's marker line whose body arrives by lazy folding stays text (#1880, #1883, #1889, #1890, #2345).
- A quote keeps its nested state across lazy paragraph lines, and a lazy line no longer closes a fence it was spliced into or continues past a container fence (#2268, #2274, #2277, #2325).
- A definition term folds an indented block opener, a comment and a definition past its column at every depth, an empty term marker followed by a space folds like the bare one, and a description body ends at two blank lines (#1891, #2161, #2185, #2221, #2306, #2317; markup-carve/carve#2411).
- A container label closes on a balanced bracket in both spellings and publishes its inline run, and emphasis is bounded by the bracket run around it (#2347, #2349, #2356, #2362, #2366).
- A blank line inside a fence, a note body or a sub-list no longer loosens the list that holds it, and an item's tightness is read at every column its paragraph text reaches (#1938, #1951, #2235, #2241, #2332, #2339, #2344, #2346, #2358, #2363).
- A list item's content column is measured from the marker, not from a block attached to it (#2131, #2142).
- A whitespace-only code line keeps its content in a list item and a footnote body, measured from the fence opener (#2196, #2201).
- An unfinished code fence keeps its trailing blank lines on every target, ANSI included, and an empty raw block keeps its line (#2328, #2353, #2357, #2365, #2370).
- An escaped delimiter closes no braced pair, in all nine kinds, and leaves no stray hard break (#1897, #1902).
- A `%%` comment inside a bare emphasis run consumes the rest of the line, and the Carve writer braces such a span so it reads back (#1899, #1906).
- A `%%` line comment's content drops trailing whitespace and one leading separator, while a `%%%` block comment keeps its bytes and a no-break space survives either way (#2079; markup-carve/carve-rs#1951).
- A reference definition reads its destination the same way an inline tail does, and a still-open parenthesis leaves the line a paragraph (#1868, #1872).
- A tab does not satisfy a list or task marker separator, and a tab guards a bare delimiter on both sides (#1870, #1887).
- A caption's `#` glued to the word before it is numbered where no tag name follows (#1900).
- A bold-italic strong takes the nested spelling when its content cannot sit against the delimiter (#1877).
- Attribute blocks reject unquoted values containing pipes, backslashes or quotes, fold a class key-value into the class slot, contribute no token for an empty or refused class, and stay literal text after an editorial substitution or comment (#1876, #2191, #2192, #2193, #2199; markup-carve/carve#2138).
- Source positions count lone surrogates separately, reach a tab stop by codepoints, and map text after a BOM or a lone carriage return against the original source (#2139, #2178).
- A retained marker in a nested list and a line block holding a tab keep their source offsets, a generated verse column stays unplaced, and an authored attribute named `pos` survives a position walk (#2108, #2110, #2179, #2377).
- A node pulled in by a sliced include reports positions in its own file's coordinates, and the CLI runs when launched through a symlink, which is how a global install and a package runner invoke it (#1862, #1909).
- Footnotes, citation definitions and code callouts are found inside nested sections and block table cells, and the reference and abbreviation passes reach extension content, ruby pairs and citation fields (#1985).
- A profile denial reaches block extensions and directives, which it used to answer yes about; ingest admits a line block's lines, and a link policy reads the host a browser reads (#1984, #2010).
- Pipe and list table span resolution agree, and a rowspan crossing a row-group boundary renders in one HTML body group (#1975, #1979).
- A structural wrapper class trails the attributes the author wrote instead of leading them (#2096, #2099; markup-carve/carve#2328).
- Parser options and caches belong to each call, so a failed option getter leaks no quote setting and nested calls use their own options.
- `applyAstPatch` rejects unknown operations and malformed pointers before applying a patch (#2091).
- AST JSON ingest and export handle lists with hundreds of thousands of items without overflowing the argument stack (#2153, #2159).
- `fromAstJson` rejects an array in a figure's target and validates a node-matrix position one level deeper (#1959, #1994).
- A figure in a table cell keeps its caption order, an ingested cross-reference keeps its text, and an empty grouping label writes nothing (#2249, #2271). A `::: list-table` whose grouping label the extension does not consume renders that label above the table instead of dropping it (#2387, #2388).
- The indentation lint names an over-indented fence opener with a glued info string, including unterminated fences (#2341).
- The term-fold lint measures a BOM's width and skips verbatim spans, and the fence-ownership and nesting-cap diagnostics agree with the parser, as do the formatter's own (#2165, #2218, #2249, #2301).

### Improvements

- `carve lint` reports a fence opener that fell back to inline text, and a `::: footnotes` or `::: references` marker inside a container that places nothing; `--extension citations` makes the references rule reachable (#1914, #2045, #2068).
- `renderCarveWithConversionReport` names the AST structures and fields Carve source cannot spell (#2091).
- Node identity, annotation range and provenance sidecar APIs for AST JSON, with session-scoped identities in editor snapshots and top-level source-byte measurement in `parseWithProvenance` (#2091).
- Editor sessions reuse unchanged blocks for supported plain-paragraph edits and report semantic changes; session AST snapshots are deeply frozen, so clone one before annotating or editing (#2232, #2234).
- Annotation offsets use a fixed codepoint projection independent of JSON key order, over image alt text, math, breaks and generated spaces (#2100).
- The versioned AST envelope is read and written (#1987, #1989).
- Directives retain quoted titles through the AST and render them inside the region they place (#2014, #2019, #2027, #2038).
- Ruby annotations survive interchange as ordered base and annotation pairs, with a flattened fallback that `carve render --allow-loss` accepts (#1972).
- Small caps is accepted as a structural inline node and rendered as native HTML (#1965).
- Labeled display equations receive numbers in caption order and render them on every target (#1969).
- AST JSON accepts explicit section blocks and block content in table cells, with the flattening reported on the targets that cannot hold them (#1971).
- Citation items carry their mode through parsing and AST JSON, and HTML rendering uses it (#1973).
- A spanning table cell publishes its resolved extent, and parsed line blocks publish their inline lines beside their children (#1964, #1988).
- Table heads, bodies and feet keep their attributes through AST exchange and HTML import, with the other targets reporting what they cannot represent (#2103; markup-carve/carve#2339).
- A list-table can be imported as a table rather than a list (#2149).
- An include warning carries the directives that pulled its file in, root first (#1956; markup-carve/carve-lsp#224).
- `fromAstJson` accepts unknown input and validates it before decoding (#2173).
- The escape narrowing search probes a pruned window instead of re-rendering the document, with byte-identical output: re-parsed source over ten benchmark pages falls from 42.3 MB to 16.4 MB (#2109, #2112, #2118, #2154, #2162, #2164, #2182, #2184, #2279).
- Parsing does less repeated work on containers, definitions, quotes and lists: tail matching, prefix classification, lazy-continuation tracking and sentinel scans run only where their answers are used (#2167, #2225, #2252, #2259, #2260, #2276, #2375, #2378, #2379).
- HTML rendering streams through a bounded buffer (#2232).

## [0.1.7] - 2026-09-18

### Changed

- **BREAKING:** Migration reports move to schema version 2 (#1671, #1673). `carried` is renamed `preserved`, `normalized` marks semantics-preserving rewrites, opaque `raw-preserved` content counts as `degraded`, and the diagnostic `code` type widens for cross-importer codes. Markdown, Djot and BBCode emit an explicit fallback finding, so an empty diagnostics array no longer means verified fidelity.
- **BREAKING:** The migration CLI writes version 2 reports for every importer, and `--check-loss` exits 1 only when a report holds degraded or dropped content (#1671).
- A missing include target's dependency id names where the file would be (#1781): `fileSystemResolver` answers `{ source: null, id }` with the canonical path instead of `null`, and a path escaping the root keeps its spelling.
- A mention or tag URL that the denylist refuses renders the inert span (#1769) instead of an anchor with an empty `href`, even when general URL sanitization is off.
- The Markdown target spells emphasis and strike differently in several shapes (#1683, #1692, #1707, #1711, #1718, #1730, #1732, #1737, #1738, #1740, #1752, #1753, #1754, #1760; markup-carve/carve#2043, markup-carve/carve#2045, markup-carve/carve#2046). Padding moves outside the delimiters and whitespace-only content falls back to inline HTML, as does a run that cannot flank or that merges with a neighbor (the second of two abutting runs, a nested child of the same strength), and a literal tilde or an underscore pair a reader would take as emphasis is escaped. Rendered bytes change; what a reader gets back does not.
- `carve fmt` writes several shapes the way the other engines do (#1663, #1680, #1686, #1731, #1749; markup-carve/carve#1970): a tight item's opening block stays on the marker line, trailing item content continues at two spaces, a first line drops the marker-column tag, a comment below a sub-list keeps its column, and a span whose bare opener cannot open is braced.
- The native `|=` header form survives a trailing colspan run (#1747) in the Carve writer and the HTML importer; a leading span or a real cell after a header span still uses the delimiter row.
- A raw-HTML profile error names the Carve construct it refused (#1724) instead of the HTML it produced.
- `renderCarve` throws `SourceUnspellableError` for an empty code span its open run cannot end at (#1789), and the HTML importer drops such a span with a `structure-unspellable` warning and trims the whitespace behind a span it keeps (#1796).
- A hard break inside a table cell is written as one space (#1797, #1803; markup-carve/carve#2067) instead of ending the row, and the HTML importer reports the flattened `<br>` as `structure-unspellable`.
- `renderCarve` throws `SourceUnspellableError` for a span inside a span of the same kind with no braced span of another kind between them (#1804, #1817, #1831, #1841, #1849; markup-carve/carve#2066, markup-carve/carve#2078, markup-carve/carve#2091), and the HTML importer unwraps the inner element with a `structure-unspellable` warning. A braced span starts a scope of its own, so `/a {*b /c/*}/` keeps all three levels and the HTML importer writes `<p>a<em>b<strong>c<em>d</em></strong></em>e</p>` as `a{/b{*c{/d/}*}/}e` with no report.
- `renderCarve` throws `SourceUnspellableError` for a mention or tag glued to a word character on either side (#1807), which no parse builds.
- `renderCarve` throws `SourceUnspellableError` for a mention or tag carrying attributes (#1820; markup-carve/carve-php#2083) instead of dropping them.
- `renderCarve` throws `SourceUnspellableError` for a mention or tag whose name the grammar rejects (#1851; markup-carve/carve-php#2159): a space, an apostrophe, an outer or doubled dot, or a non-ASCII letter. It used to delete those characters and write a different name.
- `renderCarve` throws `SourceUnspellableError` for a table row whose every cell is blank (#1822), and the HTML importer drops the row with a `structure-unspellable` warning; a table, and its caption, goes only when no row survives.
- An opener of an emphasis kind that is already open is content, in the forced `{X X}` form as in the bare one (#1831; markup-carve/carve#2078): `*a {*b*} c*` and `{*a *b* c*}` no longer nest.
- A code span's closer is searched for across the rest of the block (#1828; markup-carve/carve#2079), so a forced or editorial closer inside the span is code.
- **BREAKING:** A `substitution` carries its two halves as `old` and `new`, arrays of inline nodes, in place of the `oldText` and `newText` strings (#1827; markup-carve/carve#2083). `{~/old/~>/new/~}` emphasizes both halves, each half takes part in resolution and carries positions, and an ingest refuses the old fields.
- A `{~ ~}` pair is a substitution only at a top-level `~>` (#1827; markup-carve/carve#2083); an arrow inside code, math, an inline literal, a comment or an escape leaves a forced strike.
- An emphasis kind open outside a braced span is open again inside it (#1841; markup-carve/carve#2091): a closer inside a braced pair cannot close an outer one, and `*a {/b *c* d/} e*` keeps its inner strong.
- An unclosed code span, math run or inline literal ended at a forced or editorial closer keeps its line break inside a line block (#1842; markup-carve/carve#2089).
- The HTML import report lists an element's own row before the rows for its attributes (#1839), the order markup-carve/carve-php#1737 settled.
- The Carve writer adds no escape inside an editorial comment's text, whose content is literal, and refuses one holding a closing brace (#1847).

### Added

- `carve --report-includes FILE` (#1774) writes the complete include dependency list as JSON; resolvers can classify refusals with `IncludeUnresolved.denial`. The Node filesystem resolver now returns that unresolved object instead of `null` for denied targets.
- `resolveMention` and `resolveTag` (#1769) map social tokens through host data, keeping the inert fallback and URL-scheme checks.
- `migrateBbcode()` (#1671) returns BBCode conversion in the shared migration result envelope.
- Include expansion (#356, #1694, #1701, #1733). `expandIncludes()`, `carve flatten`, `findDirectiveSites()`, and rendering a tree the host already holds; an included child is parsed with the caller's extensions.
- Importer fidelity diagnostics (#1671, #1673). Every importer classifies each construct as preserved, normalized, degraded or dropped, with a confidence.

### Fixed

- Footnote bodies claim the right lines (#1653, #1664, #1666, #1667). A nested definition keeps its authored column, a trailing line falls to the reachable note, and a column-0 line after a description-hosted note is a top-level sibling (markup-carve/carve#1946, markup-carve/carve#1971, markup-carve/carve#1974).
- A bare delimiter pairs across only what PART 9 §9 E2a names (#1726, #1729, #1746, #1751, #1762; markup-carve/carve#2027, markup-carve/carve#2046). Code spans, raw inlines, braced inlines, link destinations and autolinks are opaque; plain braces, attribute blocks and link labels are not.
- An attribute block after an escaped character stays literal (#1771): `x\*{a}` renders `x*{a}` instead of dropping `{a}`.
- A link, image or span after a backtick an earlier construct used up is read (#1815), where the paragraph's later brackets used to stay literal.
- Include resolution refuses what it cannot contain (#1690, #1702, #1703, #1704, #1714): a blank or relative root is refused, a directive closes at the first pair outside a quoted run, the byte budget counts what was read, and every filesystem denial reaches the caller as a warning.
- An inline include leaves one text run and one span (#1739, #1741), and host text cut around it publishes only its own span (#1764).
- The Djot importer keeps Djot-only block markers and document structures (#1669, #1670).
- The BBCode input limit is measured in UTF-8 bytes (#1672).
- A hash is escaped on the Markdown target where the line would open or close an ATX heading (#1768, #1779), including an unnumbered caption placeholder (#1767).
- The Carve writer round-trips three more shapes (#1759, #1763, #1773): an emphasis wrapping a strong, a caret before an escaped closing brace, and an emphasis ending in an empty code span.
- The HTML importer keeps a space after an element that ends in a `<br>` (markup-carve/carve-rs#1706), as carve-php and carve-rs do: `<p>a <strong>x<br></strong> b</p>` no longer loses the space before `b`.
- The Carve writer escapes a caret before a node written with `[`, and a dollar before a backtick run or inline math (#1795). A caret before an imported link no longer reads back as an inline note.
- The Carve writer escapes the colon of a text-final `:name` before a node written with `[` (#1808), so it no longer reads back as an inline extension.
- The Markdown importer writes a link with an empty destination as its text and an image as its plain alt text (#1800, #1811), since Carve reads `[x]()` as literal text. A title keeps a span, a reference to an empty-destination definition is unwrapped and the definition dropped, and spaces around an inline destination are no longer percent-encoded.
- The Markdown importer keeps a lazy continuation line in its block quote and escapes a continuation line shaped like a link definition (#1812), which Carve would otherwise read as a definition and drop.
- An emphasis ending in a hard break keeps its closer (#1786) in the Carve writer and the HTML importer.
- A hard break at the edge of an inline construct in a table cell keeps its space (#1856; markup-carve/carve#2067, markup-carve/carve-php#2172). Only a break that is a direct child at the cell's edge writes nothing, so `<td><ins><br></ins></td>` is written `{+ +}` rather than the empty brace pair `{++}`, which reads back as literal text.
- Two touching backtick runs, such as adjacent code spans, are separated by an empty comment `{%  %}` (#1818, #1833) in the Carve writer and the HTML importer, instead of merging into one span.
- The Markdown importer ends a fence in a list item where the item ends (#1823), measures a fence's indent from its item's content column (#1825), and writes a fence on an item's first line as code without converting its body (#1836).

[Unreleased]: https://github.com/markup-carve/carve-js/compare/0.2.6...HEAD
[0.2.6]: https://github.com/markup-carve/carve-js/compare/0.2.5...0.2.6
[0.2.5]: https://github.com/markup-carve/carve-js/compare/0.2.4...0.2.5
[0.2.4]: https://github.com/markup-carve/carve-js/compare/0.2.3...0.2.4
[0.2.3]: https://github.com/markup-carve/carve-js/compare/0.2.2...0.2.3
[0.2.0]: https://github.com/markup-carve/carve-js/compare/0.1.17...0.2.0
[0.1.17]: https://github.com/markup-carve/carve-js/compare/0.1.16...0.1.17
[0.1.16]: https://github.com/markup-carve/carve-js/compare/0.1.15...0.1.16
[0.1.15]: https://github.com/markup-carve/carve-js/compare/0.1.14...0.1.15
[0.1.14]: https://github.com/markup-carve/carve-js/compare/0.1.13...0.1.14
[0.1.13]: https://github.com/markup-carve/carve-js/compare/0.1.12...0.1.13
[0.1.12]: https://github.com/markup-carve/carve-js/compare/0.1.11...0.1.12
[0.1.11]: https://github.com/markup-carve/carve-js/compare/0.1.10...0.1.11
[0.1.10]: https://github.com/markup-carve/carve-js/compare/0.1.9...0.1.10
[0.1.9]: https://github.com/markup-carve/carve-js/compare/0.1.8...0.1.9
[0.1.8]: https://github.com/markup-carve/carve-js/compare/0.1.7...0.1.8
[0.1.7]: https://github.com/markup-carve/carve-js/compare/0.1.6...0.1.7
