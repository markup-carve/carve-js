import {
  clearInactiveReferences, detachFallbacks, includeParents, type IncludePlace, isolateFallbacks, rendersSlots,
} from './resolve-extension.ts'
// Resolution (C2-A-103 to C2-A-117, C2-A-133 to C2-A-135): references against definitions and
// headings, footnote numbers, heading ids, caption numbers, cross-references and column alignment.
// Resolution returns the extra information needed by the renderer.
import { pushReversed } from './arrays.ts'
import { snippetRegistry } from './snippet-expand.ts'
import type { DiagnosticCode } from './diagnostic-codes.ts'
import { COPY_SCOPE, includeOrigin } from './snippet-marks.ts'
import {
  type AbbreviationDefNode, type AbbreviationNode, type AdmonitionNode, type BlockExtensionNode,
  type BlockQuoteNode, type CaptionNode, type CodeBlockNode, type DirectiveNode, type DivNode, type InlineExtensionNode,
  type DocumentNode, type ExtensionDeclaration, type FigureGroupNode, type FootnoteNode, type FootnoteRefNode,
  type HeadingNode, type ImageNode, type IncludeNode, type InlineFootnoteNode, type LinkNode, type LinkReferenceDefinitionNode,
  captionedFence, sourceNode,
  CHILDREN_ONLY, childNodes, forEachSlot, NO_SLOTS, slotShape, SOURCE_ORDER, type MathNode, type Node, isNodeOfType,
  type NodeOfType, type ParagraphNode, type TableCellNode, type TableNode, type TableRowNode, type XrefNode,
} from './ast.ts'
import { inlineContent, type ParseFacts } from './ast-blocks.ts'
import { foldLabel } from './ast-attributes.ts'
import { plainText } from './ast-text.ts'
import { isCompactEmptyColumn } from './ast-table.ts'
import { ageCovered, coverBelow, hasMark, MarkedTableGrid, skipCovered } from './table-grid.ts'
import { addFinding, type Diagnostic, type Findings } from './diagnostics.ts'
import { type HeadingIds } from './options.ts'
import { attributesAct } from './include.ts'
import {
  captionMark, findTargets, generateIds, generateLabelIds, generateNoteIds, headingId, lookUp, report, reserveIds,
  resolveXrefs, setDestinations,
} from './resolve-targets.ts'

export { type Diagnostic } from './diagnostics.ts'

/** One numbered footnote: a definition that a reference uses, or an inline footnote. */
export interface Note {
  number: number
  id: string
  definition: FootnoteNode | null
  inline: InlineFootnoteNode | null
  /** The ids of its references in the order of the document, for the backlinks (C2-H-091). */
  refIds: string[]
  refs: { node: FootnoteRefNode | InlineFootnoteNode, owner: number }[]
}

/** A value of `headingIds`, or `parse`: keep the heading ids a resolved tree holds, as an export of it does. */
export type IdMode = HeadingIds | 'parse'

/** The `headingIds` value each tree was last resolved with, which its `generatedId` fields carry. */
export const RESOLVED_HEADING_IDS = new WeakMap<DocumentNode, HeadingIds>()

/** carve#7116: the published id of each heading, which `resolvePublishedIds` makes its authored id where needed. */
const PUBLISHED_IDS = new WeakMap<DocumentNode, ReadonlyMap<HeadingNode, string>>()

export interface Resolution {
  /** C2-X-032: only selected slots supply derived identities to a transform's core copies. */
  renderedClaims?: WeakSet<BlockExtensionNode | InlineExtensionNode>
  definitions: Map<string, LinkReferenceDefinitionNode>
  /** The definition's expansion for rendering, including uses whose parse-budget copy was omitted. */
  expansionOf: Map<Node, string>
  /** C2-N-054: the definition a reference in an included file resolved to, where it is not the document's own. */
  definitionOf: Map<Node, LinkReferenceDefinitionNode>
  notes: Note[]
  noteOf: Map<Node, Note>
  refIds: Map<Node, string>
  /** The generated text of each resolved cross-reference (C2-H-096). */
  xrefText: Map<Node, string>
  /** C2-H-096: caption title and full forms, only for targets that have captions. */
  xrefForms: Map<Node, { title: string, full: string }>
  /** C2-I-096, C2-B-207: the ids a cross-reference can reach: of headings and of numbered caption hosts and panels. */
  xrefIds: Set<string>
  /** C2-H-156: the generated id of the title of each admonition and of the directive that places the notes. */
  labelIds: Map<Node, string>
  /** The findings of resolution, each with its node. `diagnostics` is the list of its entries. */
  findings: Findings
  diagnostics: Diagnostic[]
  /** C2-H-177: for a render under a profile, the `#id` targets of the degraded headings. */
  goneTargets?: ReadonlySet<string>
  /** C2-H-062: the line of the own markup of each captioned block of a parse that took attribute lines. */
  markupLines: Map<Node, number>
  /** The grid of each table with span marks in a supplied tree (C2-A-093); a parse places cells by their index. */
  tableGrids: Map<TableNode, MarkedTableGrid>
}

