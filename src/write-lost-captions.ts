// C2-W-117: the comparison of a group with its parse does not go below a lost block, and in a container not behind one, so a
// caption there is written once more alone, below a small block, and has the reports that it gets there.
import {
  type Block, captionOf, type CaptionNode, childNodes, type DivNode, type DocumentNode, isInlineParent, type Node,
  type ParagraphNode, type TableCellNode, type TextNode, withoutCaption, writtenCaption,
} from './ast.ts'
import { pushAll } from './arrays.ts'
import { addFinding, type Diagnostic, standIn } from './diagnostics.ts'
import { HARD_BREAKS_CLASS } from './tree-tables.ts'
import { isHardBreakDiv, usesHardBreakOpener } from './write-hard-break-div.ts'
import { contentOfLine, hasLineEndCrs, writtenInPlace, writesSource } from './write-line-end-cr.ts'
import { writtenNodes } from './write-own-escapes.ts'
import { parseChunk } from './write-readback.ts'
import { resetRewriteCache } from './write-rewrites.ts'
import { isJoinedCaption, isLostWhole, logLoss, type LoggedLoss, type LossMark, markLosses, type Writer } from './write-state.ts'
import { type GroupSteps, hasRoom, writeGroupBesideLosses } from './write-without-losses.ts'
import { loseChangedTexts } from './write-text-losses.ts'
import type { WriterRun } from './write.ts'

/** Whether the caption is one text of plain words, which every source gives back. */
function isPlain(caption: CaptionNode): boolean {
  const [block, ...others] = caption.children
  if (block?.type !== 'paragraph' || others.length > 0 || block.children.length !== 1) return false
  const [text] = block.children
  if (text?.type !== 'text' || !/^[A-Za-z0-9]+(?: [A-Za-z0-9]+)*$/u.test(text.value)) return false
  const isBare = (node: Node, content: string): boolean =>
    Object.keys(node).every((key) => key === 'type' || key === 'pos' || key === content)
  return isBare(caption, 'children') && isBare(block, 'children') && isBare(text, 'value')
}

/** A caption of a written block. */
interface LostCaption {
  readonly caption: CaptionNode
  /** The block that it stands below. */
  readonly host: Node
  readonly place: Place
}

/** Where a block stands. */
interface Place {
  /** Whether a lost block is around it. */
  readonly isBelow: boolean
  /** The written block that holds it, if any. */
  readonly holder: Node | null
  /** The form of the `hardbreaks` div around it, in which each line end is a hard break. */
  readonly hardBreaks: 'opener' | 'class' | null
}

/** The form of the `hardbreaks` div around the content of `node`, which stands at `place`. */
function hardBreaksIn(w: Writer, node: Node, { hardBreaks }: Place): Place['hardBreaks'] {
  if (hardBreaks === 'opener' || !isHardBreakDiv(node)) return hardBreaks
  return usesHardBreakOpener(w, node) ? 'opener' : 'class'
}

/** The captions of `group` in document order. */
function captionsOf(w: Writer, group: readonly Node[]): LostCaption[] {
  const found: LostCaption[] = []
  const pending = group.map((node): [Node, Place] => [node, { isBelow: false, holder: null, hardBreaks: null }])
  for (let entry = pending.pop(); entry !== undefined; entry = pending.pop()) {
    const [host, around] = entry
    const { isBelow, holder } = around
    const inPlace = writtenInPlace(w, host)
    const caption = inPlace === null ? writtenCaption(host) : captionOf(host)
    if (caption !== undefined) found.push({ caption, host, place: around })
    if (host.type === 'table' || isInlineParent(host) || (inPlace === null && writesSource(host))) continue
    const place: Place = {
      isBelow: isBelow || inPlace !== null, holder: inPlace === null ? host : holder, hardBreaks: hardBreaksIn(w, host, around),
    }
    for (const child of inPlace ?? childNodes(host)) pending.push([child, place])
  }
  return found.reverse()
}

/** A caption that can have lost something without a report. */
interface OpenCaption extends LostCaption {
  /** What the lines of the group give for it, where that is known. */
  readonly read: CaptionNode | null
  /** The caption and its block, as far as they are reported and `read` and the block around it still give them. */
  readonly given: readonly Node[]
}

/** Whether something was lost behind `mark` that stands outside of the content of `captions`: the comparison can have stopped there. */
function losesOutside(w: Writer, mark: LossMark, blocks: readonly Node[], captions: readonly LostCaption[]): boolean {
  const lost = w.losses.nodes.slice(mark.entries).map((node) => node === null ? null : standIn(node))
  // One node can stand at several places.
  const outside = new Map(lost.map((node) => [node, 0]))
  const count = (nodes: readonly Node[], by: number): void => {
    for (const node of writtenNodes(nodes)) {
      const place = standIn(node)
      const known = outside.get(place)
      if (known !== undefined) outside.set(place, known + by)
    }
  }
  count(blocks, 1)
  // A lost node that stands nowhere in the blocks is one that the writer made.
  if (lost.some((node) => node === null || outside.get(node) === 0)) return true
  for (const { caption } of captions) count(caption.children, -1)
  return lost.some((node) => outside.get(node) !== 0)
}

