/**
 * The public API of Carve 0.2 (`@markup-carve/carve`): every call of spec/0.2/tooling.md C2-T-005 and the typed errors
 * of C2-T-006, the tree and layout types, and these engine additions, which keep their shape through 0.2.x:
 *
 * - constants: `AST_VERSION`, `LAYOUT_VERSION`, `MAX_TREE_DEPTH`, `NODE_TYPES`, `SPEC_VERSION`, `VERSION`,
 *   `SMART_PUNCTUATION`, `DEFAULT_DENIED_SCHEMES`;
 * - render and tree helpers: `renderWithDocumentTransforms`, `treesEqual`, `validateLayout`, `headingId`,
 *   `includeRegion`, `isUrlAllowed`, `urlScheme`, `stringOffsetOfByte`, `utf8Length`;
 * - lint: `fix`, `fixEdits`, `fixableRules`, `createIncrementalLintSession`;
 * - sessions: `createEditorSession` and `EditorChangeError`;
 * - writers: `createWriterRegistry`, `writeDocument`, `RESERVED_WRITER_TARGETS`.
 *
 * Nothing else of the engine is reachable through this entry. The extension host contract (`ExtensionDefinition`,
 * `ExtensionRenderer`, `ExtensionRenderHost`, the structured renderer output types, `tabsExtensions`, `tabsRenderer`) is
 * frozen as of 0.2.1 (spec/0.2/extensions.md C2-X-033 to C2-X-087).
 */
import { decodeTree as decodeTreeImpl, encodeEnvelope as encodeEnvelopeImpl, encodeTree as encodeTreeImpl } from '../src/ast-json.ts'
import { isUrlAllowed as isUrlAllowedImpl } from '../src/html-attributes.ts'
import { includeDependencies as includeDependenciesImpl, type IncludeDependency, type IncludeDependencyOptions } from '../src/include-dependencies.ts'
import { stringOffsetOfByte as stringOffsetOfByteImpl, utf8Length } from '../src/positions.ts'
import { CarveTreeError, type AnnotationRangeSidecar, validateTree as validateTreeImpl, validateTreeWithAnnotations } from '../src/ast-validate.ts'
import { migrateTree as migrateTreeImpl, type MigrateOptions, type MigrationResult } from '../migrate/index.ts'
import { cloneTree, type DocumentNode, type ReadonlyDocumentNode, treeForReader } from '../src/ast.ts'
import { type SourceLayout } from '../src/layout.ts'
import { validateLayout as validateLayoutImpl } from '../src/layout-validate.ts'
import { type SmartPunctuationNode } from '../src/ast-nodes.ts'
import { SMART_GLYPHS, SMART_KIND_NAMES, SMART_SOURCES } from '../src/inline-tables.ts'
import { type ExtensionDefinition } from '../src/extensions/types.ts'
import { CarveOptionError, checkUrlPolicy, type HeadingIds, type RenderOptions, readOptions, unreadOption, type UrlPolicy } from '../src/options.ts'
import { slugify } from '../src/slug.ts'
import { includeRegion as includeRegionImpl, type RegionResult } from '../src/include-source.ts'
import { FIXABLE_RULES, fixEditsFor, type FixResult, fixSource } from '../lint/fix.ts'
import { type LintOptions } from '../lint/types.ts'
import { type Diagnostic } from '../src/diagnostics.ts'
import { type ApplyPatchOptions, applyPatch as applyPatchImpl, diffTree as diffTreeImpl, type PatchOperation, sourceFingerprint as
  sourceFingerprintImpl, treeFingerprint as treeFingerprintImpl } from '../src/tree-patch.ts'
import { applyReversibleTreePatch as applyReversibleTreePatchImpl, createReversibleTreePatch as createReversibleTreePatchImpl,
  type PatchDirection, type ReversibleTreePatch, summarizeTreeChanges as summarizeTreeChangesImpl, type TreeChange } from '../src/reversible-tree-patch.ts'
import { write as writeImpl, writeWithDiagnostics as writeWithDiagnosticsImpl, type WriteOutput } from '../src/write.ts'
import { mergeTree as mergeTreeImpl, type MergeResult } from '../src/tree-merge.ts'
import { createSourcePatch as createSourcePatchImpl, applySourcePatch as applySourcePatchImpl,
  formatSourcePatch as formatSourcePatchImpl, type SourceEdit, type SourcePatch, type SourcePatchResult,
  type SourceSnapshot } from '../src/source-patch.ts'
