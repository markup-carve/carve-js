// Column-0 plus attachment (C2-B-240 to C2-B-253): a plus form reads as its plus-free form D'. The block pass reads
// each line of an attachment region behind the host prefix of C2-B-251 without building that line.
import { CR, GREATER, PAREN_CLOSE, PERCENT, PLUS, STAR } from './chars.ts'
import {
  BULLET_LIST, CODE, COMMENT_BLOCK, DESCRIPTION_LIST, DIV, FLAG_ALPHA, FLAG_PAREN, FLAG_ROMAN, FLAG_STAR, FLAG_UPPER, isIndentContainer,
  isLabel, isList, isOpaqueLeaf, isTextLeaf, ITEM, LINE_BLOCK, ORDERED_LIST, PARAGRAPH, QUOTE, TABLE,
} from './kinds.ts'
import { continuesLabel, keepsDescriptionList } from './block-interrupts.ts'
import { LIST_BOUNDARY_BLANKS } from './block-list-style.ts'
import {
  bulletMarkerEnd, captionContentStart, continuationClosingPipe, isAttributeLine, isLineComment, isListMarker, orderedDelimiter,
  orderedMarkerEnd, romanLetterValue, rowClosingPipe,
} from './lines.ts'
import { isRegionMarkerLine } from './include-source.ts'
import { isSpaceOrTab, lineEndAt } from './source.ts'
import { blanksAbove, type BlockState, type LineCursor, NO_DEPTH, NO_LEAF } from './state.ts'

let plusFormsRead = true

/**
 * Reads without C2-B-240 to C2-B-253, as 0.2 read before them. For the 0.1 upgrade, whose rules rewrite every 0.1 `+`
 * into indentation themselves; its output escapes what would still attach (`escapePlusForms`).
 */
export function readWithoutPlusForms<T>(run: () => T): T {
  const was = plusFormsRead
  plusFormsRead = false
  try {
    return run()
  } finally {
    plusFormsRead = was
  }
}

/** Why a plus form is text (C2-W-163), in the order of the messages of `plus-refused`. */
export const PLUS_REFUSED_BLANK_ABOVE = 0
export const PLUS_REFUSED_NEXT_BLANK = 1
export const PLUS_REFUSED_NEXT_INDENTED = 2
export const PLUS_REFUSED_COMMENT = 3
export const PLUS_REFUSED_OTHER = 4

/** Offset of the line after the one that ends at `end`, or -1. */
function nextLineStart(src: string, end: number): number {
  const next = src.charCodeAt(end) === CR ? end + 2 : end + 1
  return next >= src.length ? -1 : next
}

function lineEnd(src: string, start: number): number {
  const end = src.indexOf('\n', start)
  // C2-B-010: without a line feed behind it, a CR is content.
  if (end < 0) return src.length
  return end > start && src.charCodeAt(end - 1) === CR ? end - 1 : end
}

function isBlank(src: string, start: number, end: number): boolean {
  for (let at = start; at < end; at++) if (!isSpaceOrTab(src.charCodeAt(at))) return false
  return true
}

/** C2-B-240: `+` at document column 0 and nothing but spaces and tabs after it. */
export function isPlusLine(src: string, start: number, end: number): boolean {
  return start < end && src.charCodeAt(start) === PLUS && isBlank(src, start + 1, end)
}

/** C2-B-242: a line that is blank or holds only quote marks stands between a host and its plus. */
function isEmptyAbove(src: string, start: number, end: number): boolean {
  for (let at = start; at < end; at++) {
    const code = src.charCodeAt(at)
    if (code !== GREATER && !isSpaceOrTab(code)) return false
  }
  return true
}

/** The authored line `index` of the pass. */
function physicalLine(state: BlockState, index: number): [number, number] {
  return [state.lineStarts[index] ?? 0, lineEndAt(state.src, state.lineStarts, state.lineCount, index)]
}

/**
 * C2-B-243, C2-B-244: the line the pending plus waits for, past comment-only lines for a standalone plus. Returns a
 * refusal or -1 when it takes effect. Looking ahead gives the result of holding the plus pending.
 */
