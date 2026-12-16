import { type Node } from './ast.ts'
import { markTopLevelRange } from './diagnostics.ts'
import { type Render } from './html-attributes.ts'
import { ByteCursor, utf8Length } from './positions.ts'

/** C2-H-159: only the denied token in the named list is the destination. */
export function deniedAttributeRange(r: Render, node: Node, name: string, value: string, from: number, to: number): void {
  const pos = node.pos
  if (pos === undefined || pos.file !== undefined || typeof r.source !== 'string') return
  const cursor = r.byteCursor ??= new ByteCursor(r.source)
  const start = cursor.stringOffset(pos.startOffset)
  const text = r.source.slice(start, cursor.stringOffset(pos.endOffset))
  for (const match of text.matchAll(/(?:[{ \t])([a-z]+)=["']?/giu)) {
    if (match[1]!.toLowerCase() !== name) continue
    const at = match.index + match[0].length
    if (!text.startsWith(value, at)) continue
    const startOffset = pos.startOffset + utf8Length(text.slice(0, at + from))
    const entry = r.losses.entries.at(-1)!
    entry.range = { startOffset, endOffset: startOffset + utf8Length(value.slice(from, to)) }
    markTopLevelRange(entry)
    return
  }
}
