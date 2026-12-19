// The planned escapes of an inline leaf (C2-W-088 to C2-W-099, C2-W-125): every unit of text is
// looked up by its code in the tables of write-tables.ts, and a unit that can start a construct goes
// to the resolver of its context. A resolver returns bare, an escape, or no decision; a leaf with no
// decision is left to the repair of write.ts.
import { BRACKET_CLOSE_CODE, BRACKET_OPEN_CODE, COMMENT_BEFORE_BRACKET, INLINE_TRIGGERS, LABEL_CODE, NOTE_CODE } from './write-tables.ts'
import { charsText, pushAll } from './arrays.ts'
import { forEachSlot, type Node, type TextNode } from './ast.ts'
import { emptyMemo, readAttributeBlock } from './attributes.ts'
import { plainNameEnd } from './inline-atoms.ts'
import { BRACED_MARKS, CHARACTER_CLASSES, DEPTH_CAP, CLASS_KEY_REST, CLASS_MENTION } from './inline-tables.ts'
import { MAX_DEPTH } from './state.ts'
import { isAsciiPunctuation, isWordCharacter } from './unicode.ts'
import { braceBlock } from './write-attributes.ts'
import { IN_CELL } from './write-inline.ts'
import { plainLeaf } from './write-plain.ts'
import { checkLines } from './write-plan-block-rules.ts'
import { checkBrackets } from './write-plan-brackets.ts'
import type { LeafPlace } from './write-plan-lines.ts'
import {
  ATOM, CLOSE, createLeaf, ESCAPE,
  type Leaf, leafText, modelContent, modelInlines, OPEN, TEXT, trimLast, undecide
} from './write-plan-model.ts'
import { cappedTextOpeners, checkPairs } from './write-plan-pairs.ts'
import {
  BACKSLASH, behindBracedComment, behindHost, bracesBeforeMarks, code, continuesAtom, CR, isAsciiAlphanumeric,
  isHost, isLiteral, LF, RESOLVERS, startsCommentLine, undecidedIf,
} from './write-plan-resolvers.ts'
import { checkSmart } from './write-plan-smart.ts'
import type { Writer } from './write-state.ts'


/** What one planned write of a group collects. */
export interface Plan {
  undecided: string | null
  /** Where the plan lost its decision: the leaf around the unit, for the report of the gates. */
  detail: string
  /** The text nodes that a planned leaf holds. */
  covered: Set<TextNode>
  /** Blocks emitted from validated source forms cover their own fallback and slot text. */
  opaqueBlocks: Set<Node>
  /** The escapes the plan places, by text node, in ascending order. */
  escapes: Map<TextNode, number[]>
  /** C2-W-069: the bare emphasis and strong that the next write gives their braced form. */
  respell: Node[]
  /** Where each list of nodes of the group stands, for the rules of its line starts. */
  places: Map<readonly Node[], LeafPlace>
  leaves: number
  /** C2-W-016: the nodes whose value no spelling keeps, which the write reports. */
  lost: Node[]
  /** C2-W-125 six: the backslashes behind names the plan placed, and whether a mark of the tree stands beside them. */
  nameEscapes: number
  namesBesideMarks: boolean
}

export function createPlan(): Plan {
  return {
    undecided: null, detail: '', covered: new Set(), opaqueBlocks: new Set(), escapes: new Map(), respell: [],
    places: new Map(), leaves: 0, lost: [], nameEscapes: 0, namesBesideMarks: false,
  }
}

/** How the caller of a leaf ends it: as `writeContent`, as `writeInlines`, or as a line of a line block. */
export const AS_CONTENT = 0
export const AS_INLINES = 1
export const AS_LINE = 2

/** Where the first unit of a leaf stands: at the start of a content line, or behind a mark on its line. */
export const LINE_START = 1
export const AFTER_MARK = 0
export const IN_TITLE = 2




/** C2-I-090, C2-W-125 six: a mention or a tag forms after a boundary, and a name character behind it lengthens it. */
function checkAtom(leaf: Leaf, at: number, node: Node): void {
  const type = node.type
  if (type === 'mention' || type === 'tag' || type === 'symbol' || type === 'caption_number') {
    const before = code(leaf, at - 1)
    if ((before >= 0 && isWordCharacter(before)) || behindBracedComment(leaf, at)) return undecide(leaf, 'sigil boundary')
  }
  if (type === 'smart_punctuation') checkSmart(leaf, at, node)
  undecidedIf(type === 'abbreviation', leaf, type)
}

