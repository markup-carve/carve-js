// Compare planned source with readback and retain authored choices.
import { treeKey, treesEqual } from './ast-json.ts'
import {
  captionedFence, childNodes, type DocumentNode, forEachSlot, type Inline, inlineTitleOf, isBreak, isInlineParent, isRecord,
  type Node, type TableNode, type TextNode,
  writtenCaption, writtenInlines,
} from './ast.ts'
import { TABLE } from './kinds.ts'
import { sourceLines } from './lint-source.ts'
import { escaped } from './pair-marks.ts'
import { RecoveredRows } from './write-recovered-rows.ts'
import { RecoveredTables } from './write-table.ts'
import { addAsked, readLayout } from './write-layout-sidecar.ts'
import { buildLayout, createLayoutTrace } from './layout.ts'
import { parseRecovery } from './write-readback.ts'
import { authoredContent, authoredGroupSource, cellFragments } from './write-authored-content.ts'
import { RECOVERED_MARKS, recoveredMarks } from './write-lint.ts'
import { type Asked, pairEscapes } from './write-pairs.ts'
import { QUALIFIED_SEPARATOR } from './write-tables.ts'
import { withSpelledValues } from './write-attributes.ts'
import { writeBlocks } from './write-block-sequence.ts'
import { chargeReadback, parseChunk, readbackParse } from './write-check.ts'
import { counterReadsBack } from './write-counter-model.ts'
import { sourceCoreEquivalent, withCoreSources } from './write-extension-source.ts'
import { loseAtomAttributes, NO_HOSTS } from './write-inline-pairing.ts'
import { plainParagraph } from './write-plain.ts'
import { createPlan, notePlaces, type Plan } from './write-plan.ts'
import { groupNodes, resetLines } from './write-repair-state.ts'
import { type LossMark, recordedRaw, rollBackLosses, type Writer } from './write-state.ts'
import type { WriterRun } from './write.ts'

type WriterEquality = Pick<Writer, 'abbreviations' | 'linkKeys' | 'lineFeedValues'>
export function noteReason(run: WriterRun, why: string, detail: string): void {
  run.stats.reasons.set(why, (run.stats.reasons.get(why) ?? 0) + 1)
  if (!run.stats.samples.has(why)) run.stats.samples.set(why, detail)
}

/**
 * Adds the planned escapes to those of `w` in place and returns what they replaced. Copying the map of the
 * whole document for each group made the writer quadratic in the number of groups.
 */
export function addPlanned(w: Pick<Writer, 'escapes'>, plan: Plan): [TextNode, number[] | undefined][] {
  const replaced: [TextNode, number[] | undefined][] = []
  for (const [node, offsets] of plan.escapes) {
    const previous = w.escapes.get(node)
    replaced.push([node, previous])
    w.escapes.set(node, [...new Set([...(previous ?? []), ...offsets])].sort((a, b) => a - b))
  }
  return replaced
}

export function restoreEscapes(w: Pick<Writer, 'escapes'>, replaced: readonly [TextNode, number[] | undefined][]): void {
  for (const [node, previous] of replaced) {
    if (previous === undefined) w.escapes.delete(node)
    else w.escapes.set(node, previous)
  }
}

/** The text nodes below `nodes` that no planned leaf held. */
function uncovered(nodes: readonly Node[], plan: Plan): boolean {
  const pending = [...nodes]
  for (;;) {
    const node = pending.pop()
    if (node === undefined) return false
    if (plan.opaqueBlocks.has(node)) continue
    if (node.type === 'text' && !plan.covered.has(node)) return true
    forEachSlot(node, (children) => { for (const child of children) pending.push(child) })
  }
}

/** Whether only spaces and tabs follow the last CR of `line`; a lone CR before other content is no line end (C2-B-010). */
function endsWithCr(line: string): boolean {
  let at = line.length - 1
  while (at >= 0 && (line.charCodeAt(at) === 32 || line.charCodeAt(at) === 9)) at--
  return at >= 0 && line.charCodeAt(at) === 13
}

function countCrEnds(lines: readonly string[]): number {
  let count = 0
  for (const line of lines) if (endsWithCr(line)) count++
  return count
}

/** Reusing an atom with a field loss must not merge two readback positions. */
export function attributedAtom(node: Node): boolean {
  return ('attrs' in node || 'lang' in node || 'dir' in node) && NO_HOSTS.has(node.type)
}

/** C2-I-036, C2-W-117: attributes on an atom without a host cannot be recovered by spelling it differently. */
function atomAttributeLoss(w: Pick<Writer, 'losses'>, at: number): boolean {
  const entry = w.losses.entries[at]
  const node = w.losses.nodes[at]
  if (entry?.code !== 'field-unspellable' || node == null || !NO_HOSTS.has(node.type)) return false
  const step = w.losses.steps?.get(entry)
  return step === '/attrs' || step === '/lang' || step === '/dir'
}