/** C2-H-096: the requested text of a resolved cross-reference for an HTML render. */
export function xrefDisplayText(resolution: Resolution, node: XrefNode, enabled: boolean): string {
  const defaultText = resolution.xrefText.get(node) ?? ''
  if (!enabled) return defaultText
  const forms = resolution.xrefForms.get(node)
  if (node.display === 'title') return forms?.title ?? defaultText
  if (node.display === 'full') return forms?.full ?? defaultText
  return defaultText
}

/** C2-A-082: a block that carries its caption in its own slot. */
export type CaptionHost = FigureGroupNode | TableNode | ParagraphNode | CodeBlockNode | BlockQuoteNode | IncludeNode

/** One taker of a sequence number: a caption with its host, or a numbered equation of a supplied tree (C2-H-151). */
type CaptionUse =
  | { caption: CaptionNode, host: CaptionHost | BlockExtensionNode, panel: boolean }
  | { caption: null, host: MathNode, prefix: string }

/** A link or an image written as a reference (C2-A-105). */
export type Reference = LinkNode | ImageNode

/** C2-N-053 to C2-N-055: the definitions of one file, and the scope of the file that includes it. */
export interface Scope {
  outer: Scope | null
  definitions: Map<string, LinkReferenceDefinitionNode>
  footnotes: Map<string, FootnoteNode>
  abbreviations: Map<string, AbbreviationDefNode>
}

export interface Walk {
  declarations: readonly ExtensionDeclaration[]
  /** True for a tree that no parse built, whose span counts are derived again from its marks (C2-A-135). */
  supplied: boolean
  /** False for a parsed tree that holds no snippet node, which then has no copy and no definition (C2-N-090, C2-N-092). */
  snippets: boolean
  children?: Visit[]
  resolution: Resolution
  footnotes: Map<string, FootnoteNode>
  /** The scope of the file of the node that is visited. */
  scope: Scope
  /** The scope of each reference and note body that stands in an included file. */
  scopes: Map<Node, Scope>
  document: DocumentNode
  /** The include around each include, found once a snippet copy needs the scope of a file not yet visited. */
  includeParents: Map<IncludeNode, IncludePlace> | null
  headings: HeadingNode[]
  references: Reference[]
  privateRefs?: Reference[]
  xrefs: XrefNode[]
  captions: CaptionUse[]
  identified: Node[]
  /** C2-H-024: the authored ids in footnote definitions that are not written, which generated ids still avoid. */
  unwrittenIds: string[]
  noteRefs: { node: FootnoteRefNode | InlineFootnoteNode, note: Note, ordinal: number, authored: boolean }[]
  /** C2-H-156: the titled admonitions and the titled top-level `footnotes` directives, in the order of the walk. */
  titled: (AdmonitionNode | DirectiveNode)[]
  /** C2-H-093: the first top-level `footnotes` directive. */
  notesDirective: DirectiveNode | null
  /** C2-H-151: the figures and figure groups around the node that is visited whose caption has a number mark. */
  numberedFigures: number
  symbols: Readonly<Record<string, string>>
  /** The leaves of a parsed tree that the walk goes into, or null for a tree of which nothing is known. */
  resolvableLeaves: ReadonlySet<Node> | null
  /** The parent of the node whose visitor runs. A visitor reads it before it visits anything below. */
  parent: Node | null
  markupLine: ((node: Node) => number | undefined) | null
  /** C2-X-032: the versions of the registered renderers, by extension name. */
  renderers: Readonly<Record<string, { version: string }>>
  /** C2-X-032: whether the profile admits a block and an inline extension node, which a renderer then writes. */
  admitted: Admitted
  /** Whether the walk is in the slots of an extension node that a renderer writes. */
  rendered: boolean
  /** The extension nodes around the visited node: a transform builds their nodes after the inline scan noted its leaves. */
  extensionDepth: number
  /** Note bodies are visited later, but their contents still belong to the same extension view. */
  noteOwner?: number
  noteViews?: Map<InlineFootnoteNode | FootnoteNode, Pick<Walk, 'extensionDepth' | 'rendered'>>
}

/** C2-H-087, C2-H-088: the note of a reference takes the next number at its first reference. */
function useNote(walk: Walk, node: FootnoteRefNode | InlineFootnoteNode, definition: FootnoteNode | null): void {
  const resolution = walk.resolution
  let note = definition === null ? undefined : resolution.noteOf.get(definition)
  if (note === undefined) {
    const number = resolution.notes.length + 1
    note = { number, id: `fn${number}`, definition, inline: node.type === 'inline_footnote' ? node : null, refIds: [], refs: [] }
    resolution.notes.push(note)
    if (definition !== null) resolution.noteOf.set(definition, note)
  }
  const ordinal = note.refIds.length + 1
  const id = node.attrs?.id ?? (ordinal === 1 ? `fnref${note.number}` : `fnref${note.number}-${ordinal}`)
  note.refIds.push(id)
  note.refs.push({ node, owner: walk.noteOwner ?? 0 })
  walk.noteRefs.push({ node, note, ordinal, authored: node.attrs?.id !== undefined })
  resolution.noteOf.set(node, note)
  resolution.refIds.set(node, id)
  node.number = note.number
}

