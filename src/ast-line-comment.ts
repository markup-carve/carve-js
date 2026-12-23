import type { CommentNode } from './ast.ts'
import { place, type TreeContext } from './ast-inline.ts'
import { PERCENT } from './chars.ts'
import { COMMENT_BLOCK, FLAG_PLUS_ENDED, FLAG_UNCLOSED } from './kinds.ts'
import { fenceRunLength, isBareRun, skipSpaces } from './lines.ts'
import { UNCLOSED } from './parse-findings.ts'
import type { BlockNode } from './tree.ts'

/**
 * C2-B-123, C2-B-108: a comment block in the body of a line block, which adds no line and ends no stanza: the node
 * and the index of its last span, or null where the span at `at` opens none. Unclosed, it runs to the body's end, or to
 * the span at `plusEnd`, where a plus ends it (C2-B-256).
 */
export function lineBlockComment(ctx: TreeContext, spans: readonly number[], at: number, plusEnd = Infinity):
  [CommentNode, number] | null {
  const src = ctx.src
  const openerEnd = spans[at + 1]!
  const start = skipSpaces(src, spans[at]!, openerEnd)
  const length = fenceRunLength(src, start, openerEnd, PERCENT)
  if (length === 0) return null
  const lines: string[] = []
  const tail = skipSpaces(src, start + length, openerEnd)
  if (tail < openerEnd) lines.push(src.slice(tail, spans[at + 1]))
  const limit = Math.min(plusEnd, spans.length)
  let last = at + 2
  while (last < limit && !isBareRun(src, skipSpaces(src, spans[last]!, spans[last + 1]!), spans[last + 1]!, PERCENT, length)) {
    lines.push(src.slice(spans[last], spans[last + 1]))
    last += 2
  }
  const consumed = Math.min(last, limit - 2)
  // C2-B-113: consume trailing blank lines, but an unclosed comment owns none of them.
  let end = consumed
  if (last >= limit) {
    while (end > at && skipSpaces(src, spans[end]!, spans[end + 1]!) === spans[end + 1]) {
      lines.pop()
      end -= 2
    }
  }
  const out = place(ctx, { type: 'comment', form: 'block', value: lines.join('\n') } satisfies CommentNode, start, spans[end + 1]!)
  // C2-B-111: a comment block that the body ends before its closer is unclosed, as one outside a line block.
  if (last >= limit) {
    const block: BlockNode = {
      kind: COMMENT_BLOCK, start, end: spans[end + 1]!, aux: 0, flags: 0,
      exitFlags: limit === plusEnd ? FLAG_UNCLOSED | FLAG_PLUS_ENDED : FLAG_UNCLOSED, facts: 0, rowFacts: 0,
      children: null, spans: null, attributes: null,
    }
    ctx.notes.push({ what: UNCLOSED, node: out, block, from: 0 })
  }
  return [out, consumed]
}