import { type RuleId } from '../lint/catalog.ts'
import { checkOptions } from './check.ts'
import { smartTypographyTree as smartTypographyTreeImpl, type TreeTypographyOptions } from '../src/tree-typography.ts'


export {
  CarveInputError, CarveRenderError, type LayoutResult, parse, type ParseResult, parseWithDiagnostics, parseWithLayout,
  type RenderOutput, renderView, type DocumentTransform, type NamedDocumentTransform,
} from '../src/api.ts'
import {
  type NamedDocumentTransform, type RenderOutput, render as renderImpl, renderCopy,
  renderWithDiagnostics as renderWithDiagnosticsImpl,
  renderWithDocumentTransforms as renderWithDocumentTransformsImpl,
} from '../src/api.ts'
import { renderDiff as renderDiffImpl } from '../src/render-diff.ts'
export { CarveError } from '../src/error.ts'
export {
  CarveMergeError, type MergeConflict, type MergeConflictReason, type MergeErrorReason, type MergeResult,
} from '../src/tree-merge.ts'
export { CarveSourcePatchError, type SourcePatchErrorReason, type SourceSnapshot, type SourcePatch, type SourceEdit,
  type SourcePatchDiagnostic, type SourcePatchResult } from '../src/source-patch.ts'
export { type TreeTypographyOptions } from '../src/tree-typography.ts'

/** C2-T-063: combine concurrent changes to one semantic tree. */
export function mergeTree(base: ReadonlyDocumentNode, ours: ReadonlyDocumentNode, theirs: ReadonlyDocumentNode,
  options?: { extensions?: readonly ExtensionDefinition[] }): MergeResult {
  checkOptions(options, { extensions: 'extensions' })
  return mergeTreeImpl(treeForReader(base), treeForReader(ours), treeForReader(theirs), options)
}

/** C2-T-066: plan a version 2 patch from one parsed source snapshot. */
export function createSourcePatch(snapshot: SourceSnapshot, targetTree: ReadonlyDocumentNode,
  options?: { extensions?: readonly ExtensionDefinition[] }): SourcePatchResult {
  checkOptions(options, { extensions: 'extensions' })
  return createSourcePatchImpl(snapshot, treeForReader(targetTree), options)
}

/** C2-T-068: check and apply UTF-8 byte edits atomically. */
export function applySourcePatch(source: string, patch: SourcePatch): string
export function applySourcePatch(source: Uint8Array, patch: SourcePatch): Uint8Array
export function applySourcePatch(source: string | Uint8Array, patch: SourcePatch): string | Uint8Array {
  return typeof source === 'string' ? applySourcePatchImpl(source, patch) : applySourcePatchImpl(source, patch)
}

/** C2-T-069: return the formatter's output as a source patch. */
export function formatSourcePatch(source: string | Uint8Array, options?: { alignTables?: boolean, normalize?: boolean,
  extensions?: readonly ExtensionDefinition[] }): SourcePatchResult {
  checkOptions(options, { alignTables: 'boolean', normalize: 'boolean', extensions: 'extensions' })
  return formatSourcePatchImpl(source, options)
}

