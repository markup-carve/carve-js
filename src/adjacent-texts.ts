// C2-A-040: adjacent text nodes are one text.
import type { Node } from './ast.ts'

export function hasAdjacentTexts(list: readonly Node[]): boolean {
  return list.some((node, at) => node.type === 'text' && list[at + 1]?.type === 'text')
}

export function joinedTexts<T extends Node>(list: readonly T[]): (T | { type: 'text', value: string })[] {
  if (!hasAdjacentTexts(list)) return [...list]
  const out: (T | { type: 'text', value: string })[] = []
  let parts: string[] = []
  for (const [at, node] of list.entries()) {
    if (node.type !== 'text') { out.push(node); continue }
    parts.push(node.value)
    if (list[at + 1]?.type === 'text') continue
    out.push(parts.length === 1 ? node : { type: 'text', value: parts.join('') })
    parts = []
  }
  return out
}
