/**
 * carve-js#5887: cmark-gfm links an email in any text node (GFM 6.9), as the 0.1 importer did. micromark also refuses
 * one right after a `_` emphasis marker or an unbalanced `[`; such an address reaches the compiler as plain `data`.
 * This pass reads a run of data and escape tokens as cmark-gfm reads a text node and rewrites each address in it to an
 * email literal. An escaped `+` ends the run: gfm-email-escapes.ts links that address.
 */
import type { Event, Point, Token, TokenizeContext } from 'micromark-util-types'
import { append } from '../../src/append.ts'

const LOCAL = /[A-Za-z0-9.+_-]/u
const ALNUM = /[A-Za-z0-9]/u
const DOMAIN = /[A-Za-z0-9_-]/u
// Data inside these is no text node of its own, or already link text.
const NESTED: ReadonlySet<string> = new Set(['link', 'image', 'definition', 'gfmFootnoteCall', 'gfmFootnoteDefinitionLabel'])
const TEXT: ReadonlySet<string> = new Set(['paragraph', 'atxHeadingText', 'setextHeadingText', 'tableHeader', 'tableData'])
const SEQUENCES: ReadonlySet<string> = new Set(['emphasisSequence', 'strongSequence', 'strikethroughSequence'])

interface Part { type: 'data' | 'literalAutolinkEmail', start: number, end: number }
/** A text node: its text, the source offset of each character and of its end, and its first and last event. */
interface Run { text: string, offsets: number[], first: number, last: number }
interface Walk { text: number, nested: number, before: Token | undefined }

/** The address of cmark-gfm's email scan around the `@` at `at`, as offsets into `text`. */
function addressAt(text: string, at: number): { start: number, end: number } | undefined {
  let start = at
  while (start > 0 && LOCAL.test(text[start - 1]!)) start--
  if (start === at) return undefined
  let end = at + 1
  let dots = 0
  for (; end < text.length; end++) {
    const char = text[end]!
    if (ALNUM.test(char)) continue
    if (char === '@') return undefined
    if (char === '.' && ALNUM.test(text[end + 1] ?? '')) { dots++; continue }
    if (char !== '-' && char !== '_') break
  }
  if (end - at < 2 || dots === 0 || !/[A-Za-z]/u.test(text[end - 1]!)) return undefined
  return { start, end }
}

/** The data and address parts of `text`; `edges` tell whether the text before and after the run joins it. */
function addressParts(text: string, edges: { before: boolean, after: boolean }): Part[] | undefined {
  const parts: Part[] = []
  let from = 0
  for (let at = text.indexOf('@'); at !== -1; at = text.indexOf('@', at + 1)) {
    const address = addressAt(text, at)
    if (address === undefined || address.start < from || (address.start === 0 && edges.before)
      || (address.end === text.length && edges.after)) continue
    if (address.start > from) parts.push({ type: 'data', start: from, end: address.start })
    parts.push({ type: 'literalAutolinkEmail', start: address.start, end: address.end })
    from = address.end
    at = address.end - 1
  }
  if (parts.length === 0) return undefined
  if (from < text.length) parts.push({ type: 'data', start: from, end: text.length })
  return parts
}

function pointAt(base: Point, offset: number): Point {
  const by = offset - base.offset
  return { ...base, column: base.column + by, offset,
    ...(base._bufferIndex === undefined ? {} : { _bufferIndex: base._bufferIndex + by }) }
}

function partEvents(run: Run, base: Point, context: TokenizeContext, parts: readonly Part[]): Event[] {
  const result: Event[] = []
  for (const part of parts) {
    const piece: Token = { type: part.type, start: pointAt(base, run.offsets[part.start]!), end: pointAt(base, run.offsets[part.end]!) }
    const sliced = run.text.slice(part.start, part.end)
    const own = { ...context, sliceSerialize: (current: Token) => current === piece ? sliced : context.sliceSerialize(current) }
    if (part.type === 'data') { result.push(['enter', piece, own], ['exit', piece, own]); continue }
    const wrapper: Token = { type: 'literalAutolink', start: piece.start, end: piece.end }
    result.push(['enter', wrapper, own], ['enter', piece, own], ['exit', piece, own], ['exit', wrapper, own])
  }
  return result
}

