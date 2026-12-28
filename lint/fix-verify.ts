// Applying the fixes of one pass, and the check that each leaves its construct in the fixed source.
import { type Node } from '../src/ast.ts'
import { parse } from '../src/index.ts'
import { EditMap, type Edit, type Region } from './fix-map.ts'

const encoder = new TextEncoder()
const replacements = new Map<string, Uint8Array>()

function replacement(text: string): Uint8Array {
  let bytes = replacements.get(text)
  if (bytes === undefined) {
    bytes = encoder.encode(text)
    replacements.set(text, bytes)
  }
  return bytes
}

/** What a fix of one finding changes, and the node it must leave where the finding started. */
export interface Plan {
  edits: Edit[]
  /** The offset, in the source before the fix, that the node must cover after it. */
  at: number
  node: Node['type']
  /** The node starts at `at`, rather than only covering it. */
  starts: boolean
}

export interface Candidate {
  rule: string
  plan: Plan
  line: number
  column: number
  key: string
  /** The range of the finding. */
  range: Region
}

export function apply(bytes: Uint8Array, chosen: readonly Candidate[]): Uint8Array {
  const edits = chosen.flatMap((candidate) => candidate.plan.edits).sort((a, b) => a.start - b.start)
  const parts: Uint8Array[] = []
  let at = 0
  for (const edit of edits) {
    parts.push(bytes.subarray(at, edit.start), replacement(edit.text))
    at = edit.end
  }
  parts.push(bytes.subarray(at))
  const result = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  let offset = 0
  for (const part of parts) {
    result.set(part, offset)
    offset += part.length
  }
  return result
}

export function editMap(chosen: readonly Candidate[]): EditMap {
  return new EditMap(chosen.flatMap((candidate) => candidate.plan.edits))
}

interface Span { type: string, start: number, end: number }
interface SpanGroup { spans: Span[], maxEnds: number[] }

function containsSpan(group: SpanGroup | undefined, at: number): boolean {
  if (group === undefined) return false
  let low = 0
  let high = group.spans.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (group.spans[middle]!.start <= at) low = middle + 1
    else high = middle
  }
  return (group.maxEnds[low - 1] ?? -1) > at
}

function heldBySpan(candidate: Candidate, at: number, group: SpanGroup | undefined,
  index: number, text: SpanGroup | undefined): boolean {
  if (candidate.plan.starts && group?.spans[index]?.start === at) return true
  if (!candidate.plan.starts && (group?.maxEnds[index] ?? -1) >= at) return true
  // A two-star pair next to a word is literal both before and after the fix. Its single-star
  // replacement need not form a strong node (C2-I-049), but must remain text at that place.
  return candidate.rule === 'markdown-strong-double-star' && containsSpan(text, at)
}

function spans(bytes: Uint8Array): Span[] {
  const result: Span[] = []
  const pending: unknown[] = [parse(bytes, { positions: true })]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (typeof node !== 'object' || node === null) continue
    const record = node as Record<string, unknown>
    const pos = record['pos'] as { startOffset: number, endOffset: number } | undefined
    if (typeof record['type'] === 'string' && pos !== undefined) result.push({ type: record['type'], start: pos.startOffset, end: pos.endOffset })
    for (const value of Object.values(record)) if (Array.isArray(value)) pending.push(...(value as unknown[]))
  }
  return result
}

/** A fix holds only where its node stands in the fixed source; the others are left for the author. */
export function verified(bytes: Uint8Array, chosen: readonly Candidate[]): Candidate[] {
  let kept = [...chosen]
  for (let round = 0; round < 4 && kept.length > 0; round++) {
    const found = spans(apply(bytes, kept))
    const byType = new Map<string, { spans: Span[], maxEnds: number[] }>()
    for (const span of found) {
      let group = byType.get(span.type)
      if (group === undefined) {
        group = { spans: [], maxEnds: [] }
        byType.set(span.type, group)
      }
      group.spans.push(span)
    }
    for (const group of byType.values()) {
      group.spans.sort((a, b) => a.start - b.start)
      let maxEnd = -1
      for (const span of group.spans) {
        maxEnd = Math.max(maxEnd, span.end)
        group.maxEnds.push(maxEnd)
      }
    }
    const map = editMap(kept)
    const holding = kept.filter((candidate) => {
      const at = map.before(candidate.plan.at)
      const group = byType.get(candidate.plan.node)
      if (group === undefined && candidate.rule !== 'markdown-strong-double-star') return false
      let low = 0
      let high = group?.spans.length ?? 0
      while (low < high) {
        const middle = (low + high) >>> 1
        if (group!.spans[middle]!.start <= at) low = middle + 1
        else high = middle
      }
      return heldBySpan(candidate, at, group, low - 1, byType.get('text'))
    })
    if (holding.length === kept.length) return kept
    kept = holding
  }
  return []
}