function onlyAtomAttributeLosses(w: Pick<Writer, 'losses'>, from: number): boolean {
  for (let at = from; at < w.losses.entries.length; at++) if (!atomAttributeLoss(w, at)) return false
  return true
}

/** A title field names its own sequence. A whole-block loss also covers the body. */
export type RepairTarget = Node | readonly Node[] | null

function repairTarget(w: Writer, node: Node | null, at: number): RepairTarget {
  const entry = w.losses.entries[at]
  if (node === null || entry === undefined || w.losses.steps?.get(entry) !== '/title') return node
  return inlineTitleOf(node) ?? node
}

/** A chain of sole children has no sibling loss to uncover, unless a host writes a separate title or caption. */
function singleInlineSlot(group: readonly Node[]): boolean {
  let children = group
  while (children.length === 1 && children[0] !== undefined) {
    const node = children[0]
    if (writtenCaption(node) !== undefined || inlineTitleOf(node) !== undefined || node.type === 'block_extension') return false
    if (isInlineParent(node)) return true
    children = childNodes(node)
  }
  return false
}

/** A warning can mask a structural mismatch on the same node. Ignore it only at a matching readback position. */
export function repairableNodes(w: Writer, group: readonly Node[], first: boolean, mark: LossMark): Set<RepairTarget> | null {
  const nodes = w.losses.nodes.slice(mark.entries)
  const lost = new Set(nodes.map((node, offset) => repairTarget(w, node, mark.entries + offset)))
  const atoms = new Set(nodes.filter((_, offset) => atomAttributeLoss(w, mark.entries + offset)))
  if (atoms.size === 0 && singleInlineSlot(group)) return lost
  const source = `${first ? '' : '\n'}${w.lines.join('\n')}\n`
  const last = w.parsed
  const read = last !== null && roundSources.get(last) === source ? last : readbackParse(w, source)
  if (atoms.size > 0 && atoms.size === lost.size && groupEqual(w, group, read.children)) return null
  // A later identical atom can shift to the index of a missing one. Compare the complete inline sequence.
  forEachWrittenSlot(group, read.children, (expected, actual) => {
    // Compare the slot as one inline list so C2-A-040 coalesces adjacent text after an edit.
    if (!sameInlines(w, expected, actual)) {
      // A reported loss in another slot may be the only diagnostic for this group.
      lost.add(expected)
    } else if (atoms.size > 0) {
      for (const atom of writtenAtoms(expected)) if (atoms.has(atom)) lost.delete(atom)
    }
  }, node => { lost.add(node) })
  return lost
}

function sameInlines(w: WriterEquality, expected: Inline[], actual: Inline[]): boolean {
  return writerEqual(w, { type: 'paragraph', children: expected }, { type: 'paragraph', children: actual })
}

/** Only an unchanged slot can borrow positions from the parse of a possibly stale layout. */
function matchingSlotHosts(w: WriterEquality, group: readonly Node[], parsed: readonly Node[],
  origin?: number, tables?: Map<number, TableNode>): Map<Node, Node> {
  const hosts = new Map<Node, Node>()
  forEachWrittenSlot(group, parsed, (expected, actual, host, read) => {
    if (sameInlines(w, expected, actual)) hosts.set(host, read)
  }, undefined, origin, tables)
  return hosts
}

/** Borrow positions only for complete matching inline sequences, with separate spans for continued cells. */
export function sourceSlots(w: Writer, group: readonly Node[], source: string, origin: number): (leaf: Node) => string | null {
  const bytes = new TextEncoder().encode(source)
  const trace = createLayoutTrace()
  const parsed = parseRecovery(w, source, trace)
  const tables = new Map<number, TableNode>()
  const positioned = matchingSlotHosts(w, group, parsed.children, origin, tables)
  if (tables.size) w.sourceTableRows?.restore(w, parsed, tables, origin)
  const fragments = cellFragments(source, trace)
  return leaf => {
    const host = positioned.get(leaf)
    if (!host) return null
    const restored = fragments.get(host) ?? authoredContent(bytes, host)
    return typeof restored === 'string' ? restored : null
  }
}

/** Only unchanged siblings can still carry provisional escapes from joining a row span. */
function coveredSiblings(w: Writer, group: readonly Node[]): Node[] {
  const covered: Node[] = []
  for (const node of groupNodes(group)) {
    if (node.type !== 'table_cell' || !w.facts?.get(node)?.wraps?.some(wrap => wrap.row)) continue
    for (const leaf of node.children) if (!w.authoredLeaves.has(leaf)) covered.push(leaf)
  }
  return covered
}

