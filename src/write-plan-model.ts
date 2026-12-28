// The content of one inline leaf as the reader sees it, built from the tree with the writer's own
// spellings, with the origin of every code unit: a text node and its offset, a mark of a node, or the
// body of an atom (C2-W-088). The planner compares it with what the writer wrote for the leaf.
import {
  BRACED_CLOSER, BRACE_CLOSE, BRACE_OPEN, BRACKET_CLOSE, BRACKET_CLOSE_CODE, BRACKET_OPEN, BRACKET_OPEN_CODE, CLOSE_BRACE,
  CODE_UNIT, ESCAPE_CODE, ESCAPE_MARK, IMAGE_CODE, LABEL_CODE, LABEL_OPEN, MARK, NOTE_OPEN, OPEN_BRACE, QUALIFIED_SEPARATOR,
} from './write-tables.ts'
import { append } from './append.ts'
import { charsText } from './arrays.ts'
import { type CommentNode, forEachSlot, type LinkNode, type Node, type NodeOfType, type TextNode } from './ast.ts'
import { braceBlock } from './write-attributes.ts'
import { rawReference, target } from './write-inline-links.ts'
import { startsWithCaret } from './write-pending-note.ts'
import { edgeComment, edgeSpace, kindsBelow, loseAtomAttributes, pairingMark } from './write-inline-pairing.ts'
import { escapeOffsets } from './write-inline-text.ts'
import { joinsNextCode } from './write-code-span.ts'
import {
  BARE_BREAKS, IN_BRACKET, IN_CELL, IN_EMPHASIS, IN_NOTE, IN_STRONG, lineStartBreak, TICKED_CELL,
  writeInline,
} from './write-inline.ts'
import { breakFlags, contentLength, endingHardBreak } from './write-leaf-end.ts'
import { holdsNothing } from './write-pairs.ts'
import type { RepairWriter, Writer } from './write-state.ts'

/** A unit of a text node. */
export const TEXT = 0
/** A backslash that the writer places before the next unit of a text node. */
export const ESCAPE = 1
/** A mark of a node of the tree: the opener or the closer of its syntax. */
export const OPEN = 2
export const CLOSE = 3
/** The body of a node written whole: a code span, a symbol, an attribute block, a link tail. */
export const ATOM = 4

export interface Leaf {
  codes: number[]
  kinds: number[]
  /** The text node of a text unit, and the node of a mark or an atom. */
  owners: Node[]
  /** The offset in the value of a text unit, else -1. */
  offsets: number[]
  /** Why the leaf has no decision, or null. */
  undecided: string | null
  /** C2-W-069: the bare emphasis and strong that take their braced form. */
  respell: Node[]
  /** The unit being decided, and the unit at which the leaf lost its decision, for the report of the gates. */
  cursor: number
  where: number
  /** C2-I-005: the units inside an attribute block of text, which the reader takes whole; null where there is none. */
  opaque: Uint8Array | null
  /** The end of the last cross-reference scan that found no `>`. */
  angleFailEnd: number
  /** The end of the last attribute block scan that found no `}` on its line. */
  braceFailEnd: number
  /** The leaf is the content of a table cell. */
  inCell: boolean
  /** The leaf is the quoted title of a div opener, which is no line of content (C2-B-119). */
  inTitle: boolean
  /** The leaf is a line of a line block, where `%%` is text (C2-B-135). */
  inLine: boolean
  /** The last backtick written by an atom, or -1. */
  lastAtomTick: number
  /** Per unit, how a backtick of text is written (TICK_BARE, TICK_ESCAPED, TICK_UNDECIDED), once a backtick asked. */
  ticks: Uint8Array | null
  /** Per ASCII mark, the last `}` behind it, once a brace asked for them. */
  closes: Int32Array | null
  /** Per ASCII mark, the first `{` before it, once a hyphen run asked for them. */
  opens: Int32Array | null
  /** The unit of the last `]` of the leaf, of any kind, or -1. */
  lastBracket: number
  /** Last opening bracket, including atoms and escaped text, for line comments in labels. */
  lastOpenBracket: number
  /** C2-I-094: the opening bracket of each inline extension of text, with its colon. */
  extensions: Map<number, number>
  /** Whether a delimiter character of text came before the unit in the scan. */
  textMark: boolean
  /** Whether a character of text that can open a construct came before the unit in the scan. */
  textOpener: boolean
  /** Whether a line comment in this leaf can need a closer check. */
  hasLineComment: boolean
  /** The number of marks of the tree open at the unit in the scan. */
  openDepth: number
  openBrackets: number
  openBraces: number
  /** C2-W-016: the nodes whose value holds a CR at a line end, which no spelling keeps. */
  lostValues: Node[]
  /** C2-I-089: per unit, whether it stands inside an inline footnote, once a caret asked. */
  notes: Uint8Array | null
}