function refusalBelow(state: BlockState, end: number, marker: boolean): number {
  const src = state.src
  for (let start = nextLineStart(src, end); start >= 0;) {
    const next = lineEnd(src, start)
    const refusal = refusalOf(state, start, next, marker)
    if (refusal !== COMMENT_SKIPPED) return refusal
    start = nextLineStart(src, next)
  }
  return PLUS_REFUSED_OTHER
}

/** A comment-only line, which a pending standalone plus waits across (C2-B-243). */
const COMMENT_SKIPPED = -2

/** C2-B-244: what the line `[start, end)` makes of a pending plus: a refusal, -1 when it takes effect, or COMMENT_SKIPPED. */
function refusalOf(state: BlockState, start: number, end: number, marker: boolean): number {
  const src = state.src
  if (isBlank(src, start, end)) return PLUS_REFUSED_NEXT_BLANK
  let pos = start
  while (pos < end && isSpaceOrTab(src.charCodeAt(pos))) pos++
  if (isLineComment(src, pos, end)) {
    if (isRegionMarkerLine(src, pos, end)) return PLUS_REFUSED_OTHER
    return marker ? PLUS_REFUSED_COMMENT : COMMENT_SKIPPED
  }
  if (pos > start) return PLUS_REFUSED_NEXT_INDENTED
  return marker && (isAttributeLine(src, start, end) || continuesOwnList(state, start, end)) ? PLUS_REFUSED_OTHER : -1
}

/** C2-B-244: the line below a marker-line plus is a marker that continues the plus's own list (C2-B-015). */
function continuesOwnList(state: BlockState, start: number, end: number): boolean {
  const cursor = state.cursor
  const saved = saveCursor(cursor)
  const item = state.containers.depth - 1
  const matched = state.plus.reads.matchContainers(state, start, end)
  const sibling = matched === item && continuesList(state, item - 1, end)
  restoreCursor(cursor, saved)
  return sibling
}

/** A marker at the cursor that the open list at `index` takes as a sibling: its kind, bullet or delimiter, and case. */
export function continuesList(state: BlockState, index: number, end: number): boolean {
  const src = state.src
  const pos = state.cursor.pos
  const containers = state.containers
  if (!isListMarker(src, pos, end)) return false
  const style = containers.style[index] ?? 0
  if (containers.kind[index] === BULLET_LIST) {
    return bulletMarkerEnd(src, pos, end) >= 0 && (src.charCodeAt(pos) === STAR) === ((style & FLAG_STAR) !== 0)
  }
  if (containers.kind[index] !== ORDERED_LIST) return false
  const delimiter = orderedDelimiter(src, pos, end)
  if (delimiter < 0 || orderedMarkerEnd(src, pos, delimiter, end) < 0) return false
  if ((src.charCodeAt(delimiter) === PAREN_CLOSE) !== ((style & FLAG_PAREN) !== 0)) return false
  const letters = delimiter > pos && !isDigit(src.charCodeAt(pos))
  if (letters !== ((style & (FLAG_ALPHA | FLAG_ROMAN)) !== 0)) return false
  if (!letters) return true
  const first = src.charCodeAt(pos)
  if ((first < 97) !== ((style & FLAG_UPPER) !== 0)) return false
  // As the block pass picks a letter marker's style: a Roman list takes Roman letters, an alphabetic list one letter.
  return (style & FLAG_ROMAN) !== 0 ? romanLetterValue(first) > 0 : delimiter - pos === 1
}

function isDigit(code: number): boolean {
  return code >= 48 && code <= 57
}

interface SavedCursor { pos: number, column: number, origin: number, prefixEnd: number, prefixColumn: number }

function saveCursor(cursor: LineCursor): SavedCursor {
  const { pos, column, origin, prefixEnd, prefixColumn } = cursor
  return { pos, column, origin, prefixEnd, prefixColumn }
}

function restoreCursor(cursor: LineCursor, saved: SavedCursor): void {
  cursor.pos = saved.pos
  cursor.column = saved.column
  cursor.origin = saved.origin
  cursor.prefixEnd = saved.prefixEnd
  cursor.prefixColumn = saved.prefixColumn
}