function atomEnd(leaf: Leaf, at: number): number {
  let end = at
  while (end < leaf.codes.length && leaf.kinds[end] === ATOM && leaf.owners[end] === leaf.owners[at]) end++
  return end
}

/** C2-W-125 six: a unit of text behind an atom that would lengthen it. */
function checkAtomEnd(leaf: Leaf, end: number, node: Node, escaped: Uint8Array): void {
  const next = code(leaf, end)
  if (next < 0 || leaf.kinds[end] !== TEXT || escaped[end] !== 0) return
  const type = node.type
  if (type === 'mention' || type === 'tag' || type === 'caption_number') {
    undecidedIf(isAsciiAlphanumeric(next) || next === 95 || next === 45 || next === 46, leaf, 'sigil end')
  } else if (type === 'code' || type === 'literal_inline' || type === 'math' || type === 'raw_inline') {
    undecidedIf(next === 96, leaf, 'code end')
  }
}

function isLineEndAfterCr(leaf: Leaf, at: number): boolean {
  // A pipe cell's closing space and pipe follow its last content unit on the same line.
  return (at === leaf.codes.length && !leaf.inCell) || leaf.codes[at] === LF
}

/**
 * C2-W-016: a CR before a line end joins it, in text and in the value of an atom alike, so no spelling keeps it. Each
 * such CR is reported, one entry per CR so the writer can tell that every line it ends with a CR is one the plan
 * reported, and taken out of the leaf, which is then read as the reader reads its lines. Returns the backslashes of
 * text left before a line end that way, which are doubled, as the reader would take them for a hard break.
 */
function dropLineEndCrs(leaf: Leaf): number[] {
  const doubled: number[] = []
  const ends: number[] = []
  for (let at = 0; at < leaf.codes.length; at++) if (leaf.codes[at] === CR && isLineEndAfterCr(leaf, at + 1)) ends.push(at)
  for (const at of ends.reverse()) {
    leaf.lostValues.push(leaf.owners[at]!)
    for (const list of [leaf.codes, leaf.kinds, leaf.owners, leaf.offsets] as unknown[][]) list.splice(at, 1)
    shiftDown(doubled)
    if (code(leaf, at - 1) === BACKSLASH && leaf.kinds[at - 1] === TEXT) doubled.push(at - 1)
  }
  if (ends.length > 0) relocate(leaf)
  return doubled
}

function shiftDown(units: number[]): void {
  for (let at = 0; at < units.length; at++) units[at]!--
}

/** The last backtick of an atom and the last bracket, after units were taken out of the leaf. */
function relocate(leaf: Leaf): void {
  leaf.lastAtomTick = -1
  for (let at = 0; at < leaf.codes.length; at++) if (leaf.codes[at] === 96 && leaf.kinds[at] === ATOM) leaf.lastAtomTick = at
  leaf.lastBracket = leaf.codes.lastIndexOf(BRACKET_CLOSE_CODE)
}

function scanUnits(leaf: Leaf, escaped: Uint8Array): void {
  const codes = leaf.codes
  let candidateNote = false
  for (let at = 0; at < codes.length && leaf.undecided === null; at++) {
    leaf.cursor = at
    const kind = leaf.kinds[at]
    if (kind === ATOM && !continuesAtom(leaf, at)) {
      const node = leaf.owners[at]!
      checkAtom(leaf, at, node)
      checkAtomEnd(leaf, atomEnd(leaf, at), node, escaped)
      continue
    }
    if (kind === OPEN) openMark(leaf, at, escaped)
    else if (kind === CLOSE) leaf.openDepth--
    else if (kind === TEXT) {
      if (candidateNote && noteCandidateBracket(leaf, at)) return undecide(leaf, 'note candidate bracket')
      candidateNote ||= startsNoteCandidate(leaf, at, escaped)
      at = textUnit(leaf, at, escaped) - 1
    }
  }
}

/** C2-I-089: an inner bracket may demote an earlier text `^[`, so its reading needs the full readback. */
function noteCandidateBracket(leaf: Leaf, at: number): boolean {
  return leaf.codes[at] === BRACKET_OPEN_CODE && leaf.codes[at + 1] === LABEL_CODE && leaf.kinds[at + 1] === TEXT
}

function startsNoteCandidate(leaf: Leaf, at: number, escaped: Uint8Array): boolean {
  return leaf.codes[at] === BRACKET_OPEN_CODE && leaf.codes[at - 1] === NOTE_CODE && leaf.kinds[at - 1] === TEXT &&
    escaped[at - 1] === 0 && leaf.kinds[at - 2] !== ESCAPE
}

