// The inline nodes as Carve source (C2-W-069 to C2-W-080, C2-W-116). A line break of the
// content is a line feed in the string; the block that holds the content places the lines.
import { pushAll } from './arrays.ts'
import {
  BRACE_OPEN, BRACKETED, CLOSE_BRACE, COMMENT_OPEN, ESCAPE_MARK, OPEN_BRACE, QUALIFIED_SEPARATOR, SLASH, STAR, canOpenBare,
} from './write-tables.ts'
import {
  childNodes,
  type InlineParent,
  type Node
} from './ast.ts'
import { braceBlock } from './write-attributes.ts'
import { omittedPair, pairChildren, holdsNothing } from './write-pairs.ts'
import { isBoundarySpace, isJoining, isWordCharacter } from './unicode.ts'
import type { InlineWriter } from './write-inline.ts'
import { AT_PAIRED_END, IN_EMPHASIS, IN_STRONG, writeEnclosed } from './write-inline.ts'
import { braceAnyway } from './write-link-spellings.ts'
import { parseChunk } from './write-readback.ts'
import { lose, type RepairWriter, type Writer } from './write-state.ts'


const COMMENT_CLOSE = '%}'
/** C2-I-011: an escaped no-break space is white space for a delimiter. */
const ESCAPED_SPACE = '\\ '

/**
 * C2-I-023, C2-I-024: a line comment that starts the content of a span or ends before its closer does so only in the
 * braced form, whose opener is a content start and whose closer ends the comment.
 */
export function edgeComment(node: InlineParent): boolean {
  const first = node.children[0]
  const last = node.children[node.children.length - 1]
  return (first?.type === 'comment' && first.form === 'line') || (last?.type === 'comment' && last.form === 'line')
}

/**
 * C2-W-069, C2-I-047, C2-I-048, C2-I-050: content that starts with a space, a line break or a joining mark, or ends
 * with a space or a line break, leaves the bare opener or closer unable to pair. That form is braced in every round
 * (carve#6482).
 */
export function edgeSpace(node: InlineParent): boolean {
  const first = node.children[0]
  const last = node.children[node.children.length - 1]
  const leadingSpace = first?.type === 'text' ? startsWithSpace(first.value) :
    first?.type === 'soft_break' || first?.type === 'non_breaking_space'
  if (leadingSpace) return true
  return last?.type === 'text' ? isBoundarySpace(last.value.charCodeAt(last.value.length - 1)) : SPACE_NODES.has(last?.type ?? '')
}

/**
 * C2-W-069, C2-I-049: a content text that starts or ends with the node's own mark glues it to the bare opener or
 * closer, and the run of two reads as text, so the bare mark cannot open or close there. The form is chosen before
 * the escape procedure runs, whatever stands around the node (carve#6469).
 */
export function edgeMark(node: InlineParent, mark: number): boolean {
  const first = node.children[0]
  const last = node.children[node.children.length - 1]
  if (first?.type === 'text' && first.value.charCodeAt(0) === mark) return true
  if (last?.type !== 'text') return false
  const end = last.value.length - 1
  // C2-I-055: behind a `{` the mark is a braced opener, one token that makes no run with the closer.
  return last.value.charCodeAt(end) === mark && last.value.charCodeAt(end - 1) !== BRACE_OPEN
}

// C2-I-036: the atoms that are no host of an attribute block.
export const NO_HOSTS: ReadonlySet<string> = new Set([
  'mention', 'tag', 'xref', 'comment', 'raw_inline', 'smart_punctuation', 'soft_break', 'hard_break',
])

/** C2-W-117: reports the attributes of an atom in NO_HOSTS, which every path that writes the atom leaves out. */
export function loseAtomAttributes(w: RepairWriter, node: Node): void {
  const field = node.attrs !== undefined ? 'attrs' : 'lang' in node && node.lang !== undefined ? 'lang'
    : 'dir' in node && node.dir !== undefined ? 'dir' : null
  if (field !== null) lose(w, node, field)
}

export const SPACE_NODES = new Set(['soft_break', 'hard_break', 'non_breaking_space'])

/**
 * C2-W-069: a text of the content holds the node's own mark where it would pair: a single mark glued before a `}`
 * behind a character that is no space can close the bare form there (C2-I-048), and in the braced form it is that
 * form's closer. Marks at the edges of a text are left to the rounds, which see their neighbors.
 */
export function pairingMark(node: InlineParent, mark: number): boolean {
  const char = String.fromCharCode(mark)
  for (let index = 0; index < node.children.length; index++) {
    const child = node.children[index]!
    if (child.type !== 'text') continue
    const value = child.value
    const next = node.children[index + 1]
    if (next?.type === 'smart_punctuation' && loneMarkAtEnd(value, mark)) return true
    if (splitOpeningMark(node.children, index, value, mark)) return true
    if (openingTextMark(value, mark, char) || splitCloseMark(value, mark, next)) return true
    if (bracedCloserInText(value, mark, char)) return true
  }
  return false
}