/** An ordinary write joins fragments across a row span. Once recovery restores their physical
 * lines, discard escapes needed only by that join, subject to a full group readback. */
function recheckCoveredRows(w: Writer, group: readonly Node[], first: boolean): void {
  if (!w.facts || !w.escapes.size || !w.authoredLeaves.size) return
  const covered = coveredSiblings(w, group)
  if (!covered.length) return
  const joined = w.escapes
  const previous = w.lines
  const candidate = new Map(joined)
  for (const leaf of covered) for (const text of writableText(w, leaf)) candidate.delete(text)
  if (joined.size === candidate.size) return
  w.escapes = candidate
  restoreRequiredEscapes(w, joined, covered, writtenSlots(w, group, first))
  if (joined.size === w.escapes.size || !writeRecorded(w, group, first)) {
    w.escapes = joined
    w.lines = previous
  }
}

/** A join can expose pairs that did not share a physical line when the restored rows were checked. */
export function finishRecoveredRows(w: Writer, group: DocumentNode['children'], first: boolean, joined: Writer['escapes'] | null,
  lint: () => void): void {
  // A verified whole-source fallback has no leaf choices from which to regenerate its lines.
  const wholeSource = !w.authoredLeaves.size && w.facts === null
  if (wholeSource) useRecordedRows(w, group, first)
  if (!joined) recheckCoveredRows(w, group, first)
  lint()
  if (joined && !wholeSource && w.facts !== null) {
    const rows = new RecoveredRows(w, w.facts)
    const wrapped = w.lines
    const escapes = w.escapes
    w.escapes = new Map(escapes)
    addAsked(w, joined)
    w.facts = null
    w.wrapPoints = null
    w.wrapStarts = null
    resetLines(w)
    writeBlocks(w, group, '', 0, false)
    if (readsBack(w, group, first) || partialJoin(w, group, first, rows, joined)) lint()
    else {
      w.escapes = escapes
      w.lines = wrapped
    }
  }
  alignRecoveredTables(w, group, first)
}

function partialJoin(w: Writer, group: readonly Node[], first: boolean, rows: RecoveredRows,
  joined: Writer['escapes']): boolean {
  const source = (first ? '' : '\n') + w.lines.join('\n') + '\n'
  const matching = matchingSlotHosts(w, group, parseChunk(w, source).children)
  // Lint the joined siblings in their new context, without provisional escapes from their separate lines.
  w.escapes = new Map(joined)
  return rows.select(w, groupNodes(group), matching) && writeRecorded(w, group, first)
}

function alignRecoveredTables(w: Writer, group: readonly Node[], first: boolean): void {
  if (w.authoredLeaves.size || !w.lines.some(line => line.includes('|'))) return
  const lead = first ? '' : '\n'
  const source = lead + w.lines.join('\n') + '\n'
  const trace = createLayoutTrace()
  parseRecovery(w, source, trace)
  const tables = new RecoveredTables(source, trace)
  for (const [node, block] of trace.blocks) if (node.type === 'table' && block.kind === TABLE) tables.add(block, w.alignTables)
  const aligned = tables.aligned()
  if (aligned === source) return
  const previous = w.lines
  w.lines = aligned.slice(lead.length, -1).split('\n')
  if (!readsBack(w, group, first)) w.lines = previous
}

/** C2-W-127: joining a cell can change the meaning of its fragments. Before taking a whole
 * group verbatim, retry its authored choices with only the source's row and wrap records. */
export function retryRecordedRows(w: Writer, group: DocumentNode['children'], first: boolean): boolean {
  if (!w.authoredLeaves.size || !useRecordedRows(w, group, first)) return false
  const previous = w.lines
  const authored = w.authoredLeaves
  w.authoredLeaves = new Map()
  const joined = w.escapes
  w.escapes = new Map(joined)
  const wrapped = wrappedParagraphs(w)
  for (const leaf of wrapped) for (const text of writableText(w, leaf)) w.escapes.delete(text)
  let matching = writtenSlots(w, group, first)
  const before = w.escapes.size
  restoreRequiredEscapes(w, joined, wrapped, matching)
  if (before !== w.escapes.size) matching = writtenSlots(w, group, first)
  for (const [leaf, content] of authored) if (!matching.has(leaf)) w.authoredLeaves.set(leaf, content)
  if (writeRecorded(w, group, first)) return true
  const retry = w.authoredLeaves.size !== authored.size || joined.size !== w.escapes.size
  w.escapes = joined
  w.authoredLeaves = authored
  if (retry && writeRecorded(w, group, first)) return true
  w.lines = previous
  w.facts = null
  w.wrapPoints = null
  w.wrapStarts = null
  return false
}