/**
 * C2-B-251: the host prefix, built outside-in through the host. Sets the width and origin the region lines read
 * behind and returns the prefix text, which `D'` writes.
 */
function notePrefix(state: BlockState, host: number): string {
  const containers = state.containers
  let text = ''
  let column = 0
  let origin = 0
  for (let index = 1; index <= host; index++) {
    const kind = containers.kind[index] ?? 0
    if (kind === QUOTE) {
      text += '> '
      origin = column + 1
      column += 2
    } else if (isIndentContainer(kind)) {
      const content = containers.content[index] ?? -1
      const to = origin + (content < 0 ? (containers.column[index] ?? 0) + 2 : content)
      if (to > column) text += ' '.repeat(to - column)
      column = Math.max(column, to)
    }
  }
  state.plus.column = column
  state.plus.origin = origin
  return text
}

/** C2-B-242: the host of a standalone plus, the innermost open container if it is a list item or a quote, or NO_DEPTH. */
function hostOf(state: BlockState): number {
  const containers = state.containers
  const kind = containers.kind[containers.depth - 1]
  return kind === ITEM || kind === QUOTE ? containers.depth - 1 : NO_DEPTH
}

/**
 * C2-B-242 to C2-B-245: whether the line is a standalone plus that takes effect. Records the plus either way when it
 * stands in a host, so lint can report it.
 */
export function attachesBelow(state: BlockState, lineStart: number, end: number): boolean {
  const src = state.src
  const plus = state.plus
  if (!plusFormsRead || plus.virtual || src.charCodeAt(lineStart) !== PLUS || !isPlusLine(src, lineStart, end)) return false
  const host = hostOf(state)
  const line = state.lineCount - 1
  let reason = PLUS_REFUSED_OTHER
  if (line > 0 && isEmptyAbove(src, ...physicalLine(state, line - 1))) reason = PLUS_REFUSED_BLANK_ABOVE
  else if (line > 0 && host !== NO_DEPTH) reason = refusalBelow(state, end, false)
  if (host === NO_DEPTH || reason >= 0) {
    if (host !== NO_DEPTH || insideItemOrQuote(state)) {
      plus.records.push({ marker: false, plus: lineStart, regionEnd: -1, reason, prefix: '', closer: '' })
    }
    return false
  }
  plus.host = host
  plus.opened = false
  plus.records.push({ marker: false, plus: lineStart, regionEnd: -1, reason: -1, prefix: notePrefix(state, host),
    closer: endedBodyCloser(state) })
  return true
}

/**
 * C2-B-256: a plus ends the open code fence or comment block that opened left of its item's content column, also a
 * comment block in a line block (C2-B-123). Read on, each line of the body would hold prefix spaces that no source byte
 * holds. Returns the closer of the body the plus ends, or an empty text.
 */
export function endedBodyCloser(state: BlockState): string {
  const { kind, fenceColumn, fenceChar, fenceLength, commentRun, commentColumn } = state.leaf
  const inLineBlock = kind === LINE_BLOCK && commentRun > 0
  if (!inLineBlock && kind !== CODE && kind !== COMMENT_BLOCK) return ''
  const containers = state.containers
  const host = containers.depth - 1
  const column = inLineBlock ? commentColumn : fenceColumn
  if (containers.kind[host] !== ITEM || column >= (containers.content[host] ?? 0)) return ''
  return String.fromCharCode(inLineBlock ? PERCENT : fenceChar).repeat(inLineBlock ? commentRun : fenceLength)
}

/** C2-W-163: a nested container can prevent attachment while the plus still stands in an item or quote. */
function insideItemOrQuote(state: BlockState): boolean {
  const { depth, kind } = state.containers
  for (let at = depth - 2; at > 0; at--) {
    if (kind[at] === ITEM || kind[at] === QUOTE) return true
  }
  return false
}

