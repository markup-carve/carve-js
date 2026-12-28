// C2-W-002, C2-W-117: a loss that every spelling has ends the repair of its group, also for the texts beside it. A text
// that does not read back there takes the escapes that it takes in its own line block, written without the lost parts.
import { childNodes, type DocumentNode, forEachSlot, isBreak, isInlineParent, type Node, type TextNode, withContent } from './ast.ts'
import type { writeBlocks } from './write-block-sequence.ts'
import type { coreReadback } from './write-extension-source.ts'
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

/** Whether a line comment takes what follows, up to the end of its line in the source (C2-I-024). */
interface LineRest {
  isTaken: boolean
}

/** `nodes` with one break for each run of them, as more end the line block. */
function heldBreaks(nodes: readonly Node[]): Node[] {
  return nodes.filter((node, at) => node.type !== 'soft_break' || nodes[at - 1]?.type !== 'soft_break')
}

/**
 * The nodes of a line block that a source holds. A wrapper that is lost, or that loses a mark to a line comment, gives its
 * content, whose breaks can end the line of that comment.
 */
function heldNodes(w: Writer, nodes: readonly Node[], rest: LineRest): Node[] {
  return nodes.flatMap((node): Node[] => {
    if (node.type === 'soft_break') rest.isTaken = false
    const isOpened = !rest.isTaken
    const children = heldNodes(w, childNodes(node), rest)
    const isWhole = isOpened && !rest.isTaken
    if (node.type === 'comment' && node.form === 'line') rest.isTaken = true
    if (children.length > 0 && (!isWhole || isLostWhole(w, node))) return children
    if (!isOpened || (node.type === 'text' && node.value === '')) return []
    if (node.type === 'text') return [node]
    return isLostWhole(w, node) ? children : [withContent(node, heldBreaks(children))]
  })
}

type Escapes = Map<TextNode, number[]>

/** A line block that stands alone, with the text of the tree and the place in it for each text that had to change. */
interface LoneLeaf {
  readonly leaf: Node
  readonly origins: ReadonlyMap<Node, { readonly text: TextNode, readonly shift: number }>
}

/** `text` without what the edges of its line and its line ends lose in every spelling, which would end the repair here too. */
function heldText(text: TextNode, isFirst: boolean, isLast: boolean): { value: string, shift: number } {
  let value = text.value.replace(/[\r\n]/gu, ' ')
  if (isLast) value = value.replace(/[ \t]+$/u, '')
  const held = isFirst ? value.replace(/^[ \t]+/u, '') : value
  return { value: held, shift: value.length - held.length }
}

/** `leaf` without its lost parts and the comment lines in front of it, as a paragraph that stands alone. */
function leafAlone(w: Writer, leaf: Node): LoneLeaf {
  const children = heldBreaks(heldNodes(w, childNodes(leaf), { isTaken: false }))
  while (children[0]?.type === 'soft_break' || (children[0]?.type === 'comment' && children[1]?.type === 'soft_break')) children.shift()
  if (children.at(-1)?.type === 'soft_break') children.pop()
  const origins = new Map<Node, { text: TextNode, shift: number }>()
  const alone = children.map((node, at) => {
    if (node.type !== 'text') return node
    const before = children[at - 1]
    const behind = children[at + 1]
    const { value, shift } = heldText(node, before === undefined || isBreak(before), behind === undefined || isBreak(behind))
    if (value === node.value) return node
    const text: TextNode = { type: 'text', value }
    origins.set(text, { text: node, shift })
    return text
  })
  return { leaf: withContent({ type: 'paragraph', children: [] }, alone), origins }
}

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
 * Null where `next` does not give more texts than `known`, or loses a text or node that it gave. Otherwise the nodes that
 * no source gives, of which `known` only seemed to give one: its mark stood around other content.
 */
function brokenBeside(w: Writer, blocks: readonly Node[], known: ChangedTexts, next: ChangedTexts): Node[] | null {
  // Of two equal texts either one can align, so their values count.
  const values = new Set([...known.texts].map(valueOf))
  if (next.texts.size > known.texts.size || [...next.texts].some((text) => !values.has(valueOf(text)))) return null
  // A text that changes still, as by a blank at its edge, can lose its smart punctuation at least.
  if (next.texts.size === known.texts.size && next.smart.size >= known.smart.size) return null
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

/**
 * The line blocks with a changed text and no report. A later step escapes the constructs of a live text and of one whose
 * backticks form a span, and reports a line, but none of them escapes smart punctuation.
 */
function changedLeaves(w: Writer, blocks: readonly Node[], { texts, smart, parsed }: ChangedTexts): Node[] {
  const isStray = spansIn(parsed.children) > spansIn(blocks)
  return writtenNodes(blocks).filter((node) => {
    if (!LEAVES.has(node.type) || isLostWhole(w, node)) return false
    const below = writtenNodes(childNodes(node)).filter((each) => each.type === 'text')
    if (below.some((each) => smart.has(each))) return true
    if (node.type === 'line' || (isStray && below.some(({ value }) => value.includes(CODE_MARK)))) return false
    const changed = below.filter((each) => texts.has(each))
    return changed.some(({ value }) => !ATTRIBUTE_TEXT.test(value)) && !changed.some(({ value }) => NESTED_BRACKETS.test(value))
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

/**
 * Writes the group once more with the escapes that its changed texts take alone, and reports those that still give smart punctuation.
 * False where no more of them read back, with the lines as they were.
 */
export function takeOwnEscapes(w: Writer, group: LossyGroup): boolean {
  const { steps, run, blocks, first, mark } = group
  const readCore = (node: Parameters<typeof coreReadback>[0]) => steps.readCore(node, w)
  const known = changedTexts(w, blocks, first, mark.entries, readCore)
  const leaves = known === null ? [] : changedLeaves(w, blocks, known)
  if (known === null || leaves.length === 0) return false
  const saved = steps.saveGroup(w, 0)
  writeWithOwn(w, group, leaves, known.texts)
  const next = changedTexts(w, blocks, first, mark.entries, readCore)
  const broken = next === null ? null : brokenBeside(w, blocks, known, next)
  if (next === null || broken === null) {
    steps.restoreGroup(w, { ...saved, losses: markLosses(w) })
    reportChanged(w, blocks, leaves, known.smart)
    return false
  }
  for (const node of broken) lose(w, node, null)
  reportMovedText(w, blocks, first, mark.entries, readCore, run.compared ?? new Set(), known.texts)
  reportChanged(w, blocks, leaves, next.smart)
  return true
}