/** Returns a fresh tree with literal Unicode punctuation in prose text (C2-T-061). */
export function smartTypographyTree(document: ReadonlyDocumentNode, options?: TreeTypographyOptions): DocumentNode {
  checkOptions(options, { locale: 'string', extensions: 'extensions' })
  return smartTypographyTreeImpl(treeForReader(document), options)
}
export {
  AST_VERSION, type Attrs, type BibliographyMetadata, type CitationLocator, type Envelope, type ExtensionDeclaration,
  type IncludeOptions, type Marker, type Metadata, type MetadataValue, type Position, type ReadonlyDocumentNode, type ReadonlyNode,
  type Resource, type SnippetOrigin, type Task,
} from '../src/ast.ts'
/** The node types of the tree. test/public-api.test.ts keeps this list equal to the generated src/ast-nodes.ts. */
export type {
  AbbreviationDefNode, AbbreviationNode, AdmonitionNode, AutolinkNode, Block, BlockExtensionNode, BlockQuoteNode,
  CaptionNode, CaptionNumberNode, CellParagraphNode, CitationDefinitionNode, CitationGroupNode, CitationNode,
  CodeBlockNode, CodeNode, CommentNode, CriticCommentNode, DefinitionDescriptionNode, DefinitionListNode,
  DefinitionTermNode, DeleteNode, DirectiveNode, DivNode, DocumentNode, EmphasisNode, FigureGroupNode, FootnoteNode,
  FootnoteRefNode, FrontmatterNode, HardBreakNode, HeadingNode, HighlightNode, ImageNode, IncludeNode, Inline,
  InlineExtensionNode, InlineFootnoteNode, InsertNode, LeafExtensionNode, LineBlockNode, LineNode, LinkNode,
  LinkReferenceDefinitionNode, ListItemNode, ListNode, LiteralInlineNode, MathNode, MentionNode, Node, NodeBase,
  NodeOfType, NonBreakingSpaceNode, ParagraphNode, RawBlockNode, RawInlineNode, RubyNode, RubyPairNode, SectionNode,
  SmallCapsNode, SmartPunctuationNode, SnippetDefinitionNode, SnippetUseNode, SoftBreakNode, SpanNode, StrikeNode,
  StrongNode, SubscriptNode, SuperscriptNode, SymbolNode, TableBodyNode, TableCellNode, TableColumnNode,
  TableFootNode, TableHeadNode, TableNode, TableRowNode, TagNode, TextNode, ThematicBreakNode, UnderlineNode,
  XrefNode,
} from '../src/ast-nodes.ts'
export { treesEqual } from '../src/ast-json.ts'
export { createStreamingSession, type StreamingOptions, type StreamingSession, type StreamingSnapshot } from '../src/streaming-session.ts'
export { createEditorSession, EditorChangeError, type EditorChange, type EditorSession, type EditorSnapshot, type EditorUpdate, type EditorRange, type EditorMappedNode, type EditorToken, type NodeIdentitySidecar } from '../src/editor-session.ts'
export { type AnnotationRangeSidecar, CarveTreeError, MAX_TREE_DEPTH, type TreeErrorReason } from '../src/ast-validate.ts'
export { type MigrateOptions, type MigrationResult } from '../migrate/index.ts'
export { LAYOUT_VERSION, type NodeLayout, type SourceLayout, type Wrap } from '../src/layout.ts'
export { CarveLayoutError, type LayoutErrorReason } from '../src/layout-validate.ts'
export {
  CarveOptionError, type CodeBlockRenderer, type HeadingIds, type Mode, type OptionErrorReason, type ParseOptions, type Profile,
  type RenderOptions, type Social, type SocialRequest, type SoftBreak, type UrlPolicy,
} from '../src/options.ts'
export { type LintPlatform, type RenderLossCode } from '../src/option-tables.ts'
export { positionOf, utf8Length } from '../src/positions.ts'
export { NODE_TYPES, SPEC_VERSION, VERSION } from '../src/package-info.ts'
export { type RegionResult } from '../src/include-source.ts'
export { type ApplyPatchOptions, CarvePatchError, type PatchErrorReason, type PatchOperation } from '../src/tree-patch.ts'
export { assessTablePreservation, CarvePreservationError, type TableField, type TableFinding,
  type TablePreservationOptions, type TablePreservationReport, type TableReason, type TableTarget, type TableTargetOptions,
  type TableUncheckedField } from '../src/table-preservation.ts'
export { renderWithTablePreservation, type HtmlPreservationOptions, type MarkdownPreservationOptions,
  type PlainPreservationOptions, type AnsiPreservationOptions, type TablePreservationOutput } from './preservation.ts'