/** Install only the row and wrap records needed to undo a failed normalized join. */
function useRecordedRows(w: Writer, group: DocumentNode['children'], first: boolean): boolean {
  const lead = first ? '' : '\n'
  if (w.facts !== null) return false
  const range = authoredGroupSource(w, group)
  if (!range || !/(?:^|\n)[ \t>]*\+/.test(range.source)) return false
  const source = lead + range.source
  const trace = createLayoutTrace()
  const parsed = parseRecovery(w, source, trace)
  const offset = range.start - lead.length
  const rows = buildLayout(source, parsed, trace).nodes.filter(entry => entry.wraps || entry.continuationLines)
  if (rows.length === 0) return false
  for (const row of rows) {
    row.startOffset += offset
    row.endOffset += offset
  }
  w.facts = new Map()
  readLayout(w, w.facts, { ...parsed, children: group }, rows)
  return true
}

/** Only cells that regained a physical break can lose provisional escapes from joining their lines. */
function wrappedParagraphs(w: Writer): Node[] {
  const leaves: Node[] = []
  for (const [node, facts] of w.facts ?? []) {
    if (node.type === 'table_cell' && facts.wraps?.length) leaves.push(...node.children)
  }
  return leaves
}

function restoreRequiredEscapes(w: Writer, joined: Writer['escapes'], wrapped: readonly Node[],
  matching: ReadonlyMap<Node, Node>): void {
  for (const leaf of wrapped) {
    if (matching.has(leaf)) continue
    for (const text of writableText(w, leaf)) {
      const offsets = joined.get(text)
      if (offsets) w.escapes.set(text, offsets)
    }
  }
}

/** Match only the candidate with the current escapes, before borrowing additional authored spellings. */
function writtenSlots(w: Writer, group: readonly Node[], first: boolean): Map<Node, Node> {
  resetLines(w)
  writeBlocks(w, group, '', 0, false)
  const source = (first ? '' : '\n') + w.lines.join('\n') + '\n'
  return matchingSlotHosts(w, group, parseChunk(w, source).children)
}

function writeRecorded(w: Writer, group: readonly Node[], first: boolean): boolean {
  resetLines(w)
  writeBlocks(w, group, '', 0, false)
  return readsBack(w, group, first)
}

/** C2-W-075: the readback has already accepted the recorded text of these references. */
export function protectRecoveredReferences(w: Writer, group: readonly Node[], asked: Asked): void {
  if (w.trialSpellings === null || !w.rawReferences.size) return
  for (const node of groupNodes(group)) {
    if (node.type !== 'link' || recordedRaw(w, node) === undefined) continue
    for (const child of groupNodes(node.children)) if (child.type === 'text') asked.delete(child)
  }
}

/** C2-W-075, C2-W-088: preserve source syntax and pairs whose context spans a physical wrap. */
function verbatimInline(w: Writer, node: Node): boolean {
  if (node.type === 'span') return true
  if (node.type === 'inline_extension') return node.name.includes(QUALIFIED_SEPARATOR)
  if (node.type === 'link') return recordedRaw(w, node) !== undefined
  return (node.type === 'emphasis' || node.type === 'strong') && node.children.some(isBreak)
}

function* writableText(w: Writer, leaf: Node): Generator<TextNode> {
  const pending = [...(inlineTitleOf(leaf) ?? childNodes(leaf))]
  for (let node = pending.pop(); node; node = pending.pop()) {
    if (node.type === 'text') yield node
    else if (!verbatimInline(w, node)) {
      for (const child of writtenInlines(node)) pending.push(child)
    }
  }
}

// A single slash or star can be an unclosed emphasis opener whose test depends on later lines.
function localMark(source: string, at: number): boolean {
  const mark = source[at]
  return mark !== '/' && (mark !== '*' || source[at - 1] === '*' || source[at + 1] === '*')
}

/** Read the actual escape choices of the verified spelling. Continued cells keep their fragment-aware scan. */
class RecoveredSpelling {
  readonly source: string
  readonly tree: DocumentNode
  readonly chars: Uint32Array
  private readonly trace: ReturnType<typeof createLayoutTrace> | null
  private readonly group: readonly Node[]
  private readonly wrapped = new Set<TextNode>()

  constructor(w: Writer, group: readonly Node[], first: boolean) {
    this.group = group
    this.source = (first ? '' : '\n') + w.lines.join('\n') + '\n'
    this.trace = /(?:^|\n)[ \t>]*\+/.test(this.source) ? createLayoutTrace() : null
    this.tree = this.trace ? parseRecovery(w, this.source, this.trace) : parseChunk(w, this.source)
    this.chars = sourceLines(this.source).chars
  }

