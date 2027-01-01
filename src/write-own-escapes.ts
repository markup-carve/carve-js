// C2-W-002, C2-W-117: a loss that every spelling has ends the repair of its group, also for the texts beside it. A text
// that does not read back there takes the escapes that it takes in its own line block, written without the lost parts.
import { childNodes, type DocumentNode, forEachSlot, isInlineParent, type Node, type TextNode, withContent } from './ast.ts'
import type { readsBackInItem } from './write-block-openers.ts'
import type { writeBlocks } from './write-block-sequence.ts'
import { belowLostMarkers, isBlankCrParagraph } from './write-check-cr-lines.ts'
import type { coreReadback } from './write-extension-source.ts'
import { leafAlone } from './write-lone-leaf.ts'
import { type ChangedTexts, changedTexts, reportMovedText } from './write-moved-text.ts'
import type { restoreEarlyState, saveEarlyState } from './write-plan-group.ts'
import type { restoreGroup, saveGroup } from './write-repair-group.ts'
import type { refused, resetLines, writeShieldedGroup } from './write-repair-state.ts'
import { resetRewriteCache } from './write-rewrites.ts'
import { isWrittenBelow } from './write-source-places.ts'
import { isLostWhole, keepLosses, lose, type LossMark, markLosses, rollBackLosses, type Writer } from './write-state.ts'
import { CODE_LIKE, CODE_MARK } from './write-tables.ts'
import type { WriterRun } from './write.ts'

/** The steps of a group write, which are passed in to stay out of their import cycle. */
export interface OwnEscapeSteps {
  readonly readCore: typeof coreReadback
  readonly readsBackInItem: typeof readsBackInItem
  readonly refused: typeof refused
  readonly resetLines: typeof resetLines
  readonly restoreEarlyState: typeof restoreEarlyState
  readonly restoreGroup: typeof restoreGroup
  readonly saveEarlyState: typeof saveEarlyState
  readonly saveGroup: typeof saveGroup
  readonly writeBlocks: typeof writeBlocks
  readonly writeShieldedGroup: typeof writeShieldedGroup
}

/** A written group with a loss behind `mark`. */
interface LossyGroup {
  readonly steps: OwnEscapeSteps
  readonly run: WriterRun
  readonly document: DocumentNode
  readonly blocks: readonly Node[]
  readonly first: boolean
  readonly mark: LossMark
}

const LEAVES: ReadonlySet<Node['type']> =
  new Set(['paragraph', 'heading', 'definition_term', 'caption', 'line'])

/** The nodes of `group` and below that the writer writes. What an include reads in and the parts of an extension are not. */
export function writtenNodes(group: readonly Node[]): Node[] {
  const nodes: Node[] = []
  const pending = [...group]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const parent = node
    nodes.push(parent)
    forEachSlot(parent, (children, step) => {
      if (isWrittenBelow(parent, step)) for (const child of children) pending.push(child)
    })
  }
  return nodes
}

type Escapes = Map<TextNode, number[]>

/** Adds the escapes that the texts of `leaf` take where it stands alone to those of `texts` in `all`. */
function addEscapesAlone(w: Writer, { steps, run, document }: LossyGroup, leaf: Node, texts: ReadonlySet<Node>, all: Escapes): void {
  const { leaf: lone, origins } = leafAlone(w, leaf)
  const alone = withContent(document, [lone])
  if (alone.type !== 'document') return
  resetRewriteCache()
  steps.writeShieldedGroup(w, { ...run, stats: { ...run.stats, differences: [], work: [] }, compared: new Set() }, alone, 0, false)
  if (steps.refused(w)) return
  for (const [node, offsets] of w.escapes) {
    const { text, shift } = origins.get(node) ?? { text: node, shift: 0 }
    if (texts.has(text)) {
      all.set(text, [...new Set([...all.get(text) ?? [], ...offsets.map((at) => at + shift)])].sort((x, y) => x - y))
    }
  }
}

/** Writes each of `leaves` alone and then the group with the escapes that their texts took. The losses stay as they are. */
function writeWithOwn(w: Writer, group: LossyGroup, leaves: readonly Node[], texts: ReadonlySet<Node>): void {
  const { steps, blocks, mark } = group
  const losses = keepLosses(w, mark)
  const saved = steps.saveGroup(w, 0)
  const all: Escapes = new Map(saved.escapes)
  const early = steps.saveEarlyState(w)
  for (const leaf of leaves) {
    steps.restoreEarlyState(w, early)
    addEscapesAlone(w, group, leaf, texts, all)
  }
  steps.restoreGroup(w, saved)
  resetRewriteCache()
  w.probes.clear()
  w.escapes = all
  steps.resetLines(w)
  steps.writeBlocks(w, blocks, '', 0, false)
  rollBackLosses(w, mark)
  losses()
}

const keyOf = (node: Node): string => node.type === 'smart_punctuation' ? `${node.type} ${node.kind}` : node.type