/** A delimiter split from what follows it can pair in the bare form. C2-I-049, C2-I-055: a run and a braced opener cannot. */
function loneMarkAtEnd(value: string, mark: number): boolean {
  const end = value.length - 1
  const previous = value.charCodeAt(end - 1)
  return value.charCodeAt(end) === mark && previous !== mark && previous !== BRACE_OPEN
}

function bracedCloserInText(value: string, mark: number, char: string): boolean {
  for (let at = value.indexOf(`${char}${CLOSE_BRACE}`, 1); at > 0; at = value.indexOf(`${char}${CLOSE_BRACE}`, at + 1)) {
    const previous = value.charCodeAt(at - 1)
    // C2-I-049, C2-I-055: a run is text, and behind a `{` the mark is a braced opener.
    if (previous !== mark && previous !== BRACE_OPEN && !isBoundarySpace(codeBefore(value, at))) return true
  }
  return false
}

/** The closer of a preceding atom or span supplies the left boundary of the next text delimiter. */
function splitOpeningMark(nodes: readonly Node[], index: number, value: string, mark: number): boolean {
  if (value.charCodeAt(0) !== mark) return false
  const next = value.codePointAt(1) ?? followingPoint(nodes, index + 1)
  if (next === undefined || next === mark) return false
  const before = boundaryNode(nodes, index)
  if (before === undefined || before.type === 'mention' || before.type === 'tag' || before.type === 'abbreviation') return false
  const previous = before.type === 'text' ? codeBefore(before.value, before.value.length) : CLOSE_BRACE.charCodeAt(0)
  return previous !== mark && previous !== BRACE_OPEN && !isJoining(next) && canOpenBare(previous, next)
}

function followingPoint(nodes: readonly Node[], start: number): number | undefined {
  for (let at = start; at < nodes.length; at++) {
    const child = nodes[at]
    if (child === undefined) continue
    for (const node of pairChildren([child])) {
      if (node.type !== 'text') return undefined
      if (node.value !== '') return node.value.codePointAt(0)
    }
  }
  return undefined
}

function boundaryNode(nodes: readonly Node[], end = nodes.length): Node | undefined {
  for (let at = end - 1; at >= 0; at--) {
    const node = nodes[at]!
    if (omittedPair(node) || (node.type === 'text' && !node.value)) continue
    const transparent = node.type === 'inline_extension' && node.source === undefined && node.name.includes('.') && braceBlock(node) === ''
    if (node.type !== 'small_caps' && !transparent) return node
    const edge = boundaryNode(transparent ? node.fallback ?? node.children : node.children)
    if (edge !== undefined) return edge
  }
  return undefined
}

export function openingTextMark(value: string, mark: number, char: string): boolean {
  for (let at = value.indexOf(char, 1); at > 0 && at + 1 < value.length; at = value.indexOf(char, at + 1)) {
    const previous = codeBefore(value, at)
    const following = value.codePointAt(at + 1)!
    if (previous !== mark && previous !== BRACE_OPEN && canOpenBare(previous, following) && following !== mark) return true
  }
  return false
}

export function splitCloseMark(value: string, mark: number, next: Node | undefined): boolean {
  return next?.type === 'text' && next.value.startsWith(CLOSE_BRACE) && value.length > 1 &&
    value.charCodeAt(value.length - 1) === mark && value.charCodeAt(value.length - 2) !== mark &&
    value.charCodeAt(value.length - 2) !== BRACE_OPEN && !isBoundarySpace(codeBefore(value, value.length - 1))
}

export { BRACE_OPEN, SLASH, STAR } from './write-tables.ts'

export function codeBefore(value: string, at: number): number {
  const low = value.charCodeAt(at - 1)
  return low >= 0xdc00 && low <= 0xdfff && at >= 2 ? value.codePointAt(at - 2)! : low
}

export function startsWithSpace(value: string): boolean {
  const code = value.codePointAt(0)
  return code !== undefined && (isBoundarySpace(code) || isJoining(code))
}

/** Whether emphasis (bit 1) and strong (bit 2) occur below `node` (C2-W-070). */
export function kindsBelow(w: Pick<Writer, 'kindsBelow'>, node: Node): number {
  const known = w.kindsBelow.get(node)
  if (known !== undefined) return known
  let kinds = 0
  for (const child of childNodes(node)) {
    if (child.type === 'emphasis') kinds |= 1
    else if (child.type === 'strong') kinds |= 2
    if ('children' in child) kinds |= kindsBelow(w, child)
  }
  w.kindsBelow.set(node, kinds)
  return kinds
}

