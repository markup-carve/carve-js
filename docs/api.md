# Library API

`@markup-carve/carve` is the public API of the Carve 0.2 engine. It follows the library calls of
`spec/0.2/tooling.md` (C2-T-005) and refuses with the typed errors of C2-T-040. It replaces the 0.1 API of
the same package; [Migrating from 0.1](#migrating-from-01) maps each 0.1 call to its replacement.

Beside the calls of C2-T-005, the root entry holds a fixed set of engine additions that keep their shape through 0.2.x:
the version and limit constants, `renderWithDocumentTransforms`, `treesEqual`, `headingId`,
`includeRegion`, `isUrlAllowed`, `urlScheme`, `stringOffsetOfByte`, `utf8Length`, the lint fixes, the editor session
and the writer registry. The header of `public/index.ts` lists them; nothing else of the engine is reachable.

| Entry | Runs in | Holds |
|---|---|---|
| `@markup-carve/carve` | browsers, Node, Deno, bundlers (Vite, webpack, Astro, Obsidian) | every core call below and the node types |
| `@markup-carve/carve/node` | Node | `fileSystemResolver` and its `FileResolverOptions`, the include resolver that reads files |
| `@markup-carve/carve/extensions` | browsers, Node, bundlers | the standard extensions, their option types and the renderer output constructors ([Extensions](#extensions)) |
| `@markup-carve/carve/import` | browsers, Node, bundlers | `importDocument` for Markdown, GFM, Djot, BBCode and HTML, `BbcodeInputTooLargeError`, `BBCODE_MAX_INPUT_LENGTH` ([import.md](import.md)) |
| `@markup-carve/carve/export` | browsers, Node, bundlers | `toMarkdown`, `toPlainText`, `toAnsi` and the export writers ([export.md](export.md)) |
| `@markup-carve/carve/upgrade` | browsers, Node, bundlers | `upgrade`, the 0.1 to 0.2 source upgrade; it carries the 0.1 reader |
| `@markup-carve/carve/prettier` | Prettier 3 | the Prettier plugin for `.crv` files |

Every entry is an ES module with TypeScript declarations. The root entry loads one runtime dependency, `parse5`,
which the HTML importer uses; `./import` adds micromark and djot.js, so a host that imports no Markdown or Djot
never loads them.

## Migrating diagnostic and tree error codes in 0.2.x

In 0.2.0, `Diagnostic.code` (including `ImportDiagnostic.code`) was `string`. In 0.2.1 it is the exported
`DiagnosticCode` union. An unknown code is a type error; update to the latest engine declarations when new codes ship.
Keep a `default` branch when switching over codes to handle values received from a newer engine:

```ts
import type { Diagnostic, DiagnosticCode } from '@markup-carve/carve'

function label(entry: Diagnostic): string {
  switch (entry.code) {
    case 'duplicate-id': return 'duplicate id'
    default: return entry.code
  }
}
const known: DiagnosticCode = 'duplicate-id'
```

## Migrating errors in 0.2.1

Every error carve-js throws on purpose extends the exported abstract `CarveError`, so one
`error instanceof CarveError` separates a Carve refusal from a defect. All fields are `readonly`. Errors that point
at a place carry `path` (RFC 6901, the empty pointer for the root) and `reason`, a closed kebab-case code; the prose
moved to `message`, which is for display only. The fields and codes are those of the error table of the
specification (`data/errors.json`, C2-T-080), so a host reads the same fields from every engine. A later contract may
add a code, so a `switch` over `reason` keeps a `default` branch.

| Error | 0.2.0 | 0.2.1 |
|---|---|---|
| `CarveTreeError` | `code: TreeErrorCode`, prose `reason` | `reason: TreeErrorReason` (codes below); `TreeErrorCode` is gone |
| `CarvePatchError` | prose `reason` | `reason: PatchErrorReason` |
| `CarveSourcePatchError` | prose `reason` | `reason: SourcePatchErrorReason` |
| `CarveLayoutError` | prose `reason` | `reason: LayoutErrorReason` |
| `CarveMergeError` | message only | `reason: MergeErrorReason` (`inconsistent-state`) |
| `CarveOptionError` | `option`, `path` | also `reason: OptionErrorReason`; a nested value's `path` points below the option |
| `CarveInputError` | message only | `profile` and `limit` |
| `ImportInputError` | `foreignType`, `code: 'import-input-error'` | `from` (the `from` of the import) and `reason: ImportInputReason` |
| `ImportLimitError` | extends `ImportInputError`; `limit: 'nodes' \| 'depth'` | extends `CarveError`; `from: 'html'`, `option: 'maxNodes' \| 'maxDepth'`, `limit`: the budget the caller gave |
| `EditorChangeError` | a `RangeError` | a `CarveError` |

The 0.2.0 tree codes map to the 0.2.1 codes as follows. A refusal that 0.2.0 reported as `tree-schema` now names
`invalid-extension`, `invalid-annotations`, `reader-check` or `too-deep` where one of those fits, and `invalid-value`
otherwise.

| 0.2.0 `code` | 0.2.1 `reason` |
|---|---|
| `tree-schema`, `tree-node-type` | `invalid-value`, or the more specific code above |
| `tree-root`, `tree-root-field` | `not-a-tree` |
| `tree-unknown-field` | `unknown-field` |
| `tree-unknown-node-type` | `unknown-node-type` |
| `tree-misplaced-node-type` | `misplaced-node` |
| `tree-envelope` | `invalid-envelope` |
| `tree-version` | `unsupported-version` |
| `tree-extension` | `unknown-required-extension` |
| `tree-depth` | `too-deep` |
| `json-syntax`, `json-number` | unchanged |

A refused option name says `unread-option` when the catalog has the option but the call does not read it
(`alignTables` on `render`), and `unknown-option` when no option has that name. Before the error table, these codes
were `not-applicable` and `unknown-option`; a missing `from` is now `invalid-value`.

```ts
import { applySourcePatch, CarveError, CarveSourcePatchError } from '@markup-carve/carve'

const unknown = `sha256:${'0'.repeat(64)}`
try {
  applySourcePatch('a', { version: 2, sourceBytes: 1, sourceFingerprint: unknown, targetTreeFingerprint: unknown, edits: [] })
  throw new Error('accepted')
} catch (error) {
  // Before (0.2.0): error.reason === 'stale source fingerprint'; CarveTreeError matched on error.code.
  if (!(error instanceof CarveSourcePatchError) || error.reason !== 'stale-source') throw error
  if (!(error instanceof CarveError)) throw error
}
```

The constructors take the code before the prose: `new CarveTreeError(path, reason, detail)`, and likewise for the
patch, source-patch and layout errors. `new CarveOptionError(option, detail, reason?, below?)` defaults to
`invalid-value`; `below` is the pointer into a nested value.

## Migrating to the settled public types in 0.2.1

The public API uses one `ByteRange` (`startOffset`, `endOffset`) for every UTF-8 source span. `Position`,
`Diagnostic.range`, `NodeLayout`, `SourceEdit`, `SourcePatchDiagnostic`, `fixEdits` and upgrade edits share those
names. Include resolver causes and layout `continuationStyle` values use kebab-case.

| Before (0.2.0) | After (0.2.1) |
|---|---|
| `layout.nodes[0].startByte`, `patch.edits[0].endByte` | `layout.nodes[0].startOffset`, `patch.edits[0].endOffset` |
| `{ error: 'not_found' }`, `continuationStyle: 'marker_line'` | `{ error: 'not-found' }`, `continuationStyle: 'marker-line'` |
| `render(source, { labels: { footnoteBacklinnk: 'Back' } })` silently ignores the typo | `CarveOptionError` points to `/labels/footnoteBacklinnk`; the 15 core names are typed by `Labels` |
| `labels: { details: 'Details' }` for a standard extension | `labels: { 'carve.details': 'Details' }`; an untitled block spoiler uses `'carve.spoilerBlock'` |
| `tabsExtensions` plus a separately keyed `tabsRenderer` | `tabs()` from `./extensions` returns one bundle; `tabs({ mode: 'aria' })` selects ARIA output |
| root `ImportOptions` and `./import` `ImportOptions` | root `CoreImportOptions` for HTML/BBCode; `./import` keeps `ImportOptions` for all formats |
| invalid factory mode or option throws `Error` or `RangeError` | `CarveOptionError` with the option name and path |
| `linkPolicy({ allowedSchemes: ['https'] })` | `linkPolicy({ allow: ['https'] })`; the scheme fields share `UrlPolicy` |
| `createEditorSession(source, { positions: false })` compiles, then throws | `EditorSessionOptions` only permits `positions: true`; every snapshot has positions |
| `RenderOutput` returned by `renderWithDiagnostics` | `RenderResult`, with the same `html`, `diagnostics` and `suppressedDiagnostics` fields |

```ts
import { parseWithLayout, render } from '@markup-carve/carve'
import { tabs } from '@markup-carve/carve/extensions'

const layout = parseWithLayout('a').layout
const firstByte = layout.nodes[0]!.startOffset
const html = render(':::: tabs\n::: tab "A"\nBody\n:::\n::::\n', tabs({ mode: 'aria' }))
```

0.2.1 is the last release that changes a public type in a breaking way. What moved:

| 0.2.0 | 0.2.1 |
|---|---|
| `includes?: unknown` on `ParseOptions`, `RenderOptions` and `LintOptions` | `IncludeResolver \| IncludeConfig \| null` |
| `allowLosses?: readonly string[]` | `readonly RenderLossCode[]` |
| `platforms?: readonly string[]` | `readonly LintPlatform[]` |
| `fixableRules: readonly string[]` | `readonly RuleId[]`; `RuleId` is exported |
| `FixResult.applied: Map<string, number>` | a frozen record by rule id: `result.applied['markdown-strong-double-star']`, and `JSON.stringify` keeps it |
| `fixEdits` returns `FixEdit[]` (`startOffset`, `endOffset`, `text`) | `SourceEdit[]` (`startOffset`, `endOffset`, `replacement`), the edit of source patches (C2-T-068); `FixEdit` is gone |
| `UpgradeEdit` (`range.startOffset`, `range.endOffset`, `text`, `entry`) | `SourceEdit` and `entry` |
| `upgrade(...).records[].range` in UTF-16 units | in UTF-8 bytes, as every diagnostic range counts |
| `upgrade(...).records[].class` `'unverified explanation'`, `status` `'no mapped row'` | `'unverified-explanation'`, `'no-mapped-row'` |
| `lint(source \| PreparedLint \| { document })` | `lint(source \| PreparedLint)`; only a handle of `prepareLint` was ever read |
| `TablePreservationReport.unchecked: readonly string[]` | `readonly TableUncheckedField[]` |
| `codeBlockRenderer(node: Readonly<CodeBlockNode>, ...)` | `ReadonlyNode<CodeBlockNode>`, deeply read-only; the callback type is `CodeBlockRenderer` |

New exported names for types that public signatures already used: `MergeConflictReason`, `PatchDirection`,
`TableTargetOptions`, `ReadonlyNode` and `CodeBlockRenderer` from the root entry, and `RegisteredExtension` from
`./upgrade`.

## Migrating sessions and tree tools in 0.2.1

Every session is now made by a factory, and every session result names its tree `tree`:

| 0.2.0 | 0.2.1 |
|---|---|
| `new IncrementalLintSession(options)`, refused on the first `analyze` | `createIncrementalLintSession(options)`, refused at once with `CarveOptionError`; `IncrementalLintSession` is an interface, and the session keeps a copy of the options |
| `EditorSnapshot.ast` | `EditorSnapshot.tree` |
| `StreamingSnapshot.tree: DocumentNode` | `ReadonlyDocumentNode`; copy it before editing |
| `mergeTree`, `createSourcePatch`, `SourceSnapshot.tree`, `assessTablePreservation`, `renderWithTablePreservation` take `DocumentNode` | `ReadonlyDocumentNode`, so a frozen snapshot tree needs no cast |
| `createReversibleTreePatch`, `summarizeTreeChanges` with inferred results | declared `ReversibleTreePatch` and `TreeChange[]` |

```diff
-const session = new IncrementalLintSession({ platforms: ['github'] })
+const session = createIncrementalLintSession({ platforms: ['github'] })
-const blocks = editor.snapshot().ast.children
+const blocks = editor.snapshot().tree.children
```

## Migrating to AST 3.0 in 0.2.1

Node identity moved from the declared `carve.identity` data namespace to the core `id` field of every node, so the
tree contract is now 3.0 (C2-A-224 to C2-A-230). `parse` writes `"astVersion": "3.0"`. `decodeTree` and
`validateTree` refuse a 2.x tree and any `carve.identity` declaration; run a stored tree through `migrateTree` or
`carve migrate-ast` first. Migration moves `data["carve.identity"].id` to `id` and drops the declaration; a 3.0 tree
comes back unchanged.

```diff
-{"type":"document","astVersion":"2.0","extensions":[{"name":"carve.identity","version":"1","required":false,"slots":[]}],
- "children":[{"type":"paragraph","data":{"carve.identity":{"id":"p-17"}},"children":[{"type":"text","value":"First."}]}]}
+{"type":"document","astVersion":"3.0",
+ "children":[{"type":"paragraph","id":"p-17","children":[{"type":"text","value":"First."}]}]}
```

`id` is supplied by the host and never generated by a parser. It is not `attrs.id`. HTML and the Carve writer ignore
it; equality, `applyPatch`, editor sessions, `mergeTree` and source patches keep or match it as they did the old
data value.

## Migrating extension renderers in 0.2.1

From 0.2.1 an extension renderer returns structured output that the host checks and writes (C2-X-034, C2-X-083 to
C2-X-087), and the extension host contract is frozen. Documents and the HTML of the standard extensions do not
change, and their trees change only for the inline spoiler (below); otherwise only a host that registers its own
renderer or calls a factory by its 0.2.0 shape is affected.

| 0.2.0 | 0.2.1 |
|---|---|
| a renderer returns an HTML string | it returns one output node: `element`, `text`, `fragment`, `content` or `raw` |
| `host.blocks(nodes, depth)`, `host.inlines(nodes)` return HTML | they return a `content` node to put among the children of an element |
| `host.escapeText`, `host.escapeAttribute`, `host.attribute` | removed: the host escapes every text and attribute value |
| `host.attributes(node, options)` returns a string | it returns `[name, value]` pairs for `attributes`; the `element` option is gone |
| the renderer applied `idPrefix` to its ids | the host maps every `id`, id reference and `name`; write them unprefixed |
| HTML from a build tool, written as it is | a `raw` node from a renderer registered with `trustedRaw: true` |
| a non-string result writes the fallback | output that fails the check writes the fallback, with `extension-renderer-failed` |
| `ExtensionDefinition.documentTransform` is a function | it is `{ transform, appliesTo? }`; a failure names the extension |
| `glossary()`, `index()`, `citations()`, `codeCallouts()` and the transforms return `transforms` | their transforms ride on their definitions; spread the bundle into `render` |
| `tableOfContents()`, `headingNumbers()` and the other navigation factories return an `ExtensionDefinition` | every factory returns an `ExtensionBundle` |
| `tabNormalize(4)` | `tabNormalize({ width: 4 })` |
| `imgFence()` takes no options; `imgFenceRenderers` from `./extensions` | `imgFence(options)`; take `imgFence().renderers` |
| `details()` and `spoiler()` built `summary` and `content` slots | they register the catalog definitions: `carve.details` and `carve.spoilerBlock` have `title` and `body`, `carve.spoiler` has no slot |

The `carve.spoiler` node of `:spoiler[...]` held its content only in its fallback in 0.2.0, with empty `children`. From
0.2.1 (carve#8009) it holds the content in `children`, which `spoiler()` writes, and a copy in its fallback (C2-X-064).
Resolution visits `children` when the renderer is registered (C2-X-032), so a reference link inside a spoiler writes
the link from source, from a parsed tree and from a decoded tree, also inside the slot of a tab. A host renderer for
`carve.spoiler` should write `node.children`; a tree stored by 0.2.0 still decodes, and its spoiler writes its empty
`children`, so parse such a document again. A heading takes the text of the spoiler's children into its generated id
(C2-H-143): `= T :spoiler[hi]` gets the id `T-hi`, where 0.2.0 gave `T`.

A 0.2.0 renderer:

```ts
const badge = {
  version: '1',
  render: (node, host) => `<span class="badge"${host.attributes(node)}>${host.inlines(node.children)}</span>`,
}
```

The same renderer in 0.2.1:

```ts
const badge = {
  version: '1',
  render: (node, host) => ({
    type: 'element',
    name: 'span',
    attributes: [['class', 'badge'], ...host.attributes(node)],
    children: [host.inlines(node.children)],
  }),
}
```

`element('span', attributes, children)`, `text(value)`, `fragment(children)` and `raw(html)` from
`@markup-carve/carve/extensions` build the same objects with their types.

The host refuses output it cannot check: a `script`, `style`, `iframe` or another element of the list of C2-X-084, an
attribute name that is no HTML name, two attributes of one name, children on a void element, or nesting deeper than
256. It drops event handler attributes and tests `href`, `src` and the other URL attributes against the URL policy, as it
does for core output. The Markdown, plain-text and ANSI exports never call a renderer (C2-X-087).

## Migrating result fields in 0.2.x

`ParseResult`, `LayoutResult`, `ImportResult` and `MigrationResult` now name their tree field `tree`.
The other fields and the tree value are unchanged. Update property reads and destructuring in TypeScript:

```diff
-const { document, diagnostics } = parseWithDiagnostics(source)
+const { tree, diagnostics } = parseWithDiagnostics(source)
```

The same `document` to `tree` change applies to `parseWithLayout`, `importDocument` and `migrateTree`.

## Migrating source reading, writer output and strict imports in 0.2.x

- **Column-0 plus.** In 0.2.0 a `+` at column 0 directly below a list item or a quote was paragraph text. It now
  attaches the following block to that item or quote (C2-B-240 to C2-B-253). Write `\+` where the plus must stay
  literal. With `rules: { "plus-attach": "on" }`, `lint` reports `plus-attach` and `fix` rewrites the source to the plus-free form it reads as.
- **Writer escapes.** `write`, `writeDocument('carve', ...)` and `fmt` place backslashes by the shared Stage B
  escape procedure (C2-W-125), and keep the authored block where no spelling reads back (C2-W-088). Some escapes
  move or disappear; re-check any writer output you pinned in tests.
- **Strict imports.** `importDocument` with `strictLosses: true` used to return a tree and source whose losses were
  error diagnostics. It now throws `CarveRenderError` with code `render-loss`; read the losses from the error's
  `diagnostics`. Codes listed in `allowLosses` are still exempt.
- **Editor snapshots** are deeply read-only ([Editor sessions](#editor-sessions)), and `writeDocument` options are
  typed by the literal target name ([Writers](#writers)).
- **Layout sidecars.** `validateLayout` is gone. `write`, `writeWithDiagnostics` and `writeDocument('carve', ...)`
  read a supplied `layout` as the reader does and throw `CarveLayoutError` with `path` and `reason` for a record it
  refuses (C2-W-001, C2-L-058); a malformed `layout` no longer throws `CarveOptionError`. A sidecar that only does
  not fit the tree is still accepted, and the writer ignores what it cannot use. Replace a `validateLayout(layout, tree)`
  check with the `write` call itself, or catch `CarveLayoutError` around it.

## Calls

| Call | Takes | Returns | Refuses with |
|---|---|---|---|
| `parse` | source (string or UTF-8 bytes), `ParseOptions` | the resolved tree (`DocumentNode`) | `CarveOptionError` |
| `parseWithDiagnostics` | as `parse` | `{ tree, diagnostics, suppressedDiagnostics }` | `CarveOptionError` |
| `parseWithLayout` | as `parse` | the same and `layout`, the source-layout sidecar; the tree is the `parse` tree for the same options, so `positions: false` drops `pos` | `CarveOptionError` |
| `render` | source or a tree, `RenderOptions` | HTML; a supplied tree is validated and resolved on a copy, never in place | `CarveOptionError`, `CarveInputError`, `CarveRenderError`, `CarveTreeError` |
| `renderView` | as `render` | the resolved view before document transforms and HTML ([Named snippets](#named-snippets)) | `CarveOptionError`, `CarveInputError`, `CarveTreeError` |
| `renderWithDocumentTransforms` | source or a tree, a list of `NamedDocumentTransform`, `RenderOptions` | as `renderWithDiagnostics` | as `renderWithDiagnostics` |
| `renderDiff` | two trees, `RenderOptions` without `includes`, which only parse reads | readable HTML with `ins` and `del` for changes | as `render` |
| `renderWithDiagnostics` | as `render` | `{ html, diagnostics, suppressedDiagnostics }`; under `strictLosses` a loss gives an empty `html` and entries of severity `error` | `CarveOptionError`, `CarveInputError`, `CarveTreeError` |
| `createEditorSession` | source, `ParseOptions` | a revisioned UTF-16 editor session | `CarveOptionError` (also for `positions: false`), `EditorChangeError` for invalid edits |
| `createStreamingSession` (staged) | fixed parse and render options | an append-only session with `append`, `snapshot` and `finish` | `CarveOptionError` after finish |
| `createIncrementalLintSession` | `LintOptions` | a lint session for one document with `analyze` and `reset` | `CarveOptionError` |
| `format` | source, `{ alignTables, normalize, extensions }` | canonical source | `CarveOptionError`, `CarveWriteError` |
| `formatWithDiagnostics` | as `format` | `{ source, diagnostics }` | `CarveOptionError` |
| `write` | a tree, `{ layout, alignTables, extensions, check }` | canonical source | `CarveOptionError`, `CarveTreeError`, `CarveLayoutError`, `CarveWriteError` |
| `writeWithDiagnostics` | as `write` | `{ source, diagnostics }` | `CarveOptionError`, `CarveTreeError`, `CarveLayoutError` |
| `lint` | source, `{ rules, platforms, upgrade, includes, extensions, headingIds }` | diagnostics | `CarveOptionError` |
| `lintWithDiagnostics` | as `lint` | `{ diagnostics, suppressedDiagnostics }` | `CarveOptionError` |
| `prepareLint` | source, lint options | a handle with the resolved `document`, parse `diagnostics` and `suppressedDiagnostics` | `CarveOptionError` |
| `fix` | source, `{ rules, platforms, upgrade, extensions, headingIds }` | `{ output, applied }`, as `carve lint --fix` writes it ([Lint fixes](#lint-fixes)) | `CarveOptionError` |
| `fixEdits` | source, a diagnostic of `lint`, the options of `fix` | the edits that fix that finding, or null | `CarveOptionError` |
| `importDocument` | HTML or BBCode as text or UTF-8 bytes, `{ from: 'html' \| 'bbcode', strictLosses, allowLosses, maxLosses }`; HTML also `rawHtml`, `labels`, `adapter`, `listTable`, [`alignmentClasses`](import.md) (default `{}`), `maxNodes`, `maxDepth` | `{ tree, source, diagnostics }` | `CarveOptionError`, `ImportInputError`, `ImportLimitError`; `CarveRenderError` under `strictLosses` |
| `includeDependencies` | a tree, `{ ranges }` | its include dependencies; with `ranges`, each directive's byte range | `CarveOptionError`, `CarveTreeError` |
| `includeRegion` | file text, a region name, `{ code }` | `{ ok, text, start, end }` or `{ ok: false, reason }` | `CarveOptionError` |
| `positionOf` | source, a UTF-8 byte offset | `{ line, column }` as the command line counts them (C2-T-041) | `CarveOptionError` |
| `headingId` | the plain text of a heading, `{ headingIds }` | the id the option generates, or null under `off` | `CarveOptionError` |
| `diffTree` | two trees | a JSON Patch (RFC 6902) over `encodeTree` | `CarveTreeError` |
| `mergeTree` | base, ours, theirs, `{ extensions }` | a merged tree or typed conflicts | `CarveTreeError`, `CarveMergeError` |
| `treesEqual` | two trees or nodes | whether they are the same document (C2-A-161) | |
| `applyPatch` | a tree, a patch, `{ fingerprint, extensions }` | the patched tree | `CarveOptionError`, `CarveTreeError`, `CarvePatchError` |
| `createReversibleTreePatch` | two trees, `{ extensions }` | a version 2 patch with the operations of both directions and the fingerprints of both trees | `CarveOptionError`, `CarveTreeError` |
| `applyReversibleTreePatch` | a tree, a reversible patch, `'forward'` or `'inverse'`, `{ extensions }` | the patched tree | `CarveOptionError`, `CarveTreeError`, `CarveReversiblePatchError` |
| `summarizeTreeChanges` | two trees, `{ extensions }` | a list of `TreeChange`, each `added`, `removed`, `moved` or `changed` with its `path` | `CarveOptionError`, `CarveTreeError` |
| `assessTablePreservation`, `renderWithTablePreservation` | a tree (the second also source), a table target, options | the table report, alone or with the rendered output ([table preservation](table-preservation.md)) | `CarveOptionError`, `CarveTreeError`, `CarvePreservationError`; rendering also `CarveInputError` and, for an export target, `CarveExportError` |
| `createSourcePatch` | a source snapshot, target tree, `{ extensions }` | ready patch or unresolved diagnostics | `CarveTreeError`, `CarveLayoutError`, `CarveOptionError` |
| `applySourcePatch` | source and version 2 patch | patched text or bytes | `CarveSourcePatchError` |
| `formatSourcePatch` | source and formatter options | ready patch or unresolved diagnostics | `CarveOptionError` |
| `sourceFingerprint`, `treeFingerprint` | source, or a tree | `sha256:` and a hex hash | `CarveOptionError`, `CarveTreeError` |
| `encodeTree`, `encodeEnvelope` | a tree | JSON text; `encodeTree` uses JSON Canonicalization Scheme key order | `CarveTreeError` |
| `decodeTree` | JSON text, `{ extensions, source, annotations }` | the tree | `CarveOptionError`, `CarveTreeError` |
| `validateTree` | a value, `{ extensions, annotations }` | nothing | `CarveOptionError`, `CarveTreeError` |
| `smartTypographyTree` (staged) | a valid tree, `{ locale, extensions }` | a fresh tree with literal Unicode quotes, dashes and ellipses | `CarveOptionError`, `CarveTreeError` |
| `text`, `emphasis`, `strong`, `code`, `link`, `paragraph`, `heading`, `listItem`, `bulletList`, `orderedList`, `table`, `codeBlock` | the node's content and options (C2-T-082) | a typed node | none |
| `migrateTree` | the JSON value of a 1.x, draft, 2.x or 3.0 tree, `{ source }` | `{ tree, envelope, layout, diagnostics }` | `CarveOptionError`, `CarveTreeError` |
| `writeDocument`, `createWriterRegistry` | a target name and a tree | `{ output, diagnostics }` | `CarveOptionError`, and the errors of the writer |

Each call accepts an option of the spec option table exactly when a stage it runs reads it (C2-T-005): the `read_by`
column of `data/options.json`. Any other option of that table throws `CarveOptionError` with reason `unread-option`.

The `annotations` sidecar is `{ ranges }`; each range has `id`, `start` and `end`, and may carry a `data` object
whose keys are qualified names declared on the tree's root or envelope (C2-A-214, C2-A-029). The reader checks it and
leaves it unchanged.

`smartTypographyTree` is staged (C2-T-061): its options and result may change in a 0.2.x minor release, and its
declarations carry `@experimental`. It applies smart punctuation to editor text already held in a tree. It copies the
tree, changes eligible prose text and leaves the input untouched. The locale defaults to `en`; `de` writes German quote glyphs.
Code, raw content, math, URLs, destinations and attributes are unchanged. Pass `extensions` when a tree
needs registered extension definitions for validation. A locale takes its exact row, then its language row,
then English. Unit spacing is unchanged too.
The returned tree contains literal glyphs, so `write` and exports retain them even with `smartTypography: false`.

```ts
import { smartTypographyTree, write, type DocumentNode } from '@markup-carve/carve'

const document: DocumentNode = { type: 'document', astVersion: '3.0', children: [
  { type: 'paragraph', children: [{ type: 'text', value: '"Hallo" -- sagte er...' }] },
] }
const transformed = smartTypographyTree(document, { locale: 'de' })
const source = write(transformed)
```

The tree builders of C2-T-082 build the shapes a generating host needs most, returning the same typed nodes `parse`
gives: `text`, `emphasis`, `strong`, `code`, `link`, `paragraph`, `heading`, `listItem`, `bulletList`, `orderedList`,
`table` and `codeBlock`. Inline children are a list of nodes and strings, or one string; a string is a text node. In
`listItem` a string is a paragraph. `bulletList` and `orderedList` take `{ spacing }` (`tight` by default), and
`orderedList` also `{ start }`. `table` takes rows of cells and `{ header: true }` for a header row. The builders check
no more than their argument types; `write`, `render` and `validateTree` check the tree as usual.

```ts
import { bulletList, heading, link, listItem, paragraph, strong, table, write } from '@markup-carve/carve'

const source = write({ type: 'document', astVersion: '3.0', children: [
  heading(1, 'Report'),
  paragraph(['Totals for ', strong('November'), ', see ', link('https://example.com/r', 'details'), '.']),
  bulletList([listItem('Revenue up'), listItem('Costs flat')]),
  table([['Region', 'Sales'], ['North', '12']], { header: true }),
] })
```

`prepareLint(source, options?)` parses with the layout and resolution facts lint needs. Read its `document` and parse
`diagnostics` for other analysis, then call `lint(prepared)` to reuse that parse. With `includes`, the document and parse
diagnostics describe the root source; `lint(prepared)` also checks included files. Pass lint options to `prepareLint`; the
handle keeps them for `lint`. Create a new handle after changing the source. Do not mutate its document before linting.

```ts
import { lint, prepareLint } from '@markup-carve/carve'

const prepared = prepareLint('= Title\n\nSee [missing][].')
const headings = prepared.document.children.filter((node) => node.type === 'heading')
const diagnostics = lint(prepared)
```

`lint` reports at most 100 failed includes, or fewer with a lowered `maxDiagnostics` in the `includes` object (C2-T-024).
`lintWithDiagnostics(source, options?)` returns the same findings with `suppressedDiagnostics`, the number of failed
includes past that limit. It is 0 when none was left out, and `carve lint --json` writes it as `suppressed`. `rules`
takes the ids of lint rules only. A code of the parse channel, such as `include-not-found`, is always reported, and
naming one in `rules` throws `CarveOptionError`.

For an editor that analyzes repeated edits to one document, keep one `createIncrementalLintSession(options?)` session
for that document; it refuses options `lint` refuses with `CarveOptionError` and copies the options record, its lists
and an include config (extension definitions and resolvers are used as given). Each
`analyze` call returns a prepared handle and the same diagnostics as `lint(source, options)`. For a one-line prose edit
whose block reparses as plain text and cannot change document-wide facts, it reuses unchanged block trees and layout
records with adjusted offsets. Other edits parse the complete new source. It reuses block-local findings when the
block's source and parsed tree are unchanged, checks one neighbor on either side of an edit, and recomputes
document-wide findings and suppressions as needed. Treat returned documents as immutable while the session is in use,
since unchanged blocks can be shared between results. The session keeps its lint options; create a new session when they
change. Call `reset()` when an external input, such as an included file, changes.

```ts
import { createIncrementalLintSession } from '@markup-carve/carve'

const session = createIncrementalLintSession()
const { prepared, diagnostics } = session.analyze('= Title\n\nSee [missing][].')
const headings = prepared.document.children.filter((node) => node.type === 'heading')
```

Helpers: `fixableRules` lists the lint rules that `fix` rewrites. `isUrlAllowed` and `urlScheme` test a URL against a
URL policy (for an extension renderer that writes a link); the policy is read as the `urlPolicy` option, so one with
both lists throws `CarveOptionError`. `DEFAULT_DENIED_SCHEMES` is the default deny list, frozen. `utf8Length` and
`stringOffsetOfByte` turn the byte ranges of diagnostics and positions into string offsets; an offset outside the
source throws `CarveOptionError`, as `positionOf` does. `AST_VERSION`, `LAYOUT_VERSION` and `MAX_TREE_DEPTH` are
the contract constants. `VERSION` is the package version, `SPEC_VERSION` is `{ version: '0.2', commit }` with the
commit of the specification the engine pins, `SMART_PUNCTUATION` lists each `smart_punctuation` kind with its
`glyph` and `source` (C2-A-098), and `NODE_TYPES` holds the `block` and `inline` node type lists of the
pinned tree schema; the build writes all three. The node types (`DocumentNode`, `Block`, `Inline` and one interface per node) and the option
types are exported as types.

```ts
import { parse, render, renderWithDiagnostics } from '@markup-carve/carve'

const html = render('= Hello /Carve/', { headingIds: 'lower' })
if (!html.includes('<em>Carve</em>')) throw new Error(html)

const tree = parse('Some *strong* text.')
if (tree.children[0]?.type !== 'paragraph') throw new Error('no paragraph')

const result = renderWithDiagnostics('`x`{=latex}')
if (result.diagnostics[0]?.channel !== 'render-loss') throw new Error('no loss reported')
```

## Editor sessions

`createEditorSession(source, options?, priorTree?)` returns a source-authoritative session. `snapshot()` gives a revision, the
source and its resolved 0.2 tree, UTF-16 node ranges, and the number of source bytes parsed. `update(changes)`
applies sorted, nonoverlapping `{ from, to, insert }` edits in the previous snapshot's UTF-16 coordinates. It returns the new snapshot plus `changedPaths`. An invalid range or a range that splits a Unicode scalar
throws `EditorChangeError` without changing the session. A plain paragraph edit reuses untouched paragraphs; other
edits parse the whole document again.

When `priorTree` is the tree for the same source, its node `id` values are carried into the
snapshot. A later update keeps a host id on a uniquely matched node, including a node shifted by a sibling insertion.
Editor snapshots are deeply read-only. Their `tree`, mapped nodes and token ranges cannot be changed;
copy a value before editing it. Plain `parse` trees remain mutable. Code that assigns to a snapshot member must switch
to a copied value when upgrading within 0.2.x. Every public call that reads a tree accepts the snapshot tree directly.
The host supplies new ids; plain `parse` does not generate them. Node identity is the core `id` field only: 0.2.0
snapshots also carried a path-based `identity` record (`NodeIdentitySidecar`), which 0.2.1 removes. A host that needs
stable ids across edits sets `id` on the nodes of `priorTree`. The tree reader rejects duplicate ids at the second
node in structural walk order (C2-A-224 through C2-A-228). `applyPatch` preserves ids on surviving and moved nodes; a
replacement must carry its own id. The writer and HTML renderer ignore this namespace.

```ts
import { createEditorSession } from '@markup-carve/carve'

const session = createEditorSession('first\n\nsecond')
const update = session.update([{ from: 7, to: 13, insert: 'revised' }])
if (update.source !== 'first\n\nrevised') throw new Error('edit failed')
```

## Streaming parse sessions

`createStreamingSession` is staged (C2-T-060): carve-js has not declared streaming support in the shared streaming
manifest yet, so its options and results may change in a 0.2.x minor release, and its declarations carry
`@experimental`.

`createStreamingSession(options?)` starts an empty, append-only document. Pass text or UTF-8 bytes to `append`; a
byte chunk may end inside a character. Each call returns `{ tree, html, changed }`. The tree and HTML equal `parse`
and `render` of all bytes received so far. `changed` lists the zero-based top-level block indexes whose resolved
tree or rendered HTML changed since the preceding append, including removed indexes. A definition appended later
may change an earlier block. Each returned snapshot remains valid after later appends; its tree is typed read-only.

```ts
import { createStreamingSession } from '@markup-carve/carve'

const session = createStreamingSession()
session.append('See [target][].\n\n')
const update = session.append('[target]: /later')
if (!update.changed.includes(0)) throw new Error('reference block did not change')
const final = session.finish()
```

`snapshot()` reads the current state with an empty `changed` list. `finish()` returns the final state, releases the
retained parser state, and may be called repeatedly. An append after finish throws `CarveOptionError` naming
`session`. The session re-parses only the open syntactic tail after a safe top-level boundary, then resolves the
whole tree so references and ids stay current. See C2-T-056 through C2-T-060 in the specification.

## Options and errors

### Soft breaks and losses

`xrefDisplay: true` makes HTML cross-references honor a supplied `xref.display`: `number` keeps the numbered caption
or panel label, `title` uses the target caption title, and `full` joins both. Headings use their plain title for all
three forms; `page` keeps the default label for paged bridges. The option defaults to false. Carve source does not
spell `xref.display`; a host supplies it in a tree. The selected text uses the usual HTML escaping and shared
derived-text budget (C2-H-096).


`softBreak` writes a soft break as a line break (`newline`, the default), one space (`space`), or `<br>` and a line
break (`br`), for output such as chat that shows no source line break (C2-H-203). `allowLosses` lists render-loss
codes the host accepts: they are left out of the diagnostics and never fail a `strictLosses` render (C2-H-204).
`maxLosses` keeps the first losses, 100 by default, and counts the rest in `suppressedDiagnostics` (C2-H-205).
`strictLosses` counts every loss that is not allowed, also those `maxLosses` does not keep and failed extension transforms.
The render option `symbols` maps symbol names to replacement text. It defaults to an empty map. On the CLI, pass the map as JSON with `carve render --symbols`.

The HTML `importDocument` of the root entry and the `importDocument` of `@markup-carve/carve/import` read `allowLosses`, `maxLosses` and `labels` too. Supply the same `labels` map used to render HTML so generated accessible names are recognized during import. `lint` reads `headingIds` so fragment checks use the ids the renderer generates; the CLI flag is `carve lint --heading-ids lower`.

### Migration notices

Some lint rules report valid 0.2 text only because 0.1 read it differently: the `deprecated-` rules,
`blank-reference-label`, `code-span-padding-kept`, `comment-fence-closer-with-text`, `continuation-reading-changed`,
`sigil-after-letter`, `thematic-break-spelling` and `tight-list-item-with-blank-line`.
They are off for a 0.2 document. They turn on when the line-1 frontmatter declares Carve 0.1 (`carve: 0.1` or
`carve-version: 0.1.13`), or when `lint` gets `{ upgrade: true }` (`carve lint --upgrade`). A setting in `rules` wins over
both (C2-W-156).

### Heading shift

`headingShift` moves every heading down by 0 to 5 levels (default 0), for a page whose template writes its own title
as the `<h1>`: with `headingShift: 1`, `= A` renders as `<h2>`. It runs after includes and resolution and before the
first document transform, so the sections and every extension see the shifted levels, and an extension option that
names heading levels (`tableOfContents` `minLevel` and `maxLevel`, `headingPermalinks` `levels`, `headingNumbers`
`minLevel`) names the shifted ones. Text and ids do not change. A level above 6 is written as
`<div role="heading" aria-level="N">` and reported once as `heading-shift-above-6`. Under `roundtrip` each heading
carries `data-carve-source-level`, which the HTML importer reads back. `parse`, `format` and `lint` refuse the option,
and the CLI flag is `carve render --heading-shift=1` (C2-H-208). It replaces the 0.1 `headingLevelShift()` extension.

```ts
import { render, renderWithDiagnostics } from '@markup-carve/carve'

if (render('= A\n', { headingShift: 1 }) !== '<section id="A">\n  <h2>A</h2>\n</section>') throw new Error('headingShift')
if (render('a\nb', { softBreak: 'br' }) !== '<p>a<br>\nb</p>') throw new Error('softBreak')
const result = renderWithDiagnostics('[a](javascript:x)', { allowLosses: ['destination-denied'], strictLosses: true })
if (result.diagnostics.length !== 0 || result.html === '') throw new Error('allowLosses')
```

### Host code block renderer

`render` and `renderWithDiagnostics` accept an optional `codeBlockRenderer(node, defaultHtml)` callback.
It runs for every ordinary code block, including blocks inside containers and expanded includes. `node` supplies
the language in `syntax`, the source in `value`, and any `title`, `groupLabel` and `attrs`. Return HTML to replace
the block, or return `undefined` to use `defaultHtml`, which has already escaped the source and applied the normal
attributes. Any other result throws `CarveOptionError` naming `codeBlockRenderer`. The callback is trusted host code: its returned HTML is inserted unchanged. This is useful for a
syntax highlighter that emits a placeholder for languages it supports.

```ts
import { render } from '@markup-carve/carve'

const source = '```ts\nlet a = 1\n```\n'
const html = render(source, {
  codeBlockRenderer(node, defaultHtml) {
    return node.syntax === 'ts' ? '<pre data-highlighted="ts">placeholder</pre>' : defaultHtml
  },
})
```

Every option is checked before anything is parsed. An unknown name, a value of the wrong type, or an option of
another stage (`alignTables` on `render`) throws `CarveOptionError`, whose `option` names the option.

```ts
import { CarveOptionError, render } from '@markup-carve/carve'

try {
  render('text', { headingIds: 'upper' } as never)
  throw new Error('accepted')
} catch (error) {
  if (!(error instanceof CarveOptionError) || error.option !== 'headingIds') throw error
}
```

Every error below extends `CarveError`, and its fields are `readonly`. A `reason` is a closed code; `message` is
prose for display.

| Error | Thrown when | Fields | Command line category |
|---|---|---|---|
| `CarveOptionError` | an option has an unknown name or a bad value | `option`, `path`, `reason`: `invalid-value`, `unknown-option`, `unread-option`, `unsupported-option` | `usage` |
| `CarveInputError` | the source is longer than its profile accepts | `profile`, `limit` (UTF-8 bytes) | `input-invalid` |
| `CarveRenderError` | a render or import lost content under `strictLosses` | `diagnostics` | `render-loss` |
| `CarveWriteError` | the writer cannot spell the tree | `diagnostics` | `writer-refused` |
| `CarveTreeError` | a tree is not one of contract 3.0 | `path`, `reason`: `invalid-annotations`, `invalid-envelope`, `invalid-extension`, `invalid-value`, `json-number`, `json-syntax`, `misplaced-node`, `not-a-tree`, `reader-check`, `too-deep`, `unknown-field`, `unknown-node-type`, `unknown-required-extension`, `unsupported-version` | `ast-json-invalid` |
| `CarveLayoutError` | a sidecar is not valid | `path`, `reason`: `entry-order`, `invalid-encoding`, `invalid-range`, `invalid-record`, `invalid-wraps`, `tree-mismatch`, `unpaired-raw`, `unsupported-version` | `ast-json-invalid` |
| `CarvePatchError` | `applyPatch` refuses (C2-T-045) | `path`, `reason`: `invalid-operation`, `invalid-patch`, `missing-member`, `result-invalid`, `stale-tree`, `test-failed` | `ast-json-invalid` |
| `CarveSourcePatchError` | `applySourcePatch` refuses (C2-T-068) | `path`, `reason`: `ambiguous-insertion`, `invalid-fingerprint`, `invalid-patch`, `invalid-utf8-boundary`, `out-of-bounds`, `out-of-order-or-overlap`, `stale-source`, `unsupported-version` | `ast-json-invalid` |
| `CarveReversiblePatchError` | a reversible patch is refused (C2-T-072) | `path`, `reason`: `unsupported-version`, `invalid-patch`, `stale-input`, `replay-refused`, `result-fingerprint-mismatch` | `ast-json-invalid` |
| `CarveMergeError` | a merge state is inconsistent (C2-T-063) | `reason`: `inconsistent-state` | `ast-json-invalid` |
| `CarvePreservationError` | strict table preservation lost a field (C2-T-074) | `report` | `render-loss` |
| `ImportInputError` | the importer cannot read the input | `from`, `reason`: `input-too-long`, `invalid-encoding`, `invalid-input`, `too-deep` | `import-input-invalid` |
| `ImportLimitError` | an HTML node or depth budget ran out | `from`, `option` (`maxNodes` or `maxDepth`), `limit` (the budget given) | `import-input-invalid` |
| `EditorChangeError` | an editor change does not fit the session source | none | none (outside C2-T-006) |
| `CarveExportError` | an export lost something under `strictLosses` | `diagnostics`, `suppressedDiagnostics` | none (outside C2-T-006) |

A diagnostic is plain data: `code`, `severity` (`error`, `warning`, `hint` or `info`), `channel` (`parse`,
`render-loss`, `lint` or `import-assessment`), `message`, and where
known `path` (an RFC 6901 pointer into the tree), `range` (UTF-8 byte offsets) and `file` (the included file).

## Includes

A parse expands include directives only when the `includes` option gives a resolver. The resolver is a function of
the request (`path`, `section`, `options`, `from`) that returns the text with an id, or one error: `not-found`,
`outside-root`, `unreadable` or `non-text`.

```ts
import { includeDependencies, parse, render } from '@markup-carve/carve'

const files: Record<string, string> = { 'chapter.crv': '= Chapter\n\nBody.\n' }
const resolver = ({ path }: { path: string }) =>
  Object.hasOwn(files, path) ? { text: files[path]!, id: path } : { error: 'not-found' as const }

const html = render('{{ chapter.crv }}', { includes: resolver })
if (!html.includes('Body.')) throw new Error(html)
const tree = parse('{{ chapter.crv }}', { includes: { resolver, file: 'main.crv', depth: 8 } })
if (includeDependencies(tree)[0]?.file !== 'chapter.crv') throw new Error('no dependency')
```

The object also takes lowered limits: `depth` (16), `bytes` (8388608) and `count` (1000), the number of includes one
expansion tests, refused ones too. Past `bytes` or `count` an include stays unexpanded and reports `include-budget`.

On Node, `fileSystemResolver(root, options)` from `@markup-carve/carve/node` reads files below `root`, as the
command line does. `root` must be an absolute path: a relative, empty or blank root is refused with
`CarveOptionError`, so expansion stays off until the host names a root (C2-N-014). `maxFileBytes` makes a larger file `unreadable` (it can lower the 8 MiB cap, not raise it), and
`allowAbsolute: false` refuses an absolute include path with `outside-root`; by default an absolute path is read
when it lies inside the root (C2-N-012).

`carve flatten` writes a file with its includes expanded as one Carve file; the library has no such call.

`includeRegion(text, name, { code })` gives the region an `@region:name` directive selects, for an editor that jumps
to it: the text, and its first and last line from 1. Where the directive would report `include-region-invalid`, the
result is `{ ok: false, reason }`. `includeDependencies(tree, { ranges: true })` adds the UTF-8 byte range of each
directive in its including file, where the tree has positions.

## Named snippets

A `{$name}: value` definition and its `{{ $name }}` uses (spec `syntax.md`, C2-B-236, C2-I-128) stay in the tree
that `parse` gives: a use is a `snippet_use` node and the definition a `snippet_definition`, so
`format` writes them back as typed. `render` and `renderWithDiagnostics` expand the uses in one pass on their own
copy of the tree, after includes and before resolution and document transforms; a tree you pass in is not changed. A use with no definition, a cycle, nesting deeper than 16 or more than 100,000 copied nodes is
written as its source text with a diagnostic. With `roundtrip` on, each expanded use carries `data-carve-snippet` and
the definitions go into a `<template data-carve-snippets>`, which the HTML importer reads back as the uses and
definitions.

`renderView(sourceOrTree, options?)` returns the resolved view before document transforms and HTML. Each admitted
snippet copy root has `origin: { kind: 'snippet', name, use }`; nested copies also have `parent` linking to the outer
origin. The use position is `null` when a supplied tree has no use position. The view is transient: `parse`,
`decodeTree`, `validateTree`, and `write` continue to use interchange trees without `origin`. A converter can traverse
the view directly instead of capturing a document transform argument.

```ts
import { parse, render, renderView } from '@markup-carve/carve'

const source = '{$product}: *Carve*\n\nTry {{ $product }} today.\n'
if (render(source) !== '<p>Try <strong>Carve</strong> today.</p>') throw new Error('snippet')
const use = parse(source, { positions: false }).children[1]
if (use?.type !== 'paragraph' || use.children[1]?.type !== 'snippet_use') throw new Error('snippet_use')
const copy = renderView(source).children[1]
if (copy?.type !== 'paragraph' || copy.children[1]?.origin?.name !== 'product') throw new Error('render view')
```

## Headings and positions

`headingId(text, { headingIds })` is the id that the `headingIds` option generates for a heading whose plain text is
`text`. Each call stands alone: it knows no other heading, so it never adds the `-2` suffix of a repeated id and never
avoids an authored one (C2-H-024). `positionOf(source, offset)` turns a UTF-8 byte offset into the line and column
the command line writes (C2-T-041); an offset inside a character is refused.

```ts
import { headingId, positionOf } from '@markup-carve/carve'

if (headingId('Hello World', { headingIds: 'lower' }) !== 'hello-world') throw new Error('headingId')
const place = positionOf('ä\nb', 3)
if (place.line !== 2 || place.column !== 1) throw new Error('positionOf')
```

## Readable diff rendering

`renderDiff(before, after, options?)` compares two parsed trees and returns one HTML fragment.
Inserted and deleted blocks or inline runs receive `<ins class="carve-diff">` and
`<del class="carve-diff">`. It uses the same render options as `render`, including profiles and URL
filtering. An unchanged pair returns the ordinary `render(after, options)` output. Deleted content
cannot retain an `id` or `name` that would conflict with the live document.
The blocks of an expanded include are compared in its place, so a change in an included file is marked.
Alignment is bounded (C2-H-220): when the changed middle of two sibling lists or two texts holds more
than 4,000,000 old by new pairs, that middle renders as one deletion followed by one insertion.

```ts
import { parse, renderDiff } from '@markup-carve/carve'

const before = parse('The old word.\n', { positions: false })
const after = parse('The new word.\n', { positions: false })
const html = renderDiff(before, after)
// <p>The <del class="carve-diff">old</del><ins class="carve-diff">new</ins> word.</p>
```

## Tree diff and patch

`diffTree(a, b)` returns the JSON Patch (RFC 6902) that turns `encodeTree(a)` into `encodeTree(b)`. Its paths are
RFC 6901 pointers, as the `path` of a diagnostic is. `applyPatch(tree, patch, { fingerprint })` applies a patch and
decodes the result. It throws one `CarvePatchError`, with `path` and a `reason` code, when `fingerprint` is not
`treeFingerprint(tree)`, an operation fails (the path points into the patch), or the result is no tree (the path
points into the result). `sourceFingerprint` hashes a source the same way, so a host can bind a patch to the text it
came from. `carve diff [--json] a.crv b.crv` writes the patch
between two files, compared without positions.

`mergeTree(base, ours, theirs)` combines concurrent edits to a common tree. It returns a `merged` result with a
complete tree or a `conflicted` result with ordered, typed conflicts and no partial tree. The returned tree has no
source positions. A shared node `id` can match a node across a move; ambiguous siblings without ids cause a
conflict. See C2-T-063 and C2-T-064.

`createSourcePatch({ source, tree, layout }, targetTree)` takes the tree and layout of one `parseWithLayout` call. A
`ready` result contains a version 2 patch with SHA-256 fingerprints and UTF-8 byte edits. An `unresolved` result
contains diagnostics and no patch. `applySourcePatch(source, patch)` checks the source fingerprint, byte count, edits
and boundaries before returning text or bytes of the same kind as its input. `formatSourcePatch(source, options)`
returns a patch for the exact output of `format`. Version 1 patches must be rebuilt. See C2-T-066 to C2-T-069.

```ts
import { applyPatch, diffTree, parse, treeFingerprint } from '@markup-carve/carve'

const before = parse('Some /old/ text.', { positions: false })
const after = parse('Some *new* text.', { positions: false })
const patch = diffTree(before, after)
const patched = applyPatch(before, patch, { fingerprint: treeFingerprint(before) })
if (diffTree(patched, after).length !== 0) throw new Error('patch')
```

`treesEqual(a, b)` is tree equality as C2-A-161 defines it: adjacent text nodes are coalesced, and positions and the
results of resolution are not compared. It differs from `diffTree(a, b).length === 0`, which compares the encoded
JSON.

## Upgrade

`upgrade(source, { edits })` from `@markup-carve/carve/upgrade` rewrites Carve 0.1 source into 0.2, as
`carve upgrade` does, and returns `output`, `changed`, `records` (the upgrade rows that applied), `check` and
`engine01`. A record `range` counts UTF-8 bytes of the input. With `edits: true` it also returns the changes from
the input to the output, each a `SourceEdit` (`startOffset`, `endOffset`, `replacement`) with its upgrade row `entry`, so
an editor can offer them one at a time.

```js
import { upgrade } from '@markup-carve/carve/upgrade'

const result = upgrade('Some _it_ text.\n', { edits: true })
if (result.output !== 'Some {_it_} text.\n' || result.edits?.[0]?.entry !== 'U-065') throw new Error('upgrade')
```

## Lint fixes

`fix(source, options)` applies the fix pass of `carve lint --fix` (see [the CLI guide](cli.md)): each finding of a
rule in `fixableRules` becomes the one replacement its message names. A rule fixes only where `lint` with the same options would report it, so
the `djot-` rules and `plus-attach` need `rules`, and the migration notices need `rules`, `upgrade: true` or a declared
version below 0.2. A fix is kept only where its node stands at the finding after the rewrite. `applied` counts the fixes
by rule id, as a frozen record. Includes are not read: a fix rewrites only the source it is given, so `includes` is refused.

`fixEdits(source, diagnostic, options)` returns the edits for one finding of `lint(source, options)`: each is a `SourceEdit` with
`startOffset` and `endOffset` (UTF-8 bytes, as in the diagnostic) and its `replacement`. It returns null where the rule has no
fix, where the fix would not hold, or where it would end a reference that resolves under `options`. Pass the options `lint` got:
with `headingIds: 'lower'`, the fix of `snippet-in-heading-id` writes `{#release-notes}`, and without it `{#Release-Notes}`. Where two
rules report one range with different replacements (`~x~` under `djot-subscript-tilde` and `deprecated-bare-strike`),
`fix` leaves the range as written, while `fixEdits` gives each finding its own edits, so an editor can offer both choices.

```js
import { fix, fixEdits, lint } from '@markup-carve/carve'

const result = fix('**bold** and ~~strike~~\n')
if (result.output !== '*bold* and {~strike~}\n' || result.applied['markdown-strong-double-star'] !== 1) throw new Error('fix')

const source = 'Some **bold** text.\n'
const finding = lint(source).find((entry) => entry.code === 'markdown-strong-double-star')
const edits = finding === undefined ? null : fixEdits(source, finding)
if (edits?.[0]?.replacement !== '*' || edits[0].startOffset !== 5) throw new Error('fixEdits')
```

## Prettier

`@markup-carve/carve/prettier` is a Prettier 3 plugin. It claims `.crv` files and prints them with `format`, so its
output is that of `carve fmt`; `carveAlignTables` and `carveNormalize` are the `alignTables` and `normalize` options.
Prettier itself turns line endings into line feeds before the plugin runs.

```json
{ "plugins": ["@markup-carve/carve/prettier"], "carveAlignTables": true }
```

## Writers

`writeDocument(target, tree, options)` writes a resolved tree with a built-in writer and returns
`{ output, diagnostics }`. The built-in targets are `html` (the options of `render`) and `carve` (the options of
`write`). Every writer reads `strictLosses`: with it on, a writer that loses content throws instead of returning.
TypeScript checks options against the literal built-in target name. A call that passes a target name held in a
general `string`, or an extension target registered at runtime, accepts an object and is checked by the writer at
runtime. When migrating a 0.1 call that passes unsupported options to a built-in writer, remove those options or
use an explicit cast only if the call intentionally tests runtime rejection.

`createWriterRegistry()` returns a registry that holds the built-in writers and takes more. A writer is an object
with a `target`, a lower-case name, and a `write(document, options)` function.

```ts
import { createWriterRegistry, parse, type Writer } from '@markup-carve/carve'

const shout: Writer = {
  target: 'shout',
  write: (document) => ({ output: JSON.stringify(document.children.length), diagnostics: [] }),
}
const writers = createWriterRegistry()
writers.register(shout)
if (writers.write('shout', parse('a\n\nb')).output !== '2') throw new Error('wrong count')
if (writers.write('carve', parse('a')).output !== 'a\n') throw new Error('carve writer')
```

The Markdown, plain-text and ANSI exports live in their own entry, `@markup-carve/carve/export` ([exports](export.md)).
Their targets `markdown`, `plain` and `ansi` are reserved (`RESERVED_WRITER_TARGETS`): `register` refuses them for any
other writer, and `registerExports` from that entry adds them to a registry.

## Extensions

The extension host contract is frozen as of 0.2.1 (`spec/0.2/extensions.md`); the standard catalog may still grow. The
`extensions` option registers `ExtensionDefinition`s that claim divs, fences or inline extensions, and the `renderers`
option maps an extension name to an `ExtensionRenderer`. A renderer gets the node and an `ExtensionRenderHost` and
returns one output node (C2-X-083), built with `element`, `text`, `fragment` and `raw` from
`@markup-carve/carve/extensions` or written as the plain objects of that clause. The host checks the output, escapes
every value, applies the attribute and URL filters and the `idPrefix` mapping, and writes it; output that fails the
check writes the extension's fallback with `extension-renderer-failed` (C2-X-050). Only a renderer registered with
`trustedRaw: true` may return a `raw` node, written unchanged.

The frozen `ExtensionDefinition` has no catalog hooks: the semantic span keys of `semanticSpan()` (C2-X-066) and the
quote glyphs of `smartQuotes()` (C2-X-075) are set by those catalog factories and are not part of the contract. A
claim (`ExtensionClaim`) carries the matcher fields of C2-X-007 to C2-X-011 and C2-X-080, plus the claimed `node` and
its `source` spelling; 0.2.0 div claims also had a `sourceName` callback, which 0.2.1 removes.

The render host has the members of C2-X-033: `blocks(nodes, depth?)` and `inlines(nodes)` return a `content` node that
the core renders with all its checks; `plainText(nodes)`; `attributes(node, { block?, bare?, style? })` returns the
node's attributes as `[name, value]` pairs in core order, with `data-source-line` last on a block under `sourceLines`;
`nextId(prefix, suffixes?)` reserves a document-scoped id; and the values `labels`, `profile`, `urlPolicy`, `mode`,
`sourceLines`, `blockDepth` and `captioned`. The host writes no whitespace of its own: a block renderer whose output
spans lines indents each later line by two spaces per `blockDepth` through its `text` nodes, and the host indents the
first.

A definition may carry a `documentTransform`, `{ transform, appliesTo? }`, which runs on a copy of the render view in
registration order (C2-X-053); a failure is reported under the extension's name. `renderWithDocumentTransforms` runs
further `NamedDocumentTransform`s after the registered ones.

`tabs()` from `@markup-carve/carve/extensions` is the standard tabs bundle. `tabs({ mode: 'aria' })` selects
ARIA buttons and panels; the host must supply the script that switches panels in that mode. `mode: 'css'` is the
default. More standard extensions come from `@markup-carve/carve/extensions`. Every factory there returns an
`ExtensionBundle`, `{ extensions, renderers }`, which is itself valid render options; `withExtensions(...bundles)`
merges several. [Fenced renderers](fenced-renderers.md) covers the diagram presets, `mathBlock`, `codeGroup` and
`codeCallouts`, [blocks and inline extensions](extensions-blocks-inline.md) the rest of the block and inline ones,
[the reference apparatus](extensions-reference.md) `glossary`, `index` and `citations`, and
[navigation](extensions-navigation.md) the table of contents, heading and link extensions. The parts of some bundles
are exported on their own for a host that registers one piece: `detailsExtension`, `spoilerExtension`,
`spoilerBlockExtension`, `spoilerExtensions`, `glossaryExtension`, `glossaryRenderer`, `termExtension`, `termRenderer`,
`indexExtension`, `indexRenderer`, `indexTermExtension`, `indexTermRenderer`, `citeExtension`, `referencesExtension`,
`referencesRenderer` and `tocRenderers`. `fencedRenderName(word)` gives the extension name of a fenced renderer
(`carve.fencedRender.mermaid`), the key of its renderer.

```ts
import { render } from '@markup-carve/carve'
import { tabs } from '@markup-carve/carve/extensions'

const source = ':::: tabs\n::: tab "Install"\nRun.\n:::\n::::\n'
const html = render(source, tabs())
if (!html.includes('Install')) throw new Error(html)

// A host renderer: one element around the node's inline content.
const kbd = render(':kbd[Ctrl]', {
  extensions: [{ name: 'acme.kbd', version: '1', matcher: { form: 'inline', name: 'kbd' }, props: {}, slots: {},
    transform: (claim) => claim.form === 'inline' ? { type: 'inline_extension', name: 'acme.kbd', version: '1',
      children: [], fallback: claim.children } : null }],
  renderers: { 'acme.kbd': { version: '1',
    render: (node, host) => ({ type: 'element', name: 'kbd', children: [host.inlines(node.fallback ?? [])] }) } },
})
if (kbd !== '<p><kbd>Ctrl</kbd></p>') throw new Error(kbd)
```

A transform may keep the claimed node in the node it makes, as a child or in a slot: that node stays core, while the nodes in it are claimed as usual. An inline or leaf extension that a transform builds is claimed too. If that never ends, the claimed node stays core and the parse reports `extension-transform-failed` with the name of the extension; the limit is 32 claims, one in the result of the other.

## Types from 0.1

### Option types of the extensions

The option and helper types of the extensions moved with their factories, under the same names:
`AutolinkOptions`, `CitationsOptions`, `CodeGroupOptions`, `ColorSwatchOptions`, `CslEntry`, `CslName`,
`DefaultAttributesMap`, `ExternalLinksOptions`, `FencedRenderContentMode`, `FencedRenderOptions`,
`HeadingNumbersOptions`, `HeadingPermalinksOptions`, `HeadingReferenceOptions`, `IndexOptions`, `MathBlockOptions`,
`QuoteCharacters`, `SanitizeResult`, `SanitizeSvgOptions`, `SmartQuotesOptions`, `SwatchPosition`, `SwatchShape`,
`TableOfContentsOptions` and `WikilinksOptions`.

`DefaultAttributesOptions` is gone. `defaultAttributes` takes a `DefaultAttributesMap`, `imgFence(options)` takes
`ImgFenceOptions`, and `tabs({ mode: 'aria' })` takes `TabsOptions` with `TabsMode` to select the tab
mode. `HeadingLevelShiftOptions` became the `headingShift` render option.

### Removed types

The 0.1 root exported 176 types that 0.2 removes. The tree types follow one rule: the 0.1 node type `Foo` is
`FooNode` in 0.2, so `Heading` is `HeadingNode` and `Paragraph` is `ParagraphNode`. `NodeOfType['heading']` gives the
same type from the `type` string. The rule covers `Abbreviation`, `AbbreviationDef`, `Admonition`, `BlockQuote`,
`CaptionNumber`, `Citation`, `CitationDefinition`, `CitationGroup`, `CodeBlock`, `Comment`, `CriticComment`,
`DefinitionList`, `Directive`, `Div`, `Document`, `FigureGroup`, `FootnoteRef`, `HardBreak`, `Heading`, `Image`,
`InlineFootnote`, `LineBlock`, `Link`, `LinkReferenceDefinition`, `List`, `ListItem`, `LiteralInline`, `Math`,
`Mention`, `NonBreakingSpace`, `Paragraph`, `RawBlock`, `RawInline`, `Ruby`, `RubyPair`, `Section`, `SmallCaps`,
`SmartPunctuation`, `Span`, `Table`, `TableCell`, `TableColumn`, `TableRow`, `Tag`, `Text` and `ThematicBreak`. The
other tree types:

| 0.1 type | 0.2 type | Note |
|---|---|---|
| `AnyNode`, `BaseNode`, `BlockNode`, `InlineNode` | `Node`, `NodeBase`, `Block`, `Inline` |  |
| `AutoLink`, `InlineCode`, `SymbolInline` | `AutolinkNode`, `CodeNode`, `SymbolNode` |  |
| `CriticDelete`, `CriticInsert` | `DeleteNode`, `InsertNode` |  |
| `CrossRef` | `XrefNode` | a `</#id>` reference has `namespace: 'heading'` and `key` |
| `Emphasis` | `EmphasisNode`, `StrongNode`, `UnderlineNode`, `StrikeNode`, `SuperscriptNode`, `SubscriptNode`, `HighlightNode` | one node type per mark |
| `Footnote` | `FootnoteRefNode`, `InlineFootnoteNode` |  |
| `FootnoteDefNode` | `FootnoteNode` | the definition of a note |
| `DefinitionItem` | `DefinitionTermNode`, `DefinitionDescriptionNode` | the children of `DefinitionListNode` |
| `TableBodyGroup`, `TableRowGroups` | `TableHeadNode`, `TableBodyNode`, `TableFootNode` | row groups are nodes |
| `HeadingLevel` | `HeadingNode['level']` |  |
| `TaskState` | `Task` | the task box is `{ mark }` |
| `CriticSubstitute`, `EscapedText`, `Figure` | none | no such node in the 0.2 tree; a caption is a `CaptionNode` on its block |

The types of the calls:

| 0.1 types | 0.2 types | Note |
|---|---|---|
| `AstJsonDocument`, `AstJsonBlock` | `DocumentNode`, `Block` | the encoded tree has the shape of the tree |
| `AstEnvelope`, `AstEnvelopeExtension`, `FromAstEnvelopeOptions`, `ToAstEnvelopeOptions` | `Envelope`, `ExtensionDeclaration`, `DecodeOptions` | `encodeEnvelope` takes no options |
| `AnnotationAnchor`, `AnnotationRange` | `AnnotationRangeSidecar` | the `annotations` option of `validateTree` and `decodeTree` |
| `NodeIdentity`, `NodeProvenance`, `ProvenanceSidecar`, `ProvenanceSource` | none | no identity or provenance sidecar in 0.2; the core node `id` field carries host ids |
| `SourceLayoutNode`, `CellWrap`, `VerbatimCellWrap` | `SourceLayout`, `NodeLayout`, `Wrap` | the layout sidecar of `parseWithLayout` |
| `AstPatchOperation` | `PatchOperation` |  |
| `ReversibleAstPatch`, `Change`, `ChangeKind` | `ReversibleTreePatch`, `TreeChange` | use `createReversibleTreePatch` and `summarizeTreeChanges`; version 1 patches cannot be replayed |
| `MergeConflict`, `MergeOptions`, `MergeResolution`, `MergeResult`, `SourceEdit`, `SourcePatch`, `SourceSuggestion` | `MergeConflict`, `MergeResult`, `SourceEdit`, `SourcePatch` | use the typed tree merge and version 2 source patch calls |
| `CarveRenderOptions`, `CarveConversionResult`, `ConversionDiagnostic`, `ConversionDiagnostics` | `WriteOptions`, `WriteOutput`, `Diagnostic` |  |
| `RenderResult`, `CheckedRenderOptions`, `RenderLoss`, `RenderLossCode` | `RenderResult`, `RenderOptions`, `Diagnostic` | the 0.2.0 name `RenderOutput` became `RenderResult` in 0.2.1; a loss is a diagnostic of the `render-loss` channel |
| `RenderDocumentOptions`, `RenderTarget`, `DocumentRenderTarget` | `WriterOptions`, the writer target string | `writeDocument` and `createWriterRegistry` |
| `MarkdownRenderOptions`, `PlainTextRenderOptions`, `AnsiRenderOptions` | `MarkdownExportOptions`, `PlainTextExportOptions`, `AnsiExportOptions` | from `@markup-carve/carve/export` |
| `ProfileOptions`, `ProfileFilterResult`, `ProfileViolation`, `DisallowedAction` | `Profile`, `Diagnostic` | the `profile` option; a profile loss is a diagnostic |
| `SmartTypographyMode`, `SmartTypographyFamilies`, `SmartTypographyOption` | none | `smartTypography` is a boolean; `smartQuotes` from `./extensions` sets the quote glyphs |
| `SocialLinkAttrs`, `SocialLinkKind`, `SocialLinkResolver`, `SocialLinkResolverInput` | `Social`, `SocialRequest` | the `social` option |
| `IncludeContext`, `IncludeDirective`, `IncludeSite`, `IncludeResolved`, `IncludeUnresolved`, `IncludedContent`, `IncludeDenial`, `IncludeResult`, `IncludeWarning` | `IncludeRequest`, `IncludeAnswer`, `IncludeError`, `IncludeConfig`, `IncludeResolver`, `IncludeNode`, `Diagnostic` | see [Includes](#includes) |
| `IncludeRegionMode`, `IncludeRegionResult` | `IncludeRegionOptions`, `RegionResult` | `includeRegion` |
| `DirectiveSite` | `IncludeDependency` | `includeDependencies(tree, { ranges: true })` |
| `FileSystemResolverOptions` (`./node`) | `FileResolverOptions` (`./node`) | the same `maxFileBytes` and `allowAbsolute`; `allowAbsolute` now defaults to `true` |
| `LintWarning`, `AccessibilityDiagnostic`, `LintPlatform` | `Diagnostic`, `LintOptions` | the platforms are a `platforms` list of names |
| `SoftBreak` | `SoftBreakNode` for an AST node; `SoftBreak` for a render option | the reused name now means `'newline'`, `'space'` or `'br'`, not `{ type: 'soft_break' }` |
| `IncludeOptions` | `IncludeConfig` for expansion; `IncludeOptions` for an include node | the reused name now holds selector fields, not `sourcePath` |
| `MigrationResult` | `ImportResult` for imported text; `MigrationResult` for tree migration | the reused name no longer has the old `value` field |
| `MigrationCategory`, `MigrationConfidence`, `MigrationDiagnostic`, `MigrationFidelity`, `MigrationWarning`, `MigrationFixResult` | `Diagnostic`, `FixResult` | migration notices are lint diagnostics |
| `HtmlImportOptions`, `HtmlImportResult`, `HtmlImportDiagnostic`, `HtmlImportDiagnosticCode`, `HtmlImportAdapter` | `ImportOptions`, `ImportResult`, `ImportDiagnostic` | the adapter is the `adapter` option |
| `SourceFormat`, `MarkdownDialect` | `ImportFormat` (`./import`) | `'markdown'`, `'gfm'`, `'djot'`, `'bbcode'` or `'html'` |
| `HtmlImportMode`, `DjotEngine` | none | `rawHtml` keeps comments and raw elements; djot.js is the one Djot reader |
| `CarveExtension`, `Extension`, `BlockMatcher`, `BlockMatch`, `InlineMatcher`, `InlineMatch`, `MatcherContext`, `BeforeRenderContext`, `ExtensionRenderContext`, `BlockExtensionRenderContext`, `BlockExtensionRenderer` | `ExtensionDefinition`, `ExtensionClaim`, `ExtensionRenderer`, `ExtensionRenderHost`, `DocumentTransform` | a 0.2 extension claims a div, fence or inline extension and adds no syntax (C2-X-013) |
| `PreservationDiagnostic`, `PreservationOptions`, `PreservationTarget`, `TablePreservationReport` | `TableFinding`, `TablePreservationOptions`, `TableTarget`, `TablePreservationReport` | see [table-preservation.md](table-preservation.md) |
| `PortabilityReport`, `Divergence`, `NormalizedHtml`, `ColonFenceMismatch`, `ColonFenceSite`, `TraceRecord`, `Stamp`, `StampForm` | none | the calls are gone (see the table above) |

### 0.2.x TypeScript domain narrowing

These tree fields now use the finite values in the AST schema. Code that constructs a typed tree may need to narrow
a string before assigning it. Runtime validation and accepted tree values are unchanged.

| Type field | Before | After |
|---|---|---|
| `Marker.char` | `string` | `'-' \| '*'` |
| `Marker.style` | `string` | `'1' \| 'a' \| 'A' \| 'i' \| 'I'` |
| `Marker.delimiter` | `string` | `'.' \| ')'` |
| `Task.mark` | `string` | `' ' \| 'x' \| '_' \| '-' \| '/' \| '!' \| '>' \| '?'` |

`HeadingNode.level` and section levels remain `number`: C2-A-071 permits imported levels above six.

## Migrating from 0.1

`lintCarve` options also change: `enabledRules` becomes the `rules` map, and `captionLookingParagraph` needs no
option because `caption-looking-paragraph` is on by default. Filter library diagnostics yourself for
`ignoredFiles` and label them in your host for `fileId`; the CLI offers `--ignore` for files. Neither legacy
file option has an equivalent in the new library `lint` call.

Each value the 0.1 package root exports, and what replaces it in 0.2. A row marked gone has no 0.2 call; the note
says what to use instead. [Types from 0.1](#types-from-01)
maps the types.

For a document whose 0.1 host registered the default `wikilinks` or `samp` semantic span extension, pass
`registeredExtensions: ['wikilinks', 'samp']` to `upgrade`. It writes U-423 to U-425 source forms and verifies the
old and new host HTML. The command line spelling is `carve upgrade --registered-extension wikilinks` (repeatable).

| 0.1 call | 0.2 call | Note |
|---|---|---|
| `parse`, `resolve` | `parse` | returns the resolved tree of contract 3.0 |
| `parseWithSourceLayout`, `toSourceLayout` | `parseWithLayout` | the layout sidecar is `result.layout` |
| `carveToHtml`, `renderHtml` | `render` | takes source or a tree |
| `carveToHtmlWithReport`, `renderHtmlWithReport` | `renderWithDiagnostics` | losses are entries of the `render-loss` channel |
| `renderDocument`, `renderDocumentWithReport` | `writeDocument` | or a registry from `createWriterRegistry` |
| `carveToCarve` | `format` |  |
| `carveToCarveWithReport` | `formatWithDiagnostics` |  |
| `renderCarve` | `write` |  |
| `renderCarveWithReport` | `writeWithDiagnostics` |  |
| `carveToMarkdown`, `carveToMarkdownWithReport`, `renderMarkdown`, `renderMarkdownWithReport` | `toMarkdown` (`@markup-carve/carve/export`) | one result with `output`, `diagnostics` and `suppressedDiagnostics`; `maxRenderLosses` becomes `maxLosses`; source goes through `parse` first; writer target `markdown` |
| `carveToPlainText`, `carveToPlainTextWithReport`, `renderPlainText`, `renderPlainTextWithReport` | `toPlainText` (`@markup-carve/carve/export`) | as above; writer target `plain` |
| `carveToAnsi`, `carveToAnsiWithReport`, `renderAnsi`, `renderAnsiWithReport` | `toAnsi` (`@markup-carve/carve/export`) | as above; writer target `ansi` |
| `carveToAstJson` | `encodeTree(parse(source))` |  |
| `toAstJson` | `encodeTree` |  |
| `toAstEnvelope` | `encodeEnvelope` |  |
| `fromAstJson`, `fromAstEnvelope` | `decodeTree` | reads a bare tree and an envelope |
| `AstJsonDepthError`, `AstJsonRootError`, `AstJsonRootFieldError`, `AstJsonUnknownFieldError`, `AstJsonMisplacedNodeTypeError`, `AstJsonUnknownNodeTypeError`, `AstJsonNodeTypeError`, `AstJsonPartitionError`, `AstJsonSchemaError`, `AstEnvelopeShapeError`, `AstEnvelopeVersionError`, `AstEnvelopeExtensionError`, `AstEnvelopeVocabularyError` | `CarveTreeError` | one error with `path` and a stable `TreeErrorReason` in `reason` |
| `MAX_AST_JSON_DEPTH`, `MAX_RENDER_DEPTH` | `MAX_TREE_DEPTH` |  |
| `AST_CONTRACT_VERSION` | `AST_VERSION` |  |
| `RenderLossError` | `CarveRenderError` | thrown under `strictLosses` |
| `ProfileViolationError` | `CarveRenderError`, `CarveInputError` | a profile loss under `strictLosses`, or a source over the profile length |
| `SourceUnspellableError` | `CarveWriteError` |  |
| `htmlToAst`, `htmlToCarve`, `migrateHtml` | `importDocument(html, { from: 'html' })` | `tree` and `source` of the result |
| `HtmlImportLimitError` | `ImportLimitError` | Pass the former `maxNodes` and `maxDepth` as `importDocument(html, { from: 'html', maxNodes, maxDepth })`; the typed error has `option: 'maxNodes'` or `option: 'maxDepth'` and the budget in `limit`. |
| `lintCarve`, `lintAccessibility` | `lint` | accessibility rules are lint rules (`a11y/image-alt`) |
| `lintIncludes` | `lint(source, { includes })` |  |
| `expandIncludes` | `parse(source, { includes })` | a resolver; `fileSystemResolver` from `./node` reads files |
| `applyProfile`, `Profile` | the `profile` option |  |
| `LinkPolicy` | the `urlPolicy` option | `isUrlAllowed` tests one URL; `linkPolicy({ baseHost })` from `@markup-carve/carve/extensions` takes the domain and host rules |
| `smartQuotes` | the `smartTypography` option with `smartQuotes` from `@markup-carve/carve/extensions` | `smartQuotes(options)` sets the quote glyphs of a locale |
| `details`, `spoiler`, `semanticSpan`, `listTable`, `colorSwatch`, `wikilinks`, `smartQuoteLocales`, `isSmartQuoteLocaleSupported`, `SMART_QUOTE_LOCALES`, `defaultAttributes`, `tabNormalize` | same names from `@markup-carve/carve/extensions` | see [blocks and inline extensions](extensions-blocks-inline.md) |
| `tabs` | `tabs` (`@markup-carve/carve/extensions`) | one bundle for the definitions and renderer |
| `fencedRender`, `mermaid`, `d2`, `graphviz`, `wavedrom`, `abc`, `plantuml`, `vegaLite`, `chart`, `presets`, `mathBlock`, `codeGroup`, `codeCallouts` | same names from `@markup-carve/carve/extensions` | each returns `{ extensions, renderers }`, see [fenced renderers](fenced-renderers.md) |
| `glossary`, `index`, `citations` | same names from `@markup-carve/carve/extensions` | each returns `{ extensions, renderers }`, see [glossary, index and citations](extensions-reference.md) |
| `tableOfContents`, `tocPlacement`, `headingPermalinks`, `headingNumbers`, `externalLinks`, `autolink` | `@markup-carve/carve/extensions` | each returns `{ extensions, renderers }`, see [Standard extensions: navigation](extensions-navigation.md) |
| `headingLevelShift` | the `headingShift` option | a count from 0 to 5, default 0; a level above 6 is no longer merged into 6 (C2-H-208) |
| `parseWithProvenance`, `astNodePaths`, `readNodeIdentity`, `toNodeIdentity`, `readAnnotationRanges`, `toAnnotationRanges`, `readProvenance`, `toProvenance`, `toAuthoredProvenance`, `AstSidecarError` | gone | `validateTree` and `decodeTree` accept an optional annotation-range sidecar as `annotations`; the core node `id` field replaces the identity sidecar; a diagnostic names its node by an RFC 6901 `path` |
| `createEditorSession`, `EditorChangeError` | same names | snapshots hold a deeply read-only 0.2 tree and records; plain paragraph edits reuse unchanged nodes |
| append-only source chunks | `createStreamingSession` | `append(textOrBytes)` returns `{ tree, html, changed }`; `snapshot()` reads the current result and `finish()` closes the session |
| `tryRenderHtmlStreaming` | `render` | 0.2 has no streaming renderer; use `createStreamingSession` for appended input |
| `diffAst`, `createAstPatch` | `diffTree` | a JSON Patch over the encoded tree |
| `applyAstPatch` | `applyPatch` | with `fingerprint` to bind the patch to its tree |
| `AstPatchError` | `CarvePatchError` | one error with `path` and `reason` |
| `sourceFingerprint` | `sourceFingerprint`, `treeFingerprint` | `sha256:` and a hex hash |
| `mergeAst` | `mergeTree` | typed three-way merge of 3.0 trees; conflicts have no partial tree |
| `formatChanges`, `applyReversibleAstPatch`, `createReversibleAstPatch` | `summarizeTreeChanges`, `applyReversibleTreePatch`, `createReversibleTreePatch` | version 2 patches store both operation lists and endpoint fingerprints |
| `createSourcePatch`, `applySourcePatch` | same names | version 2 SHA-256 patches; create from a source, tree and layout snapshot |
| `carveToCarvePatch` | `formatSourcePatch` | patches the output of the 0.2 formatter |
| `carveToPreservationReport`, `assessTablePreservation`, `PreservationError` | `renderWithTablePreservation`, `assessTablePreservation`, `CarvePreservationError` | version 2 reports assess the four table targets and stay incomplete for non-table content |
| `checkPortability`, `normalizeHtml` | gone | Djot portability checks are not part of 0.2 |
| `markdownToCarve`, `migrateMarkdown` | `importDocument(markdown, { from: 'gfm' })` of `@markup-carve/carve/import` | `from: 'markdown'` reads CommonMark without the GFM extensions; the 0.1 dialect flags `math`, `highlight`, `superscript`, `fencedDivs`, `attributes`, `inlineFootnotes` and `abbreviations` are options of the call; see [import.md](import.md) |
| `djotToCarve`, `migrateDjot` | `importDocument(djot, { from: 'djot' })` of `@markup-carve/carve/import` | through djot.js and the HTML importer |
| `bbcodeToCarve`, `migrateBbcode` | `importDocument(bbcode, { from: 'bbcode' })` of `@markup-carve/carve/import` | the shared 0.2 importer contract; unmatched delimiters stay literal |
| `BbcodeInputTooLargeError`, `BBCODE_MAX_INPUT_LENGTH` | the same names of `@markup-carve/carve/import` | the error is an `ImportInputError` |
| `djotMigrationWarnings` | `lint` | the `djot-` and `markdown-` lint rules report the collisions; the `djot-` rules are off unless `rules` turns them on |
| `applyMigrationFixes` | `fix` | `fixEdits` returns the edits of one finding |
| `renderCarveWithConversionReport`, `formatMigrationWarnings`, `BbcodeSentinelSpaceExhaustedError` | gone | use `writeWithDiagnostics` for Carve writer losses and `lint` or `fix` for migration warnings; the BBCode reader needs no sentinel characters |
| `SPEC_VERSION` | `SPEC_VERSION` | `{ version: '0.2', commit }` |
| `migrateCaseOnlyReferences` | `upgrade` (`./upgrade`) | the source upgrade covers it |
| `stampCarve`, `buildMarker`, `stripTrailingMarker`, `readStamp`, `needsReview`, `compareSpecVersions` | gone | 0.2 source carries no version stamp; `SPEC_VERSION` names what the engine reads |
| `formatLintWarnings`, `KNOWN_LINT_PLATFORMS` | gone | a diagnostic is plain data; the one platform is `github` |
| `inspectColonFences`, `decisionTrace`, `decisionTraceJsonLines` | gone | 0.1 debugging helpers; 0.2 has one parser path and no trace to show |
| `selectIncludeRegion` | `includeRegion` | returns the text and the lines |
| `findDirectiveSites` | `includeDependencies(tree, { ranges: true })` | the byte range of each directive |
| `headingReference` | same name from `@markup-carve/carve/extensions` | it now only adds the class, see [navigation](extensions-navigation.md); `headingId` gives the id of a heading text |
| `expandsForTarget`, `isDirectiveShape`, `parseDirective` | gone | include internals; a directive is an `include` node of the tree |
| `CANONICAL_BLOCK_TYPES`, `CANONICAL_INLINE_TYPES` | `NODE_TYPES` | `block` and `inline`, from the pinned schema |
| `LIB_VERSION` | `VERSION` | |
| `canonicalType`, `FOLDED_NODE_TYPES`, `CORE_AST_VOCABULARY` | gone | 0.2 has no folded or aliased types; the `Block` and `Inline` unions are the vocabulary |
| `SMART_PUNCTUATION_GLYPHS` | `SMART_PUNCTUATION` | one entry per kind with its `glyph` and `source` |
| `CANONICAL_ADMONITION_KINDS`, `GENERATED_CONTENT_KINDS` | gone | fixed tables of the specification data, not of the API |
| `formatProfileViolation`, `RenderDepthError` | gone | a profile loss is a diagnostic; a too deep tree is a `CarveTreeError` |
| `imgFence`, `sanitizeSvg` | same names from `@markup-carve/carve/extensions` | `imgFence()` now returns `{ extensions, renderers }`; `sanitizeSvg` remains a standalone sanitizer |
| `fileSystemResolver` (`./node`) | `fileSystemResolver` (`./node`) | takes the root directory and `{ maxFileBytes, allowAbsolute }`; `allowAbsolute` defaults to `true` (0.1: `false`), so pass `allowAbsolute: false` to keep refusing absolute include paths |
| `DEFAULT_MAX_FILE_BYTES` (`./node`) | the `maxFileBytes` option of `fileSystemResolver`, the `bytes` field of the `includes` option | may be lowered, not raised |
| `./prettier` | `./prettier` | a plugin on `format` |
