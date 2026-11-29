import type { Event } from 'micromark-util-types'
import { linkCandidates } from './gfm-recovery-candidates.ts'

interface Edit { start: number, end: number, replacement: string }
export interface AngleRecovery { source: string, originalOffset: (at: number) => number, edits: Edit[] }

type Prefix = { kind: 'quote' | 'list', width: number }

function horizontal(char: string | undefined): boolean { return char === ' ' || char === '\t' }

function parsePrefixes(input: string, start: number): Prefix[] {
  const prefixes: Prefix[] = []
  let at = start
  while (at < start + 3 && input[at] === ' ') at++
  while (at < input.length) {
    if (input[at] === '>') {
      const width = horizontal(input[at + 1]) ? 2 : 1
      prefixes.push({ kind: 'quote', width })
      at += width
      continue
    }
    if (!'-*+'.includes(input[at] ?? '') || !horizontal(input[at + 1])) break
    let width = 1
    while (horizontal(input[at + width])) width++
    prefixes.push({ kind: 'list', width })
    at += width
  }
  return prefixes
}

function previousLine(input: string, start: number): number | undefined {
  if (start === 0) return undefined
  const end = input[start - 1] === '\n' && input[start - 2] === '\r' ? start - 2 : start - 1
  return Math.max(input.lastIndexOf('\n', end - 1), input.lastIndexOf('\r', end - 1)) + 1
}

function emptyQuoteLine(input: string, start: number): boolean {
  let end = start
  while (end < input.length && input[end] !== '\n' && input[end] !== '\r') end++
  return /^[ \t]*(?:>[ \t]*)+$/u.test(input.slice(start, end))
}

function prefixesBefore(input: string, start: number, cache: Map<number, Prefix[]>): Prefix[] {
  const pending: number[] = []
  let line = start
  let prefixes: Prefix[]
  while (true) {
    const cached = cache.get(line)
    if (cached !== undefined) { prefixes = cached; break }
    const explicit = parsePrefixes(input, line)
    if (explicit.length > 0) {
      prefixes = emptyQuoteLine(input, line) ? [] : explicit
      cache.set(line, prefixes)
      break
    }
    const previous = previousLine(input, line)
    if (previous === undefined || input.slice(previous, line).trim() === '') {
      prefixes = []
      cache.set(line, prefixes)
      break
    }
    pending.push(line)
    line = previous
  }
  for (let index = pending.length - 1; index >= 0; index--) {
    prefixes = prefixes.filter(prefix => prefix.kind === 'quote')
    cache.set(pending[index]!, prefixes)
  }
  return prefixes
}

function afterContinuation(input: string, at: number, prefixes: readonly Prefix[]): { end: number, spaces: string } {
  let index = at
  let consumed = 0
  for (const prefix of prefixes) {
    const next = continuationPrefixEnd(input, index, prefix)
    if (next === index) break
    index = next
    consumed++
  }
  const start = index
  while (horizontal(input[index])) index++
  return { end: index, spaces: consumed === prefixes.length ? '' : input.slice(start, index) }
}

function continuationPrefixEnd(input: string, at: number, prefix: Prefix): number {
  if (prefix.kind === 'quote') {
    let marker = at
    while (horizontal(input[marker])) marker++
    if (input[marker] !== '>') return at
    return marker + (horizontal(input[marker + 1]) ? 2 : 1)
  }
  let width = 0
  while (width < prefix.width && horizontal(input[at + width])) width++
  return width < prefix.width ? at : at + width
}

function continuationEdit(input: string, slash: number, prefixes: readonly Prefix[]): Edit {
  const crlf = input[slash + 1] === '\r'
  const line = slash + (crlf ? 3 : 2)
  const after = afterContinuation(input, line, prefixes)
  const spaces = [...after.spaces].map(char => char === '\t' ? '%09' : '%20').join('')
  return { start: slash, end: after.end, replacement: `%5C${crlf ? '%0D' : ''}%0A${spaces}` }
}

function tailCloses(input: string, afterAngle: number, failedTitleUntil: Map<string, number>): boolean {
  let at = afterAngle
  while (tailSpace(input[at])) at++
  if (input[at] === ')') return true
  const quote = input[at]
  if (quote !== '"' && quote !== "'" && quote !== '(') return false
  const close = quote === '(' ? ')' : quote
  at++
  if (at < (failedTitleUntil.get(close) ?? 0)) return false
  while (at < input.length && input[at] !== close) {
    if (input[at] === '\\') at++
    at++
  }
  if (input[at] !== close) {
    failedTitleUntil.set(close, at)
    return false
  }
  at++
  while (tailSpace(input[at])) at++
  return input[at] === ')'
}