/**
 * C2-I-043: a valid attribute block comes first at a brace, and `{_` may open one, since a key may start with `_`
 * (C2-I-030). C2-W-125 case nine: where the source reads as a block, the `=` behind the key characters of the content
 * takes the backslash, as `escapeAttributeKey` places it; a block that still reads is left to the repair.
 */
function openMark(leaf: Leaf, at: number, escaped: Uint8Array): void {
  leaf.openDepth++
  if (leaf.codes[at] !== 123 || code(leaf, at + 1) !== 95) return
  let end = at
  while (end < leaf.codes.length && leaf.codes[end] !== LF) end++
  if (!readsAsBlock(leaf, at, end, escaped)) return
  let equals = at + 2
  while (leaf.kinds[equals] === TEXT && isKeyRest(leaf.codes[equals]!)) equals++
  if (leaf.kinds[equals] !== TEXT || leaf.codes[equals] !== 61 || escaped[equals] !== 0) return undecide(leaf, 'attribute block')
  escaped[equals] = 1
  if (readsAsBlock(leaf, at, end, escaped)) {
    escaped[equals] = 0
    undecide(leaf, 'attribute block')
  }
}

function isKeyRest(value: number): boolean {
  return value < 128 && (CHARACTER_CLASSES[value]! & CLASS_KEY_REST) !== 0
}

function readsAsBlock(leaf: Leaf, at: number, end: number, escaped: Uint8Array): boolean {
  const text = writtenText(leaf, at, end, escaped)
  return readAttributeBlock(text, 0, text.length, emptyMemo(), null) >= 0
}

/** The source of the units from `at` to `end`, with the backslashes the plan placed so far. */
export function writtenText(leaf: Leaf, at: number, end: number, escaped: Uint8Array): string {
  let text = ''
  let from = at
  for (let unit = at; unit < end; unit++) {
    if (escaped[unit] === 0) continue
    text += charsText(leaf.codes, from, unit) + '\\'
    from = unit
  }
  return text + charsText(leaf.codes, from, end)
}

/**
 * C2-I-092, C2-W-125 six: a `_`, `-` or `.` of text behind a mention or a tag that would lengthen its name, or make its
 * sigil start no form, takes the backslash, which alone keeps the name. It is placed before the scan, so a brace before
 * the atom reads the text as the reader reads it. The repair keeps a backslash its first round placed for another
 * construct (C2-W-091), so the plan places these only where the rest of the leaf opens nothing but marks of the tree,
 * no atom but smart punctuation, no brace before the sigil but the one right before it, and at most MAX_NAME_ENDS of
 * them, which the repair tries one by one. Beside a mark, the group must place no other backslash (`keepsNameBrace`).
 */
function nameEndEscapes(w: Pick<Writer, 'plan'>, leaf: Leaf, escaped: Uint8Array): void {
  let placed = 0
  for (let at = 0; at < leaf.codes.length; at++) {
    if (!startsName(leaf, at)) continue
    const end = atomEnd(leaf, at)
    const next = code(leaf, end)
    if (leaf.kinds[end] === TEXT && escaped[end] === 0 && (next === 95 || next === 45 || next === 46)) {
      const lengthens = next === 95 || lengthensName(leaf, at, end)
      if (lengthens === null) return undecide(leaf, 'sigil end')
      if (lengthens) {
        escaped[end] = 1
        placed++
      }
    }
    at = end - 1
  }
  if (placed === 0) return
  const beside = opensBesideNames(leaf)
  if (placed > MAX_NAME_ENDS || beside === OPENS) return undecide(leaf, 'sigil end')
  w.plan!.nameEscapes += placed
  if (beside === MARKS) w.plan!.namesBesideMarks = true
}

/**
 * Whether the text behind the name atom from `at` to `end`, read bare, gives the reader another name or none (C2-I-092),
 * or null where the run of name characters reaches a unit that is no text.
 */
function lengthensName(leaf: Leaf, at: number, end: number): boolean | null {
  let stop = end
  while (stop < leaf.codes.length && leaf.kinds[stop] === TEXT && leaf.codes[stop] !== LF) stop++
  const text = charsText(leaf.codes, at + 1, stop)
  let run = end - at - 1
  while (run < text.length && (isNameUnit(text.charCodeAt(run)))) run++
  if (run === text.length && stop < leaf.codes.length && leaf.codes[stop] !== LF) return null
  return plainNameEnd(text, 0) !== end - at - 1
}

