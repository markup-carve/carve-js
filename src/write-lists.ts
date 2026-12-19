// The markers of a list (C2-W-044, C2-W-045) and whether two lists would read as one (C2-W-028).
import { ORDERED_DIGITS, ORDERED_DOT, ORDERED_LETTERS } from './write-tables.ts'
import type { ListNode, Node } from './ast.ts'
import { braceBlock } from './write-attributes.ts'
import type { Writer } from './write-state.ts'

type ListWriter = Pick<Writer, 'bareDotLead' | 'lead' | 'facts'>

/** C2-B-036: a number marker has at most nine digits, and a roman numeral at most nine letters. */
const MAX_DECIMAL = 10 ** ORDERED_DIGITS - 1
const MAX_ROMAN = 3999
const LETTERS = 26
/** The values of the one-letter roman numerals, which an alphabetic list reads as letters (C2-B-042). */
const ROMAN_LETTERS = [1, 5, 10, 50, 100, 500, 1000]
const ROMAN_PLACES: readonly (readonly [number, string])[] = [
  [1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'],
  [5, 'v'], [4, 'iv'], [1, 'i'],
]

interface ListMarkers {
  /** The marker of each item, without the space behind it. */
  markers: string[]
  /** C2-B-045: the start value that no first marker can carry, for the attribute line. */
  start: string | null
}

function roman(value: number): string {
  let out = ''
  let rest = value
  for (const [amount, letters] of ROMAN_PLACES) {
    while (rest >= amount) {
      out += letters
      rest -= amount
    }
  }
  return out
}

/** The marker text of `value` in a letter style, or null where the marker grammar cannot hold it (C2-B-036). */
function letterMarker(style: string, value: number): string | null {
  const lower = style.toLowerCase()
  let text: string | null = null
  if (lower === 'a') text = value >= 1 && value <= LETTERS ? String.fromCharCode(96 + value) : null
  else if (value >= 1 && value <= MAX_ROMAN) text = roman(value)
  if (text === null || text.length > ORDERED_LETTERS) return null
  return style === lower ? text : text.toUpperCase()
}

/** C2-B-042: whether a first marker of `value` would be read as the other letter style. */
function readsAsOtherStyle(style: string, value: number): boolean {
  const lower = style.toLowerCase()
  if (lower === 'a') return value === 9
  return value !== 1 && ROMAN_LETTERS.includes(value)
}

/** C2-W-045: letters or numerals in sequence; a value that no marker holds is the first value of the style. */
function letterMarkers(style: string, delimiter: string, start: number, count: number): ListMarkers {
  const first = letterMarker(style, start)
  const moved = first === null || readsAsOtherStyle(style, start)
  const from = moved ? 1 : start
  const markers: string[] = []
  for (let at = 0; at < count; at++) markers.push(`${letterMarker(style, from + at) ?? letterMarker(style, 1)!}${delimiter}`)
  return { markers, start: moved ? String(start) : null }
}

/** C2-W-044: a decimal list with written numbers. Only the first marker carries a value (C2-B-041). */
function numberedMarkers(delimiter: string, start: number, count: number): ListMarkers {
  const markers: string[] = []
  for (let at = 0; at < count; at++) markers.push(`${start + at > MAX_DECIMAL ? 1 : start + at}${delimiter}`)
  return { markers, start: null }
}

function decimalMarkers(w: ListWriter, node: ListNode, delimiter: string, authored: number, count: number): ListMarkers {
  // C2-W-044, C2-B-219: a start of more than nine digits is neither a marker nor a start value, so the
  // list is written from 1 and the readback reports the field.
  const start = authored > MAX_DECIMAL ? 1 : authored
  // C2-L-031: a bare `)` is no marker. C2-L-030: with no fact a list with the period takes the bare dot.
  // C2-W-044, C2-B-229: only a dot directly behind the bare dot reads as text; a task box or quote
  // mark between them leaves it a marker.
  const behindBareDot = w.bareDotLead !== null && (w.lead?.endsWith(w.bareDotLead) ?? false)
  const bare = delimiter === ORDERED_DOT && !behindBareDot && !node.children.some(opensWithDot) &&
    (w.facts?.get(node)?.bare ?? true)
  if (!bare) return numberedMarkers(delimiter, start, count)
  return { markers: new Array<string>(count).fill('.'), start: start === 1 ? null : String(start) }
}

/**
 * C2-B-043: an item whose text starts with a dot and a space on its marker line leaves a bare dot before it no
 * marker. Paragraph attributes put that text on a later line.
 */
function opensWithDot(item: ListNode['children'][number]): boolean {
  if (item.task !== undefined) return false
  const first = item.children[0]
  if (first?.type !== 'paragraph' || braceBlock(first) !== '') return false
  const lead = first.children[0]
  return lead?.type === 'text' && lead.value.startsWith(ORDERED_DOT + ' ')
}

/** The markers of the items of `node`, and the start value for its attribute line. */
export function listMarkers(w: ListWriter, node: ListNode): ListMarkers {
  const count = node.children.length
  const marker = node.marker
  if (marker.kind !== 'ordered') return { markers: new Array<string>(count).fill(marker.char ?? '-'), start: null }
  const style = marker.style ?? '1'
  const delimiter = marker.delimiter ?? '.'
  const start = marker.start ?? 1
  return style === '1' ? decimalMarkers(w, node, delimiter, start, count) : letterMarkers(style, delimiter, start, count)
}

function isUpper(style: string): boolean {
  return style !== style.toLowerCase()
}

function markerStyle(list: ListNode): string {
  return list.marker.style ?? '1'
}

function markerDelimiter(list: ListNode): string {
  return list.marker.delimiter ?? '.'
}

function sameOrderedKind(w: ListWriter, a: ListNode, b: ListNode): boolean {
  const first = markerStyle(a)
  const second = markerStyle(b)
  if (markerDelimiter(a) !== markerDelimiter(b)) return false
  if (first === second) return true
  if (first === '1' || second === '1' || isUpper(first) !== isUpper(second)) return false
  // C2-W-028: only a marker the first list can read needs a three-blank-line boundary.
  const marker = listMarkers(w, b).markers[0] ?? ''
  const letter = marker.slice(0, -1)
  if (letter.length !== 1) return false
  return first.toLowerCase() === 'a' || 'ivxlcdmIVXLCDM'.includes(letter)
}

/** C2-B-049, C2-B-053: whether the list `b` directly after the list `a` would continue it. */
export function sameListKind(w: ListWriter, a: Node, b: Node): boolean {
  if (a.type === 'definition_list') return b.type === 'definition_list'
  if (a.type !== 'list' || b.type !== 'list' || a.marker.kind !== b.marker.kind) return false
  return a.marker.kind === 'ordered' ? sameOrderedKind(w, a, b) : a.marker.char === b.marker.char
}
