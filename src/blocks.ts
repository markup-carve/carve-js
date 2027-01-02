// The block pass: one forward loop over the lines of one source string, an explicit
// container stack, no recursion. It writes enter, span and exit events and builds nothing.
// Clause ids (C2-B-nnn) refer to the block chapter of the 0.2 syntax spec. This module holds the line loop; the
// containers, leaves, tables, interruption rules and the event stack are in the block-*.ts modules.
import { BYTE_ORDER_MARK, CR, HYPHEN, PERCENT, PLUS } from './chars.ts'
import { ENTER, eventTag, EXIT, SPAN } from './events.ts'
import {
  CAPTION, CODE, COMMENT, COMMENT_BLOCK, DESCRIPTION, DESCRIPTION_LIST, DOCUMENT, FLAG_PLUS_ENDED, FRONTMATTER, isIndentContainer,
  isLabel, isList, isOpaqueLeaf, isTextLeaf, ITEM, LINE_BLOCK, PARAGRAPH, QUOTE, TABLE,
} from './kinds.ts'
import {
  captionContentStart, fenceRunLength, headingLevel, isAttributeLine, isBareRun, isDefinition, isFrontmatterCloser, isFrontmatterOpener,
  isLineComment, isQuoteMark, isTypedFrontmatterOpener, skipSpaces,
} from './lines.ts'
import { isRegionMarkerLine } from './include-source.ts'
import {
  attachesBehindMarker, attachesBelow, endedBodyCloser, endRegion, heldLineEnd, noteRegionLine, regionTakes, startMergedLine,
} from './plus.ts'
import { advanceColumn, lineEndAt } from './source.ts'
import { addLine, type BlockReads, type BlockState, NO_DEPTH, NO_LEAF, NO_LINE, writeEvent } from './state.ts'
import {
  closeLeaf, closeTo, contentStart, enterTag, lineBlockStrip, openOpaqueLeaf, openTextLeaf, push, SPAN_TAG, writeComment,
} from './block-stack.ts'
import { closeUnowned, matchBehindPrefix, matchContainers, matchLine, openContainer, takeMergedTaskBox } from './block-containers.ts'
import { captionsAfterBlock, captionsAfterParagraph, continuesLabel, interruptsLeaf } from './block-interrupts.ts'
import { definitionLine, openLeaf } from './block-leaves.ts'
import { tableLine } from './block-tables.ts'

/** Writes the block events of `src` into `state`, with the line-start table. */
export function scanBlocks(state: BlockState, src: string): void {
  state.src = src
  state.divRunPos = -1
  state.eventLength = 0
  state.lineCount = 0
  state.contentEnd = 0
  if (state.labelEnds.length > 0) state.labelEnds = []
  state.containers.depth = 0
  state.leaf.kind = NO_LEAF
  const above = state.above
  above.blankCount = 0
  above.captionDepth = NO_DEPTH
  above.attributesDepth = NO_DEPTH
  above.takeAttributes = false
  above.heldBlankLine = NO_LINE
  resetPlus(state)
  const length = src.length
  push(state, DOCUMENT, 0, 0, 0, 0)
  let lineStart = 0
  while (lineStart < length) {
    let lineEnd = src.indexOf('\n', lineStart)
    if (lineEnd < 0) lineEnd = length
    const next = lineEnd + 1
    // C2-B-010: a CR is part of the line unless an LF follows it.
    if (lineEnd < length && lineEnd > lineStart && src.charCodeAt(lineEnd - 1) === CR) lineEnd--
    addLine(state, lineStart)
    // Outside an attachment region a line takes one test of the plus state, and no call besides its own.
    if (lineStart > 0) {
      if (state.plus.host === NO_DEPTH) scanMatched(state, matchContainers(state, lineStart, lineEnd), lineStart, lineEnd)
      else scanRegionLine(state, lineStart, lineEnd)
    }
    else scanFirstLine(state, lineEnd)
    lineStart = next
  }
  if (state.plus.host !== NO_DEPTH) endRegion(state, length)
  closeTo(state, 1)
  state.contentEnd = length
  closeTo(state, 0)
}

const READS: BlockReads = {
  matchContainers, matchBehindPrefix, interruptsLeaf, captionsAfterParagraph, captionsAfterBlock, isCommentCloserLine, continuesStanza,
}