function isNameUnit(value: number): boolean {
  return value === 46 || (value < 128 && (CHARACTER_CLASSES[value]! & CLASS_MENTION) !== 0)
}

/** The first unit of the atom whose unit is `at`, or -1 where `at` is no atom. */
export function atomStart(leaf: Leaf, at: number): number {
  if (at < 0 || leaf.kinds[at] !== ATOM) return -1
  let start = at
  while (continuesAtom(leaf, start)) start--
  return start
}

export function startsName(leaf: Leaf, at: number): boolean {
  if (leaf.kinds[at] !== ATOM || continuesAtom(leaf, at)) return false
  const type = leaf.owners[at]!.type
  return type === 'mention' || type === 'tag'
}

const NOTHING = 0
const MARKS = 1
const OPENS = 2

/**
 * Beside the names: an atom other than a name or smart punctuation, or a text brace not right before an atom (OPENS),
 * else a mark (MARKS).
 */
function opensBesideNames(leaf: Leaf): number {
  let found = NOTHING
  for (let at = 0; at < leaf.codes.length; at++) {
    const kind = leaf.kinds[at]
    if (kind === OPEN || kind === CLOSE) found = MARKS
    else if (kind === TEXT && leaf.codes[at] === 123 && leaf.kinds[at + 1] !== ATOM) return OPENS
    if (kind !== ATOM || continuesAtom(leaf, at)) continue
    const type = leaf.owners[at]!.type
    if (type !== 'mention' && type !== 'tag' && type !== 'smart_punctuation') return OPENS
  }
  return found
}

const MAX_NAME_ENDS = 4

/** Decides the unit of text at `at` by its resolver. Returns the unit behind what it decided. */
function textUnit(leaf: Leaf, at: number, escaped: Uint8Array): number {
  const value = leaf.codes[at]!
  // A line feed of text is left to the reparse.
  if (value === LF) undecide(leaf, 'control')
  if (value >= 128 || INLINE_TRIGGERS[value] === 0) return at + 1
  const block = value === 123 ? attributeBlockEnd(leaf, at, escaped) : -1
  if (block >= 0 && behindHost(leaf, at)) hostBlockEscape(leaf, at, block, escaped)
  else if (block >= 0) return opaqueBlock(leaf, at, block)
  RESOLVERS[String.fromCharCode(value)]?.(leaf, at, escaped)
  if (DELIMITER_CODES[value] === 1) leaf.textMark = true
  // Escaped or not: the procedure reaches a later unit with this one still bare.
  if (TEXT_OPENER_CODES[value] === 1 && leaf.kinds[at - 1] !== ESCAPE) leaf.textOpener = true
  return at + 1
}

// C2-I-028: a valid attribute block stands on one line; a longer stretch is left to the repair.
export const LONGEST_BLOCK = 256
const DELIMITER_CHARACTERS = '*+,-/=^_~{'
// The characters of text that can open a construct whose end lies further on.
const TEXT_OPENERS = '*+,-/=^_~{[<!$:@#%&`"\''
const DELIMITER_CODES = codeTable(DELIMITER_CHARACTERS)
const TEXT_OPENER_CODES = codeTable(TEXT_OPENERS)

function codeTable(chars: string): Uint8Array {
  const table = new Uint8Array(128)
  for (let at = 0; at < chars.length; at++) table[chars.charCodeAt(at)] = 1
  return table
}

/**
 * C2-I-043: the end of the valid attribute block that the text brace at `at` opens, or -1. A quoted value may hold a
 * closing brace (C2-I-033), so the reader's grammar reads the line, not the text up to the first `}`.
 */
function attributeBlockEnd(leaf: Leaf, at: number, escaped: Uint8Array): number {
  if (isLiteral(leaf, at, escaped)) return -1
  let end = at + 1
  let closes = false
  for (; end < leaf.codes.length && end - at < LONGEST_BLOCK && leaf.codes[end] !== LF; end++) closes ||= leaf.codes[end] === 125
  if (!closes) return -1
  const text = writtenText(leaf, at, end, escaped)
  const block = readAttributeBlock(text, 0, text.length, emptyMemo(), null)
  if (block < 0) return -1
  // The written text holds a backslash before each escaped unit, which is no unit of the leaf.
  let unit = at
  for (let offset = 0; offset < block; unit++) offset += escaped[unit] === 0 ? 1 : 2
  return unit
}

