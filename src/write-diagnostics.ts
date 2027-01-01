// Attribute source losses to the written tree.
import { CODE_MARK, OPEN_BRACE } from './write-tables.ts'
import {
  nodeAt, writeProbe, type WriterStats, type LossBudget,
} from './write.ts'
import { copyOccurrences } from './write-writable.ts'
import {
  childNodes, type DocumentNode, type ExtensionDeclaration, forEachSlot, isQualifiedExtension, type Node, type ParagraphNode,
  SPEC_ORDER, type TextNode,
} from './ast.ts'
import { crossesLineBoundary, shortenProbeText, standsInLine, survivingLines } from './write-stanza-loss.ts'
import { treesEqual } from './ast-json.ts'
import {
  addFinding, byPlaces, type Diagnostic, type FindingOrder, type FindingPlace, type Frame, inDocumentOrder,
  inPlacedOrder, locateFindings, type Place, placeAt, placeFindings, placeOf, walkPlaces,
} from './diagnostics.ts'
import { holdsLineFeed, isKey } from './write-attributes.ts'
import { codeAttrsEqual, matchingCodeIndex, splitCodeSegments } from './write-code-match.ts'
import { parseWritten } from './write-check.ts'
import { holdsLostBlocks, writesNoAttrs } from './write-flatten.ts'
import { replaceSpans, withIndependentLosses } from './write-independent-losses.ts'
import { isInlineNode } from './write-inline.ts'
import { isUnmarked } from './write-split-lines.ts'
import { lose, type ReadbackWriter, type RepairWriter, type Writer } from './write-state.ts'
import { onlyLineFeedLeaf, rootMetadataLosses } from './write-text-losses.ts'

type DiagnosticWriter = RepairWriter & ReadbackWriter & Pick<Writer, 'alignTables' | 'captionParts' | 'lineFeedValues'>

type LossFrame = { node: Node; path: string; parent: LossFrame | null; inLineBlock: boolean }
type LineFeedCandidate = { path: string; node: TextNode }

function hasLostWrapper(frame: LossFrame, lossNodes: ReadonlySet<Node | null>): boolean {
  for (let ancestor = frame.parent; ancestor !== null; ancestor = ancestor.parent) {
    if (lossNodes.has(ancestor.node) && ['paragraph', 'line', 'line_block'].includes(ancestor.node.type)) return true
  }
  return false
}

/** Inspect written node slots; expanded includes and metadata text are not written here. */
function lineFeedCandidates(document: DocumentNode, w: DiagnosticWriter):
  { text: LineFeedCandidate[]; comments: string[] } {
  const text: LineFeedCandidate[] = []
  const comments: string[] = []
  const lossNodes = new Set(w.losses.nodes)
  const pending: LossFrame[] = [{ node: document, path: '', parent: null, inLineBlock: false }]
  while (pending.length > 0) {
    const frame = pending.pop()!
    const { node, path, inLineBlock } = frame
    if (node.type === 'text' && node.value.includes('\n') && hasLostWrapper(frame, lossNodes)) {
      text.push({ path, node })
      if (!w.lost.has(node)) lose(w, node, 'value')
    }
    if (inLineBlock && node.type === 'comment' && node.form === 'braced' && node.value.includes('\n')) {
      comments.push(path)
    }
    if (node.type === 'include') continue
    forEachSlot(node, (children, step, single) => {
      if (step.startsWith('metadata/')) return
      for (let at = children.length - 1; at >= 0; at--) {
        pending.push({ node: children[at]!, path: `${path}/${step}${single ? '' : `/${at}`}`,
          parent: frame, inLineBlock: inLineBlock || node.type === 'line_block' })
      }
    }, undefined, document.extensions ?? [])
  }
  return { text, comments }
}

function suppressLineFeedWrappers(document: DocumentNode, diagnostics: Diagnostic[], text: LineFeedCandidate[]): void {
  if (text.length === 0) return
  const leaves = new Set(text.map(entry => entry.node))
  const ancestors = new Set<string>()
  for (const { path } of text) {
    for (let end = path.lastIndexOf('/'); end > 0; end = path.lastIndexOf('/', end - 1)) {
      ancestors.add(path.slice(0, end))
    }
    ancestors.add('')
  }
  for (let at = diagnostics.length - 1; at >= 0; at--) {
    const entry = diagnostics[at]!
    if (entry.code !== 'structure-unspellable' || !ancestors.has(entry.path ?? '')) continue
    const wrapper = nodeAt(document, entry.path ?? '')
    if (wrapper === null) continue
    const leaf = onlyLineFeedLeaf(wrapper)
    if (leaf !== null && leaves.has(leaf)) diagnostics.splice(at, 1)
  }
}

/** Whether the writer emits a node at this place, including only a lost extension's fallback. */
function writtenAt(w: DiagnosticWriter, frame: Frame): boolean {
  for (let at = frame; at.above !== null; at = at.above) {
    if (!keepsLineFeedLosses(w, at.above.node, at.step)) return false
  }
  return true
}

interface InterruptedLeaves {
  leaves: Diagnostic[]
  /** The marks, links and notes around them, whose two ends stand in different blocks or lines. */
  marks: Map<string, Diagnostic>
}

function structureLoss(frame: Frame, ordinal: number, order: FindingOrder): Diagnostic {
  const entry: Diagnostic = { code: 'structure-unspellable', severity: 'warning', channel: 'render-loss',
    message: `Carve source cannot spell a ${frame.node.type} node here` }
  order.set(entry, placeAt(entry, frame.node, placeOf(frame, ordinal), ''))
  return entry
}

