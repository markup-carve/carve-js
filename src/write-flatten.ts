// C2-W-012, C2-W-117: blocks in a caption or a table cell have no spelling, so the writer writes their text. The slot
// holds that text as one paragraph while the writer runs, so it gets the escapes of any other content, and its own
// blocks after it.
import {
  type CaptionNode, childNodes, type DocumentNode, forEachSlot, type Inline, INLINE_PARENTS, isBreak, isInlineParent,
  isQualifiedExtension, type Node, nodeAt, type ParagraphNode, type TableCellNode, type TableNode, type TextNode,
} from './ast.ts'
import { pushAll } from './arrays.ts'
import type { Diagnostic } from './diagnostics.ts'
import { isLostWhole, lose, markJoinedCaption, type RepairWriter, type Writer } from './write-state.ts'
import { omittedPair, writesFallback } from './write-pairs.ts'
import { isWrittenSlot } from './write-source-places.ts'
import { breaksPastLimit } from './write-cell-limit.ts'
import { rowStart } from './write-cell-breaks.ts'
import { lostBreaks } from './write-cell-read.ts'
import { dropLineStarts, isPlainLines, lineStarts } from './write-line-starts.ts'
import { splitCellMarks, type SplitMarks } from './write-cell-marks.ts'
import { isInlineNode } from './write-inline.ts'

const INLINE_ONLY: ReadonlySet<string> = new Set(INLINE_PARENTS)

type Slot = CaptionNode | TableCellNode
type FlattenWriter = RepairWriter & Pick<Writer, 'captionParts' | 'delimitedTables' | 'wrapStarts' | 'wrapPoints' | 'lineBlanks'>

interface Run {
  /**
   * The node of the tree for each node that stands in a slot in its place, which a loss is reported at. Null for text,
   * whose loss is that of the block around it, which has its own report.
   */
  origins: Map<Node, Node | null>
  lost: [Node, string | null][]
  /** The table whose nodes are read. */
  table: TableNode | null
  /** The texts of flattened cells that hold a line feed, by the table, since only a delimited one can hold it. */
  lineFeeds: Map<TableNode, TextNode[]>
  undo: (() => void)[]
  /** The cells that may hold a break. */
  broken: Set<Node>
}

function made<T extends Node>(run: Run, node: T, origin: Node | null): T {
  run.origins.set(node, origin)
  return node
}

/** The text of a verbatim block on one line. */
function oneLine(value: string): string {
  return value.replace(/[ \t\r\n]+/gu, ' ').replace(/^ | $/gu, '')
}

/** A line comment ends its line, so what follows it starts the next one. */
function endsLine(node: Node): boolean {
  return isBreak(node) || (node.type === 'comment' && node.form !== 'braced')
}

/** C2-W-012: the contents of former blocks with a space between them. */
function join(run: Run, parts: readonly (readonly Inline[])[]): Inline[] {
  const out: Inline[] = []
  for (const part of parts) {
    if (part.every((node) => node.type === 'text' && node.value === '')) continue
    const last = out.at(-1)
    if (last !== undefined && !isBreak(last)) {
      out.push(endsLine(last) ? made(run, { type: 'soft_break' }, null) : { type: 'text', value: ' ' })
    }
    for (const node of part) out.push(node)
  }
  return out
}

function verbatim(run: Run, node: Node): Inline[] {
  if (node.type === 'code_block') return [{ type: 'text', value: oneLine(node.value) }]
  if (node.type === 'raw_block') return [made(run, { type: 'raw_inline', format: node.format, value: oneLine(node.value) }, node)]
  return []
}

/** The parts of `node` in the order a page shows them: its label and title, the caption of a table, its content, its caption. */
function parts(run: Run, node: Node): Inline[][] {
  const out: Inline[][] = []
  if ('groupLabel' in node && node.groupLabel !== undefined) out.push([made<TextNode>(run, { type: 'text', value: node.groupLabel }, null)])
  if ('title' in node && node.title !== undefined) out.push(node.title)
  const caption = 'caption' in node ? node.caption : undefined
  if (caption !== undefined && node.type === 'table') out.push(nested(run, caption))
  if (INLINE_ONLY.has(node.type)) out.push(childNodes(node) as Inline[])
  else out.push(verbatim(run, node), join(run, blocksOf(node).map((child) => nested(run, child))))
  if (caption !== undefined && node.type !== 'table') out.push(nested(run, caption))
  return out
}

/** C2-A-175: an extension is its fallback. */
function blocksOf(node: Node): readonly Node[] {
  return node.type === 'block_extension' ? node.fallback : childNodes(node)
}

