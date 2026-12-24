// C2-W-012, C2-W-117: blocks in a caption or a table cell have no spelling, so the writer writes their text. The slot
// holds that text as one paragraph while the writer runs, so it gets the escapes of any other content, and its own
// blocks after it.
import {
  type CaptionNode, childNodes, forEachSlot, type Inline, INLINE_PARENTS, isBreak, isInlineParent, type Node, type ParagraphNode,
  type TableCellNode, type TextNode,
} from './ast.ts'
import { lose, type RepairWriter, type Writer } from './write-state.ts'
import { braceBlock } from './write-attributes.ts'
import { splitCellMarks, type SplitMarks } from './write-cell-marks.ts'
import { isInlineNode } from './write-inline.ts'

const INLINE_ONLY: ReadonlySet<string> = new Set(INLINE_PARENTS)

const NEEDS_CONTENT: ReadonlySet<string> = new Set([
  'emphasis', 'strong', 'underline', 'strike', 'highlight', 'superscript', 'subscript', 'insert', 'delete',
])

type Slot = CaptionNode | TableCellNode
type FlattenWriter = RepairWriter & Pick<Writer, 'captionParts'>

interface Run {
  /**
   * The node of the tree for each node that stands in a slot in its place, which a loss is reported at. Null for text,
   * whose loss is that of the block around it, which has its own report.
   */
  origins: Map<Node, Node | null>
  lost: [Node, string | null][]
  undo: (() => void)[]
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
  if ('groupLabel' in node && node.groupLabel !== undefined) out.push([{ type: 'text', value: node.groupLabel }])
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
  return NEEDS_CONTENT.has(node.type) && childNodes(node).length === 0 && braceBlock(node) === ''
}

/** Whether source can hold the blocks of the slot as they are. C2-B-146: a caption line needs content. */
function isSpelled(slot: Slot): boolean {
  if (slot.children.length !== 1) return slot.children.length === 0
  const block = slot.children[0]!
  if (slot.type === 'table_cell') return block.type === 'cell_paragraph'
  return block.type === 'paragraph' && block.caption === undefined && !block.children.every(isBlank)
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

/** The content as a parse gives it: one node for each run of text. */
function asParsed(run: Run, nodes: readonly Inline[], inCell: boolean): Inline[] {
  const out: Inline[] = []
  let text: TextNode | null = null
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
    // C2-W-124: a wrapper of one paragraph is the only loss where the paragraph reads back.
    if (children.length === 1 && children[0]!.type !== 'paragraph') w.captionParts.set(paragraph, { block: children[0]!, part: '' })
  }
}

/** A caption mark needs content; leading soft breaks have no line to end. */
function normalizeLeadingCaptionBreaks(run: Run, slot: CaptionNode): void {
  const block = slot.children[0]
  if (block?.type !== 'paragraph') return
  let first = 0
  while (isBreak(block.children[first])) first++
  if (first === 0 || first === block.children.length) return
  const children = block.children
  const hard = children.slice(0, first).find((node) => node.type === 'hard_break')
  const kept = hard === undefined ? children.slice(first) : [hard, ...children.slice(first)]
  run.undo.push(() => { block.children = children })
  block.children = kept
  for (const node of children.slice(0, first)) if (node !== hard) run.lost.push([node, null])
}

/**
 * Puts the text of the blocks of every caption and cell that source cannot hold in their place. Returns the function that
 * restores the tree and reports those blocks, or null where nothing changed. The marks that a hard break of a cell splits
 * go to `marks`.
 */
export function flattenSlots(w: FlattenWriter, document: Node, marks: SplitMarks): (() => void) | null {
  const run: Run = { origins: new Map(), lost: [], undo: [] }
  const stack: Node[] = [document]
  const push = (nodes: readonly Node[]): void => {
    for (const node of nodes) {
      // A slot that source can hold has one leaf of inline content, so nothing below it is a slot.
      if (node.type === 'caption' || node.type === 'table_cell') {
        if (!isSpelled(node)) replaceBlocks(w, run, node)
        else if (node.type === 'caption') normalizeLeadingCaptionBreaks(run, node)
        else {
          const restore = splitCellMarks(marks, node)
          if (restore !== null) run.undo.push(restore)
        }
      } else if (!INLINE_ONLY.has(node.type) || (node.type === 'paragraph' && node.caption !== undefined)) stack.push(node)
    }
  }
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (node.type === 'paragraph') push([node.caption!])
    else forEachSlot(node, push)
  }
  if (run.undo.length === 0) return null
  return () => {
    for (const put of run.undo) put()
    relocateLosses(w, run.origins)
    for (const [node, field] of run.lost) lose(w, node, field)
  }
}

function relocateLosses(w: FlattenWriter, origins: ReadonlyMap<Node, Node | null>): void {
  const { losses } = w
  const nodes = losses.nodes.map((node) => (node === null ? null : origins.get(node) ?? (origins.has(node) ? undefined : node)))
  losses.entries = losses.entries.filter((_, at) => nodes[at] !== undefined)
  losses.nodes = nodes.filter((node) => node !== undefined)
}