export function createLeaf(): Leaf {
  return {
    codes: [], kinds: [], owners: [], offsets: [], undecided: null, respell: [], cursor: 0, where: 0, opaque: null,
    angleFailEnd: -1, inCell: false, inTitle: false, inLine: false, lastAtomTick: -1, ticks: null, closes: null, opens: null,
    extensions: new Map(),
    textMark: false, textOpener: false, hasLineComment: false, openDepth: 0, openBrackets: 0, openBraces: 0,
    lastBracket: -1, lastOpenBracket: -1, braceFailEnd: -1, lostValues: [], notes: null,
  }
}

/** C2-I-089: whether the unit `at` stands inside the marks of an inline footnote of the tree. */
export function inNote(leaf: Leaf, at: number): boolean {
  if (leaf.notes === null) {
    const notes = new Uint8Array(leaf.codes.length)
    let depth = 0
    for (let unit = 0; unit < leaf.codes.length; unit++) {
      const note = leaf.owners[unit]?.type === 'inline_footnote'
      if (note && leaf.kinds[unit] === CLOSE) depth--
      notes[unit] = depth > 0 ? 1 : 0
      if (note && leaf.kinds[unit] === OPEN && leaf.codes[unit] === BRACKET_OPEN_CODE) depth++
    }
    leaf.notes = notes
  }
  return leaf.notes[at] === 1
}

function push(leaf: Leaf, code: number, kind: number, owner: Node, offset: number): void {
  const read = kind === OPEN || kind === CLOSE || (kind === TEXT && leaf.kinds[leaf.kinds.length - 1] !== ESCAPE)
  if (read) {
    if (code === BRACKET_OPEN_CODE) leaf.openBrackets++
    else if (code === BRACKET_CLOSE_CODE && leaf.openBrackets > 0) leaf.openBrackets--
    else if (code === BRACE_OPEN) leaf.openBraces++
    else if (code === BRACE_CLOSE && leaf.openBraces > 0) leaf.openBraces--
  }
  if (code === CODE_UNIT && kind === ATOM) leaf.lastAtomTick = leaf.codes.length
  if (code === BRACKET_CLOSE_CODE) leaf.lastBracket = leaf.codes.length
  else if (code === BRACKET_OPEN_CODE) leaf.lastOpenBracket = leaf.codes.length
  leaf.codes.push(code)
  leaf.kinds.push(kind)
  leaf.owners.push(owner)
  leaf.offsets.push(offset)
}

function pushString(leaf: Leaf, value: string, kind: number, owner: Node): void {
  for (let at = 0; at < value.length; at++) push(leaf, value.charCodeAt(at), kind, owner, -1)
}

export function undecide(leaf: Leaf, why: string): void {
  if (leaf.undecided !== null) return
  leaf.undecided = why
  leaf.where = leaf.cursor
}

const SPACE = 32
const TAB = 9
const LF = 10

function textUnits(w: Pick<Writer, 'escapes' | 'wrapPoints'>, leaf: Leaf, node: TextNode, flags: number): void {
  if ((flags & IN_CELL) !== 0 && w.wrapPoints?.has(node) === true) return undecide(leaf, 'continuation row')
  const value = node.value
  const escapes = escapeOffsets(w, node, flags)
  let next = 0
  for (let at = 0; at < value.length; at++) {
    if (next < escapes.length && escapes[next] === at) {
      next++
      push(leaf, ESCAPE_CODE, ESCAPE, node, at)
    }
    pushText(leaf, value.charCodeAt(at), node, at)
  }
}

