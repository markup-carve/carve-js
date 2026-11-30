import { decodeCommonmark } from './character-references.ts'
import type { Event, Token } from 'micromark-util-types'

interface DestinationEdit { key: string, value: string }

/** Characters whose authored spelling 0.1 kept; astral code points too, which `\uFFFF` misses under the `u` flag. */
export const AUTHORED_URL_CHAR = /[%"<>\\^`{|}\[\]\u007F-\u{10FFFF}]/u

function htmlAttribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

function destinationEdit(input: string, token: Token, context: Event[2], serial: number,
  tableRaw?: string): DestinationEdit | undefined {
  const raw = context.sliceSerialize(token)
  if (tableRaw === undefined && !AUTHORED_URL_CHAR.test(raw)) return undefined
  const consumed = tableRaw?.replace(/(\\+)\|/gu, (_whole, slashes: string) => `${'\\'.repeat(slashes.length - 1)}|`)
  // Carve ends a destination at a space or tab, so those stay encoded, as do the controls 0.1 encoded (carve-js#5838).
  const value = (consumed === undefined ? decodeCommonmark(raw) : decodeCommonmark(consumed).replaceAll('|', '%7C'))
    .replaceAll(' ', '%20').replaceAll('\t', '%09').replace(/[\u0000-\u001f\u007f-\u009f]/gu, encodeURIComponent)
  let key = `carveauthoreddestination${serial}x`
  while (input.includes(key)) key += 'x'
  return { key, value }
}

function tableDestinationRows(events: readonly Event[]): Map<number, string[]> {
  const rows = new Map<number, string[]>()
  for (const [kind, token, context] of events) {
    if (kind !== 'exit' || token.type !== 'resourceDestinationString') continue
    const row = rows.get(token.start.line) ?? []
    row.push(context.sliceSerialize(token))
    rows.set(token.start.line, row)
  }
  return rows
}

/** A bare destination ends at whitespace or its unbalanced `)`; `]` counts as encoded, so scans never overlap. */
function encodedResourceAt(input: string, at: number): boolean {
  let depth = 0
  let begin = at
  while (begin < input.length && /[ \t\n]/u.test(input[begin]!)) begin++
  for (let end = begin; end < input.length; end++) {
    const char = input[end]!
    if (AUTHORED_URL_CHAR.test(char)) return true
    if (char === ' ' || char === '\t' || char === '\n') return false
    if (char === '(') depth++
    if (char === ')' && depth-- === 0) return false
  }
  return false
}

function mayEncodeResource(input: string): boolean {
  for (let at = input.indexOf(']('); at !== -1; at = input.indexOf('](', at + 2)) {
    if (encodedResourceAt(input, at + 2)) return true
  }
  return false
}

function mayEncodeDestination(input: string): boolean {
  return mayEncodeResource(input)
    || /(?:^|\n)[ \t]*\[[^\]\n]+\]:[^\n]*[%"<>\\^`{|}\[\]\u007F-\u{10FFFF}]/u.test(input)
}

function syntheticData(token: Token, context: Event[2], key: string): [Event, Event] {
  const data: Token = { type: 'data', start: token.start, end: token.end }
  const replacement = { ...context, sliceSerialize: (current: Token) => current === data ? key : context.sliceSerialize(current) }
  return [['enter', data, replacement], ['exit', data, replacement]]
}

interface DestinationState {
  compiled: Event[]
  edits: DestinationEdit[]
  rows: Map<number, string[]>
  used: Map<number, number>
  tableDepth: number
  preserve: (token: Token) => boolean
}

function tableDestination(state: DestinationState, line: number): string | undefined {
  if (state.tableDepth === 0) return undefined
  const raw = state.rows.get(line)?.[state.used.get(line) ?? 0]
  state.used.set(line, (state.used.get(line) ?? 0) + 1)
  return raw?.includes('\\|') ? raw : undefined
}

function appendDestinationEvent(input: string, events: readonly Event[], at: number, state: DestinationState): number {
  const event = events[at]!
  const [kind, token, context] = event
  if (token.type === 'table') state.tableDepth += kind === 'enter' ? 1 : -1
  if (kind !== 'enter' || (token.type !== 'resourceDestinationString' && token.type !== 'definitionDestinationString')) {
    state.compiled.push(event)
    return at
  }
  if (!state.preserve(token)) { state.compiled.push(event); return at }
  const line = token.start.line
  const edit = destinationEdit(input, token, context, state.edits.length, tableDestination(state, line))
  if (edit === undefined) { state.compiled.push(event); return at }
  let end = at + 1
  while (end < events.length && !(events[end]![0] === 'exit' && events[end]![1] === token)) end++
  if (end === events.length) { state.compiled.push(event); return at }
  state.compiled.push(event, ...syntheticData(token, context, edit.key), events[end]!)
  state.edits.push(edit)
  return end
}

/** Keep decoded destination values through Micromark's URI encoder without parsing the document again. */
export function authoredGfmDestinations(input: string, events: readonly Event[], evidence: readonly Event[],
  preserve: (token: Token) => boolean): {
  events: Event[], restore: (html: string) => string
} {
  if (!mayEncodeDestination(input)) return { events: events as Event[], restore: html => html }
  const state: DestinationState = { compiled: [], edits: [], rows: tableDestinationRows(evidence), used: new Map(),
    tableDepth: 0, preserve }
  for (let at = 0; at < events.length; at++) at = appendDestinationEvent(input, events, at, state)
  const values = new Map(state.edits.map(edit => [edit.key, htmlAttribute(edit.value)]))
  return { events: state.compiled, restore: html => values.size === 0 ? html
    : html.replace(/carveauthoreddestination\d+x+/gu, key => values.get(key) ?? key) }
}