/** The inline nodes around `leaf`, which a line end of its line block splits, that write marks of their own. */
function marksAround(leaf: Frame): Frame[] {
  const marks: Frame[] = []
  for (let at = leaf.above; at !== null && (isInlineNode(at.node) || at.node.type === 'ruby_pair'); at = at.above) {
    if (at.node.type !== 'ruby_pair' && !isUnmarked(at.node) && !isQualifiedExtension(at.node)) marks.push(at)
  }
  return marks
}

function interruptedVerbatimLeaves(document: DocumentNode, w: DiagnosticWriter, order: FindingOrder): InterruptedLeaves {
  const leaves: Diagnostic[] = []
  const marks = new Map<string, Diagnostic>()
  const ordinals = new Map<Frame, number>()
  walkPlaces(document, (frame, ordinal) => {
    const node = frame.node
    if (childNodes(node).length > 0 && isInlineNode(node)) ordinals.set(frame, ordinal)
    // A blank line in a code span is written as spaces.
    const splits = (node.type === 'literal_inline' || node.type === 'math') && /\r?\n[ \t]*\r?\n/u.test(node.value)
    const crosses = crossesLineBoundary(frame)
    if ((!splits && !crosses) || !writtenAt(w, frame)) return
    leaves.push(structureLoss(frame, ordinal, order))
    if (!crosses && !standsInLine(frame)) return
    for (const mark of marksAround(frame)) {
      const { pointer } = placeOf(mark, ordinal)
      if (!marks.has(pointer)) marks.set(pointer, structureLoss(mark, ordinals.get(mark) ?? ordinal, order))
    }
  })
  return { leaves, marks }
}

function ancestorPaths(entries: readonly Diagnostic[]): Set<string> {
  const ancestors = new Set<string>()
  for (const entry of entries) {
    let path = entry.path ?? ''
    while (path !== '') {
      path = path.slice(0, path.lastIndexOf('/'))
      ancestors.add(path)
    }
  }
  return ancestors
}

/** C2-W-124: a wrapper's mismatch is due to the unspellable leaf if it vanishes when that leaf reads back. */
function reattributeInterruptedLeaves(document: DocumentNode, w: DiagnosticWriter, diagnostics: Diagnostic[],
  order: FindingOrder, source: string): Diagnostic[] {
  if (diagnostics.length === 0) return diagnostics
  const { leaves: located, marks } = interruptedVerbatimLeaves(document, w, order)
  if (located.length === 0) return diagnostics
  const control = copyOccurrences(document, true)
  const spans = replaceSpans(control, located)
  shortenProbeText(control)
  const { source: controlSource, diagnostics: controlLosses } = writeProbe(control,
    { extensions: w.extensions, alignTables: w.alignTables })
  const leafPaths = new Set(located.map(entry => entry.path ?? ''))
  const ancestors = ancestorPaths(located)
  const controlStructural = new Set(controlLosses.filter(entry => entry.code === 'structure-unspellable')
    .map(entry => entry.path ?? ''))
  const independent = new Set(controlLosses.map(entry => entry.path))
  const survived = survivingLines(document, w, source, ancestors)
  const kept = diagnostics.filter(entry => {
    if ((entry.code === 'field-unspellable' || entry.code === 'structure-unspellable') &&
      !independent.has(entry.path) && survived(entry.path)) return false
    if (entry.code === 'field-unspellable' && entry.path?.endsWith('/value') === true &&
      leafPaths.has(entry.path.slice(0, -6))) return false
    return entry.code !== 'structure-unspellable' || controlStructural.has(entry.path ?? '') ||
      !ancestors.has(entry.path ?? '')
  })
  const keptStructural = new Set(kept.filter(entry => entry.code === 'structure-unspellable').map(entry => entry.path ?? ''))
  for (const entry of [...marks.values(), ...located]) if (!keptStructural.has(entry.path ?? '')) {
    kept.push(entry)
    keptStructural.add(entry.path ?? '')
  }
  return withIndependentLosses(document, w, source, kept, { source: controlSource, losses: controlLosses, spans },
    new Set(diagnostics.map(({ path }) => path)))
}

function relocateCommentLosses(diagnostics: Diagnostic[], comments: string[]): void {
  for (const path of comments) {
    const entry = diagnostics.find(row => row.path === `${path}/value` && row.code === 'field-unspellable')
    if (entry === undefined) continue
    entry.code = 'structure-unspellable'
    entry.path = path
    entry.message = 'Carve source cannot spell a comment node here'
  }
}

/** C2-W-050, C2-W-117: each key value that holds a line feed is written with spaces and reported at its path. */
function attributeValueLosses(document: DocumentNode, w: DiagnosticWriter): void {
  const pending: Node[] = [document]
  const flattened = new Set<Node>() // Below a flattened slot, of which the source holds the inline content alone.
  while (pending.length > 0) {
    const node = pending.pop()!
    // An extension written as its fallback writes none of its other slots.
    const fallbackOnly = w.lost.has(node) && (node.type === 'block_extension' || node.type === 'inline_extension')
    const keyValues = writesNoAttrs(w, node, flattened) ? undefined : node.attrs?.keyValues
    if (keyValues !== undefined) {
      const lostKeys = w.lostKeys.get(node)
      for (let index = 0; index < keyValues.length; index++) {
        const [key, value] = keyValues[index]!
        if (!value.includes('\n') || !isKey(key) || lostKeys?.includes(key) === true) continue
        const entry = lineFeedLoss(key, node)
        addFinding(w.losses, node, entry)
        w.losses.steps ??= new Map()
        w.losses.steps.set(entry, keyValueStep(index))
      }
    }
    if (node.type === 'include') continue
    forEachSlot(node, (children, step) => {
      if (step.startsWith('metadata/') || (fallbackOnly && step !== 'fallback')) return
      if (flattened.has(node) || holdsLostBlocks(w, node)) for (const child of children) flattened.add(child)
      for (let at = children.length - 1; at >= 0; at--) pending.push(children[at]!)
    }, undefined, document.extensions ?? [])
  }
}