/** `push` of a unit of text. */
function pushText(leaf: Leaf, code: number, owner: Node, offset: number): void {
  const length = leaf.codes.length
  if (leaf.kinds[length - 1] !== ESCAPE) {
    if (code === BRACKET_OPEN_CODE) leaf.openBrackets++
    else if (code === BRACKET_CLOSE_CODE && leaf.openBrackets > 0) leaf.openBrackets--
    else if (code === BRACE_OPEN) leaf.openBraces++
    else if (code === BRACE_CLOSE && leaf.openBraces > 0) leaf.openBraces--
  }
  if (code === BRACKET_CLOSE_CODE) leaf.lastBracket = length
  else if (code === BRACKET_OPEN_CODE) leaf.lastOpenBracket = length
  leaf.codes.push(code)
  leaf.kinds.push(TEXT)
  leaf.owners.push(owner)
  leaf.offsets.push(offset)
}

/** Takes the spaces and tabs of text from the end of the leaf (C2-W-022). */
function trimText(leaf: Leaf, from: number): void {
  let end = leaf.codes.length
  while (end > from && leaf.kinds[end - 1] === TEXT && (leaf.codes[end - 1] === SPACE || leaf.codes[end - 1] === TAB)) end--
  leaf.codes.length = end
  leaf.kinds.length = end
  leaf.owners.length = end
  leaf.offsets.length = end
}

function around(w: Writer, leaf: Leaf, node: Node, children: readonly Node[], open: string, close: string, flags: number): void {
  pushString(leaf, open, OPEN, node)
  modelInlines(w, leaf, children, flags)
  pushString(leaf, close, CLOSE, node)
}

/** C2-W-069, C2-W-070: the marks of emphasis and strong, as the writer chooses them. */
function paired(mark: string, bit: number): ContainerModel<'emphasis' | 'strong'> {
  return (w, leaf, node, flags) => {
    if (node.children.every(holdsNothing)) return false
    const inside = bit === 1 ? IN_EMPHASIS : IN_STRONG
    const braced = (flags & inside) !== 0 || (kindsBelow(w, node) & bit) !== 0 || (w.forms.get(node) ?? 0) > 0 || edgeComment(node) ||
      edgeSpace(node) || pairingMark(node, mark.charCodeAt(0))
    around(w, leaf, node, node.children, braced ? `${OPEN_BRACE}${mark}` : mark, braced ? `${mark}${CLOSE_BRACE}` : mark, flags | inside)
    return true
  }
}

/** C2-W-071, C2-W-116: a span that has only a braced form. */
function braced(mark: string): ContainerModel<'underline' | 'strike' | 'highlight' | 'superscript' | 'subscript' | 'insert' | 'delete'> {
  return (w, leaf, node, flags) => {
    if (node.children.every(holdsNothing)) return false
    around(w, leaf, node, node.children, `${OPEN_BRACE}${mark}`, `${mark}${CLOSE_BRACE}`, flags)
    return true
  }
}

/** C2-W-067: a reference written as its source holds the texts below it as typed, so none of them takes a decision. */
function coverSource(w: Pick<Writer, 'plan'>, node: Node): void {
  const covered = w.plan?.covered
  if (covered === undefined) return
  const pending: Node[] = [node]
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (next.type === 'text') covered.add(next)
    forEachSlot(next, (children) => { append(pending, children) })
  }
}