/** C2-I-028, C2-W-090: a valid block of text behind a host would attach to it, so its brace takes the backslash. */
function hostBlockEscape(leaf: Leaf, at: number, end: number, escaped: Uint8Array): void {
  if (!isHost(leaf, at)) return undecide(leaf, 'attribute block')
  for (let unit = at; unit < end; unit++) if (leaf.kinds[unit] !== TEXT || escaped[unit] !== 0) return undecide(leaf, 'attribute block')
  escaped[at] = 1
}

/**
 * C2-I-005, C2-I-036: a valid attribute block is an atom, so nothing in it is read; behind no host it is literal
 * text. Its units become opaque for the pairs and the brackets. Returns the unit behind it.
 */
function opaqueBlock(leaf: Leaf, at: number, end: number): number {
  leaf.opaque ??= new Uint8Array(leaf.codes.length)
  for (let unit = at; unit < end; unit++) {
    if (leaf.kinds[unit] !== TEXT) {
      undecide(leaf, 'attribute block')
      return end
    }
    leaf.opaque[unit] = 1
  }
  return end
}

// C2-B-190: the containers that count toward the block cap.
const BLOCK_CAP_CONTAINERS: readonly string[] = [
  'block_quote', 'list', 'list_item', 'definition_list', 'definition_description', 'footnote', 'div', 'admonition', 'directive',
  'figure_group', 'line_block',
]

/** Records where every list of nodes below `nodes` stands, and the blocks whose spelling the plan does not check. */
export function notePlaces(plan: Plan, nodes: readonly Node[], first: boolean): void {
  const pending: Pending[] = [[nodes, 0, 0, TOP_PLACE]]
  for (;;) {
    const item = pending.pop()
    if (item === undefined) return
    for (let at = 0; at < item[0].length; at++) noteNode(plan, pending, item, at, first)
  }
}

/** A list of nodes with its nesting below the group, the number of containers around it (C2-B-190), and its place. */
type Pending = [readonly Node[], number, number, LeafPlace]

/** C2-W-075: comment-held image brackets can reframe a reference, and label escapes can change a collapsed key. */
function referenceNeedsCheck(node: Node): boolean {
  if (node.type === 'image') return node.alt !== undefined && COMMENT_BEFORE_BRACKET.test(node.alt)
  return node.type === 'link' && node.refForm === 'collapsed' && node.children.some((child) => child.type === 'comment')
}

function noteNode(plan: Plan, pending: Pending[], [list, depth, containers, place]: Pending, at: number, first: boolean): void {
  const node = list[at]!
  const shape = blockShape(node, containers)
  if (shape !== null && plan.undecided === null) plan.undecided = shape
  if (referenceNeedsCheck(node)) plan.undecided ??= 'reference label'
  const inner = innerPlace(node, place, at > 0 ? list[at - 1]!.type : null, at + 1 < list.length)
  inner.documentStart = first && depth === 0 && at === 0
  const below = containers + (BLOCK_CAP_CONTAINERS.includes(node.type) ? 1 : 0)
  // Long quote prefixes can keep a multiline image alive past the modeled leaf boundary.
  if (below > MAX_DEPTH / 2 && node.type === 'image' && plan.undecided === null) plan.undecided = 'deep image'
  inner.capped = below >= MAX_DEPTH
  forEachSlot(node, (children) => {
    plan.places.set(children, inner)
    pending.push([children, depth + 1, below, inner])
  })
}

/** True when `children` is one node for which `test` holds, besides comments and breaks, as the reader tests it. */
function holdsOnly(children: readonly Node[], test: (node: Node) => boolean): boolean {
  let found = 0
  for (const child of children) {
    if (test(child)) found++
    else if (child.type !== 'comment' && child.type !== 'soft_break' && child.type !== 'hard_break') return false
  }
  return found === 1
}

/**
 * A block whose spelling the plan does not check, or null. C2-B-157, C2-B-158: a paragraph of one image or one
 * display math and no role may read back with one. A footnote reads the columns of a container on its first line
 * from behind its label, where the writer indents by two, so only a paragraph is planned there.
 */
function blockShape(node: Node, level: number): string | null {
  // C2-B-190: past the block cap the opener of a container is text, so a supplied container there has no spelling.
  if (level >= MAX_DEPTH && BLOCK_CAP_CONTAINERS.includes(node.type)) return 'block depth cap'
  if (node.type === 'paragraph' && node.role === undefined && holdsOnly(node.children,
    (child) => child.type === 'image' || (child.type === 'math' && child.display))) return 'block role'
  if (node.type === 'footnote' && node.children.length > 0 && node.children[0]!.type !== 'paragraph') return 'footnote container'
  return null
}