/** C2-W-116, C2-W-117: a node that needs content and writes none is left out, since its two delimiters alone are text. */
export function contentOf(w: Writer, node: InlineParent, flags: number): string | null {
  if (!node.children.every(holdsNothing)) return writeEnclosed(w, node.children, flags)
  lose(w, node, null)
  return null
}

/** C2-W-069, C2-W-070: emphasis and strong, bare where that reads back and braced otherwise. */
export function paired(mark: string, bit: number, inside: number): InlineWriter {
  return (w, node, flags) => {
    const content = contentOf(w, node, flags | inside | AT_PAIRED_END)
    if (content === null) return ''
    loseBeforeJoining(w, node, content)
    const braced = bracedPair(w, node, flags, bit, inside) || bracedAtSpace(w, node, content) ||
      bracedAroundUnescaped(w, node, mark, content)
    return braced ? `${OPEN_BRACE}${mark}${content}${mark}${CLOSE_BRACE}` : `${mark}${content}${mark}`
  }
}

/** The edges of `text` without the braced comments there, which count as nothing for a delimiter (C2-I-026). */
function edgesOf(text: string): [start: number, end: number] {
  let start = 0
  while (text.startsWith(COMMENT_OPEN, start)) {
    const close = text.indexOf(COMMENT_CLOSE, start + 2)
    if (close < 0) break
    start = close + 2
  }
  let end = text.length
  while (end > start && text.endsWith(COMMENT_CLOSE, end)) {
    // A comment holds no closer, so its opener is the first one behind the closer before it.
    const open = text.indexOf(COMMENT_OPEN, Math.max(start, text.lastIndexOf(COMMENT_CLOSE, end - 3) + 2))
    if (open < 0 || open > end - 4 || text[open - 1] === ESCAPE_MARK) break
    end = open
  }
  return [start, end]
}

/** The last character of `text` before the braced comments at its end, or `before` where it holds nothing else. */
export function lastBeforeComments(text: string, before: number): number {
  if (!text.endsWith(COMMENT_CLOSE)) return text === '' ? before : text.charCodeAt(text.length - 1)
  const [start, end] = edgesOf(text)
  return end > start ? text.charCodeAt(end - 1) : before
}

/** C2-I-050, C2-W-117: directly before a joining character neither form opens, so `node` has no spelling there. */
function loseBeforeJoining(w: RepairWriter, node: Node, content: string): void {
  if (content !== '' && isJoining(content.codePointAt(0)!)) lose(w, node, null)
}

/** C2-W-069: `edgeSpace` for the content as written, where the edge can stand in a node that is lost or behind a comment. */
function bracedAtSpace(w: Pick<Writer, 'bracedAnyway' | 'linkSpellings'>, node: InlineParent, content: string): boolean {
  const [start, end] = edgesOf(content)
  if (start === end || (!startsWithSpace(content.slice(start, start + 2)) && !content.startsWith(ESCAPED_SPACE, start) &&
    !isBoundarySpace(content.charCodeAt(end - 1)))) return false
  braceAnyway(w, node)
  return true
}

/**
 * C2-W-069, C2-I-048: raw citations, abbreviation keys, ruby and fallbacks take no escape, so a mark in them can close the bare pair around
 * them. The written content decides: the marks and braces of its parts can join, and a backslash or a code span of one part
 * can cover the next (carve#8524). Where the braced form closes early too, the pair stays bare.
 */
function bracedAroundUnescaped(w: Writer, node: InlineParent, mark: string, content: string): boolean {
  if (w.directSpelling || !content.includes(mark) || !holdsUnescaped(node)) return false
  if (readsAsOnePair(w, node, `${mark}${content}${mark}`) ||
    !readsAsOnePair(w, node, `${OPEN_BRACE}${mark}${content}${mark}${CLOSE_BRACE}`)) return false
  braceAnyway(w, node)
  return true
}

const UNESCAPED: ReadonlySet<string> = new Set(['abbreviation', 'citation_group', 'ruby', 'small_caps'])

/** Whether `node` holds content that the writer places as it is, at any depth. */
function holdsUnescaped(node: Node): boolean {
  return childNodes(node).some((child) => UNESCAPED.has(child.type) ||
    (child.type === 'inline_extension' && child.name.includes(QUALIFIED_SEPARATOR)) || holdsUnescaped(child))
}

function readsAsOnePair(w: Writer, node: Node, source: string): boolean {
  const { children } = parseChunk(w, `${source}\n`)
  const [first] = children
  return children.length === 1 && first?.type === 'paragraph' && first.children.length === 1 && first.children[0]?.type === node.type
}

export function bracedPair(w: Pick<Writer, 'kindsBelow' | 'bracedAnyway' | 'forms' | 'linkSpellings'>,
  node: InlineParent, flags: number, bit: number, inside: number): boolean {
  const mark = bit === 1 ? SLASH : STAR
  if ((flags & inside) !== 0 || (kindsBelow(w, node) & bit) !== 0 || edgeComment(node) || edgeSpace(node) ||
    needsPairProtection(node, flags, mark)) {
    braceAnyway(w, node)
    return true
  }
  return (w.forms.get(node) ?? 0) > 0
}

