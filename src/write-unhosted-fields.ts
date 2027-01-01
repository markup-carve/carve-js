// C2-W-117: `text`, `non_breaking_space` and the breaks host no attribute block (C2-I-036), so their `attrs`, `lang` and `dir`
// are left out before the writer runs and each one is reported at its own path, as are `data` and `metadata`.
// So are those of an extension with a source that no attribute block holds: a loss beside a node would keep the text
// behind it from its escapes.
// Adjacent texts read back as one node, so the comparison would name the paragraph (carve#8565).
import {
  type BlockExtensionNode, captionedFence, type DocumentNode, type ExtensionDeclaration, forEachSlot, type InlineExtensionNode,
  isQualifiedExtension, type Node, type NonBreakingSpaceNode, type HardBreakNode, isBreak, type SoftBreakNode, SPEC_ORDER, type TextNode,
} from './ast.ts'
import { pushAll } from './arrays.ts'
import { type Diagnostic, type Frame, inDocumentOrder, type Place, placeAt, placeOf, walkPlaces } from './diagnostics.ts'
import { LANGUAGE } from './write-attributes.ts'
import { isLineComment } from './write-authored-content.ts'
import { blankLeads, isEmptyBody, isEmptyNote } from './write-blank-content.ts'
import { copySlotTree } from './write-slot-copy.ts'
import { givesWay, hasInlineSource } from './write-source-places.ts'
import { ownData } from './write-compare-values.ts'
import { commentsInFront, holdsFallback, lossOf } from './write-state.ts'

const FIELDS = ['attrs', 'lang', 'dir', 'data', 'metadata'] as const

type Unhosted = TextNode | NonBreakingSpaceNode | SoftBreakNode | HardBreakNode

/** The nodes that `isEmptyBody`, `isEmptyNote` and `blankLeads` look at. */
const BODIES: ReadonlySet<Node['type']> = new Set(['list_item', 'definition_description', 'definition_term', 'footnote', 'heading'])

function isBlankBody(node: Node, crs: boolean): boolean {
  return isEmptyBody(node, crs) || isEmptyNote(node, crs) || blankLeads(node, crs).length > 0
}

type Claimed = BlockExtensionNode | InlineExtensionNode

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
  /** An item, a description, a term or a heading holds or starts with nothing that is written, or may once a source gives way. */
  blankBodies: boolean
}

export function isUnhosted(node: Node): node is Unhosted {
  return node.type === 'text' || node.type === 'non_breaking_space' || isBreak(node)
}

function isClaimed(node: Node): node is Claimed {
  return isQualifiedExtension(node) && node.source !== undefined
}

/** C2-X-023: whether a field of `node` has no spelling beside its source. Its other fields are in the attribute block. */
function losesClaimedField(node: Claimed): boolean {
  return node.dir !== undefined || node.metadata !== undefined || (node.lang !== undefined && !LANGUAGE.test(node.lang)) ||
    (node.data !== undefined && ownData(node).length > 0)
}

function holdsUnhostedField(node: Node): boolean {
  if (isClaimed(node)) return losesClaimedField(node)
  return isUnhosted(node) && (node.attrs !== undefined || node.lang !== undefined || node.dir !== undefined ||
    node.data !== undefined || node.metadata !== undefined)
}

/** C2-A-193: `data` with standard namespaces alone is no loss. */
function isLoss(node: Unhosted | Claimed, field: typeof FIELDS[number]): boolean {
  if (isClaimed(node) && (field === 'attrs' || (field === 'lang' && LANGUAGE.test(node.lang ?? '')))) return false
  return field === 'data' ? ownData(node).length > 0 : node[field] !== undefined
}

/** Reads the tree once for both kinds of fields. `crs`: whether a line of one CR is blank. */
export function unwrittenFields(root: Node, declarations: readonly ExtensionDeclaration[] = [], crs = false): Unwritten {
  const found: Unwritten = { ids: false, fields: false, places: false, lineBlockComments: false, blankBodies: false }
  let lineBlock = false
  let lineComment = false
  const visit = (node: Node): void => {
    if (node.id !== undefined) found.ids = true
    if (isUnhosted(node)) {
      if (holdsUnhostedField(node)) found.fields = true
      // The only slots of a text are those of its metadata.
      if (node.metadata === undefined) return
    } else if (isQualifiedExtension(node)) {
      if (holdsUnhostedField(node)) found.fields = true
      if (hasInlineSource(node)) found.places = true
      if (node.source !== undefined) found.blankBodies = true
    } else if (BODIES.has(node.type)) found.blankBodies ||= isBlankBody(node, crs)
    if (givesWay(node)) found.places = true
    lineBlock ||= node.type === 'line_block'
    lineComment ||= isLineComment(node)
    forEachSlot(node, visitAll, SPEC_ORDER, declarations)
  }
  const visitAll = (children: readonly Node[]): void => { for (const child of children) visit(child) }
  visit(root)
  found.lineBlockComments = lineBlock && lineComment
  return found
}