function linkUnits(w: Writer, leaf: Leaf, node: LinkNode, flags: number): boolean {
  const raw = rawReference(w, node, flags)
  // C2-W-125, case five: whether a bare leading caret of link text lets the link form is the repair's to find.
  if ((flags & IN_NOTE) === 0 && (raw === null ? startsWithCaret(node) : raw.startsWith(LABEL_OPEN))) undecide(leaf, 'link caret')
  if (raw !== null) {
    pushString(leaf, raw, ATOM, node)
    coverSource(w, node)
    return true
  }
  pushString(leaf, BRACKET_OPEN, OPEN, node)
  modelInlines(w, leaf, node.children, flags | IN_BRACKET)
  pushString(leaf, BRACKET_CLOSE, CLOSE, node)
  pushString(leaf, target(node, node.href, (flags & IN_CELL) !== 0, (flags & TICKED_CELL) !== 0), ATOM, node)
  return true
}

type ContainerModel<T extends keyof NodeOfType> = (w: Writer, leaf: Leaf, node: NodeOfType[T], flags: number) => boolean

/** The nodes with content between marks, each read by a model of its own type; every other node is an atom. */
const CONTAINERS: { [T in keyof NodeOfType]?: ContainerModel<T> } = {
  emphasis: paired(MARK.emphasis, 1),
  strong: paired(MARK.strong, 2),
  underline: braced(MARK.underline),
  strike: braced(MARK.strike),
  highlight: braced(MARK.highlight),
  superscript: braced(MARK.superscript),
  subscript: braced(MARK.subscript),
  insert: braced(MARK.insert),
  delete: braced(MARK.delete),
  span: (w, leaf, node, flags) => {
    // C2-W-125, case five: behind a text `^[` a bare leading caret can let the span form; the repair finds out.
    if ((flags & IN_NOTE) === 0 && startsWithCaret(node)) undecide(leaf, 'span caret')
    around(w, leaf, node, node.children, BRACKET_OPEN, BRACKET_CLOSE, flags)
    return true
  },
  inline_footnote: (w, leaf, node, flags) => {
    around(w, leaf, node, node.children, NOTE_OPEN, BRACKET_CLOSE, flags)
    return true
  },
  link: linkUnits,
  inline_extension: (w, leaf, node, flags) => {
    if (node.name.includes(QUALIFIED_SEPARATOR)) return false
    around(w, leaf, node, node.children, `:${node.name}${BRACKET_OPEN}`, BRACKET_CLOSE, flags)
    return true
  },
}

function containerUnits<T extends keyof NodeOfType>(w: Writer, leaf: Leaf, type: T, node: NodeOfType[T], flags: number): boolean {
  const model = CONTAINERS[type]
  return model !== undefined && model(w, leaf, node, flags)
}

function breakUnits(w: RepairWriter, leaf: Leaf, node: Node, flags: number, lineStart: boolean): void {
  loseAtomAttributes(w, node)
  if (node.type === 'soft_break') return push(leaf, LF, ATOM, node, -1)
  const previous = leaf.codes[leaf.codes.length - 1]
  const bare = (flags & BARE_BREAKS) !== 0 && previous !== SPACE && previous !== TAB
  pushString(leaf, lineStartBreak(node, lineStart) ?? (bare ? '\n' : '\\\n'), ATOM, node)
}

function nodeUnits(w: Writer, leaf: Leaf, node: Node, flags: number, lineStart: boolean): void {
  if (node.type === 'text') return textUnits(w, leaf, node, flags)
  if (node.type === 'soft_break' || node.type === 'hard_break') return breakUnits(w, leaf, node, flags, lineStart)
  if (node.type === 'inline_extension' && node.name.includes(QUALIFIED_SEPARATOR)) return undecide(leaf, 'extension')
  if (!containerUnits(w, leaf, node.type, node, flags)) return pushString(leaf, writeInline(w, node, flags), ATOM, node)
  // C2-W-076: the attribute block is glued to its host. C2-I-040: a span takes the block with no part.
  const block = braceBlock(node, (flags & IN_CELL) !== 0 ? { pipes: true } : undefined)
  pushString(leaf, node.type === 'span' && block === '' ? '{}' : block, ATOM, node)
}

/**
 * C2-I-023: a line comment starts at the start of a line or after whitespace, which it takes with it. C2-I-024: a
 * bracket or a braced closer in it may close a bracket or a braced opener open before it. A trailing backslash can
 * change whether the following bracket closes; padding an empty comment can make `![` open an image.
 */