export { CarveReversiblePatchError, type PatchDirection, type ReversibleTreePatch, type ReversiblePatchReason, type TreeChange,
} from '../src/reversible-tree-patch.ts'
export { format, type FormatOptions, type FormatOutput, formatWithDiagnostics } from '../src/format.ts'
export { CarveWriteError, type WriteOutput } from '../src/write.ts'
export { type Diagnostic } from '../src/diagnostics.ts'
export { type DiagnosticCode } from '../src/diagnostic-codes.ts'
export {
  type IncludeAnswer, type IncludeConfig, type IncludeError, type IncludeRequest, type IncludeResolver,
} from '../src/include-settings.ts'
export { type IncludeDependency, type IncludeDependencyOptions } from '../src/include-dependencies.ts'
export { lint, prepareLint, type LintOptions, type PreparedLint } from '../lint/lint.ts'
export { createIncrementalLintSession, type IncrementalLintResult, type IncrementalLintSession } from '../lint/incremental.ts'
export { type FixResult } from '../lint/fix.ts'
export { type RuleId } from '../lint/catalog.ts'
export { urlScheme } from '../src/html-attributes.ts'
export { DEFAULT_DENIED_SCHEMES } from '../src/option-tables.ts'
/** The extension host contract of spec/0.2/extensions.md. */
export {
  type ExtensionClaim, type ExtensionDefinition, type ExtensionRenderer, type ExtensionRenderHost, type ExtensionSlot,
  type ExtensionSource, type RenderFunction,
} from '../src/extensions/types.ts'
/** C2-X-083: the structured output of an extension renderer; `./extensions` has its constructors. */
export {
  type ContentOutput, type ElementOutput, type FragmentOutput, type OutputAttribute, type OutputNode, type RawOutput,
  type TextOutput,
} from '../src/extensions/output.ts'
/** The standard tabs extension and its renderer. */
export { tabsExtensions, tabsRenderer } from '../src/extensions/tabs.ts'
export {
  type CoreImportFormat, importDocument, ImportInputError, type ImportInputReason, ImportLimitError, type ImportLimitOption,
  type ImportDiagnostic, type ImportOptions, type ImportResult,
} from './import.ts'
export {
  createWriterRegistry, RESERVED_WRITER_TARGETS, type Writer, type WriterOptions, type WriterRegistry, type WriterResult,
  writeDocument,
} from './writers.ts'

/** The options of `write` and `writeWithDiagnostics` (C2-W-001, C2-W-102). */
export interface WriteOptions {
  /** The extensions whose nodes the writer spells (C2-X-038). */
  extensions?: readonly ExtensionDefinition[]
  /** The sidecar of the tree (C2-L-004), as `parseWithLayout` returns it. */
  layout?: SourceLayout
  /** C2-W-068: pads the cells of each column of a pipe table to one display width. */
  alignTables?: boolean
  /** C2-W-002: reads each written group of blocks back and compares it with the tree. On unless `false`. */
  check?: boolean
}

/** The options of `decodeTree` (C2-A-188). */
export interface DecodeOptions {
  /** The registered standard extensions, read for the tree reader checks (C2-X-038). */
  extensions?: readonly ExtensionDefinition[]
  /** The source the tree was parsed from, for the checks of its positions. */
  source?: string
  /** Optional annotation-range sidecar checked with the tree (C2-A-203). */
  annotations?: AnnotationRangeSidecar
}

/** The options of `validateTree` (C2-A-188). */
export interface ValidateOptions {
  /** The registered standard extensions, read for the tree reader checks (C2-X-038). */
  extensions?: readonly ExtensionDefinition[]
  /** Optional annotation-range sidecar checked with the tree (C2-A-203). */
  annotations?: AnnotationRangeSidecar
}

const WRITE_OPTIONS = { extensions: 'extensions', layout: 'layout', alignTables: 'boolean', check: 'boolean' } as const

/** The canonical Carve source of a tree (C2-W-001). Throws `CarveWriteError` where the writer loses something. */
export function write(document: ReadonlyDocumentNode, options?: WriteOptions): string {
  checkOptions(options, WRITE_OPTIONS)
  return writeImpl(treeForReader(document), options)
}

/** The canonical Carve source of a tree with the diagnostics of the writer (C2-W-134). */
export function writeWithDiagnostics(document: ReadonlyDocumentNode, options?: WriteOptions): WriteOutput {
  checkOptions(options, WRITE_OPTIONS)
  return writeWithDiagnosticsImpl(treeForReader(document), options)
}

/** Reads a tree of contract 3.0, bare or in an envelope, from JSON text (C2-A-188). Refuses with `CarveTreeError`. */
export function decodeTree(json: string, options?: DecodeOptions): DocumentNode {
  checkOptions(options, { extensions: 'extensions', source: 'string', annotations: 'annotations' })
  if (typeof json !== 'string') throw new CarveOptionError('json', 'not a string')
  return decodeTreeImpl(json, options?.source, options?.extensions, options?.annotations)
}

