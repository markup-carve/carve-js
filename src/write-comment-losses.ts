// C2-I-024, C2-W-117, C2-W-124: a written line comment takes what stands behind it on its line, so each node there is lost.
import { treeKey } from './ast-json.ts'
import { isBreak, type Node } from './ast.ts'
import type { RepairWriter } from './write-state.ts'

/** A lost node, with the field it loses or null for the node itself. */
export type Loss = readonly [node: Node, field: string | null]
export type Slots = (node: Node) => (readonly Node[])[]
/** A node with the number of inline lists around it. */
export type Placed = readonly [node: Node, depth: number]

/** What one written leaf loses to its line comments. */
export class CommentedNodes {
  private readonly w: RepairWriter
  private readonly slots: Slots
  /** Whether `node` is written as its content alone. */
  private readonly flattened: (node: Node) => boolean
  /** The comments that the source leaves out. */
  private readonly unwritten: ReadonlySet<Node>
  private readonly taken: Loss[] = []
  /** A lost line comment is open on the line. */
  private open = false
  private depth = 0

  constructor(w: RepairWriter, slots: Slots, flattened: (node: Node) => boolean, unwritten: ReadonlySet<Node>) {
    this.w = w
    this.unwritten = unwritten
    this.slots = slots
    this.flattened = flattened
  }

  /** The nodes that the line comments of the leaf content `nodes` take. */
  read(nodes: readonly Node[]): readonly Loss[] {
    // A line comment at the start of the leaf is written, but reads back as a comment block. The break behind it is content.
    const [head, next] = nodes
    if (head?.type === 'comment' && head.form === 'line' && next?.type === 'hard_break' && this.unwritten.has(head)) {
      this.taken.push([next, null])
    }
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

  /** The comment takes the backslash of a hard break, which then reads back as a soft break where it needs one. */
  private lineEnd(node: Node): void {
    if (this.open && node.type === 'hard_break') this.taken.push([node, null])
    this.open = false
  }

  /** A line comment is written on one line, whatever its value holds. */
  private comment(node: Node): void {
    if (this.unwritten.has(node)) return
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
    if (node.type === 'inline_extension') return this.slots(node).length === 0 && node.source?.body.includes('\n') === true
    return Object.values(node).some((field) => typeof field === 'string' && field.includes('\n'))
  }
}

/** Wrappers nested deeper than this are not compared, so that the keys stay linear in the size of the tree. */
const MAX_KEY_DEPTH = 8

function keyCounts(nodes: Iterable<Placed>, types: ReadonlySet<string>, lost: ReadonlySet<Node | null>): Map<string, number> {
  const counts = new Map<string, number>()
  for (const [node, depth] of nodes) {
    if (!types.has(node.type) || (depth > MAX_KEY_DEPTH && node.type !== 'text') || lost.has(node)) continue
    const key = treeKey(node)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return counts
}

/** The trees that `intactNodes` compares, each as its placed nodes. */
export interface ComparedTrees {
  /** The written nodes outside the lost ones. */
  readonly written: () => Iterable<Placed>
  /** Every written text that can read back, also inside a lost node, whose text may still stand in the source. */
  readonly texts: () => Iterable<Placed>
  readonly read: () => Iterable<Placed>
}

/**
 * The nodes of `suspects` that read back after all, as where a construct before the comment took its percent signs: the
 * source gives as many equal nodes as the tree holds. `lost` nodes are reported already.
 */
export function intactNodes(suspects: readonly Node[], lost: ReadonlySet<Node | null>, trees: ComparedTrees): ReadonlySet<Node> {
  if (suspects.length === 0) return new Set()
  const types = new Set(suspects.map((node) => node.type))
  const wanted = keyCounts(trees.written(), new Set([...types].filter((type) => type !== 'text')), lost)
  if (types.has('text')) for (const [key, count] of keyCounts(trees.texts(), new Set(['text']), new Set())) wanted.set(key, count)
  const given = keyCounts(trees.read(), types, new Set())
  return new Set(suspects.filter((node) => {
    const key = treeKey(node)
    const want = wanted.get(key) ?? 0
    if (want > 0 && (given.get(key) ?? 0) >= want) return true
    wanted.set(key, want - 1)
    return false
  }))
}