/** C2-B-241, C2-B-244: the cursor stands on the `+` of a marker-line plus that takes effect. */
export function attachesBehindMarker(state: BlockState, end: number): boolean {
  const src = state.src
  const plus = state.plus
  const cursor = state.cursor
  const containers = state.containers
  if (!plusFormsRead || plus.virtual || src.charCodeAt(cursor.pos) !== PLUS) return false
  if (containers.kind[containers.depth - 1] !== ITEM) return false
  if (!isPlusLine(src, cursor.pos, end)) return false
  const reason = refusalBelow(state, end, true)
  if (reason >= 0) {
    plus.records.push({ marker: true, plus: cursor.pos, regionEnd: -1, reason, prefix: '', closer: '' })
    return false
  }
  plus.merge = true
  plus.host = containers.depth - 1
  plus.opened = false
  plus.column = cursor.column
  plus.origin = cursor.origin
  plus.records.push({ marker: true, plus: cursor.pos, regionEnd: -1, reason: -1, prefix: '', closer: '' })
  return true
}

/** C2-B-252: the line after a marker-line plus continues its marker line at the column of the `+`. */
export function startMergedLine(state: BlockState, lineStart: number): void {
  const plus = state.plus
  const cursor = state.cursor
  plus.merge = false
  plus.virtual = true
  cursor.pos = lineStart
  cursor.column = plus.column
  cursor.origin = plus.origin
  cursor.prefixEnd = lineStart
  cursor.prefixColumn = plus.column
}

/**
 * After a region line: the target opens with the first line that is no comment and leaves no attribute line pending in the
 * host. One that pends deeper stands in the container the line opened, which is the target (C2-B-250).
 */
export function noteRegionLine(state: BlockState, commentOnly: boolean): void {
  const plus = state.plus
  const pending = state.above.attributesDepth
  if (plus.opened || commentOnly || (pending !== NO_DEPTH && pending <= plus.host + 1)) return
  plus.opened = true
  const record = plus.records.at(-1)
  if (record?.marker === true) record.prefix = notePrefix(state, plus.host)
}

/** Ends the open region before the line at `start` (C2-B-250). */
export function endRegion(state: BlockState, start: number): void {
  const plus = state.plus
  plus.host = NO_DEPTH
  plus.virtual = false
  const record = plus.records.at(-1)
  if (record !== undefined) record.regionEnd = start
}

/** C2-B-246 to C2-B-250: whether the line belongs to the open region. Decided before the line changes any state. */
export function regionTakes(state: BlockState, lineStart: number, end: number): boolean {
  const plus = state.plus
  if (!plus.opened) return beforeTarget(state, lineStart, end)
  if (openBodyTakes(state, lineStart, end)) return true
  if (continuesHostList(state, lineStart, end)) return false
  plus.virtual = true
  const matched = state.plus.reads.matchBehindPrefix(state, lineStart, end)
  // C2-B-249: a line of only quote marks reads as a blank line of the deepest quote it matches.
  if (state.cursor.pos >= end) return !isBlank(state.src, lineStart, end) && matched > plus.host + 1
  return captionTakes(state, matched, end) || memberOfTarget(state, matched, end)
}

/** C2-B-248: an open fence, comment or div body of the region takes its lines first, blank lines and its closer included. */
function openBodyTakes(state: BlockState, lineStart: number, end: number): boolean {
  const containers = state.containers
  state.plus.virtual = true
  const reads = state.plus.reads
  const matched = reads.matchBehindPrefix(state, lineStart, end)
  if (isOpaqueLeaf(state.leaf.kind) && (matched === containers.depth || reads.isCommentCloserLine(state, lineStart, end))) return true
  for (let index = containers.depth - 1; index > state.plus.host; index--) {
    if (containers.kind[index] === DIV && matched > index) return true
  }
  return false
}

/** C2-B-248: a marker that continues the host item's own list, read without the prefix, ends the region. */
function continuesHostList(state: BlockState, lineStart: number, end: number): boolean {
  const host = state.plus.host
  state.plus.virtual = false
  if (state.containers.kind[host] !== ITEM) return false
  return state.plus.reads.matchContainers(state, lineStart, end) === host && continuesList(state, host - 1, end)
}

