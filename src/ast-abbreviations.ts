// C2-I-098 to C2-I-100: each occurrence of a defined term in the ordinary text of an inline flow
// is an abbreviation node. A term is ASCII letters and digits (C2-B-084) and matches a whole word.
import { PieceSlicer, SourceCursor } from './joined-text.ts'
import { type AbbreviationNode, type Inline, type InlineParent, isInlineParent, type TextNode } from './ast.ts'
import { addText, type TreeContext } from './ast-inline.ts'
import { utf8Length } from './positions.ts'
import { codePointAt, codePointBefore, isAsciiAlphanumeric, isWordCharacter, NO_CHARACTER } from './unicode.ts'

/** C2-I-100: no term matches in the text of these nodes, whose content is not flow of this content. */
function isFlowParent(node: Inline): node is Inline & InlineParent {
  return isInlineParent(node)
}

// What `leadingCharacter` gives for a node the flow passes through, distinct from every character and from NO_CHARACTER.
const PASSES_THROUGH = NO_CHARACTER - 1

/** The first character of `node`, or `after` when the flow passes through it. An element edge is no boundary (C2-I-099). */
function leadingCharacter(node: Inline, after: number): number {
  if (node.type === 'text') return codePointAt(node.value, 0, node.value.length)
  if (node.type === 'comment') return after
  if (!isFlowParent(node) || node.type === 'inline_footnote') return NO_CHARACTER
  return node.children.length > 0 ? firstCharacter(node.children, 0, NO_CHARACTER) : after
}

/** The first character of the flow at `nodes[from]`, or `after` when the list ends there. */
function firstCharacter(nodes: readonly Inline[], from: number, after: number): number {
  for (let at = from; at < nodes.length; at++) {
    const found = leadingCharacter(nodes[at]!, PASSES_THROUGH)
    if (found !== PASSES_THROUGH) return found
  }
  return after
}

/** The first character of the flow behind each node, in one pass from the end, so empty nodes are not walked again per node. */
function followingCharacters(nodes: readonly Inline[], after: number): Int32Array {
  const following = new Int32Array(nodes.length)
  let next = after
  for (let at = nodes.length - 1; at >= 0; at--) {
    following[at] = next
    next = leadingCharacter(nodes[at]!, next)
  }
  return following
}

function lastCharacter(nodes: readonly Inline[], before: number): number {
  for (let at = nodes.length - 1; at >= 0; at--) {
    const node = nodes[at]!
    if (node.type === 'text') return codePointBefore(node.value, node.value.length)
    if (node.type === 'comment') continue
    if (!isFlowParent(node) || node.type === 'inline_footnote') return NO_CHARACTER
    if (node.children.length > 0) return lastCharacter(node.children, NO_CHARACTER)
  }
  return before
}

/** The end of the run of ASCII letters and digits that starts at `at`, or `at` when none starts there. */
function wordEnd(value: string, at: number): number {
  let end = at
  while (end < value.length && isAsciiAlphanumeric(value.charCodeAt(end))) end++
  return end
}

/** One text node while its terms are cut out of it. */
interface Split {
  ctx: TreeContext
  node: TextNode
  value: string
  start: number
  parts: Inline[]
  done: number
  cursor: SourceCursor
  // C2-I-100: the atom ranges of the value, in order, and the first one not yet behind the words read.
  atoms: number[] | undefined
  atom: number
}

/** The source offset of index `index` of the value, or -1 for a text with no place in the source. */
function offsetOf(split: Split, index: number): number {
  return split.start < 0 ? -1 : split.cursor.offsetOf(index)
}

function addTerm(split: Split, at: number, end: number, expansion: string): void {
  const { ctx, value, parts } = split
  if (at > split.done) addText(ctx, parts, value.slice(split.done, at), offsetOf(split, split.done), offsetOf(split, at))
  const key = value.slice(at, end)
  const term: AbbreviationNode = { type: 'abbreviation', key, namespace: 'abbr' }
  ctx.importedAbbreviations?.set(term, expansion)
  let cost = ctx.abbreviationCosts.get(key)
  if (cost === undefined) {
    cost = utf8Length(expansion)
    ctx.abbreviationCosts.set(key, cost)
  }
  if (cost <= ctx.abbreviationBytesLeft) {
    term.expansion = expansion
    ctx.abbreviationBytesLeft -= cost
  }
  ctx.resolvable = true
  const pos = split.node.pos
  if (split.start >= 0 && pos !== undefined) term.pos = { ...pos, startOffset: offsetOf(split, at), endOffset: offsetOf(split, end) }
  parts.push(term)
  split.done = end
}

/** The text parts of a joined text keep their source pieces. */
function noteJoinedParts({ ctx, node, value, parts, atoms }: Split): void {
  const pieces = ctx.trace?.joined.get(node)
  if (pieces === undefined) return
  const slicer = new PieceSlicer(new SourceCursor(ctx.src, value, atoms), value.length, pieces)
  let at = 0
  for (const part of parts) {
    const size = part.type === 'text' ? part.value.length : part.type === 'abbreviation' ? part.key.length : 0
    if (part.type === 'text') ctx.trace?.joined.set(part, slicer.slice(at, at + size))
    at += size
  }
}

