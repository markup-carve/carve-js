// GFM's extended autolinks in literal text (the 0.1 writer rule PART 11 section 8i, carve#7068): the `:` of a bare
// `http://`, `https://` or `ftp://`, the `.` of a bare `www.` and the `@` of a bare address would turn text into a link.
// The decision reads the inline line as a whole, so a URL split across nodes is caught as well.
import type { Inline } from '../ast.ts'
import { isUnresolved } from './common.ts'

const COLON = /:(?:\/\/|\/?$)/u
const SPOT = /[:.@]/gu
const OPENER = /[<&]/gu
/** What a `<` or `&` opens for a reader: HTML, a CommonMark autolink of a scheme or an address, or a character reference. */
const OPENED = /<(?:[A-Za-z/!?]|[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@)|&(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]*);/uy
const EMAIL_LOCAL_CHARACTER = /[A-Za-z0-9._+-]/u
const EMAIL_DOMAIN_CHARACTER = /[A-Za-z0-9_-]/u
/** The delimiter runs the writer spells as Markdown; their characters stand in the line between their text and the rest. */
const DELIMITED = new Set(['emphasis', 'strong', 'strike', 'delete'])
/** GFM links nothing in link text, so a link's text is one boundary of the line. A link with no definition is text instead. */
const OPAQUE = new Set(['link', 'image', 'autolink'])

/** Whether `value` holds a `:`, `.` or `@` that could open an autolink, with plain substring tests on the hot path. */
export function isCandidate(value: string): boolean {
  return value.charCodeAt(0) === 46 || value.includes('w.') || value.includes('W.') || value.includes('@')
    || (value.includes(':') && COLON.test(value))
}


/** The inlines a node writes with no markup of its own around them, or undefined. */
type Flattened = (node: Inline) => readonly Inline[] | undefined

interface Spot { node: Inline, local: number, global: number }

/** How the writer spells the inlines of a line. */
export interface LineWriter {
  /** The literal text of a node, or undefined; a link or an autolink has one only where it is written as text. */
  literal: (node: Inline) => string | undefined
  flattened: Flattened
  /** The underscores of `value`, the literal text of `node`, that take an escape. */
  underscores: (node: Inline, value: string) => ReadonlySet<number>
}

interface LineView {
  view: string
  spots: Spot[]
  /** Each `<` and `&`, which a node beside it can complete. */
  openers: Spot[]
  /** The view positions of the underscores that take an escape. */
  escaped: Set<number>
  /** Whether a link or an autolink of the line is written as text. */
  refused: boolean
  writer: LineWriter
}

/** Whether any literal of `list` could take part in a bare autolink, so plain prose skips the line view. */
function hasCandidate(list: readonly Inline[], { literal, flattened }: LineWriter, inLink: boolean): boolean {
  const pending: (readonly Inline[])[] = [list]
  for (let nodes = pending.pop(); nodes !== undefined; nodes = pending.pop()) {
    for (const node of nodes) {
      // The raw text of the two most common nodes skips the copy `clean` makes; it drops only CR, DEL and C1.
      const value = node.type === 'text' || node.type === 'literal_inline' ? node.value : literal(node)
      if (value === undefined) pending.push(flattened(node) ?? childrenOf(node) ?? [])
      else if (OPAQUE.has(node.type) || (!inLink && isCandidate(value))) return true
    }
  }
  return false
}

export function childrenOf(node: Inline): readonly Inline[] | undefined {
  return 'children' in node && Array.isArray(node.children) ? node.children as Inline[] : undefined
}

function addLiteral(line: LineView, node: Inline, value: string): void {
  // A symbol keeps its colons: 0.1 wrote `:name:` as it stands.
  if (node.type !== 'symbol' && isCandidate(value)) {
    for (const match of value.matchAll(SPOT)) line.spots.push({ node, local: match.index, global: line.view.length + match.index })
  }
  if (OPAQUE.has(node.type)) line.refused = true
  for (const match of value.matchAll(OPENER)) line.openers.push({ node, local: match.index, global: line.view.length + match.index })
  if (value.includes('_')) for (const at of line.writer.underscores(node, value)) line.escaped.add(line.view.length + at)
  line.view += value
}

/** Adds what `node` writes before its children, and leaves those and what follows them on `pending`. */
function addInline(line: LineView, node: Inline, pending: (Inline | string)[]): void {
  const value = line.writer.literal(node)
  if (value !== undefined) return addLiteral(line, node, value)
  if (node.type === 'soft_break' || node.type === 'hard_break') {
    line.view += '\n'
    return
  }
  if (node.type === 'comment') return
  const flat = line.writer.flattened(node)
  const children = OPAQUE.has(node.type) ? undefined : childrenOf(node)
  if (flat !== undefined) {
    pushReversed(pending, flat)
  } else if (node.type === 'link' && isUnresolved(node)) {
    line.view += '['
    pending.push(']')
    pushReversed(pending, node.children)
  } else if (children === undefined) line.view += '~'
  else {
    const delimited = DELIMITED.has(node.type)
    line.view += delimited ? '*' : '<'
    pending.push(delimited ? '*' : '>')
    pushReversed(pending, children)
  }
}

