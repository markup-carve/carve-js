// C2-W-117: the comparison of a group with its parse does not go below a lost block, so a caption there is written once more
// alone, below a small block, and has the reports that it gets there.
import {
  type Block, captionOf, type CaptionNode, childNodes, type DocumentNode, isInlineParent, type Node, type ParagraphNode, type TableCellNode,
  type TextNode, writtenCaption,
} from './ast.ts'
import { addFinding, type Diagnostic, standIn } from './diagnostics.ts'
import { isJoinedCaption } from './write-flatten.ts'
import { contentOfLine, writtenInPlace, writesSource } from './write-line-end-cr.ts'
import { writtenNodes } from './write-own-escapes.ts'
import { resetRewriteCache } from './write-rewrites.ts'
import { logLoss, type LoggedLoss, type LossMark, markLosses, type Writer } from './write-state.ts'
import { type GroupSteps, hasRoom, writeGroupBesideLosses } from './write-without-losses.ts'
import { loseChangedTexts } from './write-text-losses.ts'
import type { WriterRun } from './write.ts'

/** Whether the caption is one text of plain words, which every source gives back. */
function isPlain(caption: CaptionNode): boolean {
  const [block, ...others] = caption.children
  if (block?.type !== 'paragraph' || others.length > 0 || block.children.length !== 1) return false
  const text = block.children[0]!
  if (text.type !== 'text' || !/^[A-Za-z0-9]+(?: [A-Za-z0-9]+)*$/u.test(text.value)) return false
  const isBare = (node: Node, content: string): boolean =>
    Object.keys(node).every((key) => key === 'type' || key === 'pos' || key === content)
  return isBare(caption, 'children') && isBare(block, 'children') && isBare(text, 'value')
}

/** A caption below a lost block. */
interface LostCaption {
  readonly caption: CaptionNode
  /** The block that it stands below. */
  readonly host: Node
  /** The written block that holds the host, if any. */
  readonly holder: Node | null
}

/** Where a block stands: whether below a lost block, and the written one that holds it. */
interface Place {
  readonly isBelow: boolean
  readonly holder: Node | null
}

/** The captions of `group` below a lost block that can lose something. */
function captionsBelowLost(w: Writer, group: readonly Node[]): LostCaption[] {
  const found: LostCaption[] = []
  const pending = group.map((node): [Node, Place] => [node, { isBelow: false, holder: null }])
  for (let entry = pending.pop(); entry !== undefined; entry = pending.pop()) {
    const [host, { isBelow, holder }] = entry
    const inPlace = writtenInPlace(w, host)
    const caption = inPlace === null ? writtenCaption(host) : captionOf(host)
    if (isBelow && caption !== undefined && caption.children.length > 0 && !isPlain(caption)) found.push({ caption, host, holder })
    if (host.type === 'table' || isInlineParent(host) || (inPlace === null && writesSource(host))) continue
    const place = { isBelow: isBelow || inPlace !== null, holder: inPlace === null ? host : holder }
    for (const child of inPlace ?? childNodes(host)) pending.push([child, place])
  }
  return found.reverse()
}

const textOf = (value: string): TextNode => ({ type: 'text', value })

/** A block of the type of `host` with little content and `caption` below it. */
function hostOf(host: Node, caption: CaptionNode): Block {
  const image = (): ParagraphNode => ({ type: 'paragraph', role: 'image', children: [{ type: 'image', src: 'a', alt: 'a' }] })
  if (host.type === 'block_quote') return { type: 'block_quote', caption, children: [{ type: 'paragraph', children: [textOf('a')] }] }
  if (host.type === 'code_block' || host.type === 'block_extension') return { type: 'code_block', value: 'a\n', caption }
  if (host.type === 'figure_group') return { type: 'figure_group', caption, children: [image()] }
  if (host.type === 'paragraph') return { ...image(), caption }
  const cell: TableCellNode = { type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children: [textOf('a')] }] }
  return {
    type: 'table', columns: [{ type: 'table_column' }], caption,
    children: [{ type: 'table_body', children: [{ type: 'table_row', children: [cell] }] }],
  }
}