/** Refuses `document` with `CarveTreeError` unless it is a tree of contract 3.0 (C2-A-188). */
export function validateTree(document: unknown, options?: ValidateOptions): asserts document is DocumentNode {
  checkOptions(options, { extensions: 'extensions', annotations: 'annotations' })
  if (options?.annotations !== undefined) {
    validateTreeWithAnnotations(document, options.annotations, undefined, undefined, options?.extensions ?? [])
  }
  else validateTreeImpl(document, undefined, undefined, options?.extensions ?? [])
}

/**
 * Refuses `layout` with `CarveLayoutError` unless it is a source-layout record of version 2 (C2-L-007, C2-L-058). With
 * `tree`, the tree the record belongs to, the named slots of an extension node are ordered by its declaration (C2-X-020);
 * without it, two such slots of one node are not ordered. The tree is only read, not checked.
 */
export function validateLayout(layout: unknown, tree?: ReadonlyDocumentNode): asserts layout is SourceLayout {
  if (tree !== undefined && (typeof tree !== 'object' || tree === null)) throw new CarveOptionError('tree', 'not a tree')
  validateLayoutImpl(layout, tree)
}

/**
 * Upgrades the JSON value of a 1.x or draft tree, bare or in an envelope, to contract 3.0 (C2-A-178, C2-A-180).
 * Refuses a value it cannot read as a tree with `CarveTreeError`.
 */
export function migrateTree(json: unknown, options?: MigrateOptions): MigrationResult {
  checkOptions(options, { source: 'string' })
  try {
    return migrateTreeImpl(json, options)
  } catch (error) {
    if (error instanceof CarveTreeError || !(error instanceof Error)) throw error
    throw new CarveTreeError('', 'invalid-value', error.message)
  }
}

/** The options of `headingId`. */
export interface HeadingIdOptions {
  /** The value of the `headingIds` option (C2-H-022); `keep-case` unless given. */
  headingIds?: HeadingIds
}

/**
 * The id the `headingIds` option generates for a heading with the plain text `text` (C2-H-022, C2-H-143 to C2-H-148),
 * or null under `off`. Each call stands alone: the suffixes `-2`, `-3` that a document gives a repeated id (C2-H-024)
 * and the ids it already holds are not applied.
 */
export function headingId(text: string, options?: HeadingIdOptions): string | null {
  checkOptions(options, { headingIds: 'string' })
  if (typeof text !== 'string') throw new CarveOptionError('text', 'not a string')
  const mode = readOptions({ headingIds: options?.headingIds }, 'parse').headingIds
  return mode === 'off' ? null : slugify(text, mode)
}

/** The options of `includeRegion`. */
export interface IncludeRegionOptions {
  /** Selects as a code include does (`@code`): the markers are those of C2-N-039, and the text is the payload. */
  code?: boolean
}

/**
 * The region `name` of the file text `text`, as an include directive with `@region:name` selects it (C2-N-037 to
 * C2-N-043): its text and its first and last line, from 1. Where the directive reports `region_invalid`, `ok` is false
 * and `reason` says why.
 */
export function includeRegion(text: string, name: string, options?: IncludeRegionOptions): RegionResult {
  checkOptions(options, { code: 'boolean' })
  if (typeof text !== 'string') throw new CarveOptionError('text', 'not a string')
  if (typeof name !== 'string') throw new CarveOptionError('name', 'not a string')
  return includeRegionImpl(text, name, options?.code === true)
}

/** The JSON Patch (RFC 6902) that turns the encoded tree `a` into the encoded tree `b` (`encodeTree`). */
export function diffTree(a: ReadonlyDocumentNode, b: ReadonlyDocumentNode): PatchOperation[] {
  validateTreeImpl(a)
  validateTreeImpl(b)
  return diffTreeImpl(treeForReader(a), treeForReader(b))
}

/**
 * Applies a JSON Patch to the encoded tree and returns the decoded result. Refuses with one `CarvePatchError` (`path`,
 * `reason`) when `fingerprint` is not that of `document`, an operation fails, or the result does not decode.
 */
export function applyPatch(document: ReadonlyDocumentNode, patch: readonly PatchOperation[], options?: ApplyPatchOptions): DocumentNode {
  checkOptions(options, { fingerprint: 'string', extensions: 'extensions' })
  validateTreeImpl(document, undefined, undefined, options?.extensions ?? [])
  return applyPatchImpl(treeForReader(document), patch, options)
}