  placedEscapes(w: Writer): Writer['escapes'] {
    const actual = new Map(w.escapes)
    const placed = new Map<TextNode, number[]>()
    for (const [node, offset, at] of recoveredMarks(this.group, this.tree, this.source, this.chars, this.trace)) {
      let offsets = placed.get(node)
      if (!offsets) {
        offsets = []
        placed.set(node, offsets)
      }
      if (escaped(this.source, at)) offsets.push(offset)
    }
    for (const [node, offsets] of placed) {
      actual.set(node, offsets)
    }
    return actual
  }

  /** A wrapped block keeps its cross-line emphasis decisions (C2-W-088, CC-2323). Direct text
   * on each physical line can still take independent pair and tag escapes. */
  private directRequests(w: Writer, asked: Asked): Map<TextNode, Set<number>> {
    const requested = new Map<TextNode, Set<number>>()
    for (const [leaf, content] of w.authoredLeaves) {
      const wrapped = leaf.type !== 'cell_paragraph' && content.includes('\n')
      for (const node of writableText(w, leaf)) {
        const offsets = asked.get(node)
        if (!offsets) continue
        if (wrapped) this.wrapped.add(node)
        requested.set(node, new Set(offsets))
      }
    }
    return requested
  }

  /** A whole-group spelling still contains the same verbatim inline boundaries as a single leaf. */
  private wholeRequests(w: Writer, asked: Asked): Map<TextNode, Set<number>> {
    const requested = new Map<TextNode, Set<number>>()
    const pending = [...this.group]
    for (let node = pending.pop(); node; node = pending.pop()) {
      if (verbatimInline(w, node)) continue
      if (node.type === 'text') {
        const offsets = asked.get(node)
        if (offsets) requested.set(node, new Set(offsets))
      } else forEachSlot(node, children => { for (const child of children) pending.push(child) })
    }
    return requested
  }

  apply(w: Writer, asked: Asked): void {
    const whole = w.authoredLeaves.size === 0
    const requested = whole ? this.wholeRequests(w, asked) : this.directRequests(w, asked)
    if (requested.size === 0) return
    const insertions = new Set<number>()
    for (const [node, offset, at] of recoveredMarks(this.group, this.tree, this.source, this.chars, this.trace)) {
      if (this.wrapped.has(node) && !localMark(this.source, at)) continue
      if (requested.get(node)?.has(offset) && !escaped(this.source, at)) insertions.add(at)
    }
    if (insertions.size === 0) return
    this.insert(w, insertions, whole)
  }

  private insert(w: Writer, insertions: ReadonlySet<number>, whole: boolean): void {
    const piece = (from: number, end: number) => this.source.slice(from, end).replace(RECOVERED_MARKS,
      (mark: string, offset: number) => insertions.has(from + offset) ? '\\' + mark : mark)
    if (whole) {
      const start = this.source.length - w.lines.join('\n').length - 1
      w.lines = piece(start, this.source.length - 1).split('\n')
      return
    }
    const bytes = new TextEncoder().encode(this.source)
    let mapped = true
    const spell = (start: number, end: number) => {
      const from = this.chars[start]
      const to = this.chars[end]
      if (from !== undefined && to !== undefined) return piece(from, to)
      mapped = false
      return ''
    }
    const fragments = this.trace ? cellFragments(this.source, this.trace, piece) : null
    const hosts = matchingSlotHosts(w, this.group, this.tree.children)
    for (const leaf of w.authoredLeaves.keys()) {
      const host = hosts.get(leaf)
      if (!host) continue
      mapped = true
      const content = fragments?.get(host) ?? authoredContent(bytes, host, spell)
      if (mapped && typeof content === 'string') w.authoredLeaves.set(leaf, content)
    }
  }
}

export function writtenPairRequests(w: Writer, group: readonly Node[], first: boolean, pairs: boolean) {
  const escapes = w.trialSpellings === null ? w.escapes : new RecoveredSpelling(w, group, first).placedEscapes(w)
  return { asked: pairs ? pairEscapes(group, escapes) : new Map<TextNode, number[]>(), escapes }
}

/** Only a whole-group fallback has no leaf choices from which to regenerate its verified source. */
export function applyRecoveredEscapes(w: Writer, group: readonly Node[], first: boolean, asked: Asked): boolean {
  if (w.trialSpellings === null) return false
  new RecoveredSpelling(w, group, first).apply(w, asked)
  return w.authoredLeaves.size === 0
}

/** A fence parsed without the extension registration still writes the same caption slot (C2-X-082). */
function sameSlotHost(node: Node, read: Node): boolean {
  return read.type === node.type || (read.type === 'code_block' && captionedFence(node) !== undefined)
}

/** A moved positionless slot can borrow its unique matching sibling, never an arbitrary duplicate. */
class SourceSiblings {
  private readonly positions = new Map<number, Node>()
  private readonly unique = new Map<string, Node | null>()
  private readonly subtrees = new Map<string, Node | null>()