/** A sole text without the pair's delimiter cannot affect its bare form. */
export function needsPairProtection(node: InlineParent, flags: number, mark: number): boolean {
  const only = node.children.length === 1 ? node.children[0] : undefined
  if (only?.type === 'text' && !only.value.includes(String.fromCharCode(mark))) return false
  const joined = withJoinedTexts(node)
  return pairingMark(joined, mark) || nestedPairingMark(joined, mark) || wordJoinedMark(joined, mark) ||
    nestedEdgeMark(joined, mark) || parentMarkAtEdge(node, flags, mark) || edgeMark(joined, mark)
}

/** C2-A-040: adjacent texts are one text, so a mark is judged with the neighbors it has across their boundary. */
function withJoinedTexts<T extends InlineParent>(node: T): T {
  const children = node.children
  if (!children.some((child, at) => child.type === 'text' && children[at + 1]?.type === 'text')) return node
  const joined: T['children'][number][] = []
  for (const child of children) {
    const last = joined[joined.length - 1]
    if (child.type === 'text' && last?.type === 'text') joined[joined.length - 1] = { type: 'text', value: last.value + child.value }
    else joined.push(child)
  }
  return { ...node, children: joined }
}

/** C2-I-007: the content of a node written in brackets pairs only within them. C2-W-116: a qualified extension can write its fallback. */
function ownScope(node: Node): boolean {
  return BRACKETED.has(node.type) && !(node.type === 'inline_extension' && node.name.includes(QUALIFIED_SEPARATOR))
}

/** A delimiter in a nested transparent span can pair with this span's bare closer. */
export function nestedPairingMark(node: InlineParent, mark: number): boolean {
  const pending: Node[] = node.children.filter((child) => child.type !== 'text')
  for (let child = pending.pop(); child !== undefined; child = pending.pop()) {
    if (ownScope(child)) continue
    if (child.type === 'text' && pairingText(child.value, mark)) return true
    pushAll(pending, childNodes(child))
  }
  return false
}

/** A nested text delimiter pairs where its neighbors can open or close it. */
export function pairingText(value: string, mark: number): boolean {
  for (let at = value.indexOf(String.fromCharCode(mark)); at >= 0; at = value.indexOf(String.fromCharCode(mark), at + 1)) {
    if (at === 0 || at === value.length - 1) return true
    const before = codeBefore(value, at)
    const after = value.codePointAt(at + 1) ?? -1
    if (!isBoundarySpace(before) && isBoundarySpace(after)) return true
  }
  return false
}

/** A parent's paired mark beside this node's delimiter must remain inside this node's content. */
export function parentMarkAtEdge(node: InlineParent, flags: number, mark: number): boolean {
  if (node.children.length < 2) return false
  const parent = mark === SLASH ? (flags & IN_STRONG) !== 0 ? STAR : 0 :
    (flags & IN_EMPHASIS) !== 0 ? SLASH : 0
  if (parent === 0) return false
  const first = node.children[0]
  const last = node.children[node.children.length - 1]
  return first?.type === 'text' && first.value.charCodeAt(0) === parent &&
    last?.type === 'text' && last.value.charCodeAt(last.value.length - 1) === parent
}

/** A nested span can expose this pair's closing mark at either edge of its own text. */
export function nestedEdgeMark(node: InlineParent, mark: number): boolean {
  for (const child of node.children) {
    if (child.type === 'text' || ownScope(child)) continue
    for (const nested of childNodes(child)) {
      if (nested.type === 'text' && (nested.value.charCodeAt(0) === mark ||
        nested.value.charCodeAt(nested.value.length - 1) === mark)) return true
    }
  }
  return false
}

/** A delimiter inside a word makes the bare pair read as a word path. */
export function wordJoinedMark(node: InlineParent, mark: number): boolean {
  for (const child of node.children) {
    if (child.type !== 'text') continue
    for (let at = 1; at + 1 < child.value.length; at++) {
      if (child.value.charCodeAt(at) !== mark) continue
      if (isWordCharacter(codeBefore(child.value, at)) && isWordCharacter(child.value.codePointAt(at + 1) ?? -1)) return true
    }
  }
  return false
}

/** C2-W-071, C2-W-116: a span that has only a braced form. */
export function braced(mark: string): InlineWriter {
  return (w, node, flags) => {
    const content = contentOf(w, node, flags)
    if (content !== null) loseBeforeJoining(w, node, content)
    return content === null ? '' : `${OPEN_BRACE}${mark}${content}${mark}${CLOSE_BRACE}`
  }
}