function resetPlus(state: BlockState): void {
  const plus = state.plus
  plus.reads = READS
  plus.host = NO_DEPTH
  plus.merge = false
  plus.virtual = false
  if (plus.records.length > 0) plus.records = []
  if (plus.blankLines.length > 0) plus.blankLines = []
}

/** C2-B-165: a byte-order mark is skipped before line 1 of a file is read, whatever the line holds. No attachment region is open yet. */
function scanFirstLine(state: BlockState, end: number): void {
  if (state.frontmatterOpens && openFrontmatter(state, end)) return
  const start = state.frontmatterOpens && state.src.charCodeAt(0) === BYTE_ORDER_MARK ? 1 : 0
  scanMatched(state, matchContainers(state, start, end), start, end)
}

/** C2-B-161, C2-B-165: line 1 opens frontmatter, after nothing but a byte-order mark. */
function openFrontmatter(state: BlockState, end: number): boolean {
  const cursor = state.cursor
  const src = state.src
  const pos = src.charCodeAt(0) === BYTE_ORDER_MARK ? 1 : 0
  if (!isFrontmatterOpener(src, pos, end)) return false
  writeEvent(state, eventTag(ENTER, FRONTMATTER, 0), pos, 0)
  cursor.column = 0
  cursor.origin = 0
  openOpaqueLeaf(state, FRONTMATTER, HYPHEN, 0)
  state.contentEnd = end
  return true
}

/** C2-B-232: a typed opener after separation opens a top-level metadata block, closing a preceding list. */
function openMetadataBlock(state: BlockState, matched: number, lineStart: number, end: number): boolean {
  const src = state.src
  const above = state.above
  const containers = state.containers
  if (src.charCodeAt(lineStart) !== HYPHEN || !isTypedFrontmatterOpener(src, lineStart, end)) return false
  for (let index = 1; index < matched; index++) {
    // C2-B-025, C2-B-026: a list or description list that the column-0 line does not indent past closes.
    const kind = containers.kind[index]!
    if (!isList(kind) && kind !== ITEM && kind !== DESCRIPTION_LIST && kind !== DESCRIPTION) return false
  }
  const attributes = above.attributesDepth !== NO_DEPTH
  if (attributes ? above.attributesDepth !== 1 : above.blankCount === 0) return false
  closeTo(state, 1)
  above.takeAttributes = attributes
  above.attributesDepth = NO_DEPTH
  above.captionDepth = NO_DEPTH
  writeEvent(state, enterTag(state, FRONTMATTER, 0), lineStart, 0)
  const cursor = state.cursor
  cursor.column = 0
  cursor.origin = 0
  openOpaqueLeaf(state, FRONTMATTER, HYPHEN, 0)
  above.blankCount = 0
  state.contentEnd = end
  return true
}

/** Closes the open leaf that is not text, which did not take the line. Returns the containers the line still matches. */
function closeBodyLeaf(state: BlockState, matched: number, end: number, blank: boolean): number {
  const opaque = state.leaf.kind !== TABLE
  closeLeaf(state)
  // C2-B-018: a caption line without the quote's mark closes the quote as its caption, not before it.
  if (!opaque || blank || captionsAfterBlock(state, matched, end)) return matched
  // C2-B-111: the leaf ends with its container. C2-B-135: a comment line is no exception,
  // so the containers that do not own this line close before it is read again.
  closeUnowned(state, matched, end)
  return state.containers.depth
}

/**
 * C2-B-137, C2-B-138: a comment-only line that ends an opaque body closes the body's container, the innermost one that
 * does not own the line, and nothing more, whatever its indent. Its list closes with an item or a description (C2-W-123).
 */
function endsBodyAsComment(state: BlockState, matched: number, end: number): boolean {
  const src = state.src
  const pos = state.cursor.pos
  if (!isLineComment(src, pos, end) || isRegionMarkerLine(src, pos, end)) return false
  const containers = state.containers
  let index = containers.depth - 1
  while (index > matched && !isIndentContainer(containers.kind[index]!) && containers.kind[index] !== QUOTE) index--
  const wrapper = containers.kind[index - 1]!
  const quote = containers.kind[index] === QUOTE
  closeTo(state, isList(wrapper) || wrapper === DESCRIPTION_LIST ? index - 1 : index)
  // C2-B-137, C2-B-147: the comment separates no caption from the quote it closed.
  if (quote) state.above.captionDepth = containers.depth
  commentLine(state, matched, end)
  return true
}

