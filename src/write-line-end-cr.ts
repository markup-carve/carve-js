// C2-W-016: a CR at the end of a written line is read as part of the line ending, so no spelling keeps it.
import { pushReversed } from './arrays.ts'
import { childNodes, type Node, type TextNode } from './ast.ts'
import { lose, type RepairWriter, type Writer } from './write-state.ts'
import { countCrEnds } from './write-trim.ts'

const LINE_END_CR = /[ \t]*\r[ \t]*$/u

function endsInCr(children: readonly Node[], at: number): boolean {
  const child = children[at]
  const next = children[at + 1]
  return child?.type === 'text' && (next === undefined || next.type === 'soft_break') && LINE_END_CR.test(child.value)
}

/** The texts of the paragraphs and headings below `roots` that lose a CR. A lost node has its one report (C2-A-175). */
function lineEndCrs(roots: readonly Node[], lost: ReadonlySet<Node>): TextNode[] {
  const texts: TextNode[] = []
  const pending = [...roots].reverse()
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    // C2-N-081, C2-X-023: an include and an extension write their source instead of their children.
    if (node.type === 'include' || node.type === 'block_extension' || lost.has(node)) continue
    const children = childNodes(node)
    if (node.type !== 'paragraph' && node.type !== 'heading') pushReversed(pending, children)
    else children.forEach((child, at) => { if (child.type === 'text' && endsInCr(children, at)) texts.push(child) })
  }
  return texts
}

/** The inline `children` of a leaf as their lines read back. A line of one CR is blank, so at the start and the end its break goes too. */
function readChildren(children: readonly Node[]): readonly Node[] {
  if (!children.some((_, at) => endsInCr(children, at))) return children
  const kept = children.flatMap((child, at): Node[] => {
    if (child.type !== 'text' || !endsInCr(children, at)) return [child]
    const value = child.value.replace(LINE_END_CR, '')
    return value === '' ? [] : [{ ...child, value }]
  })
  let from = 0
  let to = kept.length
  while (kept[from]?.type === 'soft_break') from++
  while (to > from && kept[to - 1]?.type === 'soft_break') to--
  return kept.slice(from, to)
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
  if (countCrEnds(w.lines) > 0) for (const text of lineEndCrs(group, w.lost)) lose(w, text, 'value')
}
