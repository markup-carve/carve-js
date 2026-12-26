// C2-W-117: `text` and `non_breaking_space` host no attribute block (C2-I-036), so their `attrs`, `lang` and `dir`
// are left out before the writer runs and each one is reported at its own path, as are `data` and `metadata`.
// Adjacent texts read back as one node, so the comparison would name the paragraph (carve#8565).
import {
  captionedFence, type DocumentNode, type ExtensionDeclaration, forEachSlot, isQualifiedExtension, type Node, type NonBreakingSpaceNode,
  SPEC_ORDER, type TextNode,
} from './ast.ts'
import { pushAll } from './arrays.ts'
import { type Diagnostic, type Frame, inDocumentOrder, type Place, placeAt, placeOf, walkPlaces } from './diagnostics.ts'
import { isLineComment } from './write-authored-content.ts'
import { blankLeads, isEmptyBody, isEmptyNote } from './write-blank-content.ts'
import { copySlotTree } from './write-slot-copy.ts'
import { givesWay, hasInlineSource } from './write-source-places.ts'
import { ownData } from './write-compare-values.ts'
import { holdsFallback } from './write-state.ts'

const FIELDS = ['attrs', 'lang', 'dir', 'data', 'metadata'] as const

type Unhosted = TextNode | NonBreakingSpaceNode

/** What of a supplied tree has no place in source and is taken out of the tree the writer sees. */
export interface Unwritten {
  /** C2-A-224: a node carries a host id. */
  ids: boolean
  /** A node without an attribute block carries a field that only such a block spells. */
  fields: boolean
  /** A node holds an inline source, whose form depends on what stands before it, or gives its place to its content. */
  places: boolean
  /** The tree holds a line block and a line comment, which has no spelling in that block. */
  lineBlockComments: boolean
  /** An item, a description or a term holds or starts with nothing that is written, or may once a source gives way. */
  blankBodies: boolean
}

function isUnhosted(node: Node): node is Unhosted {
  return node.type === 'text' || node.type === 'non_breaking_space'
}

function holdsUnhostedField(node: Node): boolean {
  return isUnhosted(node) && (node.attrs !== undefined || node.lang !== undefined || node.dir !== undefined ||
    node.data !== undefined || node.metadata !== undefined)
}

/** C2-A-193: `data` with standard namespaces alone is no loss. */
function isLoss(node: Unhosted, field: typeof FIELDS[number]): boolean {
  return field === 'data' ? ownData(node).length > 0 : node[field] !== undefined
}

/** Reads the tree once for both kinds of fields. */
export function unwrittenFields(root: Node, declarations: readonly ExtensionDeclaration[] = []): Unwritten {
  const found: Unwritten = { ids: false, fields: false, places: false, lineBlockComments: false, blankBodies: false }
  let lineBlock = false
  let lineComment = false
  const visit = (node: Node): void => {
    if (node.id !== undefined) found.ids = true
    if (holdsUnhostedField(node)) found.fields = true
    // The only slots of a text are those of its metadata.
    if (isUnhosted(node) && node.metadata === undefined) return
    if (hasInlineSource(node) || givesWay(node)) found.places = true
    lineBlock ||= node.type === 'line_block'
    lineComment ||= isLineComment(node)
    found.blankBodies ||= isEmptyBody(node) || isEmptyNote(node) || blankLeads(node).length > 0 ||
      (isQualifiedExtension(node) && node.source !== undefined)
    forEachSlot(node, (children) => { for (const child of children) visit(child) }, SPEC_ORDER, declarations)
  }
  visit(root)
  found.lineBlockComments = lineBlock && lineComment
  return found
}

/** A tree without what source cannot spell, and the paths of the extensions that still hold such a field. */
export interface Spellable {
  document: DocumentNode
  kept: readonly string[]
}

/**
 * A copy of `document` without the fields of `unwritten`. A `registered` extension with a source record keeps them, as its
 * transform may produce them (C2-X-049), unless the writer already wrote its fallback: `failed` holds the paths of those.
 * An inline source stays, as `PlacedFallbacks` replaces its node.
 */