/** C2-B-249: a caption of the target, and a comment line while the target may still take one. */
function captionTakes(state: BlockState, matched: number, end: number): boolean {
  const src = state.src
  const pos = state.cursor.pos
  const leaf = state.leaf
  const depth = state.containers.depth
  const reads = state.plus.reads
  const captions = leaf.kind === PARAGRAPH
    ? reads.captionsAfterParagraph(state, matched, end)
    : reads.captionsAfterBlock(state, matched, end)
  if (captions) return true
  if (leaf.kind === TABLE && matched === depth && captionContentStart(src, pos, end) >= 0) return true
  return isComment(src, pos, end) && state.above.captionDepth === depth
}

function isComment(src: string, pos: number, end: number): boolean {
  return isLineComment(src, pos, end) && !isRegionMarkerLine(src, pos, end)
}

/** C2-B-249: a line whose virtual reading places it in the target or in a block inside it. */
function memberOfTarget(state: BlockState, matched: number, end: number): boolean {
  const src = state.src
  const pos = state.cursor.pos
  const leaf = state.leaf
  const target = state.plus.host + 1
  const depth = state.containers.depth
  // C2-B-137: the comment closes no open leaf and no table.
  if (isComment(src, pos, end)) return leaf.kind !== NO_LEAF || depth > target
  if (continuesTextLeaf(state, matched, end)) return true
  // C2-B-024: an open stanza takes lazy lines as a paragraph does.
  if (leaf.kind === LINE_BLOCK && state.plus.reads.continuesStanza(state, matched, -1, end)) return true
  if (leaf.kind === TABLE && matched === depth && (rowClosingPipe(src, pos, end) >= 0 || continuationClosingPipe(src, pos, end) >= 0)) {
    return true
  }
  return stillInside(state, matched, end) > target
}

/** The line continues the open text leaf as the block pass reads it: a label only past its marker (C2-B-234). */
function continuesTextLeaf(state: BlockState, matched: number, end: number): boolean {
  const kind = state.leaf.kind
  if (!isTextLeaf(kind)) return false
  if (isLabel(kind) && !continuesLabel(state, matched)) return false
  return !state.plus.reads.interruptsLeaf(state, matched, -1, end)
}

/** The stack depth left once the line closes the containers that do not own it, as `closeUnowned` closes them (C2-B-026). */
function stillInside(state: BlockState, matched: number, end: number): number {
  const depth = ownedDepth(state, matched, end)
  const top = depth - 1
  return state.containers.kind[top] === DESCRIPTION_LIST && !keepsDescriptionList(state, top, end) ? top : depth
}

/** Below a marker the list of an item stays open only for a sibling: another style or three blank lines close it (C2-B-050, C2-B-052). */
function ownedDepth(state: BlockState, matched: number, end: number): number {
  const containers = state.containers
  if (matched >= containers.depth) return containers.depth
  if (containers.kind[matched] !== ITEM) return matched
  if (!isListMarker(state.src, state.cursor.pos, end)) return matched - 1
  const list = matched - 1
  if (!isList(containers.kind[list] ?? 0)) return matched
  return blanksAbove(state) < LIST_BOUNDARY_BLANKS && continuesList(state, list, end) ? matched : list
}

/** C2-B-246, C2-B-247, C2-B-250: before the target opens, a blank line or a region marker that closes the host ends the region. */
function beforeTarget(state: BlockState, lineStart: number, end: number): boolean {
  const src = state.src
  const cursor = state.cursor
  const matched = state.plus.reads.matchContainers(state, lineStart, end)
  // Behind the prefix a line of only quote marks opens a quote, which is the target (C2-B-246).
  if (cursor.pos >= end) return !isBlank(src, lineStart, end)
  const pos = cursor.pos
  if (isLineComment(src, pos, end) && isRegionMarkerLine(src, pos, end) && matched <= state.plus.host) return false
  state.plus.virtual = true
  return true
}

/** C2-B-245, C2-B-252: a consumed plus line and a blank region line hold nothing where the pass reads a held line again. */
export function heldLineEnd(state: BlockState, line: number, end: number): number {
  const start = state.lineStarts[line] ?? end
  if (state.plus.virtual && isBlank(state.src, start, end)) return start
  return state.plus.blankLines.includes(line) ? start : end
}
