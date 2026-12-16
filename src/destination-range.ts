import type { Node } from './ast.ts'
import type { ByteRange } from './byte-range.ts'
import { authoredList } from './diagnostics.ts'
import { utf8Length } from './positions.ts'

/** C2-I-013, C2-B-224. Keep the source offsets of the characters the destination reader decodes. */
function authoredLength(raw: string, value: string, escapes: RegExp): number | undefined {
  const dropped: number[] = []
  const text = raw.replace(escapes, (match: string, offset: number) => {
    dropped.push(offset - dropped.length)
    return match.slice(1)
  })
  if (!text.startsWith(value)) return undefined
  const end = value.length
  let to = end
  for (const at of dropped) {
    if (at < end) to++
  }
  return utf8Length(raw.slice(0, to))
}

/** C2-I-074 preserves every closing bracket in the alt, even when escaped. */
function afterLabel(raw: string, node: Node): number {
  let at = 0
  if (node.type === 'image') {
    for (const char of node.alt ?? '') {
      if (char !== ']') continue
      const close = raw.indexOf(']', at)
      if (close < 0) return -1
      at = close + 1
    }
  }
  return raw.indexOf('](', at)
}

/** C2-W-138. A direct destination occupies its authored bytes, including any escape backslashes. */
export function destinationRange(raw: string, value: string, base: number, node: Node): ByteRange | undefined {
  const marker = afterLabel(raw, node)
  if (marker < 0) return undefined
  const tail = raw.slice(marker + 2)
  const length = authoredLength(tail, value, /\\[()\\]/g) ??
    (tail.includes('\\|') ? authoredLength(tail, value, /\\[()\\|]/g) : undefined)
  if (length === undefined) return undefined
  const startOffset = base + utf8Length(raw.slice(0, marker + 2))
  return { startOffset, endOffset: startOffset + length }
}

/** Skip destinations inside the label, even when they decode to the same URL. */
export function destinationSearchStart(node: Node, from: number, to: number): number {
  const end = node.type === 'link' ? authoredList(node.children).at(-1)?.pos?.endOffset : undefined
  return end !== undefined && end >= from && end < to ? end : from
}
