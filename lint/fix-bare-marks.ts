// The fixes that write a bare `*` or `/`. Where that mark would not open or close (C2-I-047, C2-I-048), they write the
// braced form, which has no condition on the characters around it (C2-I-055).
import type { Node } from '../src/ast.ts'
import { isWord } from '../src/pair-marks.ts'
import type { Edit } from './fix-map.ts'
import type { Candidate } from './fix-verify.ts'

const decoder = new TextDecoder('utf-8', { ignoreBOM: true })
const MAX_CHARACTER_BYTES = 4

function characterBefore(bytes: Uint8Array, at: number): string | undefined {
  let start = at - 1
  while (start > 0 && start > at - MAX_CHARACTER_BYTES && (bytes[start]! & 0xc0) === 0x80) start--
  return start < 0 ? undefined : [...decoder.decode(bytes.subarray(start, at))].at(-1)
}

function characterAt(bytes: Uint8Array, at: number): string | undefined {
  return [...decoder.decode(bytes.subarray(at, at + MAX_CHARACTER_BYTES))][0]
}

/** The edits of a span whose bare marks stand at the ends of `[start, end)`, braced next to a word character. */
export function spanEdits(bytes: Uint8Array, start: number, end: number, width: number, mark: string): Edit[] {
  const beside = isWord(characterBefore(bytes, start)) || isWord(characterAt(bytes, end))
  return [{ start, end: start + width, text: beside ? `{${mark}` : mark }, { start: end - width, end, text: beside ? `${mark}}` : mark }]
}

const BARE_MARKS: ReadonlyMap<Node['type'], string> = new Map([['emphasis', '/'], ['strong', '*']])

/** The candidate in the braced form, or null where it writes no bare mark. */
export function braced(candidate: Candidate): Candidate | null {
  const { edits, node } = candidate.plan
  const [open, close] = edits
  const mark = BARE_MARKS.get(node)
  if (mark === undefined || edits.length !== 2 || open?.text !== mark || close?.text !== mark) return null
  return { ...candidate, plan: { ...candidate.plan, edits: [{ ...open, text: `{${mark}` }, { ...close, text: `${mark}}` }] } }
}

const isSpace = (character: string | undefined): boolean => character === undefined || /^\s$/u.test(character)

/** ASCII words between whitespace, or in the braced form also between words: these marks always make a span. */
export function alwaysHolds(bytes: Uint8Array, candidate: Candidate): boolean {
  const [open, close] = candidate.plan.edits
  if (open === undefined || close === undefined) return false
  const inBraces = open.text.startsWith('{')
  for (let at = open.end; at < close.start; at++) if (!/[A-Za-z0-9 ]/.test(String.fromCharCode(bytes[at]!))) return false
  if (bytes[open.end] === 0x20 || bytes[close.start - 1] === 0x20) return false
  return [characterBefore(bytes, open.start), characterAt(bytes, close.end)]
    .every((character) => isSpace(character) || (inBraces && isWord(character)))
}