/** The fingerprint of a source, text or UTF-8 bytes: `sha256:` and the hex hash of its bytes. */
export function sourceFingerprint(source: string | Uint8Array): string {
  if (typeof source !== 'string' && !(source instanceof Uint8Array)) throw new CarveOptionError('source', 'not text or bytes')
  return sourceFingerprintImpl(source)
}

/** The fingerprint of a tree: the source fingerprint of `encodeTree(document)`. */
export function treeFingerprint(document: ReadonlyDocumentNode): string {
  validateTreeImpl(document)
  return treeFingerprintImpl(treeForReader(document))
}

/** A render reads a supplied tree and resolves its own copy of it (C2-T-055). */
function renderInput(input: string | Uint8Array | ReadonlyDocumentNode, options: RenderOptions | undefined):
  string | Uint8Array | DocumentNode {
  if (typeof input === 'string' || input instanceof Uint8Array) return input
  return renderCopy(input, readOptions(options, 'render').extensions)
}

/** The HTML of Carve source or of a tree (spec/0.2/html.md). Under `strictLosses` a render loss throws. */
export function render(input: string | Uint8Array | ReadonlyDocumentNode, options?: RenderOptions): string {
  return renderImpl(renderInput(input, options), options)
}

/** The HTML of Carve source or of a tree with the diagnostics of the run (C2-A-173). */
export function renderWithDiagnostics(input: string | Uint8Array | ReadonlyDocumentNode, options?: RenderOptions): RenderOutput {
  return renderWithDiagnosticsImpl(renderInput(input, options), options)
}

/** C2-X-053 to C2-X-055: transforms run in registration order on a copy, leaving the supplied tree intact. */
export function renderWithDocumentTransforms(input: string | Uint8Array | ReadonlyDocumentNode,
  transforms: readonly NamedDocumentTransform[], options?: RenderOptions): RenderOutput {
  return renderWithDocumentTransformsImpl(renderInput(input, options), transforms, options)
}

/** HTML of the change between two trees, without changing either input. */
export function renderDiff(before: ReadonlyDocumentNode, after: ReadonlyDocumentNode, options?: RenderOptions): string {
  readOptions(options, 'render')
  validateTreeImpl(before, undefined, undefined, options?.extensions ?? [])
  validateTreeImpl(after, undefined, undefined, options?.extensions ?? [])
  return renderDiffImpl(cloneTree(before), cloneTree(after), options)
}

/** The bare tree as JSON, every field included (C2-A-165). The tree is validated first. */
export function encodeTree(document: ReadonlyDocumentNode): string {
  validateTreeImpl(document)
  return encodeTreeImpl(document)
}

/** The tree inside its envelope, for a storage or process boundary (C2-A-012, C2-A-013). The tree is validated first. */
export function encodeEnvelope(document: ReadonlyDocumentNode): string {
  validateTreeImpl(document)
  return encodeEnvelopeImpl(document)
}

/** The include nodes of a tree in tree order, each with its including file (C2-N-083, C2-N-084). */
export function includeDependencies(document: ReadonlyDocumentNode, options?: IncludeDependencyOptions): IncludeDependency[] {
  checkOptions(options, { ranges: 'boolean' })
  validateTreeImpl(document)
  return includeDependenciesImpl(treeForReader(document), options)
}

/**
 * The string offset of the UTF-8 byte offset `byte` of `src`. An offset inside a character gives the offset of that
 * character; an offset outside the source is refused, as `positionOf` refuses it.
 */
export function stringOffsetOfByte(src: string, byte: number): number {
  if (typeof src !== 'string') throw new CarveOptionError('source', 'not text')
  if (!Number.isSafeInteger(byte) || byte < 0 || byte > utf8Length(src)) {
    throw new CarveOptionError('offset', `${String(byte)} is no offset into ${utf8Length(src)} bytes`)
  }
  return stringOffsetOfByteImpl(src, byte)
}

/** Whether a URL passes the scheme test of the HTML renderer under `policy`, which is read as the `urlPolicy` option. */
export function isUrlAllowed(url: string, policy?: UrlPolicy): boolean {
  if (typeof url !== 'string') throw new CarveOptionError('url', 'not a string')
  return isUrlAllowedImpl(url, checkUrlPolicy(policy))
}

