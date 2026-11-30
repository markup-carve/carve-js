// GFM's extended autolinks in literal text (the 0.1 writer rule PART 11 section 8i, carve#7068): the `:` of a bare
// `http://`, `https://` or `ftp://`, the `.` of a bare `www.` and the `@` of a bare address would turn text into a link.
// The decision reads the inline line as a whole, so a URL split across nodes is caught as well.
import type { Inline } from '../ast.ts'

const COLON = /:(?:\/\/|\/?$)/u
const SPOT = /[:.@]/gu
const EMAIL_LOCAL_CHARACTER = /[A-Za-z0-9._+-]/u
const EMAIL_DOMAIN_CHARACTER = /[A-Za-z0-9_-]/u
/** The delimiter runs the writer spells as Markdown; their characters stand in the line between their text and the rest. */
const DELIMITED = new Set(['emphasis', 'strong', 'strike', 'delete'])
/** GFM links nothing in link text, so a link's text is one boundary of the line. */
const OPAQUE = new Set(['link', 'image', 'autolink'])

/** Whether `value` holds a `:`, `.` or `@` that could open an autolink, with plain substring tests on the hot path. */
export function isCandidate(value: string): boolean {
  return value.charCodeAt(0) === 46 || value.includes('w.') || value.includes('@') || (value.includes(':') && COLON.test(value))
}


/** The inlines a node writes with no markup of its own around them, or undefined. */
type Flattened = (node: Inline) => readonly Inline[] | undefined

interface Spot { node: Inline, local: number, global: number }

interface LineView {
  view: string
  spots: Spot[]
  literal: (node: Inline) => string | undefined
  flattened: Flattened
}

/** Whether any literal of `list` could take part in a bare autolink, so plain prose skips the line view. */
function hasCandidate(list: readonly Inline[], literal: (node: Inline) => string | undefined, flattened: Flattened): boolean {
  for (const node of list) {
    // The raw text of the two most common nodes skips the copy `clean` makes; it drops only CR, DEL and C1.
    const value = node.type === 'text' || node.type === 'literal_inline' ? node.value : literal(node)
    if (value !== undefined ? isCandidate(value) : hasCandidate(flattened(node) ?? childrenOf(node) ?? [], literal, flattened)) {
      return true
    }
  }
  return false
}

function childrenOf(node: Inline): readonly Inline[] | undefined {
  return 'children' in node && Array.isArray(node.children) ? node.children as Inline[] : undefined
}

function addLiteral(line: LineView, node: Inline, value: string): void {
  // A symbol keeps its colons: 0.1 wrote `:name:` as it stands.
  if (node.type !== 'symbol' && isCandidate(value)) {
    for (const match of value.matchAll(SPOT)) line.spots.push({ node, local: match.index, global: line.view.length + match.index })
  }
  line.view += value
}

function addInline(line: LineView, node: Inline): void {
  const value = line.literal(node)
  if (value !== undefined) return addLiteral(line, node, value)
  if (node.type === 'soft_break' || node.type === 'hard_break') {
    line.view += '\n'
    return
  }
  if (node.type === 'comment') return
  const flat = line.flattened(node)
  const children = OPAQUE.has(node.type) ? undefined : childrenOf(node)
  if (flat !== undefined) {
    for (const child of flat) addInline(line, child)
  } else if (children === undefined) line.view += '~'
  else {
    const delimited = DELIMITED.has(node.type)
    line.view += delimited ? '*' : '<'
    for (const child of children) addInline(line, child)
    line.view += delimited ? '*' : '>'
  }
}

/**
 * The positions of `list`'s literal text that need an escape, by node. The line view keeps the literal text and
 * stands a boundary character in for every mark or element the writer spells, and for every node whose text GFM
 * never links (code, links and images).
 */
export function autolinkEscapes(
  list: readonly Inline[],
  literal: (node: Inline) => string | undefined,
  flattened: Flattened,
): Map<Inline, ReadonlySet<number>> | undefined {
  if (!hasCandidate(list, literal, flattened)) return undefined
  const line: LineView = { view: '', spots: [], literal, flattened }
  for (const node of list) addInline(line, node)
  let escapes: Map<Inline, Set<number>> | undefined
  for (const spot of line.spots) {
    if (!opensAutolink(line.view, spot.global)) continue
    escapes ??= new Map()
    const positions = escapes.get(spot.node) ?? new Set<number>()
    positions.add(spot.local)
    escapes.set(spot.node, positions)
  }
  return escapes
}

function opensAutolink(line: string, offset: number): boolean {
  const ch = line[offset]
  if (ch === ':') return opensSchemeAutolink(line, offset)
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

/** U2: the `.` of `www.` not after an ASCII letter or digit. */
function opensWwwAutolink(line: string, offset: number): boolean {
  if (line.slice(Math.max(0, offset - 3), offset) !== 'www') return false
  return !/[A-Za-z0-9]/u.test(line[offset - 4] ?? '')
}

/**
 * E1: a local part of `[A-Za-z0-9._+-]`, then labels of `[A-Za-z0-9_-]` joined by periods, at least one period, and a
 * last character that is neither `-` nor `_`. Walked character by character: the line can hold many addresses.
 */
function opensEmailAutolink(line: string, offset: number): boolean {
  if (!EMAIL_LOCAL_CHARACTER.test(line[offset - 1] ?? '')) return false
  let at = offset + 1
  let periods = 0
  while (at < line.length) {
    if (EMAIL_DOMAIN_CHARACTER.test(line[at]!)) {
      at++
      continue
    }
    if (line[at] === '.' && at > offset + 1 && EMAIL_DOMAIN_CHARACTER.test(line[at + 1] ?? '')) {
      periods++
      at++
      continue
    }
    break
  }
  return periods > 0 && !/[_-]/u.test(line[at - 1]!)
}
