import type { Node } from './ast.ts'
import { treesEqual } from './ast-json.ts'

export function codeAttrsEqual(a: Node, b: Node): boolean {
  if (a.type !== 'code' || b.type !== 'code') return false
  return treesEqual(
    { type: 'code', value: '', ...(a.attrs === undefined ? {} : { attrs: a.attrs }) },
    { type: 'code', value: '', ...(b.attrs === undefined ? {} : { attrs: b.attrs }) },
  )
}

export function matchingCodeIndex(supplied: { node: Node; at: number }[], cursor: number, actual: Node,
  favorExact: boolean): number {
  if (actual.type !== 'code') return cursor
  const { exact, surviving } = codeMatches(supplied, cursor, actual)
  if (favorExact && exact >= 0) return exact
  if (surviving >= 0) return surviving
  return exact < 0 ? cursor : exact
}

export function splitCodeSegments(nodes: Node[], hardBreaks = false, textAnchors = true): { node: Node; at: number }[][] {
  const segments: { node: Node; at: number }[][] = [[]]
  nodes.forEach((node, at) => {
    if (hardBreaks && node.type === 'hard_break' || textAnchors && node.type === 'text' && node.value !== '') segments.push([])
    else if (node.type === 'code') segments.at(-1)?.push({ node, at })
  })
  return segments
}

function codeMatches(supplied: { node: Node; at: number }[], cursor: number,
  actual: Extract<Node, { type: 'code' }>): { exact: number; surviving: number } {
  let exact = -1
  let surviving = -1
  for (let at = cursor; at < supplied.length; at += 1) {
    const node = supplied[at]?.node
    if (node?.type !== 'code' || node.value !== actual.value) continue
    if (exact < 0 && codeAttrsEqual(node, actual)) exact = at
    if (surviving < 0 && node.value !== '') surviving = at
    if (exact >= 0 && surviving >= 0) break
  }
  return { exact, surviving }
}