export function withoutUnwritten(document: DocumentNode, unwritten: Unwritten, registered: ReadonlySet<string>,
  failed: ReadonlySet<string>): Spellable {
  const copy = copySlotTree(document)
  const kept = new Set<string>()
  walkPlaces(copy, (frame) => {
    const { node, above } = frame
    if (unwritten.ids) delete node.id
    // The mark is set where the fields go.
    frame.mark = above === null || above.mark || isClaimedCaption(frame)
    if (holdsUnhostedField(node)) {
      if (frame.mark) for (const field of FIELDS) delete node[field]
      else kept.add(keptBy(frame))
    }
    if (!frame.mark || !isQualifiedExtension(node) || node.source === undefined || !registered.has(node.name)) return
    if (failed.has(placeOf(frame, 0).pointer)) {
      if (!hasInlineSource(node)) delete node.source
    }
    else frame.mark = false
  })
  return { document: copy, kept: [...kept] }
}

/** C2-X-082: whether `frame` holds the caption of a claimed code block, which the host writes beside the source of its claim. */
function isClaimedCaption({ step, above }: Frame): boolean {
  const claim = above?.above?.node
  return step === 'caption' && claim !== undefined && captionedFence(claim) === above?.node
}

/** The path of the outermost extension above `frame` that keeps its fields. */
function keptBy(frame: Frame): string {
  let at = frame
  while (at.above !== null && !at.above.mark) at = at.above
  return placeOf(at, 0).pointer
}

/** Whether the source spells what stands below `parent` through `step`. `fallbacks` and `fields` are paths of losses. */
function writesSlot(parent: Frame, step: string, fallbacks: ReadonlySet<string>,
  fields: ReadonlySet<string>): boolean {
  const slot = step.replace(/\/\d+$/u, '')
  if (slot.startsWith('metadata')) return false
  if (parent.node.type === 'include') return slot !== 'children'
  const path = placeOf(parent, 0).pointer
  if (isQualifiedExtension(parent.node)) return fallbacks.has(path) && slot === 'fallback'
  return !fields.has(`${path}/${slot}`)
}

function fieldLoss(node: Unhosted, field: string, place: Place): Diagnostic {
  const entry: Diagnostic = { code: 'field-unspellable', severity: 'warning', channel: 'render-loss',
    message: `Carve source cannot spell the field ${field} of a ${node.type} node here` }
  placeAt(entry, node, place, `/${field}`)
  return entry
}

/** The losses of the fields of `node`, which stands at `place`. */
export function unhostedLosses(node: Node, place: Place): Diagnostic[] {
  return isUnhosted(node) ? FIELDS.filter((field) => isLoss(node, field)).map((field) => fieldLoss(node, field, place)) : []
}

/** The losses of the writer on the stripped tree together with one per field that was taken out of `document`. */
export function withUnhostedLosses(document: DocumentNode, diagnostics: readonly Diagnostic[]): Diagnostic[] {
  const pathsOf = (matches: (entry: Diagnostic) => boolean): Set<string> =>
    new Set(diagnostics.flatMap((entry) => matches(entry) && entry.path !== undefined ? [entry.path] : []))
  const fallbacks = pathsOf(holdsFallback)
  const fields = pathsOf(({ code }) => code === 'field-unspellable')
  const losses: Diagnostic[] = []
  walkPlaces(document, (frame, ordinal) => {
    const { node, above, step } = frame
    frame.mark = above === null || (above.mark && writesSlot(above, step, fallbacks, fields)) ||
      (above.above?.mark === true && isClaimedCaption(frame))
    if (!frame.mark || !isUnhosted(node) || !holdsUnhostedField(node)) return
    pushAll(losses, unhostedLosses(node, placeOf(frame, ordinal)))
  })
  return inDocumentOrder(document, [...losses, ...diagnostics])
}