/** The length in events of the data token or character escape at `at`, if it continues a run ending at `end`. */
function atomLength(events: readonly Event[], at: number, end: number): number {
  const [kind, token] = events[at] ?? []
  if (kind !== 'enter' || token?.start.offset !== end) return 0
  if (token.type === 'data') return 2
  const value = events[at + 3]
  return token.type === 'characterEscape' && value?.[1].type === 'characterEscapeValue' && events[at + 5]?.[1] === token
    && value[2].sliceSerialize(value[1]) !== '+' ? 6 : 0
}

function runAt(events: readonly Event[], first: number): Run {
  const run: Run = { text: '', offsets: [], first, last: first }
  let at = first
  let end = events[first]![1].start.offset
  for (let length = atomLength(events, at, end); length > 0; length = atomLength(events, at, end)) {
    const [, token, context] = events[at]!
    const value = events[at + 3]
    const text = length === 2 || value === undefined ? context.sliceSerialize(token) : value[2].sliceSerialize(value[1])
    for (let i = 0; i < text.length; i++) run.offsets.push(length === 2 ? token.start.offset + i : token.start.offset)
    run.text += text
    end = token.end.offset
    run.last = at + length - 1
    at += length
  }
  run.offsets.push(end)
  return run
}

function nextEntered(events: readonly Event[], from: number): Token | undefined {
  for (let at = from; at < events.length; at++) if (events[at]![0] === 'enter') return events[at]![1]
  return undefined
}

function rewritten(events: readonly Event[], run: Run, input: string, walk: Walk): Event[] | undefined {
  if (!run.text.includes('@')) return undefined
  // An address at the run's edge goes on into the token beside it unless that token is an emphasis marker.
  const joins = (char: string | undefined, neighbor: Token | undefined, pattern: RegExp): boolean =>
    pattern.test(char ?? '') && !SEQUENCES.has(neighbor?.type ?? '')
  const [, first, context] = events[run.first]!
  const parts = addressParts(run.text, { before: joins(input[first.start.offset - 1], walk.before, LOCAL),
    after: joins(input[run.offsets.at(-1)!], nextEntered(events, run.last + 1), DOMAIN) })
  return parts === undefined ? undefined : partEvents(run, first.start, context, parts)
}

function step(walk: Walk, [kind, token]: Event): void {
  const by = kind === 'enter' ? 1 : -1
  if (TEXT.has(token.type)) walk.text += by
  if (NESTED.has(token.type)) walk.nested += by
  if (kind === 'exit') walk.before = token
}

/** The index of the last event of the run of atoms from `first`. */
function runEnd(events: readonly Event[], first: number): number {
  let at = first
  let end = events[first]![1].start.offset
  let last = first
  for (let length = atomLength(events, at, end); length > 0; length = atomLength(events, at, end)) {
    end = events[at]![1].end.offset
    last = at + length - 1
    at += length
  }
  return last
}

/** The run of text atoms from `at`, rewritten where it holds an address; a lone event where no run starts there. */
function editedRun(events: readonly Event[], at: number, input: string, walk: Walk): { last: number, edited?: Event[] } {
  const [kind, token] = events[at]!
  if (kind !== 'enter' || walk.text === 0 || walk.nested > 0 || atomLength(events, at, token.start.offset) === 0) return { last: at }
  const last = runEnd(events, at)
  if (!input.slice(token.start.offset, events[last]![1].end.offset).includes('@')) return { last }
  const edited = rewritten(events, runAt(events, at), input, walk)
  return edited === undefined ? { last } : { last, edited }
}

/** The events with each unlinked email of a text node as an email literal. */
export function linkedTextEmails(input: string, events: Event[]): Event[] {
  if (!input.includes('@')) return events
  const out: Event[] = []
  const walk: Walk = { text: 0, nested: 0, before: undefined }
  let changed = false
  for (let at = 0; at < events.length; at++) {
    const { last, edited } = editedRun(events, at, input, walk)
    if (edited !== undefined) append(out, edited)
    for (let i = at; i <= last; i++) {
      step(walk, events[i]!)
      if (edited === undefined) out.push(events[i]!)
    }
    changed ||= edited !== undefined
    at = last
  }
  return changed ? out : events
}