/** Create a version 2 patch with serialized inverse operations (C2-T-070). */
export function createReversibleTreePatch(before: ReadonlyDocumentNode, after: ReadonlyDocumentNode,
  options?: { extensions?: readonly ExtensionDefinition[] }): ReversibleTreePatch {
  checkOptions(options, { extensions: 'extensions' })
  validateTreeImpl(before, undefined, undefined, options?.extensions ?? [])
  validateTreeImpl(after, undefined, undefined, options?.extensions ?? [])
  return createReversibleTreePatchImpl(treeForReader(cloneTree(before)), treeForReader(cloneTree(after)), options)
}

/** Replay one direction of a reversible patch with endpoint checks (C2-T-071). */
export function applyReversibleTreePatch(tree: ReadonlyDocumentNode,
  patch: ReversibleTreePatch, direction: PatchDirection,
  options?: { extensions?: readonly ExtensionDefinition[] }): DocumentNode {
  checkOptions(options, { extensions: 'extensions' })
  validateTreeImpl(tree, undefined, undefined, options?.extensions ?? [])
  return applyReversibleTreePatchImpl(treeForReader(cloneTree(tree)), patch, direction, options)
}

/** Describe semantic edits without position-only records (C2-T-073). */
export function summarizeTreeChanges(before: ReadonlyDocumentNode, after: ReadonlyDocumentNode,
  options?: { extensions?: readonly ExtensionDefinition[] }): TreeChange[] {
  checkOptions(options, { extensions: 'extensions' })
  validateTreeImpl(before, undefined, undefined, options?.extensions ?? [])
  validateTreeImpl(after, undefined, undefined, options?.extensions ?? [])
  return summarizeTreeChangesImpl(treeForReader(cloneTree(before)), treeForReader(cloneTree(after)), options)
}

/** The options of `fix`: those of `lint` without `includes`, since a fix rewrites only the source it is given. */
export type FixOptions = Omit<LintOptions, 'includes'>

/** The rules that `fix` and `fixEdits` rewrite, each to the one replacement its lint message names. */
export const fixableRules: readonly RuleId[] = FIXABLE_RULES

function checkFixOptions(options: unknown): void {
  if (options === undefined) return
  if (typeof options !== 'object' || options === null || Array.isArray(options)) throw new CarveOptionError('fix', 'not an object')
  if ('includes' in options) throw unreadOption('includes')
}

/**
 * The source with every fix applied that holds, as `carve lint --fix` writes it, and the number of fixes by rule. A rule
 * fixes only where it is on under `lint` with the same options (C2-T-049): a migration notice needs a declared version
 * below 0.2, `upgrade`, or `rules`. A fix whose node does not stand where its finding started is dropped.
 */
export function fix(source: string, options?: FixOptions): FixResult {
  if (typeof source !== 'string') throw new CarveOptionError('source', 'not a string')
  checkFixOptions(options)
  return fixSource(source, options ?? {})
}

/**
 * The edits that fix one finding `lint` reported for `source` (an editor quick fix), or null where its rule has no fix
 * or the fix would not hold. Ranges are UTF-8 byte offsets, as in the diagnostic. Unlike `fix`, a finding whose range
 * another rule reports with a different replacement still gets its edits, so an editor can offer each choice.
 */
export function fixEdits(source: string, diagnostic: Diagnostic): SourceEdit[] | null {
  if (typeof source !== 'string') throw new CarveOptionError('source', 'not a string')
  if (typeof diagnostic !== 'object' || diagnostic === null) throw new CarveOptionError('diagnostic', 'not a diagnostic')
  return fixEditsFor(source, diagnostic)
}

/** One kind of `smart_punctuation` (C2-A-098): its `kind`, the `glyph` it renders and the `source` it is written as. */
export interface SmartPunctuationKind {
  kind: SmartPunctuationNode['kind']
  glyph: string
  source: string
}

/** C2-A-098: every kind of `smart_punctuation`, in the order of the schema. */
export const SMART_PUNCTUATION: readonly Readonly<SmartPunctuationKind>[] = Object.freeze(SMART_KIND_NAMES.map((kind, at) =>
  Object.freeze({ kind, glyph: SMART_GLYPHS[at]!, source: SMART_SOURCES[at]! })))