/** The content of a block below the slot. A line comment would take the block behind it, so it is left out. */
function nested(run: Run, node: Node): Inline[] {
  if (isInlineNode(node) && (node.type !== 'comment' || node.form === 'braced')) return [node as Inline]
  run.lost.push([node, null])
  return node.type === 'comment' ? [] : join(run, parts(run, node))
}

/** Whether the writer writes nothing for `node` but a blank. C2-W-116: formatting needs content. */
function isBlank(node: Inline): boolean {
  if (node.type === 'text') return node.attrs === undefined && /^[ \t\r\n]*$/u.test(node.value)
  if (node.type === 'soft_break') return node.attrs === undefined
  if (node.type === 'small_caps') return node.children.every(isBlank)
  if (node.type === 'inline_extension') return writesFallback(node) && (node.fallback ?? node.children).every(isBlank)
  return omittedPair(node)
}

/** Whether source can hold the blocks of the slot as they are. C2-B-146: a caption line needs content. */
function isSpelled(slot: Slot): boolean {
  if (slot.children.length !== 1) return slot.children.length === 0
  const block = slot.children[0]!
  if (slot.type === 'table_cell') return block.type === 'cell_paragraph'
  return block.type === 'paragraph' && block.caption === undefined && !block.children.every(isBlank)
}

/**
 * Whether `diagnostics` report a cell whose blocks are written as their text. Each write of `document` does that, by any
 * path, so none is free of losses.
 */
export function losesCellBlocks(document: DocumentNode, diagnostics: readonly Diagnostic[]): boolean {
  return diagnostics.some(({ code, path }) => {
    const node = code === 'structure-unspellable' && path !== undefined ? nodeAt(document, path) : null
    return node?.type === 'table_cell' && !isSpelled(node)
  })
}

function flatten(run: Run, slot: Slot): Inline[] {
  const blocks: readonly Node[] = slot.children
  const sole = blocks.length === 1
  if (slot.type === 'table_cell' || !sole) run.lost.push([slot, null])
  if (slot.type === 'caption') {
    for (const block of blocks) {
      if (block.type !== 'paragraph') run.lost.push([block, null])
      else if (sole && block.role !== undefined) run.lost.push([block, 'role'])
    }
  }
  return join(run, blocks.map((block) => join(run, parts(run, block))))
}

/** C2-I-102: the content of a cell stands on one line, so what ends a line there is a space after `text`. */
function lineEndValue(run: Run, node: Inline, text: TextNode | null): string {
  if (!isBreak(node)) run.lost.push([node, null])
  else if (node.attrs !== undefined) run.lost.push([node, 'attrs'])
  return text?.value.endsWith(' ') === true ? '' : ' '
}

/** Keeps the texts of the tree in a cell whose line feed only a delimited table can hold. */
function noteLineFeeds(run: Run, nodes: readonly Inline[], inCell: boolean): void {
  if (!inCell || run.table === null) return
  const texts = run.lineFeeds.get(run.table) ?? []
  for (const node of nodes) {
    if (node.type === 'text' && node.value.includes('\n') && !run.origins.has(node)) texts.push(node)
  }
  if (texts.length > 0) run.lineFeeds.set(run.table, texts)
}

/** The content as a parse gives it: one node for each run of text. */
function asParsed(run: Run, nodes: readonly Inline[], inCell: boolean): Inline[] {
  const out: Inline[] = []
  let text: TextNode | null = null
  noteLineFeeds(run, nodes, inCell)
  for (const node of nodes) {
    const plain: string | null = node.type === 'text' && node.attrs === undefined ? node.value : null
    const value: string | null = inCell && endsLine(node) ? lineEndValue(run, node, text) : plain
    if (value !== null && text !== null) text.value += value
    else if (value !== null) out.push(text = made<TextNode>(run, { type: 'text', value }, null))
    else {
      text = null
      out.push(isInlineParent(node) ? made(run, { ...node, children: asParsed(run, node.children, inCell) } as Inline, node) : node)
    }
  }
  return out
}

/** Takes the spaces off both ends of `content`, whose texts are the pass's own. */
function trimEdges(run: Run, content: Inline[]): Inline[] {
  const first = content[0]
  if (first?.type === 'text' && run.origins.has(first)) first.value = first.value.replace(/^[ \t]+/u, '')
  const last = content.at(-1)
  if (last?.type === 'text' && run.origins.has(last)) last.value = last.value.replace(/[ \t]+$/u, '')
  return content.filter((node) => node.type !== 'text' || node.value !== '')
}

/** The content of a caption, or nothing where all of it is blank, which reports the nodes it had. */
function captionContent(run: Run, content: Inline[]): Inline[] {
  if (!content.every(isBlank)) return content
  for (const node of content) {
    if (node.type !== 'text' && node.type !== 'soft_break') run.lost.push([run.origins.get(node) ?? node, null])
  }
  return []
}