/** How often each node stands in `nodes`, by its type and the kind of its smart punctuation, without those in `skipped`. */
export function countNodes(nodes: readonly Node[], skipped?: ReadonlySet<Node>): Map<string, number> {
  const counts = new Map<string, number>()
  for (const node of writtenNodes(nodes)) {
    if (node.type !== 'text' && skipped?.has(node) !== true) counts.set(keyOf(node), (counts.get(keyOf(node)) ?? 0) + 1)
  }
  return counts
}

/** What the lines of a lost block read back as, so that one more or less names none of the tree. */
const STAND_INS: ReadonlySet<string> = new Set(['paragraph', 'soft_break'])

/**
 * The keys of the nodes of `blocks` that `next` gives less often than `known`. Null where `next` is further from `blocks`.
 * Smart punctuation that a text gives is one node too many, also where it could stand in for a lost one.
 */
function droppedNodes(blocks: readonly Node[], known: ChangedTexts, next: ChangedTexts): Set<string> | null {
  const [own, before, after] = [countNodes(blocks), countNodes(known.parsed.children, known.falseSigns),
    countNodes(next.parsed.children, next.falseSigns)]
  const dropped = new Set<string>()
  let gain = known.falseSigns.size - next.falseSigns.size
  for (const key of new Set([...own.keys(), ...before.keys(), ...after.keys()])) {
    const [count, had, has] = [own.get(key) ?? 0, before.get(key) ?? 0, after.get(key) ?? 0]
    if (!STAND_INS.has(key) && has < Math.min(count, had)) dropped.add(key)
    gain += Math.abs(had - count) - Math.abs(has - count)
  }
  return gain >= 0 ? dropped : null
}

/** The inline nodes of `blocks` around a lost break, which ends their paragraph: no source gives them. */
function brokenWrappers(w: Writer, blocks: readonly Node[]): Node[] {
  return writtenNodes(blocks).filter((node) => !LEAVES.has(node.type) && isInlineParent(node) &&
    childNodes(node).some((child) => child.type === 'soft_break' && isLostWhole(w, child)))
}

const valueOf = (node: Node): string => node.type === 'text' ? node.value : ''

/**
 * C2-W-124: the `leaves` that take their escapes. One below a lost first marker reads as a line of a paragraph, whatever its
 * escapes, so it takes none where it reads back in its item.
 */
function leavesToEscape(w: Writer, steps: OwnEscapeSteps, leaves: readonly Node[], joined: ReadonlySet<Node>): readonly Node[] {
  return joined.size === 0 ? leaves
    : leaves.filter((leaf) => !(joined.has(leaf) && leaf.type === 'paragraph' && steps.readsBackInItem(w, leaf)))
}

/**
 * Null where `next` does not give more texts than `known`, or loses a text or node that it gave. Otherwise the nodes that
 * no source gives, of which `known` only seemed to give one: its mark stood around other content. `isJoined`: whether the leaves
 * read as lines of one paragraph, where a bracket can pair with one of another item and hide the texts between them.
 */
function brokenBeside(w: Writer, blocks: readonly Node[], known: ChangedTexts, next: ChangedTexts, isJoined: boolean): Node[] | null {
  // Of two equal texts either one can align, so their values count.
  const values = new Set([...known.texts].map(valueOf))
  if (next.texts.size > known.texts.size || [...next.texts].some((text) => !values.has(valueOf(text)))) return null
  // A text that changes still, as by a blank at its edge, can lose its smart punctuation at least.
  if (next.texts.size === known.texts.size && next.smart.size >= known.smart.size &&
    next.lostSigns.size >= known.lostSigns.size && !isJoined) return null
  const dropped = droppedNodes(blocks, known, next)
  if (dropped === null) return null
  const broken = dropped.size === 0 ? [] : brokenWrappers(w, blocks).filter((node) => dropped.has(keyOf(node)))
  const named = new Set(broken.map(keyOf))
  return [...dropped].every((key) => named.has(key)) ? broken : null
}

const spansIn = (nodes: readonly Node[]): number => writtenNodes(nodes).filter(({ type }) => CODE_LIKE.has(type)).length

