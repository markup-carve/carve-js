import type { Event, Token } from 'micromark-util-types'
import { MAX_DEPTH } from '../../src/state.ts'

function prefixForQuote(input: string, depth: number, at: number): string | undefined {
  if (depth === MAX_DEPTH + 1) return '\\'
  return depth > MAX_DEPTH + 1 && input[at - 1] === '>' ? ' ' : undefined
}

function depthStep(kind: string, type: string): number {
  const direction = kind === 'enter' ? 1 : -1
  if (type === 'blockQuote') return direction
  if (type === 'listUnordered' || type === 'listOrdered') return 2 * direction
  return 0
}

/** A continuation line's n-th quote marker continues the n-th open quote, so its depth is that quote's. */
function markerDepths(): (kind: string, token: Token) => number | undefined {
  let depth = 0
  let line = 0
  let onLine = 0
  const quoteDepths: number[] = []
  return (kind, token) => {
    depth += depthStep(kind, token.type)
    if (token.type === 'blockQuote') {
      if (kind === 'enter') quoteDepths.push(depth)
      else quoteDepths.pop()
    }
    if (kind !== 'enter' || token.type !== 'blockQuoteMarker') return undefined
    if (token.start.line !== line) [line, onLine] = [token.start.line, 0]
    return quoteDepths[onLine++] ?? depth
  }
}

/** Carry quote marks past the native container ceiling as text before building a foreign tree. */
export function cappedGfmQuotes(input: string, events: readonly Event[]):
  { source: string, originalOffset: (at: number) => number } | undefined {
  if (!input.includes('>') || !/(?:^|\n)[ \t]*(?:(?:[-*+] |\d+[.)] )|>[ \t]*){3}/u.test(input)) return undefined
  const depthOf = markerDepths()
  const prefixes = new Map<number, string>()
  for (const [kind, token] of events) {
    const depth = depthOf(kind, token)
    if (depth === undefined || depth <= MAX_DEPTH) continue
    const prefix = prefixForQuote(input, depth, token.start.offset)
    if (prefix !== undefined) prefixes.set(token.start.offset, prefix)
  }
  if (prefixes.size === 0) return undefined
  let result = input
  const placed: number[] = []
  for (const [at, prefix] of [...prefixes].sort((a, b) => b[0] - a[0])) {
    result = result.slice(0, at) + prefix + result.slice(at)
    placed.push(at)
  }
  const sorted = placed.sort((a, b) => a - b).map((position, index) => position + index)
  return { source: result, originalOffset: at => {
    let insertions = 0
    while (sorted[insertions] !== undefined && sorted[insertions]! < at) insertions++
    return at - insertions
  } }
}