/** C2-L-020: the part that holds the joining space of a fragment, or the first part behind a hard break, records its start. */
function noteFragmentStarts({ ctx, node, parts }: Split): void {
  const breaks = ctx.trace?.breaks.get(node)
  if (breaks === undefined) return
  let at = 0
  let next = 0
  for (const part of parts) {
    const end = at + (part.type === 'text' ? part.value.length : part.type === 'abbreviation' ? part.key.length : 0)
    const own: number[] = []
    // The record holds pairs: the offset in the text and the start of the fragment in the source.
    for (; (breaks[next] ?? Infinity) <= end; next += 2) {
      const [offset = 0, fragment = 0] = breaks.slice(next, next + 2)
      own.push(offset - at, fragment)
    }
    if (own.length > 0) ctx.trace?.breaks.set(part, own)
    at = end
  }
}

/** The parts of one text node: its text around the abbreviation nodes of the terms in it, or null when it holds none. */
/** C2-I-099: whether the word `[at, end)` of `value` stands alone: the character on each side is absent or is no word character. */
function standsAlone(value: string, at: number, end: number, before: number, after: number): boolean {
  const left = at === 0 ? before : codePointBefore(value, at)
  const right = end === value.length ? after : codePointAt(value, end, value.length)
  return !isWordCharacter(left) && !isWordCharacter(right)
}

/** C2-I-100: whether the word `[at, end)` lies outside every atom. Words come in order, so the cursor only moves on. */
function outsideAtoms(split: Split, at: number, end: number): boolean {
  const atoms = split.atoms
  if (atoms === undefined) return true
  while (split.atom < atoms.length && atoms[split.atom + 1]! <= at) split.atom += 2
  return split.atom >= atoms.length || atoms[split.atom]! >= end
}

function splitText(ctx: TreeContext, node: TextNode, before: number, after: number): Inline[] | null {
  const value = node.value
  const start = node.pos?.startOffset ?? -1
  const atoms = ctx.atoms.get(node)
  const cursor = new SourceCursor(ctx.src, value, atoms)
  cursor.moveTo(0, start)
  const split: Split = { ctx, node, value, start, parts: [], done: 0, cursor, atoms, atom: 0 }
  for (let at = 0; at < value.length;) {
    const end = wordEnd(value, at)
    const expansion = end === at ? undefined : ctx.abbreviations.get(value.slice(at, end))
    if (expansion !== undefined && standsAlone(value, at, end, before, after) && outsideAtoms(split, at, end)) {
      addTerm(split, at, end, expansion)
    }
    at = Math.max(end, at + 1)
  }
  if (split.parts.length === 0) return null
  if (split.done < value.length) addText(ctx, split.parts, value.slice(split.done), offsetOf(split, split.done), node.pos?.endOffset ?? -1)
  noteJoinedParts(split)
  noteFragmentStarts(split)
  return split.parts
}

function splitCandidate(ctx: TreeContext, node: TextNode, before: number, next: () => number,
  singleTerm: string | undefined): Inline[] | null {
  if (singleTerm !== undefined && !node.value.includes(singleTerm)) return null
  return splitText(ctx, node, before, next())
}

function applyTo(ctx: TreeContext, nodes: Inline[], before: number, after: number): Inline[] {
  let out: Inline[] | null = null
  let previous = before
  let following: Int32Array | null = null
  const singleTerm = ctx.abbreviations.size === 1 ? ctx.abbreviations.keys().next().value : undefined
  for (let at = 0; at < nodes.length; at++) {
    const node = nodes[at]!
    const next = (): number => (following ??= followingCharacters(nodes, after))[at]!
    let parts: Inline[] | null = null
    if (node.type === 'text') {
      parts = splitCandidate(ctx, node, previous, next, singleTerm)
      previous = codePointBefore(node.value, node.value.length)
    } else if (node.type === 'inline_footnote') {
      // C2-I-109: an inline footnote is a flow of its own.
      node.children = applyTo(ctx, node.children, NO_CHARACTER, NO_CHARACTER)
      previous = NO_CHARACTER
    } else if (isFlowParent(node)) {
      node.children = applyTo(ctx, node.children, previous, next())
      previous = lastCharacter(node.children, previous)
    } else if (node.type !== 'comment') {
      previous = NO_CHARACTER
    }
    if (parts !== null) out ??= nodes.slice(0, at)
    if (out !== null) appendParts(out, parts, node)
  }
  return out ?? nodes
}

// forEach, not for-of: under an interpreter a for-of allocates an iterator and one result per node.
function appendParts(out: Inline[], parts: Inline[] | null, node: Inline): void {
  if (parts === null) out.push(node)
  else parts.forEach((part) => out.push(part))
}

/** Replaces, in place, the defined terms in the text of one content by abbreviation nodes. */
export function applyAbbreviations(ctx: TreeContext, nodes: Inline[]): void {
  const result = applyTo(ctx, nodes, NO_CHARACTER, NO_CHARACTER)
  if (result === nodes) return
  // Not a spread: a content may hold more nodes than a call takes arguments.
  nodes.length = 0
  result.forEach((node) => nodes.push(node))
}
