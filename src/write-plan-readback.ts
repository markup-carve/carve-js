// Compare planned source with readback and retain authored choices.
import { withoutLineEndCrs } from './write-line-end-cr.ts'
import { countCrEnds } from './write-trim.ts'
import { treeKey, treesEqual } from './ast-json.ts'
import {
  childNodes, type DocumentNode, forEachSlot, type Inline, inlineTitleOf, isInlineParent, isRecord,
  type Node, type TableNode, type TextNode,
  writtenCaption, writtenInlines,
} from './ast.ts'
import { TABLE } from './kinds.ts'
import { copySlotTree } from './write-slot-copy.ts'
import { sameSlotHost, SourceSiblings } from './write-source-siblings.ts'
import { coveredSiblings, RecoveredRows, wrappedParagraphs } from './write-recovered-rows.ts'
import { RecoveredTables } from './write-table.ts'
import { addAsked, addEscapes, readLayout } from './write-layout-sidecar.ts'
import { buildLayout, createLayoutTrace } from './layout.ts'
import { joinedTrace, parseRecovery } from './write-readback.ts'
import { authoredGroupSource, authoredSlot, cellFragments, restoreLazyPrefixes } from './write-authored-content.ts'
import type { Asked } from './write-pairs.ts'
import { QUALIFIED_SEPARATOR } from './write-tables.ts'
import { withSpelledValues } from './write-attributes.ts'
import { writeBlocks } from './write-block-sequence.ts'
import { IN_CELL } from './write-inline.ts'
import { escapeKinds } from './write-kinds.ts'
import { chargeReadback, compareInlines, createCheck, parseChunk, readbackParse } from './write-check.ts'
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

/** Reusing an atom with a field loss must not merge two readback positions. */
export function attributedAtom(node: Node): boolean {
  return NO_HOSTS.has(node.type) && (('attrs' in node && node.attrs !== undefined) ||
    ('lang' in node && node.lang !== undefined) || ('dir' in node && node.dir !== undefined))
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
  if (atoms.size === 0 && singleInlineSlot(group)) {
    // A block that ends early is reported on the document; the only slot of the group is what failed.
    if (nodes.some((node) => node === null || node.type === 'document')) for (const node of group) lost.add(node)
    return lost
  }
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
  const original = () => !w.authored || (origin === 0 && bytes.length === w.authored.length) ? parsed :
    parseChunk(w, new TextDecoder('utf-8', { ignoreBOM: true }).decode(w.authored))
  const moved = w.facts && tables.size ? w.sourceTableRows?.match(w.facts, tables, origin, original) : undefined
  const fragments = cellFragments(source, trace)
  return leaf => {
    const host = positioned.get(leaf)
    if (!host) return null
    moved?.(w, parsed, leaf)
    if (host.pos) w.authoredRanges.set(leaf, [origin + host.pos.startOffset, origin + host.pos.endOffset])
    const restored = authoredSlot(w, bytes, leaf, host, fragments.get(host))
    return typeof restored === 'string' ? restored : null
  }
}

/** An ordinary write joins fragments across a row span. Once recovery restores their physical
 * lines, discard escapes needed only by that join, subject to a full group readback. */
function recheckCoveredRows(w: Writer, group: readonly Node[], first: boolean): void {
  if (!w.facts || !w.escapes.size || !w.authoredLeaves.size) return
  const covered = coveredSiblings(w, groupNodes(group))
  if (!covered.length) return
  const joined = w.escapes
  const previous = w.lines
  const candidate = new Map(joined)
  for (const leaf of covered) for (const text of writableText(w, leaf)) candidate.delete(text)
  if (joined.size === candidate.size) return
  w.escapes = candidate
  restoreRequiredEscapes(w, joined, covered, writtenSlots(w, group, first, covered))
  if (!writeRecorded(w, group, first)) {
    w.escapes = joined
    w.lines = previous
  }
}