/** C2-B-032: a blank line without the mark ends a quote. C2-B-009: it ends nothing else. */
function blankLine(state: BlockState, matched: number): void {
  const above = state.above
  const containers = state.containers
  if (matched < containers.depth) closeTo(state, matched)
  else closeLeaf(state)
  above.blankCount++
  above.captionDepth = NO_DEPTH
  above.attributesDepth = NO_DEPTH
}

/** C2-B-012: the open text leaf takes the line as a lazy line, whatever its indent or prefix, unless the line interrupts it. */
function lazyLine(state: BlockState, matched: number, lineStart: number, end: number): boolean {
  const cursor = state.cursor
  if (interruptsLeaf(state, matched, lineStart, end)) return false
  writeEvent(state, SPAN_TAG, cursor.pos, end)
  state.contentEnd = end
  state.leaf.lines++
  return true
}

/**
 * C2-B-137, C2-B-138: a comment-only line is no line for block structure. It closes, continues and opens
 * nothing; its comment goes into the open leaf, or else into the innermost open container.
 */
function commentLine(state: BlockState, matched: number, end: number): void {
  const kind = state.leaf.kind
  if (!isTextLeaf(kind)) return writeComment(state, end)
  if (isLabel(kind) && !continuesLabel(state, matched)) state.labelEnds.push(state.cursor.pos)
  writeEvent(state, SPAN_TAG, state.cursor.pos, end)
  state.contentEnd = end
}

/**
 * C2-B-137: a region marker line is a line of the innermost container that owns it and opens no block. It closes
 * the containers that do not own it and the open leaf, and no caption reaches across it; a pending attribute line
 * waits across it. Its comment is a node of that container.
 */
function regionLine(state: BlockState, matched: number, end: number): void {
  if (state.leaf.kind !== NO_LEAF) closeLeaf(state)
  closeUnowned(state, matched, end)
  state.above.captionDepth = NO_DEPTH
  // It is no blank line, so the blank lines above it stand inside its container, not between two items (C2-B-062).
  state.above.blankCount = 0
  writeComment(state, end)
}

/** C2-B-137: a comment-only line, or a region marker line, which is a line of block structure. */
function lineOfComment(state: BlockState, matched: number, end: number): boolean {
  const pos = state.cursor.pos
  if (isOpaqueLeaf(state.leaf.kind) || !isLineComment(state.src, pos, end)) return false
  if (isRegionMarkerLine(state.src, pos, end)) regionLine(state, matched, end)
  else commentLine(state, matched, end)
  return true
}

/** C2-B-246 to C2-B-252: a line while an attachment region is open, or the line a marker-line plus merges. */
function scanRegionLine(state: BlockState, lineStart: number, end: number): void {
  const plus = state.plus
  if (plus.merge) {
    // C2-B-252: the line continues the marker line of a marker-line plus.
    startMergedLine(state, lineStart)
    takeMergedTaskBox(state, end)
    scanMatched(state, state.containers.depth, -1, end)
    return noteRegionLine(state, false)
  }
  plus.virtual = false
  if (!regionTakes(state, lineStart, end)) {
    endRegion(state, lineStart)
    return scanMatched(state, matchContainers(state, lineStart, end), lineStart, end)
  }
  plus.virtual = true
  const matched = matchBehindPrefix(state, lineStart, end)
  const pos = state.cursor.pos
  const commentOnly = isLineComment(state.src, pos, end) && !isRegionMarkerLine(state.src, pos, end)
  // A region line stands behind its host prefix, so nothing in it is at column 0 of the line.
  scanMatched(state, matched, -1, end)
  noteRegionLine(state, commentOnly)
}

