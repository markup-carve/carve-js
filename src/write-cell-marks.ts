// C2-W-067: no mark crosses a row of a pipe table (C2-B-223), so a mark around a hard break of a cell is written as one
// mark on each side of the break. The parts stand in the tree while the writer runs.
import type { Inline, InlineParent, Node, RubyNode, TableCellNode } from './ast.ts'
import { pushAll } from './arrays.ts'
import { setStandIn, standIn } from './diagnostics.ts'
import { endsLabel } from './write-pending-note.ts'
import type { LineEndLosses } from './write-trim.ts'

type Mark = Extract<Inline, InlineParent>

/** The forms that can close before a break and open again behind it. A note or an extension would become two. */
export const MARKS: ReadonlySet<string> = new Set([
  'emphasis', 'strong', 'underline', 'strike', 'highlight', 'superscript', 'subscript', 'insert', 'delete', 'span', 'link', 'small_caps',
])

/** A pipe behind an odd run of backslashes. */
const ESCAPED_PIPE = /(?<!\\)(?:\\\\)*\\\|/u

/** What the split of the marks gives to the report: the split marks and the nodes made for their parts. */
export interface SplitMarks {
  readonly lost: LineEndLosses
  readonly made: Set<Node>
}

function isMark(node: Inline): node is Mark {
  return MARKS.has(node.type)
}

/** Whether `nodes` write nothing but spaces, which the edge of a fragment drops. */
function isBlank(nodes: readonly Inline[]): boolean {
  return nodes.every((node) => node.type === 'text' && node.attrs === undefined && /^[ \t]*$/u.test(node.value))
}

/** The part of `mark` that holds `children`. An id names one element, so only the first part keeps it. */
function partOf(run: SplitMarks, mark: Mark, children: Inline[], first: boolean): Inline {
  const part = { ...mark, children } as Mark
  delete part.pos
  // The text of a part is not the label of a collapsed or shortcut reference. A key with an escaped pipe has no full
  // form in a cell, since the cell takes that backslash (C2-B-169), and one that ends the label early has none
  // at all, so such a link keeps its form and the loss report.
  if (part.type === 'link' && part.key !== undefined && !ESCAPED_PIPE.test(part.key) && !endsLabel(part.key)) part.refForm = 'full'
  if (!first && part.attrs?.id !== undefined) {
    const { id: _, ...attrs } = part.attrs
    if (Object.keys(attrs).length > 0) part.attrs = attrs
    else delete part.attrs
  }
  setStandIn(part, standIn(mark))
  run.made.add(part)
  return part
}

/**
 * C2-A-175: a ruby base is written flat into the row, so a mark in it splits as one of the cell does. A ruby inside a
 * mark is left whole: the mark around it would cross the row.
 */
function splitRuby(run: SplitMarks, ruby: RubyNode): Inline {
  const before = run.lost.length
  const pairs = ruby.pairs.map((pair) => {
    const split = run.lost.length
    const base = splitMarks(run, pair.base, true)
    return run.lost.length === split ? pair : { ...pair, base: [...base] }
  })
  if (run.lost.length === before) return ruby
  const part: RubyNode = { ...ruby, pairs }
  delete part.pos
  setStandIn(part, standIn(ruby))
  run.made.add(part)
  return part
}

/** `node`, or its parts and the hard breaks between them. */
function splitMark(run: SplitMarks, node: Inline, rubies: boolean): Inline[] {
  if (rubies && node.type === 'ruby') return [splitRuby(run, node)]
  if (!isMark(node)) return [node]
  const content = splitMarks(run, node.children, false)
  if (!content.some((child) => child.type === 'hard_break')) return [node]
  run.lost.push([node, null])
  const out: Inline[] = []
  let part: Inline[] = []
  let first = true
  const close = (): void => {
    if (isBlank(part)) return
    out.push(partOf(run, node, part, first))
    first = false
    part = []
  }
  for (const child of content) {
    if (child.type === 'hard_break') {
      close()
      part = []
      out.push(child)
    } else part.push(child)
  }
  close()
  return out
}

/** `nodes` with their marks split; `rubies`: the nodes stand in the row, so a ruby among them is written flat there. */
function splitMarks(run: SplitMarks, nodes: readonly Inline[], rubies: boolean): readonly Inline[] {
  if (!nodes.some((node) => isMark(node) || (rubies && node.type === 'ruby'))) return nodes
  const out: Inline[] = []
  for (const node of nodes) pushAll(out, splitMark(run, node, rubies))
  return out
}

/** Splits the marks around each hard break of `cell`. Returns the function that restores it, or null where none is split. */
export function splitCellMarks(run: SplitMarks, cell: TableCellNode): (() => void) | null {
  const block = cell.children[0]
  if (block?.type !== 'cell_paragraph') return null
  const { children } = block
  const before = run.lost.length
  const split = splitMarks(run, children, true)
  if (run.lost.length === before) return null
  block.children = [...split]
  return () => { block.children = children }
}
