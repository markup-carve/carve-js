// C2-I-024, C2-W-117, C2-W-124: a written line comment takes what stands behind it on its line, so each node there is lost.
import { isBreak, type Node } from './ast.ts'
import type { RepairWriter, Writer } from './write-state.ts'

export type CommentedWriter = RepairWriter & Pick<Writer, 'caretPairs'>
/** A lost node, with the field it loses or null for the node itself. */
export type Loss = readonly [node: Node, field: string | null]

/** What one written leaf loses to its line comments. */
export class CommentedNodes {
  private readonly w: CommentedWriter
  private readonly slots: (node: Node) => (readonly Node[])[]
  /** Whether `node` is written as its content alone. */
  private readonly flattened: (node: Node) => boolean
  private readonly taken: Loss[] = []
  /** A lost line comment is open on the line. */
  private open = false
  private depth = 0

  constructor(w: CommentedWriter, slots: (node: Node) => (readonly Node[])[],
    flattened: (node: Node) => boolean) {
    this.w = w
    this.slots = slots
    this.flattened = flattened
  }

  /** The nodes that the line comments of the leaf content `nodes` take. */
  read(nodes: readonly Node[]): readonly Loss[] {
    this.list(nodes)
    return this.taken
  }

  private list(nodes: readonly Node[]): void {
    for (const node of nodes) {
      if (node.type === 'text') this.text(node)
      else if (isBreak(node)) this.lineEnd(node)
      else if (node.type === 'comment' && node.form === 'line') this.comment(node)
      else this.wrapper(node)
    }
  }

  private text(node: Node & { type: 'text' }): void {
    if (this.open && node.value !== '') this.taken.push([node, 'value'])
    if (node.value.includes('\n')) this.open = false
  }

  /** The comment takes the backslash of a hard break, which then reads back as a soft break. */
  private lineEnd(node: Node): void {
    if (this.open && node.type === 'hard_break' && this.w.caretPairs?.isBareBreak(node) !== true) this.taken.push([node, null])
    this.open = false
  }

  /** A line comment is written on one line, whatever its value holds. */
  private comment(node: Node): void {
    if (this.open) this.taken.push([node, null])
    else this.open = this.w.lost.has(node)
  }

  private wrapper(node: Node): void {
    const before = this.open
    const at = this.taken.length
    this.depth++
    for (const children of this.slots(node)) this.list(children)
    this.depth--
    if (this.endsLine(node)) this.open = false
    // A comment inside takes the closer of the node. A nested node can take over the closer of the one around it.
    const unclosed = this.open && this.depth === 0
    if (!this.flattened(node) && (before || unclosed)) this.taken.splice(at, 0, [node, null])
  }

  /** Whether the source of `node` itself, without its slots, holds a line ending. */
  private endsLine(node: Node): boolean {
    if (node.type === 'citation_group') return node.raw.includes('\n')
    if (node.type === 'inline_extension' && this.slots(node).length === 0) return node.source?.body.includes('\n') === true
    return 'value' in node && typeof node.value === 'string' && node.value.includes('\n')
  }
}
