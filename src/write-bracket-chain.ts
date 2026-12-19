// The unmatched text brackets before one that a repair escaped, nearest first.
import { BRACKET_CLOSE, isBracketMark } from './write-tables.ts'
import { forEachSlot, type Node, SOURCE_ORDER, type TextNode } from './ast.ts'
import type { Writer } from './write-state.ts'

type Escape = [TextNode, number]

/** A closer freed by `escape` may take these earlier openers one at a time. */
export function openersBefore(w: Pick<Writer, 'escapes'>, group: readonly Node[], [node, at]: Escape): Escape[] {
  const texts: TextNode[] = []
  const collect = (nodes: readonly Node[]): boolean => {
    for (const child of nodes) {
      if (child.type === 'text') {
        texts.push(child)
        if (child === node) return true
      }
      let found = false
      forEachSlot(child, (slot) => { if (!found) found = collect(slot) }, SOURCE_ORDER)
      if (found) return true
    }
    return false
  }
  if (!collect(group)) return []
  const openers: Escape[] = []
  let depth = 0
  for (let k = texts.length - 1; k >= 0; k--) {
    const text = texts[k]!
    const escaped = new Set(w.escapes.get(text))
    for (let i = (text === node ? at : text.value.length) - 1; i >= 0; i--) {
      const char = text.value[i]
      if (!isBracketMark(char) || escaped.has(i)) continue
      if (char === BRACKET_CLOSE) depth++
      else if (depth > 0) depth--
      else openers.push([text, i])
    }
  }
  return openers
}