function lineFeedLoss(key: string, node: Node): Diagnostic {
  return { code: 'field-unspellable', severity: 'warning', channel: 'render-loss',
    message: `Carve source cannot spell the line feed in the value of the key ${key} of a ${node.type} node` }
}

const KEY_VALUE_STEPS: string[] = []

function keyValueStep(index: number): string {
  return KEY_VALUE_STEPS[index] ??= `/attrs/keyValues/${index}/1`
}

/** Whether a loss from a descendant written through `step` belongs in the writer result. */
function keepsLineFeedLosses(w: DiagnosticWriter, parent: Node, step: string): boolean {
  if (parent.type === 'include' || step.startsWith('metadata/')) return false
  if (parent.type !== 'block_extension' && parent.type !== 'inline_extension') return true
  const fallback = step === 'fallback' || step.startsWith('fallback/')
  return fallback === w.lost.has(parent)
}

/** Whether the losses ask `locatedLosses` for the line-feed candidates of the tree. */
function asksCandidates(w: DiagnosticWriter): boolean {
  return w.losses.entries.some((entry, at) => entry.code === 'structure-unspellable' ||
    (entry.code === 'field-unspellable' && w.losses.nodes[at]?.type === 'comment'))
}

/**
 * `attributeValueLosses`, then `locatedLosses` and `inDocumentOrder`, in one walk of the tree that places each line-feed
 * loss where it meets its node, so no loss is looked up by its node or entry. Null where the walk could place an entry
 * elsewhere: the losses ask for the line-feed candidates, a line-feed loss is about a comment, or a node with a loss or
 * a line feed in a value stands in the tree twice, or not at all, as a text that the writer joined.
 *
 * With `budget`, the line-feed losses come in document order, so those behind the first `keep` are only counted in
 * `stats`, and none is spelled when the import leaves their code out.
 */
function placedLineFeedLosses(document: DocumentNode, w: DiagnosticWriter, stats: WriterStats, budget?: LossBudget):
  Diagnostic[] | null {
  if (asksCandidates(w)) return null
  const walk: LineFeedWalk = { w, budget, dropsAll: budget?.allowed.has('field-unspellable') === true, dropped: 0,
    wanted: new Set(), found: new Map(), added: [], places: [], met: new Set(), refused: false }
  for (const node of w.losses.nodes) if (node !== null) walk.wanted.add(node)
  walkPlaces(document, (frame, ordinal) => {
    if (walk.refused) return
    if (walk.wanted.size > 0 && walk.wanted.has(frame.node)) meetWanted(walk, frame, ordinal)
    const above = frame.above
    frame.mark = above === null || (above.mark && keepsLineFeedLosses(w, above.node, frame.step))
    const keyValues = frame.node.attrs?.keyValues
    if (keyValues !== undefined && holdsLineFeed(keyValues)) meetLineFeeds(walk, frame, ordinal, keyValues)
  })
  if (walk.refused || walk.found.size < walk.wanted.size) return null
  const places: (FindingPlace | undefined)[] = []
  const entries = [...placeFindings(w.losses, walk.found, (_, place) => { places.push(place) })]
  for (let at = 0; at < walk.added.length; at++) {
    entries.push(walk.added[at]!)
    places.push(walk.places[at])
  }
  rootMetadataLosses(document, entries)
  if (budget === undefined || (walk.dropped === 0 && !walk.dropsAll)) return inPlacedOrder(document, entries, places)
  // Only an order the places decide keeps the dropped losses behind the kept ones.
  const ordered = byPlaces(document, entries, places)
  if (ordered === null) return placedLineFeedLosses(document, w, stats)
  stats.droppedLosses = walk.dropped
  return ordered
}

/** The state of the walk of `placedLineFeedLosses`. */
interface LineFeedWalk {
  w: DiagnosticWriter
  budget: LossBudget | undefined
  /** The import leaves the code of the line-feed losses out, so none is spelled or counted. */
  dropsAll: boolean
  dropped: number
  /** The nodes of the writer's own losses, and their places. */
  wanted: Set<Node>
  found: Map<Node, Place>
  /** The line-feed losses, with their places. */
  added: Diagnostic[]
  places: FindingPlace[]
  /** The nodes met with a line feed in a value. */
  met: Set<Node>
  refused: boolean
}

function meetWanted(walk: LineFeedWalk, frame: Frame, ordinal: number): void {
  if (walk.found.has(frame.node)) walk.refused = true
  else walk.found.set(frame.node, placeOf(frame, ordinal))
}

/** Whether the budget leaves the next line-feed loss out, which it counts unless the import leaves its code out. */
function dropsLoss(walk: LineFeedWalk): boolean {
  // As the import counts them (C2-H-205): `keep` may be any number.
  if (walk.budget === undefined || (!walk.dropsAll && !(walk.added.length >= walk.budget.keep))) return false
  if (!walk.dropsAll) walk.dropped++
  return true
}