const TOP_PLACE: LeafPlace = {
  paragraph: false, inItem: false, inQuote: false, inDescriptionList: false, nested: false, item: null, before: null, followed: false,
  attributed: false, documentStart: false,
  line: false, term: false, capped: false,
}

// C2-B-015, C2-B-020: inside a quote or a fenced container, a list marker no longer interrupts the paragraph of the item around it.
const ITEM_BREAKERS: ReadonlySet<string> = new Set(['block_quote', 'div', 'admonition', 'directive', 'block_extension'])

/** The place of the slots of `node`, which stands in `place` behind a block of the type `before`, and before a block where `followed`. */
function innerPlace(node: Node, place: LeafPlace, before: string | null, followed: boolean): LeafPlace {
  const type = node.type
  return {
    paragraph: type === 'paragraph',
    inItem: !ITEM_BREAKERS.has(type) && (place.inItem || type === 'list_item' || type === 'definition_description' || type === 'footnote'),
    inQuote: place.inQuote || type === 'block_quote',
    inDescriptionList: place.inDescriptionList || type === 'definition_list',
    nested: place.nested || type !== 'paragraph',
    item: node.type === 'list_item' ? (node.task === undefined ? 'plain' : 'task') : type === 'paragraph' ? place.item : null,
    before,
    followed,
    attributed: type === 'paragraph' && braceBlock(node) !== '',
    documentStart: false,
    line: type === 'line',
    term: type === 'definition_term',
    capped: false,
  }
}

function analyze(w: Pick<Writer, 'plan' | 'abbreviations' | 'linkKeys'>,
  leaf: Leaf, start: number, flags: number, place: LeafPlace | undefined): Uint8Array {
  leaf.inCell = (flags & IN_CELL) !== 0
  const doubled = dropLineEndCrs(leaf)
  const escaped = new Uint8Array(leaf.codes.length)
  for (const at of doubled) escaped[at] = 1
  leaf.inTitle = start === IN_TITLE
  leaf.inLine = place?.line === true
  if (w.abbreviations.size > 0) undecide(leaf, 'abbreviations')
  if (leaf.undecided === null) checkLines(leaf, (flags & IN_CELL) !== 0 ? AFTER_MARK : start, place, escaped)
  if (leaf.undecided === null) nameEndEscapes(w, leaf, escaped)
  if (leaf.undecided === null) scanUnits(leaf, escaped)
  if (leaf.undecided === null) checkBrackets(leaf, escaped, w.linkKeys.size > 0)
  if (leaf.undecided === null) bracesBeforeMarks(leaf, escaped)
  if (leaf.undecided === null) checkPairs(leaf, escaped)
  if (leaf.undecided === null) percentsWithinTextOpeners(leaf, escaped)
  if (leaf.undecided === null) commentsBeforeClosers(leaf, escaped)
  if (leaf.undecided === null) quotesBehindEscapes(leaf, escaped)
  return escaped
}

/**
 * C2-I-104, C2-W-088: a quote reads its direction from the character before it. Where the run of punctuation before it
 * holds an escape, that character may be markup of the construct the escape keeps from forming in the bare text.
 */
function quotesBehindEscapes(leaf: Leaf, escaped: Uint8Array): void {
  for (let at = 1; at < leaf.codes.length; at++) {
    const unit = leaf.codes[at]!
    if (leaf.kinds[at] !== ATOM || (unit !== 34 && unit !== 39) || leaf.owners[at]?.type !== 'smart_punctuation') continue
    for (let before = at - 1; before >= 0 && leaf.kinds[before] === TEXT && isAsciiPunctuation(leaf.codes[before]!); before--) {
      if (escaped[before] !== 0) return undecide(leaf, 'quote behind an escape')
    }
  }
}

/** C2-I-023: a text opener can make a later `%%` text, but the reader decides whether it paired. */
function percentsWithinTextOpeners(leaf: Leaf, escaped: Uint8Array): void {
  if (leaf.codes.indexOf(37) < 0 || (leaf.codes.indexOf(BRACKET_OPEN_CODE) < 0 && leaf.codes.indexOf(123) < 0)) return
  const depth: CommentDepth = { brackets: 0, textBrackets: 0, textBraces: 0, bracesByMark: new Uint32Array(128) }
  for (let at = 0; at < leaf.codes.length; at++) {
    if (leaf.kinds[at] === TEXT && leaf.codes[at] === 37 && leaf.codes[at + 1] === 37 &&
      escaped[at] !== 0 && (depth.textBrackets > 0 || depth.textBraces > 0)) {
      return undecide(leaf, 'percent behind text opener')
    }
    advanceCommentDepth(leaf, at, escaped, depth)
  }
}