function replaceBlocks(w: FlattenWriter, run: Run, slot: Slot): void {
  const inline = trimEdges(run, asParsed(run, flatten(run, slot), slot.type === 'table_cell'))
  const content = slot.type === 'caption' ? captionContent(run, inline) : inline
  const { children } = slot
  run.undo.push(() => { (slot as { children: typeof children }).children = children })
  if (content.length === 0) slot.children = []
  else if (slot.type === 'table_cell') slot.children = [made(run, { type: 'cell_paragraph', children: content }, slot)]
  else {
    const paragraph = made<ParagraphNode>(run, { type: 'paragraph', children: content }, children[0]!)
    slot.children = [paragraph]
    markJoinedCaption(paragraph)
    // C2-W-124: a wrapper of one paragraph is the only loss where the paragraph reads back.
    if (children.length === 1 && children[0]!.type !== 'paragraph') w.captionParts.set(paragraph, { block: children[0]!, part: '' })
  }
}

/** A caption mark needs content; leading soft breaks have no line to end. A hard break ends one with its backslash. */
function normalizeLeadingCaptionBreaks(run: Run, slot: CaptionNode): void {
  const block = slot.children[0]
  if (block?.type !== 'paragraph') return
  let first = 0
  while (isBreak(block.children[first])) first++
  if (first === 0 || first === block.children.length) return
  const children = block.children
  const lead = children.slice(0, first)
  const soft = lead.filter((node) => node.type === 'soft_break')
  if (soft.length === 0) return
  const kept = [...lead.filter((node) => node.type !== 'soft_break'), ...children.slice(first)]
  run.undo.push(() => { block.children = children })
  block.children = kept
  for (const node of soft) run.lost.push([node, null])
}

function flattenSlot(w: FlattenWriter, run: Run, slot: Slot, marks: SplitMarks): void {
  if (!isSpelled(slot)) replaceBlocks(w, run, slot)
  else if (slot.type === 'caption') normalizeLeadingCaptionBreaks(run, slot)
  else {
    const block = slot.children[0]
    const content: Node[] = block !== undefined && isInlineParent(block) ? block.children : slot.children
    // A text alone may stand in a delimited table, which keeps its blanks.
    if ((content.length === 1 && content[0]?.type === 'text') || isPlainLines(content)) return
    if (!run.broken.has(slot)) {
      trimLineStarts(w, run, content, true)
      return
    }
    const restore = splitCellMarks(marks, slot)
    if (restore !== null) run.undo.push(restore)
    const split = block?.type === 'cell_paragraph' ? block.children : content
    trimLineStarts(w, run, split, true)
    readLostBreaks(run, split)
  }
}

/** Puts `as` in place of the break `list[at]`. The loss is that of the break, so the one of `as` is dropped. */
function replace(run: Run, list: Node[], at: number, as: Node): void {
  const node = list[at]
  if (node === undefined) return
  list[at] = made(run, as, null)
  if (!run.origins.has(node)) run.lost.push([node, null])
  run.undo.push(() => { list[at] = node })
}

/** C2-W-067: puts what the source reads as in place of each break of a cell that has no spelling. */
function readLostBreaks(run: Run, content: Node[]): void {
  for (const { list, at, reads } of lostBreaks(content)) {
    replace(run, list, at, reads)
  }
}

/** C2-W-117: takes the blanks that start a line out of `nodes`. A recorded row that starts in a text keeps it. */
function trimLineStarts(w: FlattenWriter, run: Run, nodes: Node[], inCell: boolean): void {
  // Outside cells a text that keeps something takes the form of the reported openers instead (C2-W-088).
  const found = lineStarts(nodes, inCell)
  if (found.length === 0) return
  const starts = found.filter(({ node, kept }) => (inCell || kept === '') && rowStart(w, node) === undefined)
  if (starts.length === 0) return
  for (const { node } of starts) if (!run.origins.has(node)) run.lost.push([node, node.type === 'text' ? 'value' : null])
  run.undo.push(...dropLineStarts(starts, w.lineBlanks, (node, as) => {
    if (w.wrapStarts?.has(node) === true) w.wrapStarts.add(as)
    const origin = run.origins.get(node)
    return made(run, as, origin === undefined ? node : origin)
  }))
}

/** Replaces the blocks of each cell that needs it before its breaks are counted: a ruby or an extension among them keeps its own. */
function flattenCells(w: FlattenWriter, run: Run, table: TableNode): void {
  const outer = run.table
  run.table = table
  const rows = table.children.flatMap((group) => group.type === 'comment' ? [] : group.children)
  for (const row of rows) {
    if (row.type === 'table_row') for (const cell of row.children) if (!isSpelled(cell)) replaceBlocks(w, run, cell)
  }
  run.table = outer
}