/** A text of attribute blocks alone, which `write-live-text.ts` escapes. */
const ATTRIBUTE_TEXT = /^(?:\{[^{}]*\})+$/u
/** Nested brackets, which it escapes too, with the text of a link that they take. */
const NESTED_BRACKETS = /\[[^[\]]*\[/u

/** C2-W-088: whether `nodes` lost only breaks and blanks, which end no comparison of what stands beside them. */
function losesOnlyBlanks(w: Writer, nodes: readonly Node[]): boolean {
  const lost = nodes.filter((node) => w.lost.has(node))
  return lost.length > 0 && lost.every((node) => node.type === 'soft_break' ||
    (node.type === 'text' && (node.value === '' || /^[ \t]|\n/u.test(node.value))))
}

/**
 * The line blocks with a changed text and no report. A later step escapes the constructs of a live text and of one whose
 * backticks form a span, and reports a line, but none of them escapes smart punctuation. A text can also take a character
 * of the smart punctuation behind it, and reads back itself.
 */
function changedLeaves(w: Writer, blocks: readonly Node[], { texts, smart, lostSigns, parsed }: ChangedTexts): Node[] {
  const isStray = spansIn(parsed.children) > spansIn(blocks)
  return writtenNodes(blocks).filter((node) => {
    if (!LEAVES.has(node.type) || isLostWhole(w, node)) return false
    const nodes = writtenNodes(childNodes(node))
    const below = nodes.filter((each) => each.type === 'text')
    if (below.some((each) => smart.has(each)) || (below.length > 0 && nodes.some((each) => lostSigns.has(each)))) return true
    if (node.type === 'line' || (isStray && below.some(({ value }) => value.includes(CODE_MARK)))) return false
    const changed = below.filter((each) => texts.has(each))
    return changed.some(({ value }) => !ATTRIBUTE_TEXT.test(value)) &&
      (losesOnlyBlanks(w, nodes) || !changed.some(({ value }) => NESTED_BRACKETS.test(value)))
  })
}

/** C2-W-117: reports each text of `leaves` in `texts` that no loss of the text, or of a node around it, stands for. */
function reportChanged(w: Writer, blocks: readonly Node[], leaves: readonly Node[], texts: ReadonlySet<Node>): void {
  const reported = new Set(leaves)
  const pending: [node: Node, isIn: boolean][] = blocks.map((node) => [node, false])
  for (let entry = pending.pop(); entry !== undefined; entry = pending.pop()) {
    const [node, isAbove] = entry
    if (isLostWhole(w, node)) continue
    const isIn = isAbove || reported.has(node)
    if (isIn && texts.has(node)) lose(w, node, 'value')
    forEachSlot(node, (children, step) => {
      if (isWrittenBelow(node, step)) for (const child of children) pending.push([child, isIn])
    })
  }
}

/** The texts that take their escapes: the changed ones, and all beside smart punctuation that reads back as a text. */
function textsToEscape(leaves: readonly Node[], { texts, lostSigns }: ChangedTexts): ReadonlySet<Node> {
  if (lostSigns.size === 0) return texts
  const beside = leaves.map((leaf) => writtenNodes(childNodes(leaf))).filter((nodes) => nodes.some((node) => lostSigns.has(node)))
  return new Set([...texts, ...beside.flat().filter(({ type }) => type === 'text')])
}

/** C2-W-117: reports the smart punctuation that reads back as a text, as far as the lines give too few of its kind. */
function reportLostSigns(w: Writer, blocks: readonly Node[], { lostSigns, falseSigns, parsed }: ChangedTexts): void {
  if (lostSigns.size === 0) return
  const [own, read] = [countNodes(blocks), countNodes(parsed.children, falseSigns)]
  for (const node of writtenNodes(blocks).reverse()) {
    const key = keyOf(node)
    const missing = (own.get(key) ?? 0) - (read.get(key) ?? 0)
    if (!lostSigns.has(node) || missing <= 0) continue
    own.set(key, (own.get(key) ?? 0) - 1)
    if (!isLostWhole(w, node)) lose(w, node, null)
  }
}

/**
 * Writes the group once more with the escapes that its changed texts take alone, and reports those that still give smart punctuation.
 * False where no more of them read back, with the lines as they were.
 */
export function takeOwnEscapes(w: Writer, group: LossyGroup): boolean {
  const { steps, run, blocks, first, mark } = group
  const readCore = (node: Parameters<typeof coreReadback>[0]) => steps.readCore(node, w)
  const known = changedTexts(w, blocks, first, mark.entries, readCore)
  if (known === null) return false
  const joined = belowLostMarkers(w, blocks)
  const leaves = leavesToEscape(w, steps, changedLeaves(w, blocks, known), joined)
  if (leaves.length === 0) {
    reportLostSigns(w, blocks, known)
    return false
  }
  const saved = steps.saveGroup(w, 0)
  writeWithOwn(w, group, leaves, textsToEscape(leaves, known))
  // The same lines read as before, so another parse of them finds nothing.
  const isSame = w.lines.length === saved.lines.length && w.lines.every((line, at) => line === saved.lines[at])
  const next = isSame ? null : changedTexts(w, blocks, first, mark.entries, readCore)
  const isJoined = joined.size > 0 && leaves.every((leaf) => joined.has(leaf) || isBlankCrParagraph(leaf))
  const broken = next === null ? null : brokenBeside(w, blocks, known, next, isJoined)
  if (next === null || broken === null) {
    steps.restoreGroup(w, { ...saved, losses: markLosses(w) })
    reportChanged(w, blocks, leaves, known.smart)
    reportLostSigns(w, blocks, known)
    return false
  }
  for (const node of broken) lose(w, node, null)
  reportLostSigns(w, blocks, next)
  reportMovedText(w, blocks, first, mark.entries, readCore, run.compared ?? new Set(), known.texts)
  reportChanged(w, blocks, leaves, next.smart)
  return true
}