/**
 * C2-I-024: a line comment directly followed by the closer of a node of the tree ends before it only where that node
 * is a bracket or a braced form, which the spelling of the node decides; the plan leaves such a group to the repair.
 */
function commentsBeforeClosers(leaf: Leaf, escaped: Uint8Array): void {
  if (!leaf.hasLineComment) return
  const depth = { brackets: 0, textBrackets: 0, textBraces: 0, bracesByMark: new Uint32Array(128) }
  for (let at = 0; at < leaf.codes.length; at++) {
    if (at === 0) {
      advanceCommentDepth(leaf, at, escaped, depth)
      continue
    }
    // C2-I-023, C2-I-024: an open bracket or braced form of text can reframe a later
    // comment line after spelling repair. Let the repair compare the resulting trees.
    if (startsCommentLine(leaf, at) && (depth.textBrackets > 0 || depth.textBraces > 0)) {
      return undecide(leaf, 'comment after text opener')
    }
    const before = leaf.owners[at - 1]
    if (before?.type === 'comment' && before.form === 'line' && leaf.owners[at] !== before
      && (leaf.kinds[at] === CLOSE ? !closesAfterComment(leaf, at, depth) : endsAComment(leaf, at, depth))) {
      return undecide(leaf, 'comment before a closer')
    }
    advanceCommentDepth(leaf, at, escaped, depth)
  }
}

type CommentDepth = { brackets: number, textBrackets: number, textBraces: number, bracesByMark: Uint32Array }

function advanceCommentDepth(leaf: Leaf, at: number, escaped: Uint8Array, depth: CommentDepth): void {
  const kind = leaf.kinds[at]
  const code = leaf.codes[at]!
  const read = kind === OPEN || kind === CLOSE || (kind === TEXT && !isLiteral(leaf, at, escaped))
  if (read && code === BRACKET_OPEN_CODE) depth.brackets++
  else if (read && code === BRACKET_CLOSE_CODE && depth.brackets > 0) depth.brackets--
  if (kind !== TEXT || !read) return
  if (code === BRACKET_OPEN_CODE) depth.textBrackets++
  else if (code === BRACKET_CLOSE_CODE && depth.textBrackets > 0) depth.textBrackets--
  advanceCommentBraces(leaf, at, escaped, depth)
}

function advanceCommentBraces(leaf: Leaf, at: number, escaped: Uint8Array, depth: CommentDepth): void {
  const code = leaf.codes[at]!
  if (at === 0 || leaf.kinds[at - 1] !== TEXT || !BRACED_MARKS.includes(String.fromCharCode(code))) return
  if (leaf.codes[at - 1] === 123 && !isLiteral(leaf, at - 1, escaped)) {
    depth.bracesByMark[code] = depth.bracesByMark[code]! + 1
    depth.textBraces++
  } else if (leaf.codes[at + 1] === 125 && depth.bracesByMark[code]! > 0) {
    depth.bracesByMark[code] = depth.bracesByMark[code]! - 1
    depth.textBraces--
  }
}

/**
 * Whether the comment ends before the closing mark at `at`: a bracket, or the closer of a braced form where no
 * bracket of text the reader reads is open, which would be the innermost form.
 */
function closesAfterComment(leaf: Leaf, at: number, depth: CommentDepth): boolean {
  if (leaf.codes[at] === BRACKET_CLOSE_CODE) return depth.textBraces === 0
  return (leaf.codes[at] === 125 || leaf.codes[at + 1] === 125) && depth.textBrackets === 0
}

/**
 * Whether text behind a comment starts with a braced closer, or with a bracket that the comment would take: one no
 * bracket the reader reads is open at.
 */
function endsAComment(leaf: Leaf, at: number, depth: CommentDepth): boolean {
  if (leaf.kinds[at] !== TEXT || leaf.codes[at] === LF) return false
  if (leaf.codes[at] === BRACKET_CLOSE_CODE) return depth.brackets === 0
  return BRACED_MARKS.includes(String.fromCharCode(leaf.codes[at]!)) && leaf.codes[at + 1] === 125
}