/** The line-feed losses of the node of `frame`, as `attributeValueLosses` reports them. */
function meetLineFeeds(walk: LineFeedWalk, frame: Frame, ordinal: number, keyValues: readonly [string, string][]): void {
  const w = walk.w
  const node = frame.node
  const before = walk.met.size
  if (walk.met.add(node).size === before) walk.refused = true
  if (walk.refused || !frame.mark || writesNoAttrs(w, node)) return
  const lostKeys = w.lostKeys.get(node)
  let place: Place | undefined
  for (let index = 0; index < keyValues.length; index++) {
    const pair = keyValues[index]!
    const key = pair[0]
    if (!pair[1].includes('\n') || !isKey(key) || lostKeys?.includes(key) === true) continue
    if (node.type === 'comment') walk.refused = true
    if (dropsLoss(walk)) continue
    place ??= placeOf(frame, ordinal)
    const entry = lineFeedLoss(key, node)
    walk.added.push(entry)
    walk.places.push(placeAt(entry, node, place, keyValueStep(index)))
  }
}

/** The only paragraph below a flattened wrapper, or null when boundaries would merge. */
function soleCaptionParagraph(block: Node): ParagraphNode | null {
  let paragraph: ParagraphNode | null = null
  const pending = [...childNodes(block)]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'paragraph') {
      if (paragraph !== null) return null
      paragraph = node
    } else for (const child of childNodes(node)) pending.push(child)
  }
  return paragraph
}

/** The common plain text caption needs no second parse. */
function plainCaptionText(paragraph: ParagraphNode): string | null {
  if (Object.keys(paragraph).some((key) => key !== 'type' && key !== 'children')) return null
  const inline = paragraph.children.length === 1 ? paragraph.children[0] : undefined
  if (inline?.type !== 'text' || Object.keys(inline).some((key) => key !== 'type' && key !== 'value')) return null
  return /^[A-Za-z0-9]+$/u.test(inline.value) ? inline.value : null
}

/** Whether the emitted caption part reads as the paragraph under the lost wrapper. */
function captionParagraphReadsBack(w: DiagnosticWriter, paragraph: ParagraphNode, part: string): boolean {
  const plain = w.abbreviations.size === 0 && w.extensions.length === 0 ? plainCaptionText(paragraph) : null
  if (plain !== null) return part === plain
  const source = `![](x)\n^ ${part.replaceAll('\n', '\n  ')}\n`
  const host = parseWritten(w, source).children[0]
  const caption = host === undefined ? undefined : 'caption' in host ? host.caption : undefined
  const read = caption?.children[0]
  return read !== undefined && treesEqual(paragraph, read)
}

/** Paragraphs that read back unchanged beneath a lost caption wrapper. */
function survivingCaptionParagraphs(w: DiagnosticWriter): Set<Node> {
  const lost = new Set(w.losses.nodes.flatMap((node, at) =>
    node !== null && w.losses.entries[at]?.code === 'structure-unspellable' ? [node] : []))
  const surviving = new Set<Node>()
  for (const { block, part } of w.captionParts.values()) {
    if (/^[ \t\r\n]*$/u.test(part) || !lost.has(block)) continue
    const paragraph = soleCaptionParagraph(block)
    if (paragraph !== null && lost.has(paragraph) && captionParagraphReadsBack(w, paragraph, part)) surviving.add(paragraph)
  }
  return surviving
}

/** C2-W-117, C2-W-124: a wrapper is lost, but its unchanged paragraph survives caption flattening. */
function suppressSurvivingCaptionParagraphs(w: DiagnosticWriter): void {
  if (w.captionParts.size === 0) return
  const surviving = survivingCaptionParagraphs(w)
  if (surviving.size === 0) return
  const entries: Diagnostic[] = []
  const nodes: (Node | null)[] = []
  for (let at = 0; at < w.losses.entries.length; at++) {
    const node = w.losses.nodes[at]!
    if (node !== null && surviving.has(node) && w.losses.entries[at]?.code === 'structure-unspellable') continue
    entries.push(w.losses.entries[at]!)
    nodes.push(node)
  }
  Object.assign(w.losses, { entries, nodes })
  for (const node of surviving) w.lost.drop(node, null)
}

/** Locate writer losses, moving a line-feed mismatch from a wrapper to its written leaf. */
export function writerDiagnostics(document: DocumentNode, w: DiagnosticWriter, stats: WriterStats, source: string,
  budget?: LossBudget,
  check = true): Diagnostic[] {
  suppressSurvivingCaptionParagraphs(w)
  if (w.lineFeedValues) {
    const placed = placedLineFeedLosses(document, w, stats, budget)
    if (placed !== null) {
      const order: FindingOrder = new Map()
      return inDocumentOrder(document, markerFieldLosses(document, w, placed, order), order)
    }
    attributeValueLosses(document, w)
  }
  const order: FindingOrder = new Map()
  const diagnostics = markerFieldLosses(document, w, locatedLosses(document, w, order), order)
  const complete = check ? completeEmptyCodeLosses(document, w, source, diagnostics, order) : diagnostics
  return inDocumentOrder(document, check ? reattributeInterruptedLeaves(document, w, complete, order, source) : complete, order)
}