/** `block` in a block that ends as `holder` does: with a line of its own only where that is no item and no quote. */
function heldBy(holder: Node, block: Block): Block {
  if (holder.type === 'block_quote') return { type: 'block_quote', children: [block] }
  if (holder.type !== 'list_item') return { type: 'div', children: [block] }
  return { type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight', children: [{ type: 'list_item', children: [block] }] }
}

/** The document `document` with the caption as its only content that can be lost. */
function documentOf(document: DocumentNode, { caption, host, holder }: LostCaption): DocumentNode {
  const block = hostOf(host, caption)
  return { ...document, children: [holder === null ? block : heldBy(holder, block)] }
}

/** The content of a line without its escapes, as a text of the group can take more of them later. */
const unescaped = (line: string): string => contentOfLine(line).replaceAll('\\', '')

/** The lines of the only caption of `lines`, behind its block and in front of the end of the one around it. */
function captionLines(lines: readonly string[], { holder }: LostCaption): string[] {
  const read = lines.map(unescaped)
  return read.slice(read.findIndex((line) => line.startsWith('^'))).filter((line) => holder === null || line !== ':::')
}

/** What was reported behind a mark: the entries with their nodes, and the log that takes them back. */
interface Reports {
  readonly entries: readonly (readonly [Diagnostic, Node | null])[]
  readonly log: readonly LoggedLoss[]
}

function reportsBehind(w: Writer, mark: LossMark): Reports {
  return {
    entries: w.losses.entries.slice(mark.entries).map((entry, at) => [entry, w.losses.nodes[mark.entries + at] ?? null] as const),
    log: w.lossLog.slice(mark.log),
  }
}

function report(w: Writer, { entries, log }: Reports): void {
  for (const [entry, node] of entries) addFinding(w.losses, node, entry)
  for (const [node, map, item] of log) logLoss(w, [node, map, item] as LoggedLoss)
}

/** The reports for which `holds` is true. */
function reportsOf({ entries, log }: Reports, holds: (node: Node | null) => boolean): Reports {
  const isHeld = (node: Node | null): boolean => holds(node === null ? null : standIn(node))
  return { entries: entries.filter(([, node]) => isHeld(node)), log: log.filter(([node]) => isHeld(node)) }
}

/** A written group of the blocks from `from` up to `end`, with its losses behind `mark`. */
interface LossyGroup {
  readonly steps: GroupSteps
  readonly run: WriterRun
  readonly document: DocumentNode
  readonly from: number
  readonly end: number
  readonly mark: LossMark
}

/** Writes `caption` alone and returns its reports. Null where its lines are not among those of the group. */
function reportsAlone(w: Writer, { steps, run, document, mark }: LossyGroup, lost: LostCaption,
  lines: ReadonlySet<string>): Reports | null {
  const alone = documentOf(document, lost)
  const stats = { ...run.stats, differences: [], work: [] }
  const compared = new Set<Node>()
  writeGroupBesideLosses(w, { steps, run: { ...run, path: 'plan', stats, compared }, document: alone, from: 0, first: false })
  if (steps.refused(w) || !captionLines(w.lines, lost).every((line) => lines.has(line))) return null
  // The loss of blocks that are written as one text covers what else changed in them.
  if (!isJoinedCaption(lost.caption)) loseChangedTexts(w, alone, `${w.lines.join('\n')}\n`, compared)
  const own = new Set<Node | null>(writtenNodes([lost.caption]))
  return reportsOf(reportsBehind(w, mark), (node) => own.has(node))
}

/** `nodes` with the nodes that `reports` name and `before` does not. */
function addNew(nodes: ReadonlySet<Node> | undefined, before: Reports, reports: readonly Reports[]): Set<Node> {
  const known = new Set(before.entries.map(([, node]) => node))
  const added = reports.flatMap(({ entries }) => entries.map(([, node]) => node))
    .filter((node) => node !== null && !known.has(node)) as Node[]
  return new Set([...nodes ?? [], ...added.map(standIn)])
}

/** Gives each caption below a lost block of the group the reports that it has outside of that block. */
export function loseCaptions(w: Writer, group: LossyGroup): void {
  const { steps, run, document, from, end, mark } = group
  const blocks = document.children.slice(from, end)
  const captions = captionsBelowLost(w, blocks)
  if (captions.length === 0) return
  const lines = new Set(w.lines.map(unescaped))
  const before = reportsBehind(w, mark)
  const saved = steps.saveGroup(w, end)
  const early = { ...steps.saveEarlyState(w), losses: mark }
  const parts = [...w.captionParts.values()].map((entry) => [entry, entry.part] as const)
  const alone: Reports[] = []
  const replaced = new Set<Node | null>()
  for (const lost of captions) {
    if (!hasRoom(w, steps, 0)) break
    steps.restoreEarlyState(w, early)
    resetRewriteCache()
    const reports = reportsAlone(w, group, lost, lines)
    if (reports === null) continue
    alone.push(reports)
    for (const node of writtenNodes([lost.caption])) replaced.add(node)
  }
  steps.restoreEarlyState(w, early)
  resetRewriteCache()
  report(w, reportsOf(before, (node) => !replaced.has(node)))
  for (const reports of alone) report(w, reports)
  run.inCaptions = addNew(run.inCaptions, before, alone)
  for (const [entry, part] of parts) entry.part = part
  steps.restoreGroup(w, { ...saved, losses: markLosses(w) })
}