/** The line once its containers are matched. `lineStart` is -1 for a line read behind a virtual prefix. */
function scanMatched(state: BlockState, matched: number, lineStart: number, end: number): void {
  const leaf = state.leaf
  const blank = state.cursor.pos >= end
  if (definitionLine(state, lineStart, end) || lineOfComment(state, matched, end)) return
  // An open opaque body or table.
  if (leaf.kind !== NO_LEAF && !isTextLeaf(leaf.kind)) {
    matched = matchedPastBody(state, matched, lineStart, end, blank)
    if (matched < 0) return
  } else if (!blank && state.src.charCodeAt(lineStart) === PLUS && plusLine(state, lineStart, end)) return
  if (blank) return blankLine(state, matched)
  // The body has closed, so the open leaf is none or a text leaf.
  if (leaf.kind === NO_LEAF) openBareLine(state, matched, lineStart, end)
  else textLeafLine(state, matched, lineStart, end)
}

/** A non-blank line below an open text leaf: it continues the leaf, or closes it and opens what it holds. */
function textLeafLine(state: BlockState, matched: number, lineStart: number, end: number): void {
  const leaf = state.leaf
  // C2-B-234: a line that does not continue the open label meets it closed.
  if (isLabel(leaf.kind) && !continuesLabel(state, matched)) {
    closeLeaf(state)
    return openLine(state, matched, lineStart, end, captionsAfterBlock(state, matched, end))
  }
  const captions = leaf.kind === PARAGRAPH && captionsAfterParagraph(state, matched, end)
  if (!captions && lazyLine(state, matched, lineStart, end)) return
  closeLeaf(state)
  openLine(state, matched, lineStart, end, captions)
}

/** A non-blank line with no leaf open: a metadata block (C2-B-232) or whatever the line opens. */
function openBareLine(state: BlockState, matched: number, lineStart: number, end: number): void {
  if (openMetadataBlock(state, matched, lineStart, end)) return
  openLine(state, matched, lineStart, end, captionsAfterBlock(state, matched, end))
}

/**
 * The open opaque leaf or table takes the line, or a standalone plus does (C2-B-242: after the body, before ownership
 * closes anything): -1. Otherwise the containers the line still matches once the body has closed.
 */
function matchedPastBody(state: BlockState, matched: number, lineStart: number, end: number, blank: boolean): number {
  if (bodyLine(state, matched, lineStart, end, blank)) return -1
  if (!blank && state.src.charCodeAt(lineStart) === PLUS && plusLine(state, lineStart, end)) return -1
  return closeBodyLeaf(state, matched, end, blank)
}

/** C2-B-240 to C2-B-245: the line is a standalone plus that takes effect; it is read as such. */
function plusLine(state: BlockState, lineStart: number, end: number): boolean {
  if (!attachesBelow(state, lineStart, end)) return false
  attachedPlusLine(state)
  return true
}

/** C2-B-245: an effective standalone plus reads as a blank line of its host, all of whose containers it carries. */
function attachedPlusLine(state: BlockState): void {
  const kind = state.leaf.kind
  if (endedBodyCloser(state) !== '') {
    if (kind === LINE_BLOCK) endLineBlockComment(state)
    else closeLeaf(state, FLAG_PLUS_ENDED)
  }
  if (state.leaf.kind === NO_LEAF || kind === TABLE || isTextLeaf(kind)) return blankLine(state, state.containers.depth)
  state.plus.blankLines.push(state.lineCount - 1)
  state.above.heldBlankLine = state.above.heldBlankLine === NO_LINE ? state.lineCount - 1 : state.above.heldBlankLine
}

/** C2-B-256: the plus ends the comment block of the open line block, which goes on. The empty span tells the tree where. */
function endLineBlockComment(state: BlockState): void {
  writeEvent(state, eventTag(SPAN, COMMENT_BLOCK, 0), state.contentEnd, state.contentEnd)
  state.leaf.commentRun = 0
}

/** A line of the open opaque leaf or table. Returns false when the line ends that block. */
function bodyLine(state: BlockState, matched: number, lineStart: number, end: number, blank: boolean): boolean {
  const owned = matched === state.containers.depth
  if (!owned && isCommentCloserLine(state, lineStart, end)) {
    // C2-B-109, C2-B-137: the closer is tested before ownership; it closes the comment and no container.
    opaqueLine(state, lineStart, end, blank)
    return true
  }
  if (state.leaf.kind !== TABLE) {
    if (owned) opaqueLine(state, lineStart, end, blank)
    if (owned || blank) return owned
    return (state.leaf.kind === LINE_BLOCK && lazyStanzaLine(state, matched, lineStart, end)) || endsBodyAsComment(state, matched, end)
  }
  return !blank && owned && tableLine(state, end)
}