const FOOTNOTES = (scope: Scope): Map<string, FootnoteNode> => scope.footnotes
const ABBREVIATIONS = (scope: Scope): Map<string, AbbreviationDefNode> => scope.abbreviations

/** C2-A-135: the expansion of an abbreviation is its definition's, never the one the tree holds. */
function visitAbbreviation(node: AbbreviationNode, walk: Walk): void {
  const expansion = lookUp(walk.scope, node.key, ABBREVIATIONS)?.expansion
  if (expansion === undefined) delete node.expansion
  else {
    if (node.expansion === undefined) walk.resolution.expansionOf.set(node, expansion)
    else node.expansion = expansion
  }
}

function visitFootnoteRef(node: FootnoteRefNode, walk: Walk): void {
  const scope = walk.scope
  const definition = scope.outer === null ? scope.footnotes.get(node.key) : lookUp(scope, node.key, FOOTNOTES)
  if (definition === undefined) {
    delete node.number
    return
  }
  useNote(walk, node, definition)
  if (walk.scope.outer !== null) walk.scopes.set(node, walk.scope)
}

function visitHost(node: CaptionHost, walk: Walk): void {
  // C2-A-084: the panels of a group are its tables and its captioned blocks; a nested group is a group of its own.
  const panel = walk.parent?.type === 'figure_group' && node.type !== 'figure_group'
  if (node.type === 'table') alignColumns(node, walk)
  if (node.caption !== undefined) walk.captions.push({ caption: node.caption, host: node, panel })
  const line = node.caption === undefined || node.type === 'table' ? undefined : walk.markupLine?.(sourceNode(node))
  if (line !== undefined) walk.resolution.markupLines.set(node, line)
  visitSlots(walk, node)
}

/** C2-H-151: a display equation with a prefix takes a number, unless the caption of a figure around it owns the number. */
function visitMath(node: MathNode, walk: Walk): void {
  delete node.number
  if (node.display && node.numberPrefix !== undefined && walk.numberedFigures === 0) {
    walk.captions.push({ caption: null, host: node, prefix: node.numberPrefix })
  }
}

/** True for a captioned block or a figure group whose caption, `caption`, has a number mark. A table owns no number of an equation. */
function ownsNumber(node: Node, caption: CaptionNode): boolean {
  if (node.type === 'table') return false
  return captionMark(caption) !== null
}

const NAMING_KEYS = ['aria-label', 'aria-labelledby']

/** C2-H-155: true when the attribute line names the node itself, so the renderer generates no name and no id. */
export function hasAuthoredName(node: Node): boolean {
  return node.attrs?.keyValues?.some(([key]) => NAMING_KEYS.includes(key.toLowerCase())) === true
}

function visitAdmonition(node: AdmonitionNode, walk: Walk): void {
  if (node.title !== undefined && !hasAuthoredName(node)) walk.titled.push(node)
  visitSlots(walk, node)
}

function visitDirective(node: DirectiveNode, walk: Walk): void {
  if (node.kind === 'footnotes' && walk.parent?.type === 'document') {
    walk.notesDirective ??= node
    if (node.title !== undefined) walk.titled.push(node)
  }
  visitSlots(walk, node)
}

function visitReference(node: Reference, walk: Walk): void {
  if (node.key === undefined) return
  walk.references.push(node)
  if (walk.scope.outer !== null) walk.scopes.set(node, walk.scope)
}

/** C2-N-053: the scope of an included file, with its own definitions; the first of a key wins within the file (C2-N-060). */
function fileScope(walk: Walk, node: IncludeNode, outer: Scope, reportDuplicates = true): Scope {
  // A snippet copy that stands before the include asks for its scope first (C2-N-092).
  const known = walk.scopes.get(node)
  if (known !== undefined) return known
  const scope: Scope = { outer, definitions: new Map(), footnotes: new Map(), abbreviations: new Map() }
  if (reportDuplicates) walk.scopes.set(node, scope)
  for (const child of node.children ?? []) {
    if (child.type === 'abbreviation_def') {
      define(walk, scope.abbreviations, child, 'duplicate-abbreviation-definition', ABBREVIATION_DUPLICATE, reportDuplicates)
    }
    if (child.type === 'link_reference_definition') {
      define(walk, scope.definitions, child, 'duplicate-link-reference-definition', LINK_DUPLICATE, reportDuplicates)
    } else if (child.type === 'footnote') {
      define(walk, scope.footnotes, child, 'duplicate-footnote-definition', footnoteDuplicate(null), reportDuplicates)
      if (reportDuplicates) walk.scopes.set(child, scope)
    }
  }
  return scope
}

