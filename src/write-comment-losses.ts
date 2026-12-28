// C2-I-024, C2-W-117, C2-W-124: a written line comment takes what stands behind it on its line, so each node there is lost.
import { treeKey } from './ast-json.ts'
import { isBreak, isInlineParent, type Node } from './ast.ts'
import type { RepairWriter } from './write-state.ts'

/** A lost node, with the field it loses or null for the node itself. */
export type Loss = readonly [node: Node, field: string | null]
export type Slots = (node: Node) => (readonly Node[])[]
/** A node with the number of inline lists around it. */
export type Placed = readonly [node: Node, depth: number]

const RUBY: ReadonlySet<string> = new Set(['ruby', 'ruby_pair'])

/** What one written leaf loses to its line comments. */
export class CommentedNodes {
  private readonly w: RepairWriter
  private readonly slots: Slots
  /** Whether `node` is written as its content alone. */
  private readonly flattened: (node: Node) => boolean
  /** The comments that are lost as nodes. */
  private readonly lostWhole: ReadonlySet<Node>
  /** The breaks of the leaf are written as spaces, as in the value of a snippet. */
  private readonly onOneLine: boolean
  private readonly taken: Loss[] = []
  /** A lost line comment is open on the line. */
  private open = false
  /** The nodes stand in blocks, as in a caption. A lost comment block has no source there. */
  private inBlocks = false
  /** Content stands in front, so a construct there can have taken the percent signs of a lost comment. */
  private hasContent = false
  private depth = 0

  constructor(w: RepairWriter, slots: Slots, flattened: (node: Node) => boolean, lostWhole: ReadonlySet<Node>,
    onOneLine: boolean) {
    this.w = w
    this.lostWhole = lostWhole
    this.slots = slots
    this.flattened = flattened
    this.onOneLine = onOneLine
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
    if (node.value.includes('\n') && !this.onOneLine) this.open = false
    this.hasContent ||= !this.open && node.value.trim() !== ''
  }

  /** The comment takes the backslash of a hard break, which then reads back as a soft break where it needs one. */
  private lineEnd(node: Node): void {
    if (this.open && node.type === 'hard_break') this.taken.push([node, null])
    this.open &&= this.onOneLine
  }

  /** A line comment is written on one line, whatever its value holds. */
  private comment(node: Node): void {
    if ((this.inBlocks || this.hasContent) && this.lostWhole.has(node) && !this.open) return
    if (this.open) this.taken.push([node, null])
    else this.open = this.w.lost.has(node)
  }

  private wrapper(node: Node): void {
    const before = this.open
    const at = this.taken.length
    const { inBlocks } = this
    this.hasContent ||= !before && !this.flattened(node)
    this.inBlocks = !isInlineParent(node) && !RUBY.has(node.type)
    this.depth++
    for (const children of this.slots(node)) this.list(children)
    this.depth--
    this.inBlocks = inBlocks
    if (!this.onOneLine && this.endsLine(node)) this.open = false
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
    if (!types.has(node.type) || depth > MAX_KEY_DEPTH || lost.has(node)) continue
    const key = treeKey(node)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return counts
}

/**
 * The nodes of `suspects` that read back after all, as where a construct before the comment took its percent signs: the
 * source gives as many equal nodes as the tree holds. `lost` nodes are reported already.
 */
export function intactNodes(suspects: readonly Node[], written: () => Iterable<Placed>, lost: ReadonlySet<Node | null>,
  read: () => Iterable<Placed>): ReadonlySet<Node> {
  if (suspects.length === 0) return new Set()
  const types = new Set(suspects.map((node) => node.type))
  const wanted = keyCounts(written(), types, lost)
  const given = keyCounts(read(), types, new Set())
  return new Set(suspects.filter((node) => {
    const key = treeKey(node)
    const want = wanted.get(key) ?? 0
    if (want > 0 && (given.get(key) ?? 0) >= want) return true
    wanted.set(key, want - 1)
    return false
  }))
}
