// The source that the 0.2 engine reads as prose, for a rewrite that must leave code, comments, destinations and attributes alone.
import { forEachSlot, type Node } from '../../src/ast.ts'
import { parseWithLayoutForLint } from '../../src/api.ts'
import { unitBytes } from '../../src/positions.ts'

type Range = [start: number, end: number]

/** The ranges of `src`, in UTF-16 offsets and source order, that hold prose. */
export function proseRanges02(src: string): Range[] {
  const units = byteTable(src)
  const { tree, joined } = parseWithLayoutForLint(src, undefined, false, false)
  const out: Range[] = []
  const stack: Node[] = [tree]
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    const { pos } = node
    if (pos !== undefined && (node.type === 'text' || node.type === 'smart_punctuation')) {
      out.push([units[pos.startOffset] ?? src.length, units[pos.endOffset] ?? src.length])
    }
    // The text of such a link is the key of its definition too.
    if (node.type === 'link' && (node.refForm === 'collapsed' || node.refForm === 'shortcut')) continue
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