/** Reconcile the original code siblings with the nodes their emitted source reads back. */
function completeEmptyCodeLosses(document: DocumentNode, w: DiagnosticWriter, source: string,
  diagnostics: Diagnostic[], order: FindingOrder): Diagnostic[] {
  if (!hasCodeLossCandidate(diagnostics, source)) return diagnostics
  const { places, hasEmptyCode } = collectCodePlaces(document, w)
  if (!hasEmptyCode) return diagnostics
  const readback = parseWritten(w, source)
  const parents = new Set<string>()
  const added: Diagnostic[] = []
  const alignment = new CodeParentAlignment(document, readback, places)
  for (const parent of candidateCodeParents(places)) {
    const siblings = childrenAt(document, parent)
    if (!reconcilableCodeSiblings(siblings)) continue
    const readParent = alignment.parentFor(parent)
    if (readParent === null) {
      reportUnalignedCodeAttrs(parent, siblings, alignment, places, added, order, diagnostics)
      continue
    }
    const readSiblings = childrenAt(readback, readParent)
    if (hasCodeBaseFields(siblings)) {
      reportAbsorbedCodeAttrs(parent, siblings, readSiblings, places, added, order, diagnostics)
      continue
    }
    if (!sameTextAnchors(siblings, readSiblings)) {
      if (reconcileAbsorbedText(parent, siblings, readSiblings, places, added, order)) {
        parents.add(parent)
        continue
      }
      reportAbsorbedCodeAttrs(parent, siblings, readSiblings, places, added, order, diagnostics)
      continue
    }
    parents.add(parent)
    reconcileCodeSlot(document, readback, parent, readParent, places, added, order, diagnostics)
    siblings.forEach((sibling, at) => {
      if (sibling.type === 'text' && sibling.value === '') reportEmptyTextLoss(parent, at, places, added, order)
    })
  }
  if (added.length === 0) return diagnostics
  return [...diagnostics.filter(entry => !replacedCodeLoss(document, entry, parents) &&
    !replacedEmptyTextLoss(document, entry, parents)), ...added]
}

function candidateCodeParents(places: Map<string, { node: Node; place: Place }>): Set<string> {
  const parents = new Set<string>()
  for (const [path, { node }] of places) if (isEmptyCodePlace(path, node)) {
    parents.add(path.slice(0, path.lastIndexOf('/children/')))
  }
  return parents
}

function hasCodeLossCandidate(diagnostics: Diagnostic[], source: string): boolean {
  return source.includes(CODE_MARK.repeat(2)) && diagnostics.some(entry =>
    entry.code === 'field-unspellable' || entry.code === 'structure-unspellable')
}

function collectCodePlaces(document: DocumentNode, w: DiagnosticWriter):
  { places: Map<string, { node: Node; place: Place }>; hasEmptyCode: boolean } {
  const places = new Map<string, { node: Node; place: Place }>()
  let hasEmptyCode = false
  walkPlaces(document, (frame, ordinal) => {
    if (!writtenAt(w, frame) || (frame.node.type !== 'code' && frame.node.type !== 'text')) return
    const place = placeOf(frame, ordinal)
    places.set(place.pointer, { node: frame.node, place })
    hasEmptyCode ||= frame.node.type === 'code' && frame.node.value === ''
  })
  return { places, hasEmptyCode }
}

function isEmptyCodePlace(path: string, node: Node): boolean {
  return node.type === 'code' && node.value === '' && path.includes('/children/')
}

function reconcilableCodeSiblings(siblings: Node[]): boolean {
  return siblings.filter(node => node.type === 'code').length >= 2
}

function hasCodeBaseFields(siblings: Node[]): boolean {
  return siblings.some(node => node.type === 'code' &&
    (node.lang !== undefined || node.dir !== undefined || node.data !== undefined || node.metadata !== undefined))
}

function reportUnalignedCodeAttrs(parent: string, siblings: Node[],
  alignment: CodeParentAlignment,
  places: Map<string, { node: Node; place: Place }>, added: Diagnostic[], order: FindingOrder,
  diagnostics: Diagnostic[]): void {
  siblings.forEach((node, at) => {
    if (node.type === 'code' && node.attrs !== undefined && !alignment.hasSurvivingCode(node) &&
      !hasExistingCodeAttrLoss(parent, at, diagnostics)) {
      reportCodeLoss(parent, { node, at }, 'attrs', places, added, order)
    }
  })
}

function reportAbsorbedCodeAttrs(parent: string, siblings: Node[], readSiblings: Node[],
  places: Map<string, { node: Node; place: Place }>, added: Diagnostic[], order: FindingOrder,
  diagnostics: Diagnostic[]): void {
  const available = new Map<string, number>()
  for (const node of readSiblings) if (node.type === 'code' && node.attrs !== undefined) {
    const key = codeAttrsKey(node)
    available.set(key, (available.get(key) ?? 0) + 1)
  }
  reserveSurvivingNonemptyCodes(siblings, readSiblings, available)
  for (let at = siblings.length - 1; at >= 0; at -= 1) {
    const node = siblings[at]
    if (node?.type !== 'code' || node.value !== '' || node.attrs === undefined) continue
    const key = codeAttrsKey(node)
    const count = available.get(key) ?? 0
    if (count > 0) { available.set(key, count - 1); continue }
    if (hasExistingCodeAttrLoss(parent, at, diagnostics)) continue
    reportCodeLoss(parent, { node, at }, 'attrs', places, added, order)
  }
}