  constructor(nodes: readonly Node[], positionless: boolean) {
    for (const node of nodes) {
      if (node.pos) this.positions.set(node.pos.startOffset, node)
      const key = this.key(node)
      this.unique.set(key, this.unique.has(key) ? null : node)
      if (positionless && nodes.length > 1 && (!isInlineParent(node) || writtenCaption(node))) {
        const subtree = treeKey(withoutAtomAttributes(node))
        this.subtrees.set(subtree, this.subtrees.has(subtree) ? null : node)
      }
    }
  }

  private key(node: Node): string {
    const slot = inlineTitleOf(node) ?? (isInlineParent(node) ? node.children : undefined)
    const name = 'name' in node ? node.name : undefined
    const host = JSON.stringify([node.type, name, 'kind' in node ? node.kind : undefined])
    if (!slot) return host
    return host + treeKey(withoutAtomAttributes({ type: 'paragraph', children: slot }))
  }

  match(node: Node, origin: number, indexed: Node | undefined, sameCount: boolean): Node | undefined {
    const positioned = node.pos && this.positions.get(node.pos.startOffset - origin)
    if (positioned && sameSlotHost(node, positioned)) return positioned
    if (this.subtrees.size && (!isInlineParent(node) || writtenCaption(node))) {
      const subtree = this.subtrees.get(treeKey(withoutAtomAttributes(node)))
      if (subtree) return subtree
    }
    const candidate = this.unique.get(this.key(node))
    // Preserve order for unchanged lists. After a deletion two identical slots have no unique source.
    if (candidate === null && !sameCount && isInlineParent(node)) return undefined
    return candidate ?? indexed
  }
}

function recordTable(tables: Map<number, TableNode> | undefined, node: Node, read: Node): void {
  if (tables && node.type === 'table' && read.pos) tables.set(read.pos.startOffset, node)
}

/** A claimed block regenerates its own slots from source. Its caption is still written separately. */
function forEachWrittenSlot(group: readonly Node[], parsed: readonly Node[],
  visit: (nodes: Inline[], actual: Inline[], host: Node, read: Node) => void,
  missing?: (node: Node) => void, origin?: number, tables?: Map<number, TableNode>): void {
  const pending: [Node, Node | undefined][] = []
  function enqueue(nodes: readonly Node[], actual: readonly Node[]): void {
    // When siblings moved, a surviving host range identifies its source more reliably than its new index.
    const siblings = origin === undefined ? undefined : new SourceSiblings(actual, nodes.some(node => !node.pos))
    nodes.forEach((node, at) => {
      const read = origin === undefined ? actual[at] : siblings?.match(node, origin, actual[at], nodes.length === actual.length)
      pending.push([node, read])
    })
  }
  enqueue(group, parsed)
  for (let pair = pending.pop(); pair !== undefined; pair = pending.pop()) {
    const [node, read] = pair
    if (read === undefined || !sameSlotHost(node, read)) {
      missing?.(node)
      continue
    }
    recordTable(tables, node, read)
    const caption = writtenCaption(node)
    if (caption !== undefined) pending.push([caption, writtenCaption(read)])
    if (node.type === 'block_extension') continue
    const title = inlineTitleOf(node)
    if (title !== undefined) visit(title, inlineTitleOf(read) ?? [], node, read)
    if (isInlineParent(node) && isInlineParent(read)) visit(node.children, read.children, node, read)
    else enqueue(childNodes(node), childNodes(read))
  }
}

/** Only inline content emitted by the writer can lose attributes. Transformed extension slots remain opaque. */
function* writtenAtoms(nodes: readonly Node[]): Generator<Node> {
  const pending = [...nodes]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (NO_HOSTS.has(node.type)) yield node
    if (node.type === 'inline_extension' && node.name.includes(QUALIFIED_SEPARATOR)) continue
    for (const child of writtenInlines(node)) pending.push(child)
  }
}

/** A provisional spelling may have replaced an atom before the inline emitter saw it (e.g. a snippet break). */
export function acceptReadback(w: Writer, group: readonly Node[], mark: LossMark): void {
  rollBackLosses(w, mark)
  forEachWrittenSlot(group, group, nodes => {
    for (const atom of writtenAtoms(nodes)) loseAtomAttributes(w, atom)
  })
}

/** Only CRs at physical line ends are unspellable. A closing quote can keep a CR inside the line. */
export function plannedCrLoss(w: Writer, mark: LossMark, planned: boolean): boolean {
  if (!planned || countCrEnds(w.lines) !== w.losses.entries.length - mark.entries) return false
  return w.losses.entries.slice(mark.entries).every(entry =>
    entry.code === 'field-unspellable' && w.losses.steps?.get(entry) === '/value')
}

