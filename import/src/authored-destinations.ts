import { decodeCommonmark } from './character-references.ts'
import type { Event, Token } from 'micromark-util-types'

interface DestinationEdit { key: string, value: string }

/** The characters micromark percent-encodes in a destination and Carve reads literally, astral code points included. */
const AUTHORED_URL_CHAR = /[%"<>\\^`{|}\[\]\u007F-\u{10FFFF}]/u

/** A destination as Carve spells it: a space or tab would end it, and 0.1 encoded the controls (carve-js#5838). */
export function authoredDestination(source: string): string {
  return decodeCommonmark(source).replace(/[\u0000- \u007f-\u009f]/gu, encodeURIComponent)
}

function htmlAttribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

function destinationEdit(input: string, raw: string, serial: number, tableRaw?: string): DestinationEdit | undefined {
  const value = tableRaw === undefined ? authoredDestination(raw)
    : authoredDestination(tableRaw.replace(/(\\+)\|/gu, (_whole, slashes: string) => `${'\\'.repeat(slashes.length - 1)}|`))
      .replaceAll('|', '%7C')
  if (tableRaw === undefined && !AUTHORED_URL_CHAR.test(value)) return undefined
  let key = `carveauthoreddestination${serial}x`
  while (input.includes(key)) key += 'x'
  return { key, value }
}

function syntheticData(token: Token, context: Event[2], key: string): [Event, Event] {
  const data: Token = { type: 'data', start: token.start, end: token.end }
  const replacement = { ...context, sliceSerialize: (current: Token) => current === data ? key : context.sliceSerialize(current) }
  return [['enter', data, replacement], ['exit', data, replacement]]
}

interface DestinationState {
  compiled: Event[]
  /** The first event not copied to `compiled` yet. */
  copied: number
  edits: DestinationEdit[]
  authored: (token: Token) => string
  tableDepth: number
}

function tableDestination(state: DestinationState, token: Token): string | undefined {
  if (state.tableDepth === 0) return undefined
  const raw = state.authored(token)
  return raw.includes('\\|') ? raw : undefined
}

function replaceDestination(input: string, events: readonly Event[], at: number, state: DestinationState): void {
  const [, token, context] = events[at]!
  const edit = destinationEdit(input, context.sliceSerialize(token), state.edits.length, tableDestination(state, token))
  if (edit === undefined) return
  let end = at + 1
  while (end < events.length && events[end]![1] !== token) end++
  if (end === events.length) return
  for (let index = state.copied; index <= at; index++) state.compiled.push(events[index]!)
  state.compiled.push(...syntheticData(token, context, edit.key))
  state.copied = end
  state.edits.push(edit)
}

/** Keep decoded destination values through micromark's URI encoder without parsing the document again. */
export function authoredDestinations(input: string, events: Event[], authored: (token: Token) => string,
  preserve: (token: Token) => boolean): { events: Event[], restore: (html: string) => string } {
  const state: DestinationState = { compiled: [], copied: 0, edits: [], authored, tableDepth: 0 }
  for (let at = 0; at < events.length; at++) {
    const [kind, token] = events[at]!
    if (token.type === 'table') state.tableDepth += kind === 'enter' ? 1 : -1
    if (kind === 'enter' && (token.type === 'resourceDestinationString' || token.type === 'definitionDestinationString')
      && preserve(token)) replaceDestination(input, events, at, state)
  }
  if (state.edits.length === 0) return { events, restore: html => html }
  for (let index = state.copied; index < events.length; index++) state.compiled.push(events[index]!)
  const values = new Map(state.edits.map(edit => [edit.key, htmlAttribute(edit.value)]))
  return { events: state.compiled,
    restore: html => html.replace(/carveauthoreddestination\d+x+/gu, key => values.get(key) ?? key) }
}