function lineComment(leaf: Leaf, node: CommentNode, lineStart: boolean): boolean {
  if (!lineStart) push(leaf, SPACE, ATOM, node, -1)
  const opener = leaf.codes.length - (lineStart ? 1 : 2)
  const emptyImage = node.value === '' && leaf.codes[opener] === BRACKET_OPEN_CODE && leaf.codes[opener - 1] === IMAGE_CODE
  const bracket = (node.value.includes(BRACKET_CLOSE) || node.value.endsWith(ESCAPE_MARK) || emptyImage)
    && leaf.openBrackets > 0 && !insideFootnoteLabel(leaf)
  if (!bracket && !(BRACED_CLOSER.test(node.value) && leaf.openBraces > 0)) return false
  undecide(leaf, 'comment bracket')
  return true
}

function insideFootnoteLabel(leaf: Leaf): boolean {
  const bracket = leaf.lastOpenBracket
  return bracket >= 0 && leaf.kinds[bracket] === TEXT && leaf.codes[bracket + 1] === LABEL_CODE
}

function commentBeforeTextCloser(leaf: Leaf, node: Node, after: Node | undefined): boolean {
  return node.type === 'comment' && node.form === 'line' && after?.type === 'text'
    && after.value.startsWith(BRACKET_CLOSE) && leaf.openBraces > 0
}


function markLineComment(leaf: Leaf, node: Node): void {
  leaf.hasLineComment ||= node.type === 'comment' && node.form === 'line'
}

/** True for a node of a cell at which a continuation row starts or behind which one does. */
function breaksRow(w: Writer, node: Node): boolean {
  return node.type === 'hard_break' || w.wrapStarts?.has(node) === true
}

/** The units of `nodes`, as `writeInlines` writes them. */
export function modelInlines(w: Writer, leaf: Leaf, nodes: readonly Node[], flags: number): void {
  for (let at = 0; at < nodes.length && leaf.undecided === null; at++) {
    const node = nodes[at]!
    const size = leaf.codes.length
    const lineStart = size === 0 || leaf.codes[size - 1] === LF
    const after = nodes[at + 1]
    markLineComment(leaf, node)
    if (commentBeforeTextCloser(leaf, node, after)) return undecide(leaf, 'comment before a closer')
    if (node.type === 'comment' && node.form !== 'braced' && lineComment(leaf, node, lineStart)) return
    if ((flags & IN_CELL) !== 0 && breaksRow(w, node)) return undecide(leaf, 'continuation row')
    if (joinsNextCode(nodes, at)) return undecide(leaf, 'code run')
    nodeUnits(w, leaf, node, breakFlags(nodes, at, flags), lineStart)
    if (node.type === 'text' && nodes[at + 1]?.type === 'soft_break') trimText(leaf, size)
  }
}

/** `writeContent`: no space or tab of text at the end, and no line ending of a final hard break (C2-W-022). */
export function modelContent(w: Writer, leaf: Leaf, nodes: readonly Node[], flags: number): void {
  modelInlines(w, leaf, nodes, flags)
  if (nodes[nodes.length - 1]?.type === 'text') trimText(leaf, 0)
  if (leaf.codes[leaf.codes.length - 1] !== LF) return
  while (leaf.codes[leaf.codes.length - 1] === LF) trimLast(leaf)
  const last = endingHardBreak(nodes)
  const spelled = leaf.owners[leaf.codes.length - 1] === last
  const bare = (breakFlags(nodes, contentLength(nodes) - 1, flags) & BARE_BREAKS) !== 0
  if (last !== undefined && bare && !spelled) push(leaf, ESCAPE_CODE, ATOM, last, -1)
}

export function trimLast(leaf: Leaf): void {
  leaf.codes.length--
  leaf.kinds.length--
  leaf.owners.length--
  leaf.offsets.length--
}

/** The leaf as one string. */
export function leafText(leaf: Leaf): string {
  return charsText(leaf.codes)
}