/** Restore bulk openers on regenerated rows, excluding authored and still split siblings of a verbatim cell. */
function restoreCellKinds(w: Writer, group: readonly Node[], first: boolean, layoutOnly: boolean, authored: AuthoredContent): void {
  if (!w.escapes.size || (!layoutOnly && !w.authoredLeaves.size)) return
  const cells = groupNodes(group).filter(node => node.type === 'table_cell')
  const wrapped = (cell: Node) => w.facts?.get(cell)?.wraps?.length
  if (!cells.some(wrapped)) return
  const check = createCheck(w, true)
  check.flags = IN_CELL
  check.source = (first ? '' : '\n') + w.lines.join('\n') + '\n'
  const regenerated = layoutOnly ? cells : cells.filter((cell) => !wrapped(cell))
  for (const leaf of regenerated.flatMap((cell) => cell.children)) {
    if (layoutOnly || !writtenAsAuthored(w, leaf, authored)) collectCellEscapes(check, leaf, w.escapes)
  }
  const count = check.escapes.length
  if (!count) return
  escapeKinds(check, group)
  if (check.escapes.length === count) return
  const { lines, escapes } = w
  w.escapes = new Map(escapes)
  addEscapes(w, check.escapes.slice(count))
  if (!writeRecorded(w, group, first)) {
    w.escapes = escapes
    w.lines = lines
  }
}

/** The authored source of a leaf block, or null. */
type AuthoredContent = (leaf: Node) => string | null

/** The plain fallback leaves a healthy cell in its minimal form; written again beside its authored sibling, it stays so. */
function writtenAsAuthored(w: Writer, leaf: Node, authored: AuthoredContent): boolean {
  const written = w.trialSpellings?.get(leaf)
  return written !== undefined && written === authored(leaf)
}

function collectCellEscapes(check: ReturnType<typeof createCheck>, leaf: Node, joined: Writer['escapes']): void {
  if (check.w.authoredLeaves.has(leaf)) return
  for (const text of writableText(check.w, leaf)) {
    for (const at of joined.get(text) ?? []) check.escapes.push([text, at])
  }
}

