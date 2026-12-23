// The source that the 0.2 engine reads as prose, for a rewrite that must leave code, comments, destinations and attributes alone.
import { forEachSlot, type Node } from '../../src/ast.ts'
import { parseWithLayoutForLint } from '../../src/api.ts'
import { unitBytes } from '../../src/positions.ts'

type Range = [start: number, end: number]

/** The range of `node` that is prose or a reference key, in the UTF-16 offsets `start` and `end` of its source. */
function proseRange(src: string, node: Node, start: number, end: number): Range | null {
  if (node.type === 'text' || node.type === 'smart_punctuation') return [start, end]
  // A key changes together with the text that names it, or the reference is lost.
  if (node.type === 'link_reference_definition') return [start, src.indexOf(']:', start)]
  if ((node.type === 'link' || node.type === 'image') && node.refForm === 'full') return [src.lastIndexOf('][', end), end]
  return node.type === 'image' && node.refForm !== undefined ? [start, end] : null
}

/** The ranges of `src`, in UTF-16 offsets and source order, that hold prose and the keys of link references. */
export function proseRanges02(src: string): Range[] {
  const units = byteTable(src)
  const { tree, joined } = parseWithLayoutForLint(src, undefined, false, false)
  const out: Range[] = []
  const stack: Node[] = [tree]
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    const { pos } = node
    const range = pos === undefined ? null
      : proseRange(src, node, units[pos.startOffset] ?? src.length, units[pos.endOffset] ?? src.length)
    if (range !== null) out.push(range)
    // The title of a code fence is literal.
    const literalTitle = node.type === 'code_block'
    forEachSlot(node, (nodes, step) => {
      if (!literalTitle || step !== 'title') for (const child of nodes) stack.push(child)
    })
  }
  // The text of a continued cell has no position, only the pieces of source it was joined from.
  for (const pieces of joined.values()) for (const { start, end } of pieces) out.push([start, end])
  return out.sort(([a], [b]) => a - b)
}

/** The UTF-16 offset of every UTF-8 offset of `src` at which a character starts, one entry past the end. */
function byteTable(src: string): number[] {
  const table: number[] = []
  let byte = 0
  for (let unit = 0; unit < src.length; unit++) {
    table[byte] = unit
    byte += unitBytes(src, unit)
  }
  table[byte] = src.length
  return table
}
