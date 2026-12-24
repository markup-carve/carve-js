// The written lines of the divs inside a claimed div, so that a nest of claims is written once and not once per level.
import { type DivNode, forEachSlot, isInlineParent, type Node, type Position } from '../ast.ts'
import { MAX_DEPTH } from '../state.ts'
import { HARD_BREAKS_CLASS } from '../tree-tables.ts'
import type { Spelled } from './claims.ts'

/** Containers that write their blocks as those blocks are written alone, but for a prefix on each line. */
const PLAIN_CONTAINERS: ReadonlySet<string> = new Set(['div', 'admonition', 'directive', 'figure_group', 'list', 'list_item',
  'block_quote', 'definition_list', 'definition_item', 'definition_description'])

/** Whether a block below `node` is written as it is alone. In a hard-break block a hard break is a bare line end. */
function writesPlain(node: Node): boolean {
  return PLAIN_CONTAINERS.has(node.type) && node.attrs?.classes?.includes(HARD_BREAKS_CLASS) !== true
}

function childLists(node: Node): (readonly Node[])[] {
  const lists: (readonly Node[])[] = []
  forEachSlot(node, (nodes) => { lists.push(nodes) })
  return lists
}

/**
 * Whether the lines of `node` give those of a div inside it. At the depth cap (C2-B-190) nothing opens, so text there
 * is spelled without the escapes it needs in a div written alone.
 */
function givesInnerLines(node: DivNode): boolean {
  let found = false
  const pending: [node: Node, level: number, plain: boolean][] = [[node, 1, true]]
  for (let entry = pending.pop(); entry !== undefined; entry = pending.pop()) {
    const [at, level, outerPlain] = entry
    if (isInlineParent(at)) continue
    if (level >= MAX_DEPTH) return false
    const plain = outerPlain && writesPlain(at)
    for (const nodes of childLists(at)) {
      for (const child of nodes) {
        found ||= plain && child.type === 'div'
        pending.push([child, level + 1, plain])
      }
    }
  }
  return found
}

/** The lines of `pos` without the prefix of their container, or null when one does not hold it. */
function withoutPrefix(lines: readonly string[], pos: Position, prefix: string): string[] | null {
  const blank = prefix.trimEnd()
  // The marker of an item can stand before the first line.
  const out = [(lines[pos.startLine - 1] ?? '').slice(prefix.length)]
  for (const line of lines.slice(pos.startLine, pos.endLine)) {
    if (line.startsWith(prefix)) out.push(line.slice(prefix.length))
    else if (line === blank) out.push('')
    else return null
  }
  return out
}

/**
 * Whether the last line closes the div `read`. A comment that ends an item leaves the fences in it open, and a colon run
 * on that line then belongs to the block that is still open.
 */
function isClosed(read: Node, end: number, lines: readonly string[]): boolean {
  const run = /^:+/.exec(lines.find((line) => line.startsWith(':::')) ?? '')?.[0]
  if (run === undefined || lines.at(-1) !== run) return false
  return childLists(read).every((nodes) => (nodes.at(-1)?.pos?.endLine ?? 0) < end)
}

/** Whether a line ends in a plus of its own: whether that attaches a block rests on its column in the whole source (C2-W-161). */
function holdsPlus(lines: readonly string[]): boolean {
  return lines.some((line) => /(?:^|[ \t])\+[ \t]*$/.test(line))
}

/** The prefix of the lines of the block at `pos`, in a container whose lines start with `prefix`. */
function blockPrefix(prefix: string, pos: Position): string {
  return prefix.padEnd(pos.startColumn - 1)
}

/** The prefix of the lines inside `node`: a quote in its marker form adds a marker, one in a fence does not. */
function innerPrefix(node: Node, prefix: string, lines: readonly string[]): string {
  if (node.pos === undefined) return prefix
  const own = blockPrefix(prefix, node.pos)
  return node.type === 'block_quote' && lines[node.pos.endLine - 1]?.startsWith('>', own.length) === true ? `${own}> ` : own
}

/** A block of the claimed tree, the block read back from its lines, and the prefix of the container around it. */
interface Placed {
  own: Node
  read: Node
  prefix: string
}

/** The blocks below `placed` whose types read back. */
function placedChildren({ own, read, prefix }: Placed, lines: readonly string[]): Placed[] {
  const inner = innerPrefix(read, prefix, lines)
  const readLists = childLists(read)
  return childLists(own).flatMap((nodes, list) => {
    const same = readLists[list] ?? []
    return nodes.length !== same.length ? [] : nodes.flatMap((child, at) => {
      const other = same[at]
      return other?.type === child.type ? [{ own: child, read: other, prefix: inner }] : []
    })
  })
}

export class ClaimLines {
  private readonly known = new WeakMap<Node, readonly string[]>()

  /** The lines of `node`, written with `write` unless a div around it was written before. */
  of(node: DivNode, write: (node: DivNode) => Spelled): readonly string[] {
    const known = this.known.get(node)
    if (known !== undefined) return known
    const { source, readBack } = write(node)
    const lines = source.split('\n')
    this.known.set(node, lines)
    if (readBack !== null && givesInnerLines(node)) this.noteInner(node, readBack(), lines)
    return lines
  }

  private noteInner(node: DivNode, written: readonly Node[], lines: readonly string[]): void {
    const [root] = written
    if (written.length !== 1 || root === undefined) return
    const pending: Placed[] = [{ own: node, read: root, prefix: '' }]
    for (let placed = pending.pop(); placed !== undefined; placed = pending.pop()) {
      const { own, read, prefix } = placed
      if (own !== node && own.type === 'div') this.note(own, read, prefix, lines)
      if (writesPlain(own)) for (const child of placedChildren(placed, lines)) pending.push(child)
    }
  }

  private note(own: DivNode, read: Node, prefix: string, lines: readonly string[]): void {
    const { pos } = read
    if (pos === undefined) return
    const inner = withoutPrefix(lines, pos, blockPrefix(prefix, pos))
    if (inner !== null && isClosed(read, pos.endLine, inner) && !holdsPlus(inner)) this.known.set(own, inner)
  }
}