/** C2-N-053, C2-N-072: the children of an expanded include are read in the scope of their file; its own attributes are inert. */
function visitInclude(node: IncludeNode, walk: Walk): void {
  const children = node.children
  // C2-N-074: the caption of an unexpanded include is numbered where it stands; that of an expanded one is not.
  if (children === undefined) {
    if (node.caption !== undefined) {
      walk.captions.push({ caption: node.caption, host: node, panel: false })
      visit(walk, node.caption, node)
    }
    return
  }
  const outer = walk.scope
  walk.scope = fileScope(walk, node, outer)
  walk.scopes.set(node, walk.scope)
  for (const child of children) visit(walk, child, node)
  walk.scope = outer
}

// What the walk does below a node of a type, besides its visitor. A note is opaque: its content is
// visited with the notes. A leaf is inline content that a parse may know to hold nothing that
// resolution reads. A node with a title or a caption visits them in its visitor.
const NOTHING = 0
const CHILDREN = 1
const LEAF = 2

interface Step {
  visit: ((node: Node, walk: Walk) => void) | null
  below: number
}

/** The step of `type`: `visit` takes a node of that type. */
function on<T extends keyof NodeOfType>(type: T, below: number, visit: ((node: NodeOfType[T], walk: Walk) => void) | null): [string, Step] {
  if (visit === null) return [type, { visit: null, below }]
  return [type, {
    visit: (node, walk) => {
      if (isNodeOfType(node, type)) visit(node, walk)
    },
    below,
  }]
}

/** The steps of the node types the walk does more at than visit the children. */
const STEPS = new Map<string, Step>([
  on('footnote_ref', NOTHING, visitFootnoteRef),
  on('inline_footnote', NOTHING, (node, walk) => {
    useNote(walk, node, null)
    rememberNoteView(node, walk)
    if (walk.scope.outer !== null) walk.scopes.set(node, walk.scope)
  }),
  on('footnote', NOTHING, rememberNoteView),
  on('heading', LEAF, (node, walk) => void walk.headings.push(node)),
  on('paragraph', LEAF, null),
  on('definition_term', LEAF, null),
  on('cell_paragraph', LEAF, null),
  on('line', LEAF, null),
  on('link', CHILDREN, visitReference),
  on('image', NOTHING, visitReference),
  on('xref', NOTHING, (node, walk) => void walk.xrefs.push(node)),
  on('abbreviation', NOTHING, visitAbbreviation),
  on('figure_group', NOTHING, visitHost),
  on('table', NOTHING, visitHost),
  on('math', NOTHING, visitMath),
  on('admonition', NOTHING, visitAdmonition),
  on('directive', NOTHING, visitDirective),
  on('div', NOTHING, (node, walk) => visitSlots(walk, node)),
  on('include', NOTHING, visitInclude),
  on('block_extension', NOTHING, visitExtension),
  on('inline_extension', NOTHING, visitExtension),
])

/** C2-X-082: the extension node hosts the caption of the fence it claimed, rendered or not. */
function visitClaimedCaption(node: BlockExtensionNode, caption: CaptionNode, panel: boolean, walk: Walk): void {
  visit(walk, caption, node, () => {
    walk.captions.push({ caption, host: node, panel })
    const line = walk.markupLine?.(sourceNode(node))
    if (line !== undefined) walk.resolution.markupLines.set(node, line)
  })
}

type Renderers = Readonly<Record<string, { version: string }>>
export interface Admitted { block: boolean, inline: boolean, sourceReferences?: boolean }
const ALL_ADMITTED: Admitted = { block: true, inline: true }

/**
 * C2-X-032: one view of an extension node, its children and named slots when a renderer is registered for it or for an
 * extension node whose slots hold it, and its fallback otherwise.
 */
function visitExtension(node: BlockExtensionNode | InlineExtensionNode, walk: Walk): void {
  const fence = captionedFence(node)
  const panel = walk.parent?.type === 'figure_group'
  const rendered = rendersSlots(node, walk, walk.rendered)
  if (rendered) (walk.resolution.renderedClaims ??= new WeakSet()).add(node)
  const outer = walk.rendered
  walk.extensionDepth++
  forEachSlot(node, (nodes, step) => {
    if (node.type === 'inline_extension' && !node.name.includes('.')) {
      if (step !== 'children') return
    } else if ((step === 'fallback') === rendered || (step === 'fallback' && fence !== undefined)) {
      visitInactiveExtensionSlot(node, nodes, step, rendered, walk)
      return
    }
    walk.rendered = rendered
    for (const child of nodes) if (child.type !== 'text') visit(walk, child, node)
    walk.rendered = outer
  }, SOURCE_ORDER, walk.declarations)
  if (fence !== undefined) visitClaimedCaption(node as BlockExtensionNode, fence.caption, panel, walk)
  walk.extensionDepth--
}