/** A line that is not blank, not a lazy line and not a comment-only line: it closes and opens blocks. */
function openLine(state: BlockState, matched: number, lineStart: number, end: number, captions: boolean): void {
  const containers = state.containers
  const above = state.above
  const cursor = state.cursor
  const takes = above.attributesDepth === containers.depth && matched === containers.depth
  above.captionDepth = NO_DEPTH
  above.attributesDepth = NO_DEPTH
  if (captions) {
    // C2-B-018: a caption line without the mark of the quote closes the quote and captions it.
    closeTo(state, matched)
    writeEvent(state, eventTag(ENTER, CAPTION, 0), cursor.pos, 0)
    openTextLeaf(state, CAPTION, captionContentStart(state.src, cursor.pos, end), end)
    state.leaf.column = cursor.column - cursor.origin
  } else {
    closeUnowned(state, matched, end)
    // C2-B-096: a caption line takes no attribute line, also where it is text.
    above.takeAttributes = takes && captionContentStart(state.src, cursor.pos, end) < 0
    openBlocks(state, lineStart, end)
    above.takeAttributes = false
  }
  above.blankCount = 0
  state.contentEnd = end
}

/**
 * C2-B-024: an open stanza takes a line its containers do not own as a lazy line, unless the line interrupts a
 * paragraph, is a region marker line, or is a heading, a quote, an attribute line or a
 * definition. A lazy comment-only line is no line of the stanza: its comment ends the line above.
 */
function lazyStanzaLine(state: BlockState, matched: number, lineStart: number, end: number): boolean {
  if (!continuesStanza(state, matched, lineStart, end)) return false
  const pos = state.cursor.pos
  // C2-B-027, C2-B-130: the containers that own a lazy line strip it; the spaces left are verse content.
  if (isLineComment(state.src, pos, end)) writeEvent(state, eventTag(SPAN, COMMENT, 0), pos, end)
  else writeEvent(state, SPAN_TAG, contentStart(state, end, lineBlockStrip(state, matched)), end)
  state.contentEnd = end
  return true
}

/** The test of `lazyStanzaLine`, which writes nothing. */
function continuesStanza(state: BlockState, matched: number, lineStart: number, end: number): boolean {
  const src = state.src
  const pos = state.cursor.pos
  if (state.above.heldBlankLine !== NO_LINE || !state.leaf.stanzaOpen) return false
  if (isRegionMarkerLine(src, pos, end) || interruptsLeaf(state, matched, lineStart, end)) return false
  if (isLineComment(src, pos, end)) return true
  if (headingLevel(src, pos, end) > 0 || isQuoteMark(src, pos, end) || isAttributeLine(src, pos, end)) return false
  return !isDefinition(src, pos, end)
}

/** A line of an open opaque leaf that the leaf's container owns. */
function opaqueLine(state: BlockState, lineStart: number, end: number, blank: boolean): void {
  const leaf = state.leaf
  const above = state.above
  const line = state.lineCount - 1
  // C2-B-113 names the code fence, the comment block and the line block; frontmatter keeps its blank lines (C2-A-049).
  if (blank && leaf.kind !== FRONTMATTER) {
    // Held back: blank lines before the end of an unclosed leaf are not its content (C2-B-009).
    if (above.heldBlankLine === NO_LINE) above.heldBlankLine = line
    return
  }
  if (above.heldBlankLine !== NO_LINE) {
    for (let pending = above.heldBlankLine; pending < line; pending++) {
      const pendingEnd = heldLineEnd(state, pending, lineEndAt(state.src, state.lineStarts, state.lineCount, pending))
      matchLine(state, state.lineStarts[pending]!, pendingEnd)
      writeBodySpan(state, bodyContentStart(state, pendingEnd), pendingEnd)
    }
    above.heldBlankLine = NO_LINE
    matchLine(state, state.lineStarts[line] ?? lineStart, end)
  }
  state.contentEnd = end
  if (isCloser(state, lineStart, end)) {
    const kind = leaf.kind
    writeEvent(state, eventTag(EXIT, kind, 0), end, 0)
    leaf.kind = NO_LEAF
    above.blankCount = 0
    // C2-B-147: a code block takes a caption; a raw block is no code block (C2-B-116).
    above.captionDepth = kind === CODE && !leaf.raw ? state.containers.depth : NO_DEPTH
    return
  }
  writeBodySpan(state, bodyContentStart(state, end), end)
}

