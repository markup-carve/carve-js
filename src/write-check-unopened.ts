// C2-B-067, C2-W-117: what the parse gives for blocks that the writer lost as nodes, so the texts in and behind them are
// still compared: a leaf without content takes no block, and a definition list that no term opens is read as paragraphs.
import { pushAll } from './arrays.ts'
import type { DefinitionListNode, Inline, Node, ParagraphNode } from './ast.ts'
import type { Check } from './write-check-state.ts'
import { contentLength, isEmptyLeaf } from './write-leaf-end.ts'
import type { Writer } from './write-state.ts'

/** Kept for all rounds of a writer: a repair settles only where it meets the same nodes again. */
interface ReadForms {
  readonly forms: Map<Node, readonly Node[] | null>
  readonly standIns: Set<Node>
}

const READ_FORMS = new WeakMap<Writer, ReadForms>()

/** The blocks that later lines are read into, so what follows them in the list is not known here. */
const CONTAINERS: ReadonlySet<string> = new Set(['list', 'block_quote', 'definition_list'])

function isLeftOut(c: Check, node: Node): boolean {
  return (node.type === 'heading' || node.type === 'definition_term') && isEmptyLeaf(node.children) && c.w.lost.has(node)
}

/** Reads the entries of a list as the lines of paragraphs. */
class UnopenedList {
  readonly blocks: Node[] = []
  private readonly standIns: Set<Node>
  /** The lines of the paragraph that the next line goes on, and that paragraph where the tree has it. */
  private lines: Inline[] | null = null
  private owner: ParagraphNode | null = null

  constructor(standIns: Set<Node>) {
    this.standIns = standIns
  }

  /** Whether the next entry is a line of the paragraph above it (C2-B-024). */
  get isOpen(): boolean {
    return this.lines !== null
  }

  standIn<T extends Node>(node: T): T {
    this.standIns.add(node)
    return node
  }

  line(marker: string, content: readonly Inline[]): void {
    const written = content.slice(0, contentLength(content))
    if (this.lines === null) this.lines = []
    // A hard break at the end of the line above is its line ending.
    else if (this.lines.at(-1)?.type !== 'hard_break') this.lines.push(this.standIn({ type: 'soft_break' }))
    this.owner = null
    this.lines.push(this.standIn({ type: 'text', value: written.length === 0 ? marker : `${marker} ` }))
    pushAll(this.lines, written)
  }

  block(node: Node): void {
    this.close()
    if (node.type !== 'paragraph') this.blocks.push(node)
    else if (!isEmptyLeaf(node.children)) {
      this.lines = node.children.slice(0, contentLength(node.children))
      this.owner = node
    }
  }

  close(): void {
    if (this.lines !== null) this.blocks.push(this.owner ?? this.standIn({ type: 'paragraph', children: this.lines }))
    this.lines = null
  }
}

/** The blocks that `list` is read as, or null where they depend on more than its paragraphs. */
function readForm(c: Check, list: DefinitionListNode, standIns: Set<Node>): readonly Node[] | null {
  const read = new UnopenedList(standIns)
  const entries = list.children.filter((entry) => !isLeftOut(c, entry))
  for (const [at, entry] of entries.entries()) {
    if (entry.type === 'comment' || (!read.isOpen && CONTAINERS.has(read.blocks.at(-1)?.type ?? ''))) return null
    if (entry.type === 'definition_term') {
      if (!read.isOpen) return [...read.blocks, read.standIn({ ...list, children: entries.slice(at) })]
      read.line('::', entry.children)
      continue
    }
    const first = entry.children[0]
    if (first?.type !== 'paragraph' || first.attrs !== undefined) return null
    read.line(':', first.children)
    for (const child of entry.children.slice(1)) read.block(child)
  }
  read.close()
  return read.blocks
}

function lostListForm(c: Check, list: DefinitionListNode): readonly Node[] {
  let kept = READ_FORMS.get(c.w)
  if (kept === undefined) READ_FORMS.set(c.w, kept = { forms: new Map(), standIns: new Set() })
  let form = kept.forms.get(list)
  if (form === undefined) kept.forms.set(list, form = readForm(c, list, kept.standIns))
  return form ?? [list]
}

/** `blocks` as the parse meets them. */
export function readBlocks(c: Check, blocks: readonly Node[]): readonly Node[] {
  if (c.w.lost.size === 0) return blocks
  if (!blocks.some((node) => c.w.lost.has(node) && (node.type === 'definition_list' || isLeftOut(c, node)))) return blocks
  return blocks.flatMap((node) => {
    if (isLeftOut(c, node)) return []
    return node.type === 'definition_list' && c.w.lost.has(node) ? lostListForm(c, node) : [node]
  })
}

/** Takes back what the comparison asked of the nodes that stand in for a lost list, which is reported already. */
export function dropStandIns(c: Check): void {
  const standIns = READ_FORMS.get(c.w)?.standIns
  if (standIns === undefined || standIns.size === 0) return
  c.losses = c.losses.filter(([node]) => !standIns.has(node))
  c.escapes = c.escapes.filter(([node]) => !standIns.has(node))
  c.forms = c.forms.filter((node) => !standIns.has(node))
}