function hasExistingCodeAttrLoss(parent: string, at: number, diagnostics: Diagnostic[]): boolean {
  const nodePath = `${parent}/children/${at}`
  return diagnostics.some(entry => entry.code === 'structure-unspellable' && entry.path === nodePath ||
    entry.code === 'field-unspellable' &&
    (entry.path === `${nodePath}/attrs` || entry.path?.startsWith(`${nodePath}/attrs/`)))
}

function reserveSurvivingNonemptyCodes(siblings: Node[], readSiblings: Node[], available: Map<string, number>): void {
  const exact = new Map<string, number>()
  for (const node of readSiblings) if (node.type === 'code' && node.attrs !== undefined) {
    const identity = codeIdentity(node)
    exact.set(identity, (exact.get(identity) ?? 0) + 1)
  }
  for (const node of siblings) if (node.type === 'code' && node.value !== '' && node.attrs !== undefined) {
    const identity = codeIdentity(node)
    const count = exact.get(identity) ?? 0
    if (count === 0) continue
    exact.set(identity, count - 1)
    const key = codeAttrsKey(node)
    available.set(key, (available.get(key) ?? 0) - 1)
  }
}

function replacedEmptyTextLoss(document: DocumentNode, entry: Diagnostic, parents: Set<string>): boolean {
  if (entry.code !== 'structure-unspellable' && entry.code !== 'field-unspellable') return false
  const path = entry.path ?? ''
  const nodePath = path.replace(/\/value$/u, '')
  const parent = nodePath.slice(0, nodePath.lastIndexOf('/children/'))
  const node = nodeAt(document, nodePath)
  return parents.has(parent) && node?.type === 'text'
}

function reportEmptyTextLoss(parent: string, at: number,
  places: Map<string, { node: Node; place: Place }>, added: Diagnostic[], order: FindingOrder): void {
  const location = places.get(`${parent}/children/${at}`)
  if (location === undefined) return
  const entry: Diagnostic = { code: 'structure-unspellable', severity: 'warning', channel: 'render-loss',
    message: 'Carve source cannot spell a text node here' }
  order.set(entry, placeAt(entry, location.node, location.place, ''))
  added.push(entry)
}

function replacedCodeLoss(document: DocumentNode, entry: Diagnostic, parents: Set<string>): boolean {
  if (entry.code !== 'structure-unspellable' && entry.code !== 'field-unspellable') return false
  const path = entry.path ?? ''
  const nodePath = path.replace(/\/(?:attrs|value)$/u, '')
  const parent = nodePath.slice(0, nodePath.lastIndexOf('/children/'))
  return parents.has(parent) && nodeAt(document, nodePath)?.type === 'code' &&
    (entry.code === 'structure-unspellable' || /\/(?:attrs|value)$/u.test(path))
}

function childrenAt(document: DocumentNode, path: string): Node[] {
  const node = nodeAt(document, path)
  let children: Node[] = []
  if (node !== null) forEachSlot(node, (slot, step) => { if (step === 'children') children = [...slot] })
  return children
}

function sameTextAnchors(original: Node[], readback: Node[]): boolean {
  const text = (nodes: Node[]): string[] => nodes.flatMap(node =>
    node.type === 'text' && node.value !== '' ? [node.value] : [])
  const expected = text(original)
  if (expected.length === 0) return true
  const actual = text(readback)
  return expected.length === actual.length && expected.every((value, at) => value === actual[at])
}

/** An empty code run can swallow its separator text into the first code span. */
function reconcileAbsorbedText(parent: string, original: Node[], readback: Node[],
  places: Map<string, { node: Node; place: Place }>, added: Diagnostic[], order: FindingOrder): boolean {
  const codes = original.flatMap((node, at) => node.type === 'code' ? [{ node, at }] : [])
  const text = original.flatMap((node, at) => node.type === 'text' && node.value !== '' ? [{ node, at }] : [])
  const actual = readback.filter(node => node.type === 'code')
  if (codes.length < 2 || text.length === 0 || codes.some(({ node }) => node.value !== '') ||
    actual.length !== 1 || actual[0]?.type !== 'code' ||
    actual[0].value !== text.map(({ node }) => node.value).join('') ||
    original.some(node => node.type !== 'code' && node.type !== 'text')) return false
  const carrier = codes[0]
  if (carrier === undefined) return false
  reportCodeLoss(parent, carrier, 'value', places, added, order)
  if (carrier.node.attrs !== undefined) reportCodeLoss(parent, carrier, 'attrs', places, added, order)
  for (const code of codes.slice(1)) reportCodeLoss(parent, code, 'structure', places, added, order)
  for (const { at } of text) reportEmptyTextLoss(parent, at, places, added, order)
  return true
}

/** A missing or shifted outer block cannot be compared at its original path. */
function stableReadbackParent(document: DocumentNode, readback: DocumentNode, parent: string): boolean {
  let path = ''
  const steps = [...parent.matchAll(/\/children\/(\d+)/gu)]
  for (const step of steps) {
    const original = childrenAt(document, path)
    const read = childrenAt(readback, path)
    const at = Number(step[1])
    if (original.length !== read.length || original[at]?.type !== read[at]?.type) return false
    path += `/children/${at}`
  }
  return nodeAt(readback, parent)?.type === nodeAt(document, parent)?.type
}

class CodeParentAlignment {
  private readonly shifted = new Map<string, string>()
  private readonly surviving = new Set<string>()
  private readonly document: DocumentNode
  private readonly readback: DocumentNode

