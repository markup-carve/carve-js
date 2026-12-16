import type { Node } from './ast.ts'
import type { ByteRange } from './byte-range.ts'
import { utf8Length } from './positions.ts'

/** C2-I-013, C2-B-224. Keep the source offsets of the characters the destination reader decodes. */
function decodedSpan(raw: string, value: string, escapes: RegExp): ByteRange | undefined {
  const dropped: number[] = []
  const text = raw.replace(escapes, (match: string, offset: number) => {
    dropped.push(offset - dropped.length)
    return match.slice(1)
  })
  const marker = text.indexOf('](' + value)
  if (marker < 0) return undefined
  const start = marker + 2
  const end = start + value.length
  let from = start
  let to = end
  for (const at of dropped) {
    if (at < start) from++
    if (at < end) to++
  }
  return { startOffset: utf8Length(raw.slice(0, from)), endOffset: utf8Length(raw.slice(0, to)) }
}

/** C2-W-138. A direct destination occupies its authored bytes, including any escape backslashes. */
export function destinationRange(raw: string, value: string, base: number): ByteRange | undefined {
  const span = decodedSpan(raw, value, /\\[()\\]/g) ??
    (raw.includes('\\|') ? decodedSpan(raw, value, /\\[()\\|]/g) : undefined)
  if (span === undefined) return undefined
  return { startOffset: base + span.startOffset, endOffset: base + span.endOffset }
}

/** Skip destinations inside the label, even when they decode to the same URL. */
export function destinationSearchStart(node: Node, from: number, to: number): number {
  const end = node.type === 'link' ? node.children.at(-1)?.pos?.endOffset : undefined
  return end !== undefined && end >= from && end < to ? end : from
}