/** The reason the plan of a group has no decision, or null. */
export function planReason(w: Pick<Writer, 'losses' | 'lines'>, group: readonly Node[], plan: Plan, reported: number): string | null {
  if (plan.undecided !== null) return plan.undecided
  if (!onlyAtomAttributeLosses(w, reported)) return 'loss'
  // C2-W-016, C2-B-010: a CR that only spaces and tabs follow on its line, in a block value as in an inline, joins the line end.
  if (plan.lost.length < w.lines.length && countCrEnds(w.lines) > plan.lost.length) return 'control'
  return uncovered(group, plan) ? 'coverage' : null
}

function withoutStandardData(node: Node): Node {
  const copy = structuredClone(node)
  const visit = (item: Node): void => {
    if (isRecord(item.data)) {
      const kept = Object.entries(item.data).filter(([key]) =>
        key !== 'carve.source' && key !== 'carve.style' && key !== 'carve.annotation')
      if (kept.length === 0) delete item.data
      else item.data = Object.fromEntries(kept)
    }
    forEachSlot(item, (children) => { for (const child of children) visit(child) })
  }
  visit(copy)
  return copy
}

// `writerEqual` asks this of the same blocks once per readback. Kept for one write, as the trim before it changes the tree.
let rewritesKnown = new WeakMap<Node, boolean>()

export function resetRewriteCache(): void { rewritesKnown = new WeakMap() }

/** Whether `withoutStandardData` or `withCoreSources` can change `tree`: a data record or an extension in it. */
function holdsRewrites(tree: Node): boolean {
  let known = rewritesKnown.get(tree)
  if (known === undefined) rewritesKnown.set(tree, known = scanRewrites(tree))
  return known
}

function scanRewrites(tree: Node): boolean {
  const pending: object[] = [tree]
  for (let value = pending.pop(); value !== undefined; value = pending.pop()) {
    if (!Array.isArray(value)) {
      const record = value as Record<string, unknown>
      if (record['type'] === 'inline_extension' || record['type'] === 'block_extension' || isRecord(record['data'])) return true
    }
    for (const item of Object.values(value) as unknown[]) if (typeof item === 'object' && item !== null) pending.push(item)
  }
  return false
}

/** C2-W-002, C2-A-193: the writer disregards standard data namespaces in its readback check. */
export function writerEqual(w: WriterEquality, expected: Node, actual: Node): boolean {
  if (treesEqual(expected, actual) || sourceCoreEquivalent(expected, actual, w)) return true
  const bare = withoutAtomAttributes(expected)
  if (bare !== expected) return writerEqual(w, bare, actual)
  const spelled = w.lineFeedValues ? withSpelledValues(expected) : undefined
  if (spelled !== undefined) return writerEqual(w, spelled, actual)
  if (!holdsRewrites(expected)) return false
  const plain = withoutStandardData(expected)
  if (treesEqual(plain, actual)) return true
  const cores = withCoreSources(plain, w)
  return cores !== undefined && treesEqual(cores, actual)
}

const ATOM_ATTRIBUTE_FIELDS = ['attrs', 'lang', 'dir'] as const

/** C2-I-036, C2-W-117: `node` without the attributes of atoms that host none; the writer leaves them out and reports them. */
function withoutAtomAttributes<T>(node: T): T {
  if (Array.isArray(node)) {
    let copy: unknown[] | undefined
    node.forEach((item: unknown, at) => {
      const bare = withoutAtomAttributes(item)
      if (bare !== item) (copy ??= [...node])[at] = bare
    })
    return (copy ?? node) as T
  }
  return node === null || typeof node !== 'object' ? node : recordWithoutAtomAttributes(node as Record<string, unknown>) as T
}

function recordWithoutAtomAttributes(record: Record<string, unknown>): Record<string, unknown> {
  let copy: Record<string, unknown> | undefined
  if (typeof record['type'] === 'string' && NO_HOSTS.has(record['type']) && record['form'] !== 'block') {
    for (const field of ATOM_ATTRIBUTE_FIELDS) {
      if (record[field] !== undefined) delete (copy ??= { ...record })[field]
    }
  }
  for (const key in record) {
    const value = record[key]
    if (value === null || typeof value !== 'object') continue
    const bare = withoutAtomAttributes(value)
    if (bare !== value) (copy ??= { ...record })[key] = bare
  }
  return copy ?? record
}

/** The source each round parsed (`compareGroup`), kept with its tree so a restored `w.parsed` keeps its own. */
export const roundSources = new WeakMap<DocumentNode, string>()