/** A join can expose pairs that did not share a physical line when the restored rows were checked. */
export function finishRecoveredRows(w: Writer, group: DocumentNode['children'], first: boolean, joined: Writer['escapes'] | null,
  authored: AuthoredContent, lint: () => void): void {
  if (!joined) recheckCoveredRows(w, group, first)
  const layoutOnly = joined !== null && !w.authoredLeaves.size
  if (layoutOnly || !joined) restoreCellKinds(w, group, first, layoutOnly, authored)
  lint()
  if (joined && w.facts !== null) {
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
  const parsed = parseChunk(w, source)
  let matching = matchingSlotHosts(w, group, parsed.children)
  // Joining a fragment can expose an opener even after another delimiter in that cell
  // has been escaped. Check that join in its own context before retaining the whole row.
  w.escapes = new Map(joined)
  const check = createCheck(w, true)
  check.flags = IN_CELL
  check.source = source
  forEachWrittenSlot(group, parsed.children, (expected, actual, host) => {
    if (host.type !== 'cell_paragraph' || w.authoredLeaves.has(host)) return
    if (!matching.has(host)) compareInlines(check, expected, actual, host)
    // The failed group can have fallen back to reported openers only. When the
    // independent cell joins, restore the normal C2-W-088 bulk opener choices.
    collectCellEscapes(check, host, joined)
  })
  if (check.escapes.length) {
    escapeKinds(check, group)
    addEscapes(w, check.escapes)
    matching = writtenSlots(w, group, first)
  }
  return rows.select(w, groupNodes(group), matching) && writeRecorded(w, group, first)
}

export function alignRecoveredTables(w: Writer, group: readonly Node[], first: boolean): void {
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
  let matching = writtenSlots(w, group, first, wrapped)
  const before = w.escapes.size
  restoreRequiredEscapes(w, joined, wrapped, matching)
  if (before !== w.escapes.size) matching = writtenSlots(w, group, first)
  for (const [leaf, content] of authored) if (!matching.has(leaf)) w.authoredLeaves.set(leaf, content)
  if (writeRecorded(w, group, first) || readsBackLazily(w, group, first)) return true
  const retry = w.authoredLeaves.size !== authored.size || joined.size !== w.escapes.size
  w.escapes = joined
  w.authoredLeaves = authored
  if (retry && (writeRecorded(w, group, first) || readsBackLazily(w, group, first))) return true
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
function writtenSlots(w: Writer, group: readonly Node[], first: boolean, wrapped?: readonly Node[]): Map<Node, Node> {
  resetLines(w)
  writeBlocks(w, group, '', 0, false)
  const source = (first ? '' : '\n') + w.lines.join('\n') + '\n'
  const parsed = parseChunk(w, source)
  const matching = matchingSlotHosts(w, group, parsed.children)
  if (!wrapped?.length) return matching
  // Ask the physical fragments which openers still need escaping before restoring a joined list.
  const cells = new Set(wrapped)
  const check = createCheck(w, true)
  check.flags = IN_CELL
  check.source = source
  forEachWrittenSlot(group, parsed.children, (expected, actual, host) => {
    if (cells.has(host) && !matching.has(host)) compareInlines(check, expected, actual, host)
  })
  if (!check.escapes.length) return matching
  addEscapes(w, check.escapes)
  return writtenSlots(w, group, first)
}

/** C2-W-088: whether the written group reads back once its authored paragraphs keep their lazy lines. */
export function readsBackLazily(w: Writer, group: readonly Node[], first: boolean): boolean {
  return restoreLazyPrefixes(w, () => readsBack(w, group, first))
}

function writeRecorded(w: Writer, group: readonly Node[], first: boolean): boolean {
  resetLines(w)
  writeBlocks(w, group, '', 0, false)
  return readsBack(w, group, first)
}

function dropTexts(nodes: readonly Node[], asked: Asked): void {
  for (const node of groupNodes(nodes)) if (node.type === 'text') asked.delete(node)
}

/** C2-W-075, C2-W-088 (carve#8421): a restored slot and an accepted reference text keep their bytes. */
export function dropRestoredRequests(w: Writer, group: readonly Node[], ...requests: (Asked | null)[]): void {
  if (w.trialSpellings === null) return
  for (const asked of new Set(requests)) if (asked) dropRestored(w, group, asked)
}

function dropRestored(w: Writer, group: readonly Node[], asked: Asked): void {
  for (const leaf of w.authoredLeaves.keys()) dropTexts(inlineTitleOf(leaf) ?? childNodes(leaf), asked)
  if (!w.rawReferences.size) return
  for (const node of groupNodes(group)) {
    if (node.type !== 'link' || recordedRaw(w, node) === undefined) continue
    dropTexts(node.children, asked)
  }
}

/** C2-W-075, C2-W-088: preserve source syntax and pairs whose context spans a physical wrap. */
function verbatimInline(w: Writer, node: Node): boolean {
  if (node.type === 'span') return true
  if (node.type === 'inline_extension') return node.name.includes(QUALIFIED_SEPARATOR)
  if (node.type === 'link') return recordedRaw(w, node) !== undefined
  return false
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

/** A recovered grid needs the trace of its fragments, which the parse of the last round kept. */
export function recoveredRead(w: Writer, first: boolean, text: boolean) {
  const source = (first ? '' : '\n') + w.lines.join('\n') + '\n'
  // With only the grid restored, lint asks what an ordinary write of that grid would ask. The text rules need the
  // source pieces of the joined cells there as well.
  const asked = (text && source.includes('|')) || (w.trialSpellings !== null && w.authoredLeaves.size > 0)
  if (!asked || !/(?:^|\n)[ \t>]*\+/.test(source)) return null
  const last = w.parsed
  const known = last !== null && roundSources.get(last) === source ? joinedTrace(last, source) : undefined
  if (last !== null && known !== undefined) {
    // C2-W-133: the read is charged as a parse, so the allowance ends at the same round.
    chargeReadback(w, source)
    return { source, tree: last, trace: known }
  }
  const trace = createLayoutTrace()
  return { source, tree: parseRecovery(w, source, trace), trace }
}

function sourceKey(node: Node): string {
  return treeKey(withoutAtomAttributes(node))
}

function recordTable(tables: Map<number, TableNode> | undefined, node: Node, read: Node): void {
  if (tables && node.type === 'table' && read.pos) tables.set(read.pos.startOffset, node)
}

/** Claimed blocks and include directives emit their captions separately from their opaque bodies. */
function forEachWrittenSlot(group: readonly Node[], parsed: readonly Node[],
  visit: (nodes: Inline[], actual: Inline[], host: Node, read: Node) => void,
  missing?: (node: Node) => void, origin?: number, tables?: Map<number, TableNode>): void {
  const pending: [Node, Node | undefined][] = []
  function enqueue(nodes: readonly Node[], actual: readonly Node[]): void {
    // When siblings moved, a surviving host range identifies its source more reliably than its new index.
    const siblings = origin === undefined ? undefined : new SourceSiblings(actual, nodes.some(node => !node.pos), sourceKey)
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
    if (node.type === 'block_extension' || node.type === 'include') continue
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
  const copy = copySlotTree(node)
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

/** C2-W-117: disregard only the fields acceptReadback reports, never a standalone comment. */
function withoutAtomAttributes(node: Node): Node {
  if (!hasAttributedInline(node)) return node
  const bare = copySlotTree(node)
  forEachWrittenSlot([bare], [bare], nodes => {
    for (const atom of writtenAtoms(nodes)) {
      delete atom.attrs
      if ('lang' in atom) delete atom.lang
      if ('dir' in atom) delete atom.dir
    }
  })
  // Deleting a field cannot hide a value the prototype supplies.
  return hasAttributedInline(bare) ? node : bare
}

function hasAttributedInline(node: Node): boolean {
  let found = false
  forEachWrittenSlot([node], [node], nodes => {
    for (const atom of writtenAtoms(nodes)) if (attributedAtom(atom)) found = true
  })
  return found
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
    const equal = groupEqual(w, group, parsed.children)
    if (equal && trace.virtualLines) w.plusRejected = true
    return equal && !trace.virtualLines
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

/** A caller with many groups passes `crEnds` (`hasLineEndCrs`), which otherwise reads every line per call. */
export function groupEqual(w: WriterEquality & Pick<Writer, 'lines'>, group: readonly Node[], parsed: readonly Node[],
  crEnds?: boolean): boolean {
  if (sameGroup(w, group, parsed)) return true
  const kept = withoutLineEndCrs(w, group, crEnds)
  return kept !== group && sameGroup(w, kept, parsed)
}

function sameGroup(w: WriterEquality, group: readonly Node[], parsed: readonly Node[]): boolean {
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

/** C2-W-161 rejects an effective plus form while another spelling remains. Keeping one still loses less than the tree. */
export function authoredGroupReadsBack(w: Writer, group: readonly Node[], first: boolean, content: LeafContent): boolean {
  w.plusRejected = false
  if (sourceReadsBack(w, group, first, content)) return true
  if (!w.plusRejected) return false
  w.trialSpellings = null
  return sourceReadsBack(w, group, first, content)
}

/** The authored content of a leaf, or null where the source does not give it. */
type LeafContent = (leaf: Node) => string | null

const CLOSING_FENCE = /^[ \t>]*:{3,}$/u

/** The number of closing colon fences that end `lines`. */
function closingFences(lines: readonly string[]): number {
  let count = 0
  while (count < lines.length && CLOSING_FENCE.test(lines[lines.length - 1 - count] ?? '')) count++
  return count
}

/**
 * C2-W-033: a fence the source left open still takes its closer. The authored lines end where the source does, so these
 * are the closers the writer placed below them.
 */
function missingClosers(written: readonly string[], authored: readonly string[]): readonly string[] {
  const missing = closingFences(written) - closingFences(authored)
  return missing > 0 ? written.slice(written.length - missing) : []
}

/** Whether the authored lines read back with `closers` below them, or else as they are. */
function readsBackClosed(w: Writer, group: readonly Node[], first: boolean, closers: readonly string[]): boolean {
  const authored = w.lines
  if (closers.length > 0) {
    w.lines = [...authored, ...closers]
    if (readsBack(w, group, first)) return true
    w.lines = authored
  }
  return readsBack(w, group, first)
}

/**
 * C2-B-024, C2-W-033: a paragraph that is spelled as authored takes no trial of its own, so its lazy lines still stand at
 * the content column. This tries the prefixes of every paragraph of the group before the whole group takes its source.
 */
function everyLazyLineReadsBack(w: Writer, group: readonly Node[], first: boolean, content: LeafContent): boolean {
  const lines = w.lines
  const added: Node[] = []
  for (const leaf of groupNodes(group)) {
    if (leaf.type !== 'paragraph' || w.authoredLeaves.has(leaf)) continue
    const authored = content(leaf)
    if (authored === null || !authored.includes('\n')) continue
    w.authoredLeaves.set(leaf, authored)
    added.push(leaf)
  }
  if (added.length === 0) return false
  resetLines(w)
  writeBlocks(w, group, '', 0, false)
  if (readsBackLazily(w, group, first)) return true
  for (const leaf of added) w.authoredLeaves.delete(leaf)
  w.lines = lines
  return false
}

/** A source-backed group can keep its full authored layout when leaf content cannot preserve lazy prefixes. */
function sourceReadsBack(w: Writer, group: readonly Node[], first: boolean, content: LeafContent): boolean {
  if (readsBackLazily(w, group, first) || everyLazyLineReadsBack(w, group, first, content)) return true
  const range = authoredGroupSource(w, group)
  if (range === null) return false
  const authored = range.source.replaceAll('\r\n', '\n')
  const lines = authored.replace(/\n$/u, '').split('\n')
  const previous = w.lines
  const closers = missingClosers(previous, lines)
  const aligned = lines.length + closers.length === previous.length
  w.lines = lines.map((line, at) => {
    const written = aligned ? previous[at] : undefined
    const core = written?.replace(/[ \t]+$/u, '')
    // The writer's earlier line keeps meaningful verbatim spaces; match its content before preserving them here.
    if (written !== undefined && /[ \t]$/u.test(written) && core !== undefined &&
      line.replace(/[ \t]+$/u, '').endsWith(core)) return line
    // Outside verbatim content only one space behind an odd backslash is the hard-break spelling.
    const trimmed = line.replace(/(\\*)[ \t]+$/u, (_, slashes: string) => slashes.length % 2 === 0 ? slashes : `${slashes} `)
    if (written === undefined) return trimmed
    let mismatch = 0
    while (mismatch < trimmed.length && trimmed[mismatch] === written[mismatch]) mismatch++
    if (mismatch === 0) return trimmed
    // Keep the writer's canonical host spacing when only one whitespace run differs on this authored line.
    const trimmedTail = trimmed.slice(mismatch).replace(/^[ \t]+/u, '')
    const writtenTail = written.slice(mismatch).replace(/^[ \t]+/u, '')
    return trimmedTail === writtenTail ? written : trimmed
  })
  if (!readsBackClosed(w, group, first, closers)) return false
  // Only the whole group verified. The failed slot choices cannot reproduce it.
  w.authoredLeaves.clear()
  return true
}