function tailSpace(char: string | undefined): boolean {
  return horizontal(char) || char === '\n' || char === '\r'
}

function escapedLineEnd(input: string, at: number): boolean {
  return input[at] === '\\' && (input[at + 1] === '\n' || (input[at + 1] === '\r' && input[at + 2] === '\n'))
}

function nextAnglePart(input: string, at: number, prefixes: readonly Prefix[]):
  { edit?: Edit, next: number, closed: boolean, stopped?: boolean } {
  const char = input[at]
  if (char === '>') return { next: at, closed: true }
  if (char === '<') return { next: at + 1, closed: false, stopped: true }
  if (char === '\n' || char === '\r') return { next: at + 1, closed: false, stopped: true }
  if (escapedLineEnd(input, at)) {
    const edit = continuationEdit(input, at, prefixes)
    return { edit, next: edit.end, closed: false }
  }
  return { next: at + (char === '\\' ? 2 : 1), closed: false }
}

function angleEditsAt(input: string, at: number, prefixes: readonly Prefix[], failedTitleUntil: Map<string, number>):
  { edits: Edit[], end: number } {
  let start = at + 2
  while (horizontal(input[start])) start++
  if (input[start] !== '<') return { edits: [], end: start }
  const edits: Edit[] = []
  for (let index = start + 1; index < input.length;) {
    const part = nextAnglePart(input, index, prefixes)
    if (part.closed) return { edits: edits.length > 0 && tailCloses(input, index + 1, failedTitleUntil) ? edits : [],
      end: index + 1 }
    if (part.stopped) return { edits: [], end: part.next }
    if (part.edit !== undefined) edits.push(part.edit)
    index = part.next
  }
  return { edits: [], end: input.length }
}

function applyEdits(input: string, edits: Edit[]): AngleRecovery {
  const parts: string[] = []
  const offsets = [0]
  let previous = 0
  for (const edit of edits) {
    const plain = input.slice(previous, edit.start)
    parts.push(plain, edit.replacement)
    for (let at = previous; at < edit.start; at++) offsets.push(at + 1)
    for (let at = 0; at < edit.replacement.length; at++) offsets.push(at + 1 === edit.replacement.length ? edit.end : edit.start)
    previous = edit.end
  }
  parts.push(input.slice(previous))
  for (let at = previous; at < input.length; at++) offsets.push(at + 1)
  return { source: parts.join(''), originalOffset: at => offsets[Math.min(Math.max(at, 0), offsets.length - 1)] ?? input.length,
    edits }
}

/** Discard escaped line endings that did not become part of a parsed link or image destination. */
export function keepParsedAngles(input: string, recovery: AngleRecovery, events: readonly Event[]): AngleRecovery | undefined {
  const destinations = events.filter(([kind, token]) => kind === 'enter' && token.type === 'resourceDestinationString')
    .map(([, token]) => [token.start.offset, token.end.offset] as const)
  const kept: Edit[] = []
  let shift = 0
  let destination = 0
  for (const edit of recovery.edits) {
    const start = edit.start + shift
    const end = start + edit.replacement.length
    while (destination < destinations.length && destinations[destination]![1] <= start) destination++
    const span = destinations[destination]
    if (span !== undefined && span[0] <= start && end <= span[1]) kept.push(edit)
    shift += edit.replacement.length - (edit.end - edit.start)
  }
  if (kept.length === recovery.edits.length) return recovery
  return kept.length === 0 ? undefined : applyEdits(input, kept)
}

/** Keep 0.1 native angle destinations whose escaped line ending micromark would otherwise reject. */
export function recoverMultilineAngles(input: string, events: readonly Event[]): AngleRecovery | undefined {
  if (!input.includes('](') || (!input.includes('\\\n') && !input.includes('\\\r\n'))) return undefined
  const candidates = linkCandidates(input, events)
  const edits: Edit[] = []
  const prefixCache = new Map<number, Prefix[]>()
  const failedTitleUntil = new Map<string, number>()
  let scannedEnd = 0
  for (const candidate of candidates) {
    if (!candidate.eligible || candidate.at < scannedEnd) continue
    let prefixes = prefixCache.get(candidate.lineStart)
    if (prefixes === undefined) {
      prefixes = prefixesBefore(input, candidate.lineStart, prefixCache)
    }
    const result = angleEditsAt(input, candidate.at, prefixes, failedTitleUntil)
    scannedEnd = Math.max(candidate.at + 2, result.end)
    edits.push(...result.edits)
  }
  if (edits.length === 0) return undefined
  edits.sort((a, b) => a.start - b.start)
  return applyEdits(input, edits.filter((edit, index) => index === 0 || edit.start > edits[index - 1]!.start))
}