  constructor(document: DocumentNode, readback: DocumentNode,
    places: Map<string, { node: Node; place: Place }>) {
    this.document = document
    this.readback = readback
    const original = new Set<string>()
    for (const [path, { node }] of places) if (node.type === 'code') {
      original.add(path.slice(0, path.lastIndexOf('/children/')))
    }
    const read = new Set<string>()
    walkPlaces(readback, (frame, ordinal) => {
      if (frame.node.type !== 'code') return
      this.surviving.add(codeIdentity(frame.node))
      const path = placeOf(frame, ordinal).pointer
      read.add(path.slice(0, path.lastIndexOf('/children/')))
    })
    const originalPaths = [...original]
    const readPaths = [...read]
    if (readPaths.length === 1) {
      const candidate = readPaths[0]
      if (candidate === undefined) return
      const related = originalPaths.filter(path => relatedCodeParents(document, readback, path, candidate))
      if (related.length === 1 && related[0] !== undefined) this.shifted.set(related[0], candidate)
    } else if (readPaths.length === originalPaths.length && originalPaths.every((path, at) => {
      const candidate = readPaths[at]
      return candidate !== undefined && relatedCodeParents(document, readback, path, candidate)
    })) {
      originalPaths.forEach((path, at) => {
        const candidate = readPaths[at]
        if (candidate !== undefined) this.shifted.set(path, candidate)
      })
    }
  }

  parentFor(parent: string): string | null {
    return stableReadbackParent(this.document, this.readback, parent) ? parent : this.shifted.get(parent) ?? null
  }

  hasSurvivingCode(node: Extract<Node, { type: 'code' }>): boolean {
    return this.surviving.has(codeIdentity(node))
  }
}

function relatedCodeParents(document: DocumentNode, readback: DocumentNode, parent: string, candidate: string): boolean {
  const supplied = childrenAt(document, parent).filter(node => node.type === 'code')
  const actual = childrenAt(readback, candidate).filter(node => node.type === 'code')
  return actual.some(node => node.type === 'code' && supplied.some(original =>
    original.type === 'code' && (original.value === node.value && original.value !== '' ||
      original.attrs !== undefined && node.value.includes(OPEN_BRACE))))
}

function codeAttrsKey(node: Extract<Node, { type: 'code' }>): string {
  const attrs = node.attrs
  return JSON.stringify([attrs?.id ?? null, attrs?.classes ?? null, attrs?.keyValues ?? null])
}

function codeIdentity(node: Extract<Node, { type: 'code' }>): string {
  return JSON.stringify([node.value, codeAttrsKey(node)])
}

function reconcileCodeSlot(document: DocumentNode, readback: DocumentNode, parent: string, readParent: string,
  places: Map<string, { node: Node; place: Place }>, added: Diagnostic[], order: FindingOrder,
  diagnostics: Diagnostic[]): void {
  const original = childrenAt(document, parent)
  const actual = childrenAt(readback, readParent)
  const breaks = (nodes: Node[]): number => nodes.filter(node => node.type === 'hard_break').length
  const splitAtBreak = breaks(original) > 0 && breaks(original) === breaks(actual)
  const suppliedSegments = splitCodeSegments(original, splitAtBreak)
  // With no supplied text anchor, text produced by a lost code spelling does
  // not create a new code run in the supplied tree.
  const actualSegments = suppliedSegments.length === 1
    ? [actual.flatMap((node, at) => node.type === 'code' ? [{ node, at }] : [])]
    : splitCodeSegments(actual, splitAtBreak, original.some(node => node.type === 'text' && node.value !== ''))
  suppliedSegments.forEach((supplied, at) => {
    const read = actualSegments[at]?.map(({ node }) => node) ?? []
    reconcileCodeSegment(parent, supplied, read, places, added, order, diagnostics, splitAtBreak)
  })
}

function reconcileCodeSegment(parent: string, supplied: { node: Node; at: number }[], read: Node[],
  places: Map<string, { node: Node; place: Place }>, added: Diagnostic[], order: FindingOrder,
  diagnostics: Diagnostic[], reportGainedAttrs: boolean): void {
  let cursor = 0
  const readCounts = codeValueCounts(read)
  const suppliedCounts = codeValueCounts(supplied.map(({ node }) => node))
  for (const actual of read) {
    if (actual.type !== 'code' || cursor >= supplied.length) break
    const target = matchingCodeIndex(supplied, cursor, actual,
      (readCounts.get(actual.value) ?? 0) < (suppliedCounts.get(actual.value) ?? 0))
    for (; cursor < target; cursor++) {
      const missed = supplied[cursor]
      if (missed !== undefined) reportMissingCode(parent, missed, places, added, order, suppliedCounts)
    }
    const matched = supplied[target]
    if (matched !== undefined) reportCodeFields(parent, matched, actual, supplied.slice(target + 1).some(({ node }) =>
      node.type === 'code' && node.attrs !== undefined), places, added, order, diagnostics, reportGainedAttrs)
    if (matched?.node.type === 'code') decrementCount(suppliedCounts, matched.node.value)
    decrementCount(readCounts, actual.value)
    cursor = target + 1
  }
  for (; cursor < supplied.length; cursor++) {
    const missed = supplied[cursor]
    if (missed !== undefined) reportCodeLoss(parent, missed, 'structure', places, added, order)
  }
}

function reportMissingCode(parent: string, missed: { node: Node; at: number },
  places: Map<string, { node: Node; place: Place }>, added: Diagnostic[], order: FindingOrder,
  counts: Map<string, number>): void {
  reportCodeLoss(parent, missed, 'structure', places, added, order)
  if (missed.node.type === 'code') decrementCount(counts, missed.node.value)
}