function visitInactiveExtensionSlot(node: BlockExtensionNode | InlineExtensionNode, nodes: readonly Node[], step: string,
  rendered: boolean, walk: Walk): void {
  // The host visits a claimed fence caption in both views (C2-X-082).
  const fence = step === 'fallback' ? captionedFence(node) : undefined
  if (fence !== undefined) {
    nodes = fence.title ?? []
    if (!rendered) return visitInactiveReferences(nodes, walk)
  }
  // Lint and export inspect authored source on a private copy, including list-table rows.
  if (walk.admitted.sourceReferences) return visitInactiveReferences(nodes, walk)
  if (step !== 'fallback' || !rendered) return clearInactiveReferences(nodes)
  const refs: Reference[] = []
  visitInactiveReferences(nodes, walk, refs)
  if (refs.length > 0) for (const ref of refs) (walk.privateRefs ??= []).push(ref)
}

/** Resolve references in inactive slots when the fallback renders, without counting notes or numbered hosts twice. */
function visitInactiveReferences(nodes: readonly Node[], walk: Walk, refs?: Reference[]): void {
  const pending: [Node, Scope][] = nodes.map((node) => [node, walk.scope])
  for (let entry = pending.pop(); entry !== undefined; entry = pending.pop()) {
    const [node, parentScope] = entry
    if (node.type === 'text') continue
    const origin = COPY_SCOPE.get(node)
    const scope = origin === undefined ? parentScope : scopeForCopy(walk, origin, parentScope, false)
    if (node.type === 'link' || node.type === 'image') {
      if (node.key !== undefined) refs?.push(node)
      const saved = walk.scope
      walk.scope = scope
      visitReference(node, walk)
      walk.scope = saved
    }
    if (slotShape(node) === NO_SLOTS) continue
    const childScope = node.type === 'include' && node.children !== undefined
      ? walk.scopes.get(node) ?? fileScope(walk, node, scope, false) : scope
    forEachSlot(node, (children) => { for (const child of children) pending.push([child, childScope]) }, SOURCE_ORDER, walk.declarations)
  }
}

/**
 * Visits the nodes of every slot of `node`, in document order: a title before the children, as
 * C2-L-011 orders the slots, since numbers count in document order (C2-H-024, C2-H-149). Text is
 * skipped here and not in the call: half of the nodes of a document are text.
 */
function visitChildren(walk: Walk, node: Node): void {
  const shape = slotShape(node)
  if (shape === NO_SLOTS) return
  if (shape === CHILDREN_ONLY) {
    visitAll(walk, childNodes(node), node)
    return
  }
  forEachSlot(node, (nodes) => visitAll(walk, nodes, node), SOURCE_ORDER, walk.declarations)
}

// forEach, not for-of: under an interpreter a for-of allocates an iterator and one result per node.
function visitAll(walk: Walk, nodes: readonly Node[], parent: Node): void {
  nodes.forEach((child) => {
    if (child.type !== 'text') visit(walk, child, parent)
  })
}

/** The slots of a node that may carry a title or a caption (C2-A-025); a caption that owns a number counts the figures below it. */
function visitSlots(walk: Walk, node: CaptionHost | AdmonitionNode | DirectiveNode | DivNode): void {
  const caption = 'caption' in node ? node.caption : undefined
  const owns = caption !== undefined && ownsNumber(node, caption)
  forEachSlot(node, (nodes, step) => {
    if (owns && step === 'children') walk.numberedFigures++
    for (const child of nodes) if (child.type !== 'text') visit(walk, child, node)
    if (owns && step === 'children') walk.numberedFigures--
  }, SOURCE_ORDER, walk.declarations)
}

/** C2-A-082: an image paragraph, a math block, a code block or a quote that carries a caption. */
function isCaptionedBlock(node: Node): node is ParagraphNode | CodeBlockNode | BlockQuoteNode {
  return (node.type === 'paragraph' || node.type === 'code_block' || node.type === 'block_quote') && node.caption !== undefined
}

/** Whether the leaf `node` may hold a node that resolution reads: any leaf of a supplied tree, and the noted leaves of a parse. */
function mayResolve(walk: Walk, node: Node): boolean {
  return walk.resolvableLeaves === null || walk.extensionDepth > 0 || walk.resolvableLeaves.has(sourceNode(node))
}

/** Copy roots switch file scope. Store the surrounding visitor state with each deferred child. */
interface Visit extends Pick<Walk, 'scope' | 'rendered' | 'extensionDepth' | 'numberedFigures'> {
  node: Node
  parent: Node | null
  before: (() => void) | undefined
}

function visit(walk: Walk, node: Node, parent: Node | null, before?: () => void): void {
  if (!walk.snippets) { before?.(); return visitNode(walk, node, parent) }
  const { scope, rendered, extensionDepth, numberedFigures } = walk
  const entry = { node, parent, scope, rendered, extensionDepth, numberedFigures, before }
  if (walk.children !== undefined) {
    walk.children.push(entry)
    return
  }
  // An admitted copy can span many individually bounded inline contents. Notes start a separate walk.
  const pending = [entry]
  const children: Visit[] = []
  walk.children = children
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const origin = COPY_SCOPE.get(next.node)
    walk.scope = origin === undefined ? next.scope : scopeForCopy(walk, origin, next.scope)
    walk.rendered = next.rendered
    walk.extensionDepth = next.extensionDepth
    walk.numberedFigures = next.numberedFigures
    next.before?.()
    visitNode(walk, next.node, next.parent)
    pushReversed(pending, children)
    children.length = 0
  }
  delete walk.children
  walk.scope = scope
  walk.rendered = rendered
  walk.extensionDepth = extensionDepth
  walk.numberedFigures = numberedFigures
}

