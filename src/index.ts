/**
 * The 0.2 engine. Source becomes HTML in three stages, each callable on its own with typed input and output:
 *
 * - `parseTree(src)` gives a `ParsedTree`: the tree before resolution (C2-A-106) and what the parse knows of it.
 *   It does no resolution.
 *   `const parsed = parseTree('# Title\n\nSee [Title][].')`
 * - `resolveTree(parsed, options)` gives a `ResolvedTree`: the tree resolved in place for a render with
 *   `options`, and the results a renderer needs besides the tree. It also takes a supplied tree, which it validates.
 *   `const resolved = resolveTree(parsed, { headingIds: 'lower' })`, then read `resolved.document`.
 * - `renderTree(resolved)` gives the HTML. It changes nothing in the tree, so it can run again.
 *   `const html = renderTree(resolved)`
 *
 * `render(src, options)` is `renderTree(resolveTree(parseTree(src), options))`, and `parse(src)` is the
 * document of `resolveTree(parseTree(src))`. `write(tree)` turns a tree back into source. Positions,
 * the source-layout record (`parseWithLayout`) and diagnostics (`...WithDiagnostics`) are built only where asked for.
 */
import { scanBlocks } from './blocks.ts'
import { acquireState, releaseState } from './state.ts'
import { type BlockNode, buildTree } from './tree.ts'

export { scanBlocks } from './blocks.ts'
export { ENTER, EVENT_WIDTH, eventFlags, eventKind, eventType, EXIT, SPAN } from './events.ts'
export * from './kinds.ts'
export * from './dispatch.ts'
export { definitionLabel, type OpenerInfo, readOpenerInfo } from './opener.ts'
export { columnAt, lineAt, lineEndAt } from './source.ts'
export { acquireState, type BlockState, MAX_DEPTH, releaseState } from './state.ts'
export { type BlockNode, buildTree } from './tree.ts'
export * from './inline-kinds.ts'
export { scanInline } from './inline-scan.ts'
export { acquireInlineState, type InlineState, releaseInlineState } from './inline-state.ts'
export { type Attributes, foldLabel } from './ast-attributes.ts'
export { SMART_GLYPHS, SMART_KIND_NAMES, SMART_SOURCES } from './inline-tables.ts'
export { type DelimitedTable, readDelimitedTable } from './delimited.ts'
export { createStreamingSession, type StreamingOptions, type StreamingSession, type StreamingSnapshot } from './streaming-session.ts'
export {
  createEditorSession, EditorChangeError, type EditorChange, type EditorSession, type EditorSnapshot, type EditorUpdate,
} from './editor-session.ts'

export {
  CarveInputError, CarveRenderError, type LayoutResult, parse, type ParsedTree, type ParseResult, parseTree, parseWithDiagnostics,
  parseWithLayout, render, type RenderResult, renderTree, renderView, renderWithDiagnostics, renderWithDocumentTransforms,
  type DocumentTransform, type ResolvedTree, resolveTree,
} from './api.ts'
export {
  AST_VERSION, type Attrs, type BibliographyMetadata, type CitationLocator, type Envelope, type ExtensionDeclaration,
  type IncludeOptions, type Marker, type Metadata, type MetadataValue, type Position, type Resource, type SnippetOrigin, type Task,
} from './ast.ts'
export type * from './ast-nodes.ts'
export { decodeTree, encodeEnvelope, encodeTree, treesEqual } from './ast-json.ts'
export { renderDiff } from './render-diff.ts'
export { CarveError } from './error.ts'
export { mergeTree, CarveMergeError, type MergeConflict, type MergeErrorReason, type MergeResult } from './tree-merge.ts'
export { createSourcePatch, applySourcePatch, formatSourcePatch, CarveSourcePatchError, type SourcePatchErrorReason,
  type SourceSnapshot, type SourcePatch, type SourceEdit, type SourcePatchDiagnostic, type SourcePatchResult } from './source-patch.ts'
export {
  type AnnotationRangeSidecar, CarveTreeError, MAX_TREE_DEPTH, type TreeErrorReason, validateTree, validateTreeWithAnnotations,
} from './ast-validate.ts'
export { migrateTree } from "../migrate/index.ts"
export { LAYOUT_VERSION, type NodeLayout, type SourceLayout, type Wrap } from './layout.ts'
export { CarveLayoutError, type LayoutErrorReason, validateLayout } from './layout-validate.ts'
export {
  CarveOptionError, type HeadingIds, type Mode, type OptionErrorReason, type Options, type ParseOptions, type Profile, type RenderOptions,
  type Social, type SocialRequest, type UrlPolicy,
} from './options.ts'
export { positionOf, stringOffsetOfByte, utf8Length } from './positions.ts'
export { format, type FormatOptions, type FormatOutput, formatWithDiagnostics } from './format.ts'
export { CarveWriteError, type LayoutEntry, write, type WriteOptions, type WriteOutput, writeWithDiagnostics } from './write.ts'
export { displayWidth } from './width.ts'
export { type Diagnostic } from './diagnostics.ts'
export { type DiagnosticCode } from './diagnostic-codes.ts'
export {
  type IncludeAnswer, type IncludeConfig, type IncludeError, type IncludeRequest, type IncludeResolver,
} from './include-settings.ts'
export { type IncludeDependency, includeDependencies } from './include-dependencies.ts'
export { lint, lintWithDiagnostics, prepareLint, type LintOptions, type LintResult, type PreparedLint } from "../lint/lint.ts"
export { createIncrementalLintSession, type IncrementalLintResult, type IncrementalLintSession } from "../lint/incremental.ts"
/** C2-H-173: shared scheme test and default policy data for consumers of URL sinks. */
export { isUrlAllowed, urlScheme } from './html-attributes.ts'
export { DEFAULT_DENIED_SCHEMES } from './option-tables.ts'
export { type ExtensionClaim, type ExtensionDefinition, type ExtensionRenderer, type ExtensionRenderHost,
  type ExtensionSlot, type ExtensionSource, type RenderFunction } from './extensions/types.ts'
export {
  type ContentOutput, element, type ElementOutput, fragment, type FragmentOutput, type OutputAttribute, type OutputNode, raw,
  type RawOutput, text, type TextOutput,
} from './extensions/output.ts'
export { tabExtension, tabsExtension, tabsExtensions, tabsRenderer, standardTabsRenderer } from './extensions/tabs.ts'
export { detailsExtension, spoilerExtension, spoilerBlockExtension, spoilerExtensions } from './extensions/standard/details.ts'
export { wikiExtension, citeExtension } from './extensions/wiki-cite.ts'

/** Block tree of `src`. Leaves keep their source spans; inline content is not parsed. */
export function parseBlockTree(src: string): BlockNode {
  const state = acquireState()
  try {
    scanBlocks(state, src)
    return buildTree(state.events, state.eventLength, src)
  } finally {
    releaseState(state)
  }
}