function record(plan: Plan, leaf: Leaf, escaped: Uint8Array): void {
  let covered: Node | null = null
  for (let at = 0; at < leaf.codes.length; at++) {
    const owner = leaf.owners[at]!
    if (owner !== covered && leaf.kinds[at] === TEXT && owner.type === 'text') {
      plan.covered.add(owner)
      covered = owner
    }
    if (escaped[at] === 0 || owner.type !== 'text') continue
    const list = plan.escapes.get(owner)
    if (list === undefined) plan.escapes.set(owner, [leaf.offsets[at]!])
    else list.push(leaf.offsets[at]!)
  }
}

/** A leaf of plain words: the model would cover its texts and decide nothing else, so it is recorded so. */
function recordPlain(
  w: Pick<Writer, 'abbreviations'>, plan: Plan, nodes: readonly Node[], flags: number,
  content: string, end: number, place: LeafPlace | undefined,
): boolean {
  if (end === AS_LINE || (flags & IN_CELL) !== 0 || place === undefined || place.line || w.abbreviations.size > 0 ||
    !plainLeaf(nodes, content)) return false
  plan.leaves++
  for (const node of nodes) if (node.type === 'text') plan.covered.add(node)
  return true
}

/**
 * The hook of every inline leaf: `content` is what the writer wrote for `nodes`. While a group is
 * planned, the leaf is modelled, compared with `content` and analysed. Returns `content`.
 */
export function planLeaf(w: Writer, nodes: readonly Node[], flags: number, content: string, end: number, start: number): string {
  if (w.capOpeners !== null) addCapOpeners(w, w.capOpeners, nodes, flags, content, end)
  const plan = w.plan
  if (plan === null || plan.undecided !== null) return content
  const place = plan.places.get(nodes)
  if (recordPlain(w, plan, nodes, flags, content, end, place)) return content
  const leaf = modelLeaf(w, nodes, flags, content, end)
  if (place === undefined) undecide(leaf, 'place')
  const escaped = leaf.undecided === null ? analyze(w, leaf, start, flags, place) : new Uint8Array(0)
  plan.leaves++
  if (leaf.undecided !== null) {
    plan.undecided = leaf.undecided
    const text = leafText(leaf)
    const before = JSON.stringify(text.slice(Math.max(0, leaf.where - 16), leaf.where))
    plan.detail = `${before} | ${JSON.stringify(text.slice(leaf.where, leaf.where + 16))}`
  } else {
    record(plan, leaf, escaped)
    pushAll(plan.lost, leaf.lostValues)
  }
  pushAll(plan.respell, leaf.respell)
  return content
}

/** The units of the leaf `content`, as the writer wrote them for `nodes`. */
function modelLeaf(w: Writer, nodes: readonly Node[], flags: number, content: string, end: number): Leaf {
  const leaf = createLeaf()
  if (end === AS_CONTENT) modelContent(w, leaf, nodes, flags)
  else modelInlines(w, leaf, nodes, flags)
  if (end === AS_LINE && leaf.codes.length > 0) {
    if (leaf.codes[leaf.codes.length - 1] !== LF) undecide(leaf, 'line end')
    trimLast(leaf)
    leaf.codes.push(BACKSLASH)
    leaf.kinds.push(ATOM)
    leaf.owners.push(nodes[nodes.length - 1]!)
    leaf.offsets.push(-1)
  }
  if (leaf.undecided === null && leafText(leaf) !== content) undecide(leaf, 'model')
  return leaf
}

/** C2-I-118: the text openers of a modelled leaf that would hold one of its tree brackets at the cap. */
function addCapOpeners(w: Writer, found: [TextNode, number][], nodes: readonly Node[], flags: number, content: string,
  end: number): void {
  // Each open entry takes at least one unit, so a shorter leaf cannot reach the cap.
  if (content.length < DEPTH_CAP) return
  const leaf = modelLeaf(w, nodes, flags, content, end)
  if (leaf.undecided !== null) return
  for (const unit of cappedTextOpeners(leaf)) {
    const owner = leaf.owners[unit]
    const offset = leaf.offsets[unit]
    if (owner?.type === 'text' && offset !== undefined) found.push([owner, offset])
  }
}

/** A leaf the planner does not model: the group it stands in is undecided. */
export function unplanned(w: Pick<Writer, 'plan'>, why: string): void {
  if (w.plan === null || w.plan.undecided !== null) return
  w.plan.undecided = why
}

export { OPEN }