/** The captions of the group below a lost block, and those in a container that do not read back or whose reading is not known. */
function openCaptions(w: Writer, { steps, document, from, first, end, mark }: LossyGroup): OpenCaption[] {
  const blocks = document.children.slice(from, end)
  const all = captionsOf(w, blocks)
  const canLose = ({ caption, place }: LostCaption): boolean =>
    (place.isBelow || place.holder !== null) && caption.children.length > 0 && !isPlain(caption)
  if (!all.some(canLose) || !losesOutside(w, mark, blocks, all)) return []
  const before = w.work.chars
  const read = captionsOf(w, parseChunk(w, `${first && !w.blankFirst ? '' : '\n'}${w.lines.join('\n')}\n`).children)
  w.work.spent += w.work.chars - before
  const crEnds = hasLineEndCrs(w)
  const isEqual = (node: Node, other: Node): boolean => steps.groupEqual(w, [node], [other], crEnds)
  return all.flatMap((lost, at): OpenCaption[] => {
    if (!canLose(lost)) return []
    // Only where each caption has one in the parse does the order tell which.
    const other = lost.place.isBelow || read.length !== all.length ? undefined : read[at]
    if (other === undefined) return [{ ...lost, read: null, given: [] }]
    const { caption, host } = lost
    if (isEqual(caption, other.caption)) return []
    const isHostGiven = w.lost.has(host) && isEqual(withoutCaption(host), withoutCaption(other.host))
    return [{ ...lost, read: other.caption, given: [...w.lost.has(caption) ? [caption] : [], ...isHostGiven ? [host] : []] }]
  })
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
function documentOf(w: Writer, document: DocumentNode, { caption, host, place: { holder, hardBreaks } }: LostCaption): DocumentNode {
  const block = hostOf(host, caption)
  const held = holder === null ? block : heldBy(holder, block)
  if (hardBreaks === null) return { ...document, children: [held] }
  const div: DivNode = { type: 'div', attrs: { classes: [HARD_BREAKS_CLASS] }, children: [held] }
  // The div has the form of the one in the tree, whatever stands in it here.
  w.softBreakDivs.set(div, hardBreaks === 'class')
  return { ...document, children: [div] }
}

/** The content of a line without its escapes, as a text of the group can take more of them later. */
const unescaped = (line: string): string => contentOfLine(line).replaceAll('\\', '')

/** The lines of the only caption of `lines`, behind its block and in front of the end of the one around it. */
function captionLines(lines: readonly string[], { place: { holder } }: LostCaption): string[] {
  const read = lines.map(unescaped)
  return read.slice(read.findIndex((line) => line.startsWith('^'))).filter((line) => holder === null || !/^:{3,}$/u.test(line))
}

type Report = readonly [Diagnostic, Node | null]

/** What was reported behind a mark: the entries with their nodes, and the log that takes them back. */
interface Reports {
  readonly entries: readonly Report[]
  readonly log: readonly LoggedLoss[]
}

/** The reports of a caption that was written alone. */
interface CaptionReports extends Reports {
  /** The nodes whose reports of the group these ones stand for. */
  readonly replaced: ReadonlySet<Node | null>
}

function reportsBehind(w: Writer, mark: LossMark): Reports {
  return {
    entries: w.losses.entries.slice(mark.entries).map((entry, at): Report => [entry, w.losses.nodes[mark.entries + at] ?? null]),
    log: w.lossLog.slice(mark.log),
  }
}

/** Reports `entries`, except what a caption that shares nodes with this one has reported. */
function report(w: Writer, { entries, log }: Reports): void {
  const isReported = (entry: Diagnostic, node: Node | null): boolean =>
    node !== null && w.lost.holds(node, w.losses.steps?.get(entry)?.slice(1) ?? null)
  for (const [entry, node] of entries.filter(([entry, node]) => !isReported(entry, node))) addFinding(w.losses, node, entry)
  for (const loss of log) if (loss[1] !== 'place' || !w.lost.holds(loss[0], loss[2])) logLoss(w, loss)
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
  /** Whether the group can open the document. */
  readonly first: boolean
  readonly end: number
  readonly mark: LossMark
}

/** The nodes that `reports` name, with the texts of their lost paragraphs that `write-diagnostics.ts` names for a line feed. */
function namedBy({ entries }: Reports): Set<Node | null> {
  const named = entries.map(([, node]) => node === null ? null : standIn(node))
  const texts = entries.flatMap(([{ code }, node]) => node?.type !== 'paragraph' || code !== 'structure-unspellable' ? []
    : writtenNodes([standIn(node)]).filter((each) => each.type === 'text' && each.value.includes('\n')))
  return new Set([...named, ...texts.map(standIn)])
}

/** Runs `action` with the losses behind `mark` alone, as it reads all of them and would else read those of the whole document. */
function besideOwnLosses(w: Writer, mark: LossMark, action: () => void): void {
  const { entries, nodes } = w.losses
  w.losses.entries = entries.splice(mark.entries)
  w.losses.nodes = nodes.splice(mark.entries)
  action()
  pushAll(entries, w.losses.entries)
  pushAll(nodes, w.losses.nodes)
  Object.assign(w.losses, { entries, nodes })
}

/** Whether the caption that was written alone reads as in the group. With other escapes it can lose more there, as a whole. */
function readsAsInGroup(w: Writer, { groupEqual }: GroupSteps, { read }: OpenCaption): boolean {
  const [alone] = captionsOf(w, parseChunk(w, `\n${w.lines.join('\n')}\n`).children)
  return read !== null && alone !== undefined && groupEqual(w, [read], [alone.caption])
}

/** Writes `caption` alone and returns its reports. Null where its lines are not among those of the group, or where they tell nothing. */
function reportsAlone(w: Writer, { steps, run, document, mark }: LossyGroup, lost: OpenCaption,
  lines: ReadonlySet<string>): CaptionReports | null {
  const alone = documentOf(w, document, lost)
  const stats = { ...run.stats, differences: [], work: [] }
  const compared = new Set<Node>()
  writeGroupBesideLosses(w, { steps, run: { ...run, path: 'plan', stats, compared }, document: alone, from: 0, first: false })
  if (steps.refused(w) || !captionLines(w.lines, lost).every((line) => lines.has(line))) return null
  const given = lost.given.length > 0 && readsAsInGroup(w, steps, lost) ? lost.given : []
  // The loss of blocks that are written as one text covers what else changed in them.
  if (!isJoinedCaption(lost.caption)) {
    besideOwnLosses(w, mark, () => { loseChangedTexts(w, alone, `${w.lines.join('\n')}\n`, compared) })
  }
  const own = new Set<Node | null>(writtenNodes([lost.caption]).map(standIn))
  const reports = reportsBehind(w, mark)
  const found = reportsOf(reports, (node) => own.has(node))
  if (!lost.place.isBelow) {
    // The comparison can have reached this caption, so what it reported in there stays.
    if (found.entries.length === 0) return null
    return { ...found, replaced: new Set([...namedBy(found), ...given]) }
  }
  // A report on what is around the caption stands for losses in it that have none of their own. That of the caption covers them.
  const isWhole = found.entries.length === reports.entries.length || isLostWhole(w, lost.caption)
  return { ...found, replaced: isWhole ? own : namedBy(found) }
}

/** Adds the nodes that `reports` name and `before` does not to those that only their caption names. */
function addInCaptions(run: WriterRun, before: Reports, reports: readonly Reports[]): void {
  const known = new Set(before.entries.map(([, node]) => node === null ? null : standIn(node)))
  const nodes = run.inCaptions ??= new Set()
  for (const { entries } of reports) {
    for (const [, node] of entries) if (node !== null && !known.has(standIn(node))) nodes.add(standIn(node))
  }
}

/** Gives each caption below a lost block of the group, or behind one, the reports that it has outside of that block. */
export function loseCaptions(w: Writer, group: LossyGroup): void {
  const { steps, run, end, mark } = group
  const captions = openCaptions(w, group)
  if (captions.length === 0) return
  const lines = new Set(w.lines.map(unescaped))
  const before = reportsBehind(w, mark)
  const saved = steps.saveGroup(w, end)
  const early = { ...steps.saveEarlyState(w), losses: mark }
  const written = captions.flatMap(({ caption }) => caption.children.flatMap((block) => w.captionParts.get(block) ?? []))
  const parts = new Map(written.map((entry) => [entry, entry.part]))
  const alone: Reports[] = []
  const replaced = new Set<Node | null>()
  for (const lost of captions) {
    if (!hasRoom(w, steps, 0)) break
    steps.restoreEarlyState(w, early)
    resetRewriteCache()
    const reports = reportsAlone(w, group, lost, lines)
    if (reports === null) continue
    alone.push(reports)
    for (const node of reports.replaced) replaced.add(node)
  }
  steps.restoreEarlyState(w, early)
  resetRewriteCache()
  report(w, reportsOf(before, (node) => !replaced.has(node)))
  for (const reports of alone) report(w, reports)
  addInCaptions(run, before, alone)
  for (const [entry, part] of parts) entry.part = part
  steps.restoreGroup(w, { ...saved, losses: markLosses(w) })
}
