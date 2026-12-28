// C2-W-002, C2-W-117: a loss that every spelling has ends the repair of its group, also for the texts beside it. A text
// that does not read back there takes the escapes that it takes in its own line block, written without the lost parts.
import { childNodes, type DocumentNode, forEachSlot, type Node, type TextNode, withContent } from './ast.ts'
import type { writeBlocks } from './write-block-sequence.ts'
import type { coreReadback } from './write-extension-source.ts'
import { type ChangedTexts, changedTexts, reportMovedText } from './write-moved-text.ts'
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
  readonly restoreGroup: typeof restoreGroup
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

/** The nodes of a line block that a source holds: a lost wrapper gives its content, and a run of breaks gives one. */
function heldNodes(w: Writer, nodes: readonly Node[]): Node[] {
  const held = nodes.flatMap((node): Node[] => {
    if (node.type === 'text') return node.value === '' ? [] : [node]
    const children = heldNodes(w, childNodes(node))
    return isLostWhole(w, node) ? children : [withContent(node, children)]
  })
  return held.filter((node, at) => node.type !== 'soft_break' || (at > 0 && held[at - 1]?.type !== 'soft_break'))
}

/** `leaf` without its lost parts and the comment lines in front of it, as a paragraph that stands alone. */
function leafAlone(w: Writer, leaf: Node): Node {
  const children = heldNodes(w, childNodes(leaf))
  while (children[0]?.type === 'soft_break' || (children[0]?.type === 'comment' && children[1]?.type === 'soft_break')) children.shift()
  if (children.at(-1)?.type === 'soft_break') children.pop()
  return withContent({ type: 'paragraph', children: [] }, children)
}

type Escapes = Map<TextNode, number[]>

/** The escapes that the texts of `leaf` take where it stands alone. The writer state is as before. */
function escapesAlone(w: Writer, { steps, run, document }: LossyGroup, leaf: Node): Escapes {
  const saved = steps.saveGroup(w, 0)
  const { stats } = run
  const alone = withContent(document, [leafAlone(w, leaf)])
  if (alone.type !== 'document') return new Map()
  resetRewriteCache()
  w.probes.clear()
  w.escapes = new Map()
  steps.writeShieldedGroup(w, { ...run, stats: { ...stats, differences: [], work: [] }, compared: new Set() }, alone, 0, false)
  const taken: Escapes = steps.refused(w) ? new Map<TextNode, number[]>() : w.escapes
  steps.restoreGroup(w, saved)
  return taken
}

/** `escapes` with those that `added` has for `texts`. */
function withEscapes(escapes: Escapes, added: Escapes, texts: ReadonlySet<Node>): Escapes {
  const all = new Map(escapes)
  for (const [text, offsets] of added) {
    if (!texts.has(text)) continue
    all.set(text, [...new Set([...all.get(text) ?? [], ...offsets])].sort((a, b) => a - b))
  }
  return all
}

/** How far the nodes of `read` are from `counts`, over all types. */
function distance(read: readonly Node[], counts: ReadonlyMap<string, number>): number {
  const found = countTypes(read)
  return [...new Set([...found.keys(), ...counts.keys()])]
    .reduce((total, type) => total + Math.abs((found.get(type) ?? 0) - (counts.get(type) ?? 0)), 0)
}

function countTypes(nodes: readonly Node[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const { type } of writtenNodes(nodes)) if (type !== 'text') counts.set(type, (counts.get(type) ?? 0) + 1)
  return counts
}

const valueOf = (node: Node): string => node.type === 'text' ? node.value : ''

/** Whether `next` gives more texts than `known`, loses none that it gave and has no more nodes that `blocks` do not have. */
function isCloser(blocks: readonly Node[], known: ChangedTexts, next: ChangedTexts): boolean {
  // Of two equal texts either one can align, so their values count.
  const values = new Set([...known.texts].map(valueOf))
  if (next.texts.size >= known.texts.size || [...next.texts].some((text) => !values.has(valueOf(text)))) return false
  const counts = countTypes(blocks)
  return distance(next.parsed.children, counts) <= distance(known.parsed.children, counts)
}

const spansIn = (nodes: readonly Node[]): number => writtenNodes(nodes).filter(({ type }) => CODE_LIKE.has(type)).length

/** A text of attribute blocks alone, or of nested brackets, which `write-live-text.ts` escapes. */
const LIVE_TEXT = /^(?:\{[^{}]*\})+$|\[[^[\]]*\[/u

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
    return below.some((each) => texts.has(each) && !LIVE_TEXT.test(each.value))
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
  const losses = keepLosses(w, mark)
  for (const leaf of leaves) w.escapes = withEscapes(w.escapes, escapesAlone(w, group, leaf), known.texts)
  steps.resetLines(w)
  steps.writeBlocks(w, blocks, '', 0, false)
  rollBackLosses(w, mark)
  losses()
  const next = changedTexts(w, blocks, first, mark.entries, readCore)
  const isTaken = next !== null && isCloser(blocks, known, next)
  if (isTaken) reportMovedText(w, blocks, first, mark.entries, readCore, run.compared ?? new Set())
  else steps.restoreGroup(w, { ...saved, losses: markLosses(w) })
  reportChanged(w, blocks, leaves, isTaken ? next.smart : known.smart)
  return isTaken
}