/** A tree without what source cannot spell, and the paths of the extensions that still hold such a field. */
export interface Spellable {
  document: DocumentNode
  kept: readonly string[]
}

function stripFields(node: Node): void {
  for (const field of FIELDS) if (!isClaimed(node) || isLoss(node, field)) delete node[field]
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
    const isRegistered = isClaimed(node) && registered.has(node.name)
    const hasFailed = isRegistered && failed.has(placeOf(frame, 0).pointer)
    if (holdsUnhostedField(node)) {
      if (frame.mark && (!isRegistered || hasFailed)) stripFields(node)
      else kept.add(keptBy(frame))
    }
    if (!frame.mark || !isRegistered) return
    if (!hasFailed) frame.mark = false
    else if (!hasInlineSource(node)) delete node.source
  })
  return { document: copy, kept: [...kept] }
}

/** C2-X-082: whether `frame` holds the caption of a claimed code block, which the host writes beside the source of its claim. */
function isClaimedCaption({ step, above }: Frame): boolean {
  const claim = above?.above?.node
  return step === 'caption' && claim !== undefined && captionedFence(claim) === above?.node
}

/** The path of the outermost extension at or above `frame` that keeps its fields. */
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

function fieldLoss(node: Unhosted | Claimed, field: string, place: Place): Diagnostic {
  const entry: Diagnostic = { code: 'field-unspellable', severity: 'warning', channel: 'render-loss',
    message: `Carve source cannot spell the field ${field} of a ${node.type} node here` }
  placeAt(entry, node, place, `/${field}`)
  return entry
}

/** The losses of the fields of `node`, which stands at `place`. */
export function unhostedLosses(node: Node, place: Place): Diagnostic[] {
  if (!isUnhosted(node) && !isClaimed(node)) return []
  return FIELDS.filter((field) => isLoss(node, field)).map((field) => fieldLoss(node, field, place))
}

/**
 * The losses of the writer on the stripped tree together with one per field that was taken out of `document`. The extensions
 * at the paths `kept` read back with their own fields.
 */
export function withUnhostedLosses(document: DocumentNode, diagnostics: readonly Diagnostic[],
  kept: readonly string[]): Diagnostic[] {
  const pathsOf = (matches: (entry: Diagnostic) => boolean): Set<string> =>
    new Set(diagnostics.flatMap((entry) => matches(entry) && entry.path !== undefined ? [entry.path] : []))
  const fallbacks = pathsOf(holdsFallback)
  const fields = pathsOf(({ code }) => code === 'field-unspellable')
  const covered = pathsOf(({ code }) => code === 'structure-unspellable')
  for (const path of kept) covered.add(path)
  const losses: Diagnostic[] = []
  walkPlaces(document, (frame, ordinal) => {
    const { node, above, step } = frame
    frame.mark = above === null || (above.mark && writesSlot(above, step, fallbacks, fields)) ||
      (above.above?.mark === true && isClaimedCaption(frame))
    if (!frame.mark || !holdsUnhostedField(node)) return
    const place = placeOf(frame, ordinal)
    // The loss of an extension covers its fields.
    if (!covered.has(place.pointer) || isUnhosted(node)) pushAll(losses, unhostedLosses(node, place))
  })
  return inDocumentOrder(document, [...losses, ...withCommentsInFront(diagnostics, losses)])
}

/** `diagnostics` with the comments in front of a table in place of its report, where one of `added` names a loss in it. */
function withCommentsInFront(diagnostics: readonly Diagnostic[], added: readonly Diagnostic[]): Diagnostic[] {
  return diagnostics.flatMap((entry) => {
    const comments = commentsInFront(entry)
    const { path } = entry
    if (comments === undefined || path === undefined || !added.some((loss) => loss.path?.startsWith(`${path}/`))) return [entry]
    return comments.map((node, at) => {
      const loss = lossOf(node, null)
      placeAt(loss, node, { pointer: `${path}/children/${at}`, ordinal: 0, file: undefined, includedBy: [] }, '')
      return loss
    })
  })
}