/** C2-B-029: a comment block open in a line block body is stripped by at most its opener's indent, as outside one. */
function bodyContentStart(state: BlockState, end: number): number {
  const leaf = state.leaf
  return leaf.kind === LINE_BLOCK && leaf.commentRun > 0 ? contentStart(state, end, leaf.commentColumn) : opaqueContentStart(state, end)
}

function writeBodySpan(state: BlockState, start: number, end: number): void {
  writeEvent(state, SPAN_TAG, start, end)
  if (state.leaf.kind === LINE_BLOCK) noteStanza(state, start, end)
}

/**
 * C2-B-123, C2-B-108: a comment block in a line block body adds no line and ends no stanza, so it keeps an open
 * stanza and opens none. Pairs its fences as the tree build does.
 */
function noteStanza(state: BlockState, start: number, end: number): void {
  const src = state.src
  const leaf = state.leaf
  const pos = skipSpaces(src, start, end)
  if (leaf.commentRun > 0) {
    if (isBareRun(src, pos, end, PERCENT, leaf.commentRun)) leaf.commentRun = 0
    return
  }
  leaf.commentRun = fenceRunLength(src, pos, end, PERCENT)
  if (leaf.commentRun === 0) leaf.stanzaOpen = pos < end
  else leaf.commentColumn = columnAt(state, pos)
}

/** The column of `pos` past the line's container origin, `pos` standing in the spaces and tabs after its prefixes. */
function columnAt(state: BlockState, pos: number): number {
  const cursor = state.cursor
  const src = state.src
  let column = cursor.prefixColumn
  for (let at = cursor.prefixEnd; at < pos; at++) column = advanceColumn(column, src.charCodeAt(at))
  return column - cursor.origin
}

/**
 * C2-B-109: a bare `%` run of at least the opener's length after spaces and tabs, with no quote mark before it.
 * C2-B-123: the same holds for a comment block open in a line block body.
 */
export function isCommentCloserLine(state: BlockState, _lineStart: number, end: number): boolean {
  const leaf = state.leaf
  const run = leaf.kind === COMMENT_BLOCK ? leaf.fenceLength : leaf.kind === LINE_BLOCK ? leaf.commentRun : 0
  return run > 0 && isBareRun(state.src, state.cursor.pos, end, PERCENT, run)
}

function isCloser(state: BlockState, lineStart: number, end: number): boolean {
  const leaf = state.leaf
  // C2-B-162.
  if (leaf.kind === FRONTMATTER) return isFrontmatterCloser(state.src, lineStart, end)
  // C2-B-109, C2-B-110, C2-B-123.
  return isBareRun(state.src, state.cursor.pos, end, leaf.fenceChar, leaf.fenceLength)
}

/** C2-B-029: strips at most the opener's indent. C2-B-007: a tab that straddles that column stays. */
function opaqueContentStart(state: BlockState, end: number): number {
  return contentStart(state, end, state.leaf.fenceColumn)
}

/** Opens the blocks that start at the cursor. Containers may stack on one line (C2-B-057, C2-B-058, C2-B-072). */
function openBlocks(state: BlockState, lineStart: number, end: number): void {
  noteContentColumn(state, end)
  while (openContainer(state, lineStart, end)) {
    if (state.cursor.pos >= end) return
    noteContentColumn(state, end)
    if (state.src.charCodeAt(state.cursor.pos) === PLUS && attachesBehindMarker(state, end)) return
  }
  openLeaf(state, lineStart, end)
}

/** The content column of the innermost container: the column of its first content character (C2-B-027). */
function noteContentColumn(state: BlockState, end: number): void {
  const containers = state.containers
  const top = containers.depth - 1
  const cursor = state.cursor
  if (containers.content[top]! < 0 && cursor.pos < end) containers.content[top] = cursor.column - cursor.origin
}