/** Puts `nodes` on `pending` so that the first one is taken next. */
export function pushReversed(pending: (Inline | string)[], nodes: readonly Inline[]): void {
  for (let at = nodes.length - 1; at >= 0; at--) pending.push(nodes[at]!)
}

/**
 * The positions of `list`'s literal text that need an escape, by node. The line view keeps the literal text and
 * stands a boundary character in for every mark or element the writer spells, and for every node whose text GFM
 * never links (code, links and images). GFM links no bare address in link text, so there `inLink` leaves those alone.
 */
export function autolinkEscapes(
  list: readonly Inline[], writer: LineWriter, inLink = false,
): Map<Inline, ReadonlySet<number>> | undefined {
  if (!hasCandidate(list, writer, inLink)) return undefined
  const line: LineView = { view: '', spots: [], openers: [], escaped: new Set(), refused: false, writer }
  const pending: (Inline | string)[] = []
  pushReversed(pending, list)
  for (let part = pending.pop(); part !== undefined; part = pending.pop()) {
    if (typeof part === 'string') line.view += part
    else addInline(line, part, pending)
  }
  let escapes: Map<Inline, Set<number>> | undefined
  const spots = [
    ...inLink ? [] : line.spots.filter((spot) => opensAutolink(line, spot.global)),
    ...line.refused ? line.openers.filter((spot) => opensMarkup(line.view, spot.global)) : [],
  ]
  for (const spot of spots) {
    escapes ??= new Map()
    const positions = escapes.get(spot.node) ?? new Set<number>()
    positions.add(spot.local)
    escapes.set(spot.node, positions)
  }
  return escapes
}

function opensMarkup(line: string, offset: number): boolean {
  OPENED.lastIndex = offset
  return OPENED.test(line)
}

function opensAutolink(line: LineView, offset: number): boolean {
  const ch = line.view[offset]
  if (ch === ':') return opensSchemeAutolink(line.view, offset)
  if (ch === '.') return opensWwwAutolink(line, offset)
  return opensEmailAutolink(line, offset)
}

/** U1: the `:` of `http://`, `https://` or `ftp://` not after an ASCII letter. */
function opensSchemeAutolink(line: string, offset: number): boolean {
  if (line.slice(offset + 1, offset + 3) !== '//') return false
  const scheme = /(?:https?|ftp)$/iu.exec(line.slice(Math.max(0, offset - 5), offset))
  if (scheme === null) return false
  return !/[A-Za-z]/u.test(line[offset - scheme[0].length - 1] ?? '')
}

/** U2: the `.` of `www.` not after an ASCII letter or digit. GFM also links `WWW.`, which 0.1 left alone outside a refused link. */
function opensWwwAutolink({ view: line, refused }: LineView, offset: number): boolean {
  const prefix = line.slice(Math.max(0, offset - 3), offset)
  if ((refused ? prefix.toLowerCase() : prefix) !== 'www') return false
  return !/[A-Za-z0-9]/u.test(line[offset - 4] ?? '')
}

/**
 * E1: a local part of `[A-Za-z0-9._+-]`, then labels of `[A-Za-z0-9_-]` joined by periods, at least one period, and a
 * last character that is neither `-` nor `_`. Walked character by character: the line can hold many addresses.
 */
function opensEmailAutolink({ view: line, escaped }: LineView, offset: number): boolean {
  if (!EMAIL_LOCAL_CHARACTER.test(line[offset - 1] ?? '')) return false
  let at = offset + 1
  let periods = 0
  while (at < line.length) {
    if (EMAIL_DOMAIN_CHARACTER.test(line[at]!)) {
      // An address ends in front of the backslash of an escaped underscore.
      if (escaped.has(at) && endsAddress(line, at, periods)) return true
      at++
      continue
    }
    if (line[at] === '.' && EMAIL_DOMAIN_CHARACTER.test(line[at + 1] ?? '')) {
      // GFM ends an address in front of a period that no letter or digit follows.
      if (/[_-]/u.test(line.charAt(at + 1)) && endsAddress(line, at, periods)) return true
      periods++
      at++
      continue
    }
    break
  }
  return endsAddress(line, at, periods)
}

function endsAddress(line: string, end: number, periods: number): boolean {
  return periods > 0 && !/[._-]/u.test(line[end - 1]!)
}
