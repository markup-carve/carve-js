// C2-W-016: a CR at the end of a written line is read as part of the line ending, so no spelling keeps it.
import { pushReversed } from './arrays.ts'
import { childNodes, type Node, type TextNode } from './ast.ts'
import { lose, type RepairWriter, type Writer } from './write-state.ts'
import { countCrEnds } from './write-trim.ts'

function blanksBefore(value: string, from: number): number {
  let at = from
  while (value[at - 1] === ' ' || value[at - 1] === '\t') at--
  return at
}

/** Where the last CR of `value` and the blanks around it start, or -1 where more than blanks follows it. */
function lineEndCr(value: string): number {
  const end = blanksBefore(value, value.length)
  return value[end - 1] === '\r' ? blanksBefore(value, end - 1) : -1
}

/** Where the text `children[at]` ends a line in a CR, the end of what its line reads as; else -1. */
function readEnd(children: readonly Node[], at: number): number {
  const child = children[at]
  const next = children[at + 1]
  return child?.type === 'text' && (next === undefined || next.type === 'soft_break') ? lineEndCr(child.value) : -1
}

/** The texts of the paragraphs and headings below `roots` that lose a CR. A `lost` structure has its one report (C2-A-175). */
function lineEndCrs(roots: readonly Node[], lost: ReadonlySet<unknown>): TextNode[] {
  const texts: TextNode[] = []
  const pending = [...roots].reverse()
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    // C2-N-081, C2-X-023: an include and an extension write their source instead of their children.
    if (node.type === 'include' || node.type === 'block_extension' || lost.has(node)) continue
    const children = childNodes(node)
    if (node.type !== 'paragraph' && node.type !== 'heading') pushReversed(pending, children)
    else children.forEach((child, at) => { if (child.type === 'text' && readEnd(children, at) >= 0) texts.push(child) })
  }
  return texts
}

/** The inline `children` of a leaf as their lines read back. A line of one CR is blank, so at the start and the end its break goes too. */
function readChildren(children: readonly Node[]): readonly Node[] {
  let from = 0
  let to = children.length
  while (from < to && readEnd(children, from) === 0) from += 2
  while (to > from && readEnd(children, to - 1) === 0) to -= to - 2 > from && children[to - 2]?.type === 'soft_break' ? 2 : 1
  const kept = children.slice(from, Math.max(from, to))
  let changed = kept.length < children.length
  const read = kept.map((child, at) => {
    const end = child.type === 'text' ? readEnd(kept, at) : -1
    if (child.type !== 'text' || end < 0) return child
    changed = true
    return { ...child, value: child.value.slice(0, end) }
  })
  return changed ? read : children
}

/** `nodes` as they read back where no CR at a line end counts: a paragraph of blank lines is no block. */
function readBlocks(nodes: readonly Node[]): readonly Node[] {
  let changed = false
  const read = nodes.flatMap((node): Node[] => {
    const inline = node.type === 'paragraph' || node.type === 'heading'
    const children = childNodes(node)
    if (node.type === 'include' || node.type === 'block_extension') return [node]
    const kept = inline ? readChildren(children) : readBlocks(children)
    if (kept === children) return [node]
    changed = true
    return node.type === 'paragraph' && kept.length === 0 && node.attrs === undefined ? [] : [{ ...node, children: kept } as Node]
  })
  return changed ? read : nodes
}

/** The blocks of the written `group` as they read back once `loseLineEndCrs` reports the CR of each line end. */
export function withoutLineEndCrs(w: Pick<Writer, 'lines'>, group: readonly Node[]): readonly Node[] {
  return countCrEnds(w.lines) === 0 ? group : readBlocks(group)
}

/** C2-W-117: reports each CR at a line end of the written `group`, whatever its block reads as. */
export function loseLineEndCrs(w: RepairWriter & Pick<Writer, 'lines'>, group: readonly Node[]): void {
  if (countCrEnds(w.lines) === 0) return
  const structures = w.losses.nodes.filter((_, at) => w.losses.entries[at]?.code === 'structure-unspellable')
  for (const text of lineEndCrs(group, new Set(structures))) lose(w, text, 'value')
}