function codeValueCounts(nodes: Node[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const node of nodes) if (node.type === 'code') counts.set(node.value, (counts.get(node.value) ?? 0) + 1)
  return counts
}

function decrementCount(counts: Map<string, number>, key: string): void {
  counts.set(key, (counts.get(key) ?? 0) - 1)
}

function reportCodeFields(parent: string, supplied: { node: Node; at: number }, actual: Node, laterAttrs: boolean,
  places: Map<string, { node: Node; place: Place }>, added: Diagnostic[], order: FindingOrder,
  diagnostics: Diagnostic[], reportGainedAttrs: boolean): void {
  if (supplied.node.type !== 'code' || actual.type !== 'code') return
  if (supplied.node.value !== actual.value) reportCodeLoss(parent, supplied, 'value', places, added, order)
  if (reportGainedAttrs && supplied.node.attrs === undefined && actual.attrs !== undefined) {
    reportCodeLoss(parent, supplied, 'structure', places, added, order)
  }
  const attrPath = `${parent}/children/${supplied.at}/attrs`
  const specificLoss = diagnostics.some(entry => entry.code === 'field-unspellable' &&
    entry.path?.startsWith(`${attrPath}/`))
  if (supplied.node.attrs !== undefined && !specificLoss && (!codeAttrsEqual(supplied.node, actual) ||
    (supplied.node.value === '' && supplied.node.value !== actual.value && laterAttrs))) {
    reportCodeLoss(parent, supplied, 'attrs', places, added, order)
  }
}

function reportCodeLoss(parent: string, supplied: { node: Node; at: number }, field: 'structure' | 'value' | 'attrs',
  places: Map<string, { node: Node; place: Place }>, added: Diagnostic[], order: FindingOrder): void {
  const location = places.get(`${parent}/children/${supplied.at}`)
  if (location === undefined) return
  const entry: Diagnostic = { code: field === 'structure' ? 'structure-unspellable' : 'field-unspellable',
    severity: 'warning', channel: 'render-loss', message: field === 'structure' ?
      'Carve source cannot spell a code node here' : `Carve source cannot spell field ${field} of a code node here` }
  order.set(entry, placeAt(entry, supplied.node, location.place, field === 'structure' ? '' : `/${field}`))
  added.push(entry)
}

/** A marker has no attribute line of its own; a term's line is read as attributes of its list. */
/** Whether a term, a description or a caption has a field that `markerFieldLosses` reports: a short test, as few trees have one. */
function holdsMarkerField(node: Node, declarations?: readonly ExtensionDeclaration[]): boolean {
  if ((node.type === 'definition_term' || node.type === 'definition_description' || node.type === 'caption') &&
    (node.attrs !== undefined || node.lang !== undefined || node.dir !== undefined)) return true
  let found = false
  forEachSlot(node, (children) => { found ||= children.some((child) => holdsMarkerField(child, declarations)) }, SPEC_ORDER, declarations)
  return found
}

function markerFieldLosses(document: DocumentNode, w: DiagnosticWriter, diagnostics: Diagnostic[], order: FindingOrder): Diagnostic[] {
  const moved = new Set<Diagnostic>()
  w.losses.entries.forEach((entry, at) => {
    const node = w.losses.nodes[at]
    if (node?.type !== 'definition_list' || entry.code !== 'field-unspellable') return
    for (const field of ['attrs', 'lang'] satisfies (keyof typeof node)[]) {
      if (node[field] === undefined && entry.message.includes(`field ${field} of a definition_list`) &&
        node.children.some(child => child.type === 'definition_term' && child[field] !== undefined)) moved.add(entry)
    }
  })
  const kept = diagnostics.filter(entry => !moved.has(entry))
  if (!holdsMarkerField(document, document.extensions)) return kept
  const paths = new Set(kept.filter(entry => entry.code === 'field-unspellable').map(entry => entry.path))
  walkPlaces(document, (frame, ordinal) => {
    const node = frame.node
    if (node.type !== 'definition_term' && node.type !== 'definition_description' && node.type !== 'caption') return
    if (!writtenAt(w, frame)) return
    const place = placeOf(frame, ordinal)
    for (const field of ['attrs', 'lang', 'dir'] satisfies (keyof typeof node)[]) {
      if (node[field] === undefined || paths.has(`${place.pointer}/${field}`)) continue
      const entry: Diagnostic = { code: 'field-unspellable', severity: 'warning', channel: 'render-loss',
        message: `Carve source cannot spell the field ${field} of a ${node.type} node here` }
      order.set(entry, placeAt(entry, node, place, `/${field}`))
      kept.push(entry)
    }
  })
  return kept
}

function locatedLosses(document: DocumentNode, w: DiagnosticWriter, order: FindingOrder): Diagnostic[] {
  if (!asksCandidates(w)) {
    const diagnostics = locateFindings(document, w.losses, order)
    rootMetadataLosses(document, diagnostics)
    return diagnostics
  }
  const candidates = lineFeedCandidates(document, w)
  // C2-W-103: locate original and added findings together, retaining ranges and include ancestry.
  const diagnostics = locateFindings(document, w.losses, order)
  suppressLineFeedWrappers(document, diagnostics, candidates.text)
  relocateCommentLosses(diagnostics, candidates.comments)
  rootMetadataLosses(document, diagnostics)
  return diagnostics
}

/** Writes a tree that is known to be valid, by the path `path`, and reports how it wrote it. */