/** C2-N-092: a copied node reads definitions from the file of its snippet definition. */
function scopeForCopy(walk: Walk, origin: IncludeNode | null, current: Scope, reportDuplicates = true): Scope {
  let top = current
  while (top.outer !== null) top = top.outer
  return origin === null ? top : copyScope(walk, origin, top, reportDuplicates)
}

/** The scope of the file `include` reads, inside the scopes of the includes around it, before the walk reaches them. */
function copyScope(walk: Walk, include: IncludeNode, top: Scope, reportDuplicates = true): Scope {
  const known = walk.scopes.get(include)
  if (known !== undefined) return known
  const places = walk.includeParents ??= includeParents(walk)
  const { node, parent } = places.get(include) ?? places.get(includeOrigin(include)) ?? { node: include, parent: null }
  return fileScope(walk, node, parent === null ? top : copyScope(walk, parent, top, reportDuplicates), reportDuplicates)
}

function visitNode(walk: Walk, node: Node, parent: Node | null): void {
  if (node.type === 'snippet_definition') return visitSnippetDefinition(walk, node)
  if (node.attrs?.id !== undefined && attributesAct(node)) walk.identified.push(node)
  if (node.type === 'caption_number') { delete node.n; return }
  if (isCaptionedBlock(node)) {
    walk.parent = parent
    return visitHost(node, walk)
  }
  const step = STEPS.get(node.type)
  if (step === undefined) return visitChildren(walk, node)
  if (step.visit !== null) {
    walk.parent = parent
    step.visit(node, walk)
  }
  if (step.below === CHILDREN || (step.below === LEAF && mayResolve(walk, node))) visitChildren(walk, node)
}

/** The marks of one head row of a table without span marks, each at the column its cell starts in (C2-A-092). */
function rowMarks<F extends 'align' | 'valign'>(row: TableRowNode, field: F, covered: number[], marks: TableCellNode[F][]): void {
  let column = 0
  for (const cell of row.children) {
    column = skipCovered(covered, column)
    const mark = cell[field]
    if (mark !== undefined) marks[column] = mark
    column = coverBelow(covered, cell, column)
  }
  ageCovered(covered, column)
}

/** The marks of one head row of a parsed table with span marks, where every cell starts at its index (C2-B-174). */
function indexMarks<F extends 'align' | 'valign'>(row: TableRowNode, field: F, _covered: number[], marks: TableCellNode[F][]): void {
  row.children.forEach((cell, at) => {
    const mark = cell[field]
    if (mark !== undefined) marks[at] = mark
  })
}

/**
 * C2-B-213: the mark each column takes from the head, on one axis: that of the last head cell
 * that starts in the column and has one. A cell that spans several columns marks only the first.
 * `grid` places the cells of a supplied table with span marks; in a parsed one every cell starts at its index
 * (C2-B-174), and only a table without marks places them by their counts.
 */
export function headMarks<F extends 'align' | 'valign'>(table: TableNode, field: F, grid: MarkedTableGrid | undefined): TableCellNode[F][] {
  const marks: TableCellNode[F][] = []
  if (grid !== undefined) {
    for (const [cell, column] of grid.headCells()) if (cell[field] !== undefined) marks[column] = cell[field]
    return marks
  }
  const place = hasMark(table) ? indexMarks : rowMarks
  for (const group of table.children) {
    if (group.type !== 'table_head') continue
    const covered: number[] = []
    for (const row of group.children) if (row.type === 'table_row') place(row, field, covered, marks)
  }
  return marks
}

/**
 * C2-B-213, C2-A-089: on each axis the resolved alignment of a column is the mark of its head cell, or else what
 * `aligns` or `valigns` spelled.
 */
function alignColumns(table: TableNode, walk: Walk): void {
  const grid = walk.supplied ? MarkedTableGrid.of(table) : undefined
  if (grid !== undefined) {
    grid.deriveSpans()
    walk.resolution.tableGrids.set(table, grid)
  }
  const columns = table.columns
  if (columns.length === 0) return
  const fromHead = headMarks(table, 'align', grid)
  const verticalFromHead = headMarks(table, 'valign', grid)
  columns.forEach((column, at) => {
    const align = fromHead[at] ?? column.align
    const valign = verticalFromHead[at] ?? column.valign
    if (isCompactEmptyColumn(column) && (align !== undefined || valign !== undefined)) {
      column = { type: 'table_column' }
      columns[at] = column
    }
    if (align === undefined) delete column.resolvedAlign
    else column.resolvedAlign = align
    if (valign === undefined) delete column.resolvedValign
    else column.resolvedValign = valign
  })
}