/** C2-W-002: whether the written group reads back as its blocks. */
export function readsBack(w: Writer, group: readonly Node[], first: boolean): boolean {
  if (group.length === 1 && w.extensions.length === 0 && w.abbreviations.size === 0) {
    const plain = plainParagraph(w.lines)
    if (plain !== null && writerEqual(w, group[0]!, plain)) return true
  }
  const source = `${first ? '' : '\n'}${w.lines.join('\n')}\n`
  // C2-W-161: even an authored fallback must read back without an effective plus form.
  if (w.trialSpellings && /\+[ \t]*$/m.test(source)) {
    const trace = createLayoutTrace()
    const parsed = parseRecovery(w, source, trace)
    return !trace.virtualLines && groupEqual(w, group, parsed.children)
  }
  return cachedReadback(w, group, first, source)
}

function cachedReadback(w: Writer, group: readonly Node[], first: boolean, source: string): boolean {
  // Equality disregards positions (C2-A-161), so the readback builds none, and the last round's parse of the same source stands in.
  const last = w.parsed
  if (last !== null && roundSources.get(last) === source) {
    return checkedReadback(w, group, first, groupEqual(w, group, last.children))
  }
  // The passes of a repair write the same source again; its result is kept, and the parse is charged as it was made.
  const kept = w.readBacks.get(source)
    ?.find((entry) => entry.lineFeedValues === w.lineFeedValues && sameNodes(entry.group, group))
  if (kept !== undefined) {
    chargeReadback(w, source)
    return checkedReadback(w, group, first, kept.result)
  }
  const result = groupEqual(w, group, readbackParse(w, source).children)
  if (w.readBacks.size >= MAX_READ_BACKS) w.readBacks.clear()
  const entries = w.readBacks.get(source) ?? []
  // Groups of the same source each add one, so the list keeps the last few and its scan stays short.
  if (entries.length >= MAX_READ_BACK_GROUPS) entries.shift()
  entries.push({ group, lineFeedValues: w.lineFeedValues, result })
  w.readBacks.set(source, entries)
  return checkedReadback(w, group, first, result)
}

/** Test mode: verify the counter against every whole-paragraph repair readback. */
function checkedReadback(w: Writer, group: readonly Node[], first: boolean, result: boolean): boolean {
  if (typeof process !== 'undefined' && process.env.CARVE_COUNTER_CHECK === '1' && first && group.length === 1 &&
    group[0]?.type === 'paragraph') {
    const decision = counterReadsBack(w, group[0]!, w.lines)
    if (decision !== null && decision !== result) {
      throw new Error(`C2-W-088 counter/tree repair readback mismatch: model ${decision}, tree ${result}, ` +
        `${w.lines.length} lines, ${JSON.stringify(w.lines[0])}`)
    }
  }
  return result
}

const MAX_READ_BACKS = 16
const MAX_READ_BACK_GROUPS = 4

export function groupEqual(w: WriterEquality, group: readonly Node[], parsed: readonly Node[]): boolean {
  return parsed.length === group.length && parsed.every((node, at) => writerEqual(w, group[at]!, node))
}

function sameNodes(a: readonly Node[], b: readonly Node[]): boolean {
  return a === b || (a.length === b.length && a.every((node, at) => node === b[at]))
}

/**
 * Writes the group by its plan (write-plan.ts): the blocks are written once with the planner on,
 * and once more with the planned escapes. Returns false, with `w` as before but for what the
 * first write of the repair would have done too, where the plan does not decide the group.
 */
/** One planned write of the group. */
export function planWrite(w: Writer, group: readonly Node[], first: boolean): Plan {
  resetLines(w)
  w.plan = createPlan()
  notePlaces(w.plan, group, first)
  writeBlocks(w, group, '', 0, false)
  const plan = w.plan
  w.plan = null
  return plan
}

// C2-W-069: each round gives more nodes their braced form, so a few rounds settle a group.
const MAX_PLAN_ROUNDS = 4

/** The plan of the group, with the braced forms it asks for in place. Null where it decides nothing. */
export function settledPlan(w: Writer, run: WriterRun, group: readonly Node[], first: boolean, reported: number): Plan | null {
  const respelled: Node[] = []
  for (let round = 0; round < MAX_PLAN_ROUNDS; round++) {
    const plan = planWrite(w, group, first)
    const why = planReason(w, group, plan, reported)
    if (why === null && plan.respell.length === 0) return plan
    w.planWhy = why
    if (why !== null || round === MAX_PLAN_ROUNDS - 1) {
      noteReason(run, why ?? 'respell rounds', plan.detail)
      break
    }
    for (const node of plan.respell) {
      w.glued.delete(node)
      w.forms.set(node, 1)
      respelled.push(node)
    }
  }
  for (const node of respelled) w.forms.delete(node)
  return null
}

/** C2-W-146 for one group: whether its pair escapes are still to be tested after its write, and whether they were. */