/** C2-L-035: a soft break, which a cell writes as a space, in place of each hard break of a row past its limit. */
function limitRows(w: FlattenWriter, run: Run, table: TableNode): void {
  flattenCells(w, run, table)
  for (const { list, at } of breaksPastLimit(w, table, run.broken)) {
    replace(run, list, at, { type: 'soft_break' })
  }
}

/**
 * Puts the text of the blocks of every caption and cell that source cannot hold in their place. Returns the function that
 * restores the tree and reports those blocks, or null where nothing changed. The marks that a hard break of a cell splits
 * go to `marks`.
 */
export function flattenSlots(w: FlattenWriter, document: Node, marks: SplitMarks): (() => void) | null {
  const run: Run = { origins: new Map(), lost: [], table: null, lineFeeds: new Map(), undo: [], broken: new Set() }
  const stack: [Node, TableNode | null][] = [[document, null]]
  const push = (nodes: readonly Node[]): void => {
    for (const node of nodes) {
      // A slot that source can hold has one leaf of inline content, so nothing below it is a slot.
      if (node.type === 'caption' || node.type === 'table_cell') flattenSlot(w, run, node, marks)
      else if (node.type === 'paragraph') trimLineStarts(w, run, node.children, false)
      if (node.type === 'caption' || node.type === 'table_cell') continue
      if (!INLINE_ONLY.has(node.type) || (node.type === 'paragraph' && node.caption !== undefined)) {
        if (node.type === 'table') limitRows(w, run, node)
        stack.push([node, node.type === 'table' ? node : run.table])
      }
    }
  }
  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    const [node, table] = item
    run.table = table
    if (node.type === 'paragraph') push([node.caption!])
    else forEachSlot(node, push)
  }
  if (run.undo.length === 0) return null
  return () => {
    // A list can be changed twice, so the last change is taken back first.
    for (const put of run.undo.reverse()) put()
    reportFlattened(w, run, document)
  }
}

function reportFlattened(w: FlattenWriter, run: Run, document: Node): void {
  relocateLosses(w, run)
  for (const [node, field] of run.lost) lose(w, node, field)
  if (run.lineFeeds.size === 0) return
  for (const table of writtenTables(w, document)) {
    for (const text of run.lineFeeds.get(table) ?? []) {
      // C2-B-218: a quoted cell keeps its line feeds, but not a carriage return.
      if (!w.delimitedTables.has(table) || text.value.includes('\r')) lose(w, text, 'value')
    }
  }
}

/** The tables that the source holds. An extension writes its source, or its fallback where it is lost. */
function writtenTables(w: FlattenWriter, document: Node): TableNode[] {
  const found: TableNode[] = []
  const pending = [document]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'table') found.push(node)
    if (isQualifiedExtension(node)) {
      if (isLostWhole(w, node)) pushAll(pending, node.fallback ?? node.children ?? [])
      continue
    }
    const parent = node
    forEachSlot(parent, (nodes, step) => { if (isWrittenSlot(parent, step)) pushAll(pending, nodes) })
  }
  return found
}

function relocateLosses(w: FlattenWriter, { origins, lost }: Run): void {
  const { losses } = w
  const whole = new Set(lost.flatMap(([node, field]) => field === null ? [node] : []))
  const nodes = losses.nodes.map((node, at) => {
    if (node === null || !origins.has(node)) return node
    const origin = origins.get(node) ?? undefined
    // C2-W-124: the report at a block stands for what is written in its place.
    return origin !== undefined && whole.has(origin) && losses.entries[at]!.code === 'structure-unspellable' ? undefined : origin
  })
  losses.entries = losses.entries.filter((_, at) => nodes[at] !== undefined)
  losses.nodes = nodes.filter((node) => node !== undefined)
}

/** Whether the report of `node` stands for its attributes too. A cell keeps them, unless a slot around it is flattened. */
export function writesNoAttrs(w: Pick<RepairWriter, 'lost'>, node: Node, flattened?: ReadonlySet<Node>): boolean {
  if (node.type === 'document' || w.lost.holds(node, 'attrs')) return true
  return isLostWhole(w, node) && (node.type !== 'table_cell' || flattened?.has(node) === true)
}

/** Whether `node` is a slot whose blocks are written as their text. */
export function holdsLostBlocks(w: Pick<RepairWriter, 'lost'>, node: Node): boolean {
  return node.type === 'table_cell' ? isLostWhole(w, node) : node.type === 'caption' && node.children.some((block) => isLostWhole(w, block))
}