/** Enters `node` under its key in `table`, unless an earlier definition holds the key, which is reported with `message`. */
function define<N extends FootnoteNode | LinkReferenceDefinitionNode | AbbreviationDefNode>(
  walk: Walk, table: Map<string, N>, node: N, code: DiagnosticCode, message: (node: N) => string, reportDuplicate = true,
): void {
  if (table.has(node.key)) {
    if (reportDuplicate) report(walk.resolution, node, code, message(node))
  } else table.set(node.key, node)
}

const LINK_DUPLICATE = (): string => 'Duplicate link definition (label) is ignored; the first definition for a label wins.'
const ABBREVIATION_DUPLICATE = (): string => 'Duplicate abbreviation definition (label) is ignored; the first definition for a label wins.'

/** C2-B-085: a losing footnote definition takes its content with it, which the message counts past the first line. */
function footnoteDuplicate(facts: ParseFacts | null): (node: FootnoteNode) => string {
  return (node) => {
    void facts
    return `Duplicate footnote definition [^${node.key}] is ignored; the first definition for a label wins.`
  }
}

/** C2-B-085: the first definition of a key wins, and each later one is reported. */
function collectDefinitions(document: DocumentNode, walk: Walk, facts: ParseFacts | null): void {
  const abbreviations = walk.scope.abbreviations
  const definitions = walk.resolution.definitions
  document.children.forEach((child) => {
    if (child.type === 'link_reference_definition') define(walk, definitions, child, 'duplicate-link-reference-definition', LINK_DUPLICATE)
    else if (child.type === 'footnote') define(walk, walk.footnotes, child, 'duplicate-footnote-definition', footnoteDuplicate(facts))
    else if (child.type === 'abbreviation_def') {
      define(walk, abbreviations, child, 'duplicate-abbreviation-definition', ABBREVIATION_DUPLICATE)
    }
  })
}

/** C2-I-084: the stored key read as inline content of its own, then its plain text, folded and in NFC. Empty matches nothing. */
export function referenceHeadingKey(key: string): string {
  return foldLabel(plainText(inlineContent(key))).normalize('NFC')
}

/** The heading `key` names; a document without headings reads no key text. */
function headingFor(headings: Map<string, HeadingNode>, key: string): HeadingNode | undefined {
  return headings.size === 0 ? undefined : headings.get(referenceHeadingKey(key))
}

/**
 * carve#7116, carve#7174: resolves `document` with `keep-case` ids, giving each heading of `published` its published id
 * as authored id where the source written with the ids applied so far, in walk order, would not generate it.
 */
export function resolvePublishedIds(document: DocumentNode, published: ReadonlyMap<HeadingNode, string>): void {
  PUBLISHED_IDS.set(document, published)
  try {
    resolve(document, 'keep-case', null)
  } finally {
    PUBLISHED_IDS.delete(document)
  }
}

function rememberNoteView(node: FootnoteNode | InlineFootnoteNode, walk: Walk): void {
  if (walk.extensionDepth === 0) return
  const { extensionDepth, rendered } = walk
  walk.noteViews ??= new Map()
  walk.noteViews.set(node, { extensionDepth, rendered })
}

function visitNoteBodies(walk: Walk, top: Scope): void {
  const { resolution } = walk
  // C2-H-025: the content of the notes follows the document body, in the order of the footnote numbers.
  for (let at = 0; at < resolution.notes.length; at++) {
    const note = resolution.notes[at]!
    const body = note.definition ?? note.inline
    if (body === null) continue
    walk.noteOwner = note.number
    const view = walk.noteViews?.get(body)
    walk.extensionDepth = view?.extensionDepth ?? 0
    walk.rendered = view?.rendered ?? false
    walk.scope = walk.scopes.get(body) ?? top
    for (const child of body.children) visit(walk, child, body)
  }
  walk.noteOwner = 0
  walk.extensionDepth = 0
  walk.rendered = false
}

/**
 * Resolves `document` in place. `facts` is what the parse knows of a tree it built from source;
 * without it a heading matches by its plain text alone (C2-I-084), and every node is walked.
 * `symbols` is the table of a render, which the key of a caption sequence reads (C2-B-208).
 */
export function resolve(
  document: DocumentNode, mode: IdMode, facts: ParseFacts | null, symbols: Readonly<Record<string, string>> = {},
  renderers: Renderers = {}, admitted: Admitted = ALL_ADMITTED,
): Resolution {
  if (mode !== 'parse') RESOLVED_HEADING_IDS.set(document, mode)
  const walk = newWalk(document, facts, symbols, renderers, admitted)
  const resolution = walk.resolution
  const top = walk.scope
  isolateFallbacks(document)
  collectDefinitions(document, walk, facts)
  // C2-N-090: a later snippet definition of a name stays, renders nothing and reports at its `$` and name.
  if (walk.snippets) snippetRegistry(document, (node) => {
    const entry: Diagnostic = { code: 'duplicate-snippet', severity: 'warning', channel: 'parse',
      message: `Duplicate snippet "$${node.name}": the first definition of the name wins. Rename or remove this one.` }
    const start = node.pos?.startOffset
    if (start !== undefined) entry.range = { startOffset: start + 1, endOffset: start + 2 + node.name.length }
    addFinding(resolution.findings, node, entry)
  })
  visit(walk, document, null)
  visitNoteBodies(walk, top)
  visitUnwritten(walk, document.children, top)
  const targets = findTargets(walk, mode, headingFor)
  const taken = reserveIds(walk)
  for (const id of walk.unwrittenIds) taken.add(id)
  generateIds(walk, mode, taken, PUBLISHED_IDS.get(document))
  generateLabelIds(walk, taken)
  generateNoteIds(walk, taken)
  setDestinations(walk, targets)
  if (document.extensions !== undefined && walk.references.length) detachFallbacks(walk, targets, referenceHeadingKey)
  resolveXrefs(walk)
  // C2-N-006: a tree in which expansion ran keeps it among its stages.
  document.stages = document.stages?.[0] === 'includeExpansion'
    ? ['includeExpansion', 'referenceResolution', 'tableAlignment'] : ['referenceResolution', 'tableAlignment']
  return resolution
}

/**
 * C2-A-109: a reference in a footnote definition that no reference uses, or that a duplicate lost to (C2-B-085), still
 * resolves, although the note is not written. Only its references and authored ids are read: it takes no number and no id.
 */
function resolveUnwrittenFootnote(walk: Walk, footnote: FootnoteNode, scope: Scope): void {
  walk.scope = walk.scopes.get(footnote) ?? scope
  const pending: Node[] = [...footnote.children]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'link' || node.type === 'image') visitReference(node, walk)
    if (node.type === 'xref') walk.xrefs.push(node)
    if (node.type === 'table') alignColumns(node, walk)
    if (node.attrs?.id !== undefined && attributesAct(node)) walk.unwrittenIds.push(node.attrs.id)
    forEachSlot(node, (nodes) => { for (const below of nodes) pending.push(below) })
  }
}

/** C2-N-090: a snippet definition renders nothing; its references resolve, and its notes take no number. */
function visitSnippetDefinition(walk: Walk, definition: Node): void {
  const pending: Node[] = [...childNodes(definition)]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'link' || node.type === 'image') visitReference(node, walk)
    forEachSlot(node, (nodes) => { for (const below of nodes) pending.push(below) })
  }
}

function visitUnwritten(walk: Walk, children: readonly Node[], scope: Scope): void {
  children.forEach((child) => {
    if (child.type === 'include') visitUnwritten(walk, child.children ?? [], walk.scopes.get(child) ?? scope)
    if (child.type === 'footnote' && !walk.resolution.noteOf.has(child)) resolveUnwrittenFootnote(walk, child, scope)
  })
}

function newWalk(
  document: DocumentNode, facts: ParseFacts | null, symbols: Readonly<Record<string, string>>, renderers: Renderers = {},
  admitted: Admitted = ALL_ADMITTED,
): Walk {
  const findings: Findings = { entries: [], nodes: [] }
  const resolution: Resolution = {
    definitions: new Map(), expansionOf: new Map(), definitionOf: new Map(), notes: [], noteOf: new Map(),
    refIds: new Map(), xrefText: new Map(), xrefForms: new Map(), xrefIds: new Set(),
    labelIds: new Map(), findings, diagnostics: findings.entries, markupLines: new Map(), tableGrids: new Map(),
  }
  const footnotes = new Map<string, FootnoteNode>()
  return {
    declarations: document.extensions ?? [], resolution, footnotes, supplied: facts === null,
    scope: { outer: null, definitions: resolution.definitions, footnotes, abbreviations: new Map() }, scopes: new Map(),
    document, includeParents: null,
    headings: [], references: [], xrefs: [], captions: [], identified: [], unwrittenIds: [], noteRefs: [], titled: [],
    notesDirective: null, numberedFigures: 0, symbols, resolvableLeaves: facts?.resolvableLeaves ?? null, parent: null,
    markupLine: facts?.markupLine ?? null, renderers, admitted, rendered: false, extensionDepth: 0, snippets: facts?.snippets ?? true,
  }
}

/** C2-N-027: the id of each heading of a file as its own parse gives it, before it meets the ids of another file. */
export function headingIdsAlone(document: DocumentNode, mode: HeadingIds): Map<Node, string> {
  const walk = newWalk(document, null, {})
  visit(walk, document, null)
  // No note is resolved here, so every footnote definition is read as unwritten and its ids are reserved (C2-H-024).
  visitUnwritten(walk, document.children, walk.scope)
  const taken = reserveIds(walk)
  for (const id of walk.unwrittenIds) taken.add(id)
  generateIds(walk, mode, taken)
  const ids = new Map<Node, string>()
  for (const heading of walk.headings) {
    const id = headingId(heading)
    if (id !== undefined) ids.set(heading, id)
  }
  return ids
}
