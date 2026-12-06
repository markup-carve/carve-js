// The block pass: one forward loop over the lines of one source string, an explicit
// container stack, no recursion. It writes enter, span and exit events and builds nothing.
// Clause ids (C2-B-nnn) refer to the block chapter of the 0.2 syntax spec.
import {
  BACKSLASH, BACKTICK, BRACE_OPEN, BYTE_ORDER_MARK, CARET, COLON, CR, DIGIT_0, DIGIT_9, EQUALS, GREATER, HYPHEN, LESS, LOWER_A,
  LOWER_I, LOWER_X, PAREN_CLOSE, PERCENT, PIPE, PLUS, QUESTION, SPACE, STAR, TAB, TILDE, UPPER_A, UPPER_I, UPPER_X,
} from './chars.ts'
import {
  FIRST_CHARACTER_SHAPES, SHAPE_ABBREVIATION_DEFINITION, SHAPE_ATTRIBUTE_LINE, SHAPE_BULLET, SHAPE_CAPTION,
  SHAPE_CODE_FENCE_OPENER, SHAPE_COMMENT_BLOCK_OPENER, SHAPE_COMMENT_ONLY, SHAPE_CONTINUATION_ROW,
  SHAPE_DESCRIPTION, SHAPE_DIV_BARE_RUN, SHAPE_DIV_OPENER, SHAPE_FOOTNOTE_DEFINITION, SHAPE_HEADING,
  SHAPE_INCLUDE, SHAPE_LEAF_EXTENSION, SHAPE_LINK_DEFINITION, SHAPE_ORDERED, SHAPE_QUOTE, SHAPE_TABLE_ROW, SHAPE_TERM,
  SHAPE_THEMATIC_BREAK,
} from './dispatch.ts'
import { ENTER, eventTag, EXIT, SPAN } from './events.ts'
import {
  ABBREVIATION, ATTRIBUTES, BULLET_LIST, CAPTION, CELL, CODE, COMMENT, COMMENT_BLOCK, DESCRIPTION, DESCRIPTION_LIST,
  DIV, DOCUMENT, FLAG_ALPHA, FLAG_ATTRIBUTES, FLAG_AUTO, FLAG_CELL_ATTRIBUTES, FLAG_CONTINUATION, FLAG_DELIMITED,
  FLAG_FIGURE, FLAG_HARD_BREAKS, FLAG_HEADER, FLAG_IMAGE, FLAG_MARKER_ATTRIBUTES, FLAG_BLOCK_MATH, FLAG_PAREN,
  FLAG_QUOTE_FENCE, FLAG_RAW, FLAG_ROMAN, FLAG_SPAN_LEFT, FLAG_SPAN_UP, FLAG_STAR, FLAG_TIGHT,
  FLAG_UNCLOSED, FLAG_UPPER, FOOTNOTE, FRONTMATTER, HEADING, INCLUDE, LEAF_EXTENSION, SNIPPET_DEFINITION, SNIPPET_USE,
  isIndentContainer, isLabel, isList, isOpaqueLeaf,
  isTextLeaf, ITEM, LINE_BLOCK, LINK_DEFINITION, ORDERED_LIST, PARAGRAPH, QUOTE, ROW, TABLE, TERM, THEMATIC_BREAK,
} from './kinds.ts'
import {
  attributeBlocksEnd, attributeKeyValue, attributeKeyValues, bulletMarkerEnd, captionContentStart, cellMarksLength,
  continuationClosingPipe, countValue,
  decimalValue, descriptionMarkEnd, divRunLength, divSigil, fenceOpenerLength, fenceRunLength, footnoteMarkerEnd, headingLevel,
  definitionTailLeft, isAbbreviation, isAttributeLine, isBareRun, isDefinition, definitionTailLineLeft, isDescriptionListMark,
  isDisplayMathOnly, isFenceLine,
  isFrontmatterCloser, isFrontmatterOpener, isLineComment, isTypedFrontmatterOpener,
  isLinkDefinition, isListMarker, isQuoteMark, leafExtensionParts, opensListInParagraph, isThematicBreak, orderedDelimiter,
  orderedMarkerEnd, romanLetterValue, romanValue, rowAttributeStart, rowClosingPipe, separatorPipes, skipSpaces, taskBoxEnd,
  termMarkEnd, trimEnd,
} from './lines.ts'
import { attributeLinesHoldId, isBlockSnippetUse, readSnippetMarker, snippetValueStart } from './snippets.ts'
import { readInclude } from './include.ts'
import { isRegionMarkerLine } from './include-source.ts'
import { isImageOnly } from './image-line.ts'
import { isFigureOpener, openerWord } from './opener.ts'
import {
  attachesBehindMarker, attachesBelow, endRegion, heldLineEnd, noteRegionLine, regionTakes, startMergedLine,
} from './plus.ts'
import { advanceColumn, isSpaceOrTab, lineEndAt, trimSpaces } from './source.ts'
import { addLine, type BlockReads, type BlockState, MAX_DEPTH, NO_DEPTH, NO_LEAF, NO_LINE, writeEvent } from './state.ts'

const LIST_BOUNDARY_BLANKS = 3
const SPAN_TAG = eventTag(SPAN, 0, 0)
const ASCII = 128
// Unions of the shapes of spec/0.2/data/line-shapes.json that one rule treats alike.
const FENCE_SHAPES = SHAPE_CODE_FENCE_OPENER | SHAPE_DIV_BARE_RUN | SHAPE_DIV_OPENER | SHAPE_COMMENT_BLOCK_OPENER
const MARK_SHAPES = SHAPE_DESCRIPTION | SHAPE_TERM
const DEFINITION_SHAPES = SHAPE_FOOTNOTE_DEFINITION | SHAPE_LINK_DEFINITION | SHAPE_ABBREVIATION_DEFINITION
const MARKER_SHAPES = SHAPE_BULLET | SHAPE_ORDERED
const CONTAINER_SHAPES = SHAPE_QUOTE | MARKER_SHAPES | SHAPE_DESCRIPTION | SHAPE_FOOTNOTE_DEFINITION
const LEAF_SHAPES = FENCE_SHAPES | SHAPE_COMMENT_ONLY | SHAPE_HEADING | SHAPE_THEMATIC_BREAK | SHAPE_TERM |
  SHAPE_ATTRIBUTE_LINE | SHAPE_INCLUDE | SHAPE_LEAF_EXTENSION | SHAPE_LINK_DEFINITION | SHAPE_ABBREVIATION_DEFINITION | SHAPE_TABLE_ROW

/** Writes the block events of `src` into `state`, with the line-start table. */
export function scanBlocks(state: BlockState, src: string): void {
  state.src = src
  state.divRunPos = -1
  state.eventLength = 0
  state.lineCount = 0
  state.contentEnd = 0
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
  matchContainers, matchBehindPrefix, interruptsLeaf, captionsAfterParagraph, captionsAfterBlock, isCommentCloserLine,
}

function resetPlus(state: BlockState): void {
  const plus = state.plus
  plus.reads = READS
  plus.host = NO_DEPTH
  plus.merge = false
  plus.virtual = false
  plus.quoteBlankLine = NO_LINE
  if (plus.records.length > 0) plus.records = []
  if (plus.blankLines.length > 0) plus.blankLines = []
}

/** C2-B-165: a byte-order mark is skipped before line 1 is read, whatever the line holds. No attachment region is open yet. */
function scanFirstLine(state: BlockState, end: number): void {
  if (state.frontmatterOpens && openFrontmatter(state, end)) return
  const start = state.src.charCodeAt(0) === BYTE_ORDER_MARK ? 1 : 0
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
  closeTo(state, isList(wrapper) || wrapper === DESCRIPTION_LIST ? index - 1 : index)
  commentLine(state, end)
  return true
}

/** C2-B-032: a blank line without the mark ends a quote. C2-B-009: it ends nothing else. */
function blankLine(state: BlockState, matched: number): void {
  const above = state.above
  const containers = state.containers
  if (matched < containers.depth) {
    if (containers.kind[matched] === QUOTE) state.plus.quoteBlankLine = state.lineCount - 1
    closeTo(state, matched)
  } else closeLeaf(state)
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
function commentLine(state: BlockState, end: number): void {
  if (!isTextLeaf(state.leaf.kind)) return writeComment(state, end)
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
  else commentLine(state, end)
  return true
}

/** C2-B-246 to C2-B-252: a line while an attachment region is open, or the line a marker-line plus merges. */
function scanRegionLine(state: BlockState, lineStart: number, end: number): void {
  const plus = state.plus
  if (plus.merge) {
    // C2-B-252: the line continues the marker line of a marker-line plus.
    startMergedLine(state, lineStart)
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
  if (kind === NO_LEAF || kind === TABLE || isTextLeaf(kind)) return blankLine(state, state.containers.depth)
  state.plus.blankLines.push(state.lineCount - 1)
  state.above.heldBlankLine = state.above.heldBlankLine === NO_LINE ? state.lineCount - 1 : state.above.heldBlankLine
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
 * Reads the prefixes of the line outside-in (C2-B-008) and returns how many stack entries
 * the line carries. A quote needs its mark. An item, a description and a footnote body need
 * the line indented past their marker column (C2-B-025); a line that is blank so far passes
 * them (C2-B-009). Lists and divs have no prefix, so the result can be the index of an item
 * whose list is still undecided.
 */
export function matchContainers(state: BlockState, lineStart: number, end: number): number {
  const src = state.src
  const containers = state.containers
  const depth = containers.depth
  const cursor = state.cursor
  cursor.pos = lineStart
  cursor.column = 0
  cursor.origin = 0
  cursor.prefixEnd = lineStart
  cursor.prefixColumn = 0
  skipIndent(state, end)
  let index = 1
  // The loop of `matchFrom`, kept inline on this path, which every line takes.
  for (; index < depth; index++) {
    const kind = containers.kind[index]!
    if (kind === QUOTE) {
      if (!isQuoteMark(src, cursor.pos, end)) break
      passQuoteMark(state, end)
    } else if (isIndentContainer(kind)) {
      if (cursor.pos < end && cursor.column - cursor.origin <= containers.column[index]!) break
    }
  }
  return index
}

/** C2-B-251: a region line carries the containers through its host in a virtual prefix; the rest are matched as usual. */
export function matchBehindPrefix(state: BlockState, lineStart: number, end: number): number {
  const plus = state.plus
  const cursor = state.cursor
  cursor.pos = lineStart
  cursor.column = plus.column
  cursor.origin = plus.origin
  cursor.prefixEnd = lineStart
  cursor.prefixColumn = plus.column
  skipIndent(state, end)
  return matchFrom(state, plus.host + 1, end)
}

/** The line as the pass reads it: behind the host prefix inside an attachment region. */
function matchLine(state: BlockState, lineStart: number, end: number): number {
  return state.plus.virtual ? matchBehindPrefix(state, lineStart, end) : matchContainers(state, lineStart, end)
}

function matchFrom(state: BlockState, from: number, end: number): number {
  const src = state.src
  const containers = state.containers
  const depth = containers.depth
  const cursor = state.cursor
  let index = from
  for (; index < depth; index++) {
    const kind = containers.kind[index] ?? 0
    if (kind === QUOTE) {
      if (!isQuoteMark(src, cursor.pos, end)) break
      passQuoteMark(state, end)
    } else if (isIndentContainer(kind)) {
      if (cursor.pos < end && cursor.column - cursor.origin <= (containers.column[index] ?? 0)) break
    }
  }
  return index
}

/**
 * C2-B-024: an open stanza takes a line its containers do not own as a lazy line, unless the line interrupts a
 * paragraph, is a region marker line, or is a heading, a quote, an attribute line or a
 * definition. A lazy comment-only line is no line of the stanza: its comment ends the line above.
 */
function lazyStanzaLine(state: BlockState, matched: number, lineStart: number, end: number): boolean {
  const src = state.src
  const pos = state.cursor.pos
  if (state.above.heldBlankLine !== NO_LINE || !state.leaf.stanzaOpen) return false
  if (isRegionMarkerLine(src, pos, end) || interruptsLeaf(state, matched, lineStart, end)) return false
  if (isLineComment(src, pos, end)) {
    writeEvent(state, eventTag(SPAN, COMMENT, 0), pos, end)
    state.contentEnd = end
    return true
  }
  if (headingLevel(src, pos, end) > 0 || isQuoteMark(src, pos, end) || isAttributeLine(src, pos, end)) return false
  if (isDefinition(src, pos, end)) return false
  // C2-B-027, C2-B-130: the containers that own a lazy line strip it; the spaces left are verse content.
  writeEvent(state, SPAN_TAG, contentStart(state, end, lineBlockStrip(state, matched)), end)
  state.contentEnd = end
  return true
}

/** Moves the cursor past a quote mark. Columns count from behind it (C2-B-003). */
function passQuoteMark(state: BlockState, end: number): void {
  const cursor = state.cursor
  cursor.pos++
  cursor.column++
  cursor.origin = cursor.column
  cursor.prefixEnd = cursor.pos
  cursor.prefixColumn = cursor.column
  skipIndent(state, end)
}

/** Moves the cursor to the first character that is not a space or a tab (C2-B-004). */
function skipIndent(state: BlockState, end: number): void {
  const src = state.src
  const cursor = state.cursor
  let pos = cursor.pos
  let column = cursor.column
  while (pos < end) {
    const code = src.charCodeAt(pos)
    if (!isSpaceOrTab(code)) break
    column = advanceColumn(column, code)
    pos++
  }
  cursor.pos = pos
  cursor.column = column
}

/** The shapes the line at the cursor can have (data/line-shapes.json). */
function shapesAt(state: BlockState): number {
  const code = state.src.charCodeAt(state.cursor.pos)
  return code < ASCII ? FIRST_CHARACTER_SHAPES[code]! : 0
}

/** Keeps repeated probes of a colon line from walking its opener more than once. */
function divLength(state: BlockState, end: number): number {
  const pos = state.cursor.pos
  if (state.divRunPos !== pos || state.divRunEnd !== end) {
    state.divRunPos = pos
    state.divRunEnd = end
    state.divRunLength = divRunLength(state.src, pos, end)
  }
  return state.divRunLength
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

/** The start of the line's content once at most `strip` columns past its prefixes are stripped. */
function contentStart(state: BlockState, end: number, strip: number): number {
  const cursor = state.cursor
  const src = state.src
  let pos = cursor.prefixEnd
  let column = cursor.prefixColumn
  while (pos < end) {
    const code = src.charCodeAt(pos)
    if (!isSpaceOrTab(code)) break
    const after = advanceColumn(column, code)
    if (after - cursor.origin > strip) break
    column = after
    pos++
  }
  return pos
}

/** C2-B-017, C2-B-018: the two cases in which a caption line ends an open paragraph. */
export function captionsAfterParagraph(state: BlockState, matched: number, end: number): boolean {
  const containers = state.containers
  const leaf = state.leaf
  const src = state.src
  if ((shapesAt(state) & SHAPE_CAPTION) === 0 || captionContentStart(src, state.cursor.pos, end) < 0) return false
  if (matched < containers.depth) return containers.kind[matched] === QUOTE
  return leaf.lines === 1 &&
    (isImageOnly(src, leaf.start, leaf.end) || isDisplayMathOnly(src, leaf.start, leaf.end))
}

/** C2-B-146: a caption line directly below a block that takes one, or below a line of an open quote (C2-B-018). */
export function captionsAfterBlock(state: BlockState, matched: number, end: number): boolean {
  const containers = state.containers
  if ((shapesAt(state) & SHAPE_CAPTION) === 0 || captionContentStart(state.src, state.cursor.pos, end) < 0) return false
  if (matched < containers.depth) return containers.kind[matched] === QUOTE
  return state.above.captionDepth === containers.depth
}

/** C2-B-234: a label takes only lines of its own containers that are indented past its marker. */
function continuesLabel(state: BlockState, matched: number): boolean {
  const cursor = state.cursor
  return matched === state.containers.depth && cursor.column - cursor.origin > state.leaf.column
}

/**
 * The interrupters of an open text leaf: (a) a fence line, (b) a list marker, (c) a sibling mark or
 * definition, (e) a table row, (f) a thematic break.
 */
export function interruptsLeaf(state: BlockState, matched: number, lineStart: number, end: number): boolean {
  const src = state.src
  const pos = state.cursor.pos
  const shapes = shapesAt(state)
  // C2-B-014.
  if ((shapes & FENCE_SHAPES) !== 0 &&
    (src.charCodeAt(pos) === COLON ? divLength(state, end) > 0 : isFenceLine(src, pos, end))) {
    return !isRefusedDivLine(state, matched, end)
  }
  // C2-B-200.
  if ((shapes & SHAPE_THEMATIC_BREAK) !== 0 && isThematicBreak(src, pos, end)) return true
  // C2-B-019.
  if ((shapes & SHAPE_TABLE_ROW) !== 0) return rowClosingPipe(src, pos, end) >= 0
  if ((shapes & MARK_SHAPES) !== 0) return isDescriptionListMark(src, pos, end) && isSiblingMark(state, matched, end)
  if ((shapes & DEFINITION_SHAPES) !== 0 && pos === lineStart && isSiblingDefinition(state, matched, end)) return true
  return (shapes & MARKER_SHAPES) !== 0 && isListMarker(src, pos, end) && markerInterrupts(state, matched, end)
}

/**
 * C2-B-190, C2-B-024: past the depth cap a div line that closes no open div opens nothing and is text, so it is a lazy
 * line of the open paragraph and no interrupter.
 */
function isRefusedDivLine(state: BlockState, matched: number, end: number): boolean {
  const containers = state.containers
  const src = state.src
  const pos = state.cursor.pos
  if (containers.depth <= MAX_DEPTH || src.charCodeAt(pos) !== COLON) return false
  const length = divLength(state, end)
  if (skipSpaces(src, pos + length, end) !== end) return true
  // The containers from `matched` on close first, as in `openBareRun`.
  for (let index = matched - 1; containers.kind[index] === DIV; index--) if (containers.column[index]! <= length) return false
  return true
}

/** C2-B-016: a mark at the column of the open description list, below a term or below description text. */
function isSiblingMark(state: BlockState, matched: number, end: number): boolean {
  const containers = state.containers
  const cursor = state.cursor
  const column = cursor.column - cursor.origin
  const depth = containers.depth
  if (matched === depth) {
    return containers.kind[depth - 1] === DESCRIPTION_LIST && column === containers.column[depth - 1] && markFits(state, end)
  }
  return containers.kind[matched] === DESCRIPTION && column === containers.column[matched]
}

/**
 * C2-B-190: a mark at the cursor, below the open description list, opens its block. A term is a
 * leaf and always fits; a description is one more container, and past the cap its mark is text.
 */
function markFits(state: BlockState, end: number): boolean {
  return descriptionMarkEnd(state.src, state.cursor.pos, end) < 0 || state.containers.depth <= MAX_DEPTH
}

/** C2-B-016: a definition line at column 0 while a definition is open. */
function isSiblingDefinition(state: BlockState, matched: number, end: number): boolean {
  const containers = state.containers
  return matched === 1 && containers.depth > 1 && containers.kind[1] === FOOTNOTE && isDefinition(state.src, state.cursor.pos, end)
}

/** Interrupter (b) for a list marker at the cursor, by the first container the line does not carry. */
function markerInterrupts(state: BlockState, matched: number, end: number): boolean {
  const containers = state.containers
  const cursor = state.cursor
  const depth = containers.depth
  // C2-B-015: a marker that opens a new list, and continues none, interrupts only as a bullet or with the value 1.
  const opens = opensListInParagraph(state.src, cursor.pos, end)
  if (matched === depth) {
    // C2-B-015: past the marker of the item the leaf sits in, a nested list opens.
    return opens && nestedMarkerInterrupts(state)
  }
  const kind = containers.kind[matched]
  const column = cursor.column - cursor.origin
  // C2-B-190, C2-B-228: the test runs before the containers that do not own the line close, so every open block
  // counts. An item joins an open list; any other marker opens a list and its item.
  if (depth + (kind === ITEM ? 1 : 2) > MAX_DEPTH + 1) return false
  if (kind === QUOTE) {
    // C2-B-021: without the mark of a quote that sits in an item, the marker closes the quote.
    return opens && isIndentContainer(containers.kind[matched - 1]!)
  }
  if (kind === ITEM) {
    // The line is not indented past this item. C2-B-015: at its column the marker is a sibling.
    // C2-B-055: between two open lists it joins the deeper one. C2-B-054: left of every open list it continues the outermost.
    return column <= containers.column[matched]! || isIndentContainer(containers.kind[matched - 2]!)
  }
  // C2-B-015, C2-B-228: a footnote or description body the line is not indented past closes with the lists in it,
  // so a marker below one of them opens a new list in the container that owns the line, whatever its value.
  if ((kind === FOOTNOTE || kind === DESCRIPTION) && holdsList(state, matched, true)) return true
  // C2-B-022: at the column of a description list a list marker is a lazy line.
  return opens && kind === DESCRIPTION && column < containers.column[matched]! && isIndentContainer(containers.kind[matched - 2]!)
}

/**
 * C2-B-015: past the marker of the item, description or footnote body the leaf sits in, a nested list opens.
 * C2-B-234, C2-B-070: a term is a label that owns no lines, so below one the marker is tested in the
 * description list's container, as below a heading there.
 */
function nestedMarkerInterrupts(state: BlockState): boolean {
  const containers = state.containers
  const depth = containers.depth
  if (isIndentContainer(containers.kind[depth - 1]!)) return depth + 2 <= MAX_DEPTH + 1
  if (containers.kind[depth - 1] !== DESCRIPTION_LIST) return false
  // Closing the description list frees its slot before the new list and item open.
  if (depth + 1 > MAX_DEPTH + 1) return false
  const column = state.cursor.column - state.cursor.origin
  const listColumn = containers.column[depth - 1]!
  // C2-B-022: at the column of the description list a list marker is a lazy line.
  if (column === listColumn) return false
  if (column > listColumn) return isIndentContainer(containers.kind[depth - 2]!)
  // matchContainers has already established that every enclosing item or
  // description owns this line, including when a quote changes the origin.
  for (let at = depth - 2; at > 0; at--) {
    if (isIndentContainer(containers.kind[at]!)) return true
  }
  return false
}

/** Whether a list is open inside the container at `index`; with `beforeQuote`, C2-B-020: one outside every quote in it. */
function holdsList(state: BlockState, index: number, beforeQuote = false): boolean {
  const containers = state.containers
  for (let at = index + 1; at < containers.depth; at++) {
    if (beforeQuote && containers.kind[at] === QUOTE) return false
    if (isList(containers.kind[at]!)) return true
  }
  return false
}

/** C2-B-026: closes the containers that do not own the line. */
function closeUnowned(state: BlockState, matched: number, end: number): void {
  const containers = state.containers
  const cursor = state.cursor
  const src = state.src
  if (matched < containers.depth) {
    // Below a marker the list of an item stays open: `openItem` decides between a sibling
    // and a new list (C2-B-049, C2-B-053, C2-B-054). Any other line closes that list too.
    // A description list is judged below.
    const keepsList = containers.kind[matched] !== ITEM || isListMarker(src, cursor.pos, end)
    closeTo(state, keepsList ? matched : matched - 1)
  }
  const top = containers.depth - 1
  if (containers.kind[top] === DESCRIPTION_LIST) {
    // C2-B-071: a term owns no lines, so only a mark at the list's column keeps the list. C2-B-052.
    const sibling = cursor.column - cursor.origin === containers.column[top] &&
      isDescriptionListMark(src, cursor.pos, end) && markFits(state, end) && state.above.blankCount < LIST_BOUNDARY_BLANKS
    if (!sibling) closeTo(state, top)
  }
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

/**
 * C2-B-130: a line block is stripped by the content column of the innermost item, description or footnote
 * body inside the innermost quote, or by the one space behind that quote mark (C2-B-003), not by its opener's indent.
 */
function lineBlockStrip(state: BlockState, depth: number): number {
  const containers = state.containers
  for (let index = depth - 1; index > 0; index--) {
    const kind = containers.kind[index]!
    if (kind === QUOTE) return 1
    if (isIndentContainer(kind)) return Math.max(containers.content[index]!, 0)
  }
  return 0
}

/** Tries the container shapes the first character allows, in the order of their bits. */
function openContainer(state: BlockState, lineStart: number, end: number): boolean {
  let shapes = shapesAt(state) & CONTAINER_SHAPES
  while (shapes !== 0) {
    const shape = shapes & -shapes
    if (openContainerOf(state, shape, lineStart, end)) return true
    shapes ^= shape
  }
  return false
}

function openContainerOf(state: BlockState, shape: number, lineStart: number, end: number): boolean {
  switch (shape) {
    case SHAPE_QUOTE: return openQuote(state, end)
    case SHAPE_BULLET: return openBulletItem(state, end)
    case SHAPE_ORDERED: return openOrderedItem(state, end)
    case SHAPE_DESCRIPTION: return openDescription(state, end)
    case SHAPE_FOOTNOTE_DEFINITION: return openFootnote(state, lineStart, end)
    default: return false
  }
}

function openQuote(state: BlockState, end: number): boolean {
  const cursor = state.cursor
  if (!isQuoteMark(state.src, cursor.pos, end) || state.containers.depth > MAX_DEPTH) return false
  push(state, QUOTE, 0, cursor.pos, 0, 0)
  passQuoteMark(state, end)
  return true
}

/** C2-B-074: a description line with no term above it is text. */
function openDescription(state: BlockState, end: number): boolean {
  const cursor = state.cursor
  const markEnd = descriptionMarkEnd(state.src, cursor.pos, end)
  const containers = state.containers
  if (markEnd < 0 || containers.kind[containers.depth - 1] !== DESCRIPTION_LIST || containers.depth > MAX_DEPTH) return false
  push(state, DESCRIPTION, 0, cursor.pos, 0, cursor.column - cursor.origin)
  moveTo(state, markEnd, end)
  return true
}

/** C2-B-081, C2-B-082: a footnote definition stands at column 0 outside every container. */
function openFootnote(state: BlockState, lineStart: number, end: number): boolean {
  const cursor = state.cursor
  if (cursor.pos !== lineStart || state.containers.depth !== 1) return false
  const markerEnd = footnoteMarkerEnd(state.src, cursor.pos, end)
  if (markerEnd < 0) return false
  push(state, FOOTNOTE, 0, cursor.pos, 0, 0)
  moveTo(state, markerEnd, end)
  return true
}

function openBulletItem(state: BlockState, end: number): boolean {
  const src = state.src
  const pos = state.cursor.pos
  const markerEnd = bulletMarkerEnd(src, pos, end)
  if (markerEnd < 0) return false
  const boxEnd = taskBoxEnd(src, markerEnd, end)
  // C2-B-049: a task box is a fact of the item, not of the list, so boxed and plain items are siblings.
  const style = src.charCodeAt(pos) === STAR ? FLAG_STAR : 0
  // C2-B-046: `X` is read as `x`.
  const box = boxEnd < 0 ? 0 : src.charCodeAt(markerEnd + 1) === UPPER_X ? LOWER_X : src.charCodeAt(markerEnd + 1)
  if (!openItem(state, BULLET_LIST, style, 0, 0, box, pos + 1)) return false
  moveToContent(state, markerEnd, boxEnd, end)
  return true
}

/** The style flags of an ordered marker of letters that starts at `pos`, added to `style`. */
function letterFlags(state: BlockState, pos: number, delimiter: number, style: number): number {
  const first = state.src.charCodeAt(pos)
  const flags = first < LOWER_A ? style | FLAG_UPPER : style
  const single = delimiter - pos === 1
  const sibling = siblingStyle(state, flags, single, romanLetterValue(first) > 0)
  if (sibling !== 0) return flags | sibling
  return flags | (single && first !== LOWER_I && first !== UPPER_I ? FLAG_ALPHA : FLAG_ROMAN)
}

/** The number of an ordered marker of letters of the style `style`. */
function letterStart(src: string, pos: number, delimiter: number, style: number): number {
  if ((style & FLAG_ROMAN) !== 0) return romanValue(src, pos, delimiter)
  return src.charCodeAt(pos) - ((style & FLAG_UPPER) !== 0 ? UPPER_A : LOWER_A) + 1
}

function openOrderedItem(state: BlockState, end: number): boolean {
  const src = state.src
  const pos = state.cursor.pos
  const delimiter = orderedDelimiter(src, pos, end)
  if (delimiter < 0) return false
  const markerEnd = orderedMarkerEnd(src, pos, delimiter, end)
  if (markerEnd < 0) return false
  const boxEnd = taskBoxEnd(src, markerEnd, end)
  const box = boxEnd < 0 ? 0 : src.charCodeAt(markerEnd + 1) === UPPER_X ? LOWER_X : src.charCodeAt(markerEnd + 1)
  let style = src.charCodeAt(delimiter) === PAREN_CLOSE ? FLAG_PAREN : 0
  const first = src.charCodeAt(pos)
  // C2-B-042, C2-B-043: the bare dot numbers automatically and is of the decimal style.
  let start = -1
  if (delimiter !== pos && first >= DIGIT_0 && first <= DIGIT_9) {
    start = decimalValue(src, pos, delimiter)
  } else if (delimiter !== pos) {
    style = letterFlags(state, pos, delimiter, style)
    start = letterStart(src, pos, delimiter, style)
  }
  const auto = start < 0
  if (!openItem(state, ORDERED_LIST, style, auto ? FLAG_AUTO : 0, auto ? 0 : start, box, delimiter + 1)) return false
  moveToContent(state, markerEnd, boxEnd, end)
  return true
}

/**
 * The style an open list of the same case and delimiter gives a letter marker, or 0: a single roman letter
 * is roman (C2-B-038) and any single letter alphabetic (C2-B-039). Three blank lines end the list (C2-B-052).
 */
function siblingStyle(state: BlockState, style: number, single: boolean, roman: boolean): number {
  const containers = state.containers
  const top = containers.depth - 1
  if (containers.kind[top] !== ORDERED_LIST || state.above.blankCount >= LIST_BOUNDARY_BLANKS) return 0
  const open = containers.style[top]!
  if ((open & (FLAG_PAREN | FLAG_UPPER)) !== style) return 0
  if ((open & FLAG_ROMAN) !== 0 && roman) return FLAG_ROMAN
  return (open & FLAG_ALPHA) !== 0 && single ? FLAG_ALPHA : 0
}

/** C2-B-027, C2-L-051: a task box does not move the content column, which stays at the task mark. */
function moveToContent(state: BlockState, markerEnd: number, boxEnd: number, end: number): void {
  advanceTo(state, markerEnd)
  if (boxEnd >= 0) {
    const containers = state.containers
    containers.content[containers.depth - 1] = state.cursor.column - state.cursor.origin
    advanceTo(state, boxEnd)
  }
  skipIndent(state, end)
}

/** Moves the cursor from a marker to `pos` and on to the content column. A marker holds no tab. */
function moveTo(state: BlockState, pos: number, end: number): void {
  advanceTo(state, pos)
  skipIndent(state, end)
}

function advanceTo(state: BlockState, pos: number): void {
  const cursor = state.cursor
  for (let at = cursor.pos; at < pos;) {
    const code = state.src.codePointAt(at)!
    cursor.column = advanceColumn(cursor.column, code)
    at += code > 0xffff ? 2 : 1
  }
  cursor.pos = pos
}

/**
 * Opens an item at the cursor, and a list around it unless the open list on top of the stack
 * takes it as a sibling. `afterMarker` is the offset behind the marker, where brace blocks
 * may abut it (C2-B-101). Returns false at the depth cap (C2-B-190).
 */
function openItem(
  state: BlockState, listKind: number, style: number, listFlags: number, listAux: number, itemAux: number,
  afterMarker: number,
): boolean {
  const containers = state.containers
  const above = state.above
  const cursor = state.cursor
  let top = containers.depth - 1
  if (isList(containers.kind[top]!)) {
    if (
      containers.kind[top] !== listKind || containers.style[top] !== style ||
      above.blankCount >= LIST_BOUNDARY_BLANKS
    ) {
      // C2-B-050, C2-B-052: another kind, or three blank lines, end the list.
      closeTo(state, top)
      top--
    } else if (above.blankCount > 0) {
      // C2-B-065: a blank line counts for the list whose sibling follows it.
      containers.loose[top] = 1
    }
  }
  const column = cursor.column - cursor.origin
  if (!isList(containers.kind[top]!)) {
    if (containers.depth + 2 > MAX_DEPTH + 1) return false
    push(state, listKind, style | listFlags, cursor.pos, listAux, column)
    containers.style[containers.depth - 1] = style
  }
  const itemFlags = state.src.charCodeAt(afterMarker) === BRACE_OPEN ? FLAG_MARKER_ATTRIBUTES : 0
  push(state, ITEM, itemFlags, cursor.pos, itemAux, column)
  return true
}

/** Tries the leaf shapes the first character allows, in the order of their bits. C2-B-011: else a paragraph. */
function openLeaf(state: BlockState, lineStart: number, end: number): void {
  const cursor = state.cursor
  let shapes = shapesAt(state) & LEAF_SHAPES
  while (shapes !== 0) {
    const shape = shapes & -shapes
    if (shape === SHAPE_LEAF_EXTENSION && openLeafExtension(state, end)) return
    if (openLeafOf(state, shape, lineStart, end)) return
    shapes ^= shape
  }
  writeEvent(state, enterTag(state, PARAGRAPH, 0), cursor.pos, 0)
  openTextLeaf(state, PARAGRAPH, cursor.pos, end)
}

function openLeafOf(state: BlockState, shape: number, lineStart: number, end: number): boolean {
  switch (shape) {
    case SHAPE_HEADING: return openHeading(state, end)
    case SHAPE_COMMENT_BLOCK_OPENER: return openCommentBlock(state, end)
    case SHAPE_COMMENT_ONLY: return openComment(state, end)
    case SHAPE_ABBREVIATION_DEFINITION: return openDefinitionLine(state, ABBREVIATION, lineStart, end)
    case SHAPE_THEMATIC_BREAK: return openThematicBreak(state, end)
    case SHAPE_DIV_BARE_RUN: return openBareRun(state, end)
    case SHAPE_DIV_OPENER: return openDiv(state, end)
    case SHAPE_TERM: return openTerm(state, end)
    case SHAPE_LINK_DEFINITION: return openDefinitionLine(state, LINK_DEFINITION, lineStart, end)
    case SHAPE_CODE_FENCE_OPENER: return openFence(state, end)
    case SHAPE_ATTRIBUTE_LINE: return openSnippetDefinition(state, lineStart, end) || openAttributeLine(state, end)
    case SHAPE_INCLUDE: return openInclude(state, end)
    case SHAPE_TABLE_ROW: return openTable(state, end)
    default: return false
  }
}

/** C2-B-136: after a marker the comment is the content of the block that opened. */
function openComment(state: BlockState, end: number): boolean {
  if (!isLineComment(state.src, state.cursor.pos, end)) return false
  state.above.takeAttributes = false
  writeComment(state, end)
  return true
}

function openCommentBlock(state: BlockState, end: number): boolean {
  const cursor = state.cursor
  const length = fenceRunLength(state.src, cursor.pos, end, PERCENT)
  if (length === 0) return false
  writeEvent(state, enterTag(state, COMMENT_BLOCK, 0), cursor.pos, length)
  openOpaqueLeaf(state, COMMENT_BLOCK, PERCENT, length)
  // C2-B-108: text behind the run is the first line of the value.
  const tail = skipSpaces(state.src, cursor.pos + length, end)
  if (tail < end) writeEvent(state, SPAN_TAG, tail, end)
  return true
}

/** C2-B-153, C2-B-154: everything after the space is its text, and lines indented past the marker continue it. */
function openHeading(state: BlockState, end: number): boolean {
  const cursor = state.cursor
  const pos = cursor.pos
  const level = headingLevel(state.src, pos, end)
  if (level === 0) return false
  writeEvent(state, enterTag(state, HEADING, 0), pos, level)
  openTextLeaf(state, HEADING, skipSpaces(state.src, pos + level, end), end)
  state.leaf.column = cursor.column - cursor.origin
  state.contentEnd = end
  return true
}

function openThematicBreak(state: BlockState, end: number): boolean {
  const cursor = state.cursor
  if (!isThematicBreak(state.src, cursor.pos, end)) return false
  writeEvent(state, enterTag(state, THEMATIC_BREAK, 0), cursor.pos, 0)
  writeEvent(state, eventTag(EXIT, THEMATIC_BREAK, 0), end, 0)
  return true
}

/** C2-B-189: the fence opens whether or not a closer follows. */
function openFence(state: BlockState, end: number): boolean {
  const above = state.above
  const cursor = state.cursor
  const src = state.src
  const length = fenceOpenerLength(src, cursor.pos, end)
  if (length === 0) return false
  const word = openerWord(src, cursor.pos + length)
  let flags = word.charCodeAt(0) === EQUALS ? FLAG_RAW : 0
  // C2-B-180: a `csv` or `tsv` fence that the `table` attribute marks is a delimited table.
  if (above.takeAttributes && (word === 'csv' || word === 'tsv')) {
    if (attributeKeyValue(src, above.attributesStart, above.attributesEnd, 'table') !== null) flags = FLAG_DELIMITED
  }
  writeEvent(state, enterTag(state, CODE, flags), cursor.pos, length)
  openOpaqueLeaf(state, CODE, BACKTICK, length)
  state.leaf.raw = flags === FLAG_RAW
  return true
}

const TABLE_COUNT_KEYS = ['footer-rows', 'header-rows', 'body-rows', 'body-header-rows', 'body-header-cols']

/** C2-B-166: a row opens a table. `footer-rows` (C2-B-187) and `header-rows` (C2-B-186) on its attribute line are read here. */
function openTable(state: BlockState, end: number): boolean {
  const leaf = state.leaf
  const above = state.above
  const cursor = state.cursor
  const src = state.src
  const closing = rowClosingPipe(src, cursor.pos, end)
  if (closing < 0) return false
  let footerRows = 0
  let headLimit = -1
  let endsAtFoot = false
  if (above.takeAttributes) {
    const [footer, header, bodyRows, bodyHeaderRows, bodyHeaderCols] = attributeKeyValues(src, above.attributesStart,
      above.attributesEnd, TABLE_COUNT_KEYS)
    // C2-B-210: a value that is no count has no effect.
    footerRows = Math.max(0, countValue(footer!))
    headLimit = countValue(header!)
    // C2-B-187, C2-B-230: an empty `body-rows`, with no other body key that gives a body, ends the head above the foot.
    endsAtFoot = headLimit < 0 && footerRows > 0 && bodyRows !== null && trimSpaces(bodyRows!) === ''
      && (bodyHeaderRows === null || trimSpaces(bodyHeaderRows!) === '') && bodyHeaderCols === null
  }
  writeEvent(state, enterTag(state, TABLE, 0), cursor.pos, footerRows)
  leaf.kind = TABLE
  leaf.tableHeadRows = 0
  leaf.tableHeadOpen = headLimit !== 0
  leaf.tableHeadLimit = headLimit
  leaf.tableRows = 0
  leaf.tableFooterRows = footerRows
  leaf.tableHeadEndsAtFoot = endsAtFoot
  leaf.tableWidths = []
  writeRow(state, closing, end)
  return true
}

/** A row or a continuation row of the open table. Returns false for any other line (C2-B-170). */
function tableLine(state: BlockState, end: number): boolean {
  const cursor = state.cursor
  const src = state.src
  const closing = rowClosingPipe(src, cursor.pos, end)
  if (closing >= 0) {
    writeRow(state, closing, end)
    return true
  }
  const last = (shapesAt(state) & SHAPE_CONTINUATION_ROW) === 0 ? -1 : continuationClosingPipe(src, cursor.pos, end)
  if (last < 0) return false
  // C2-B-184, C2-B-185: a fragment is plain text for the cell of its column in the row above.
  writeEvent(state, eventTag(ENTER, ROW, FLAG_CONTINUATION), cursor.pos, 0)
  let start = cursor.pos + 1
  for (const stop of separatorPipes(src, start, last + 1)) {
    const content = skipSpaces(src, start, stop)
    writeEvent(state, eventTag(ENTER, CELL, 0), start, 0)
    writeEvent(state, SPAN_TAG, content, trimEnd(src, content, stop))
    writeEvent(state, eventTag(EXIT, CELL, 0), stop, 0)
    start = stop + 1
  }
  writeEvent(state, eventTag(EXIT, ROW, 0), end, 0)
  state.contentEnd = end
  return true
}

/** Writes the row at the cursor, whose closing pipe is at `closing`. The aux of a row is the offset of its attribute. */
function writeRow(state: BlockState, closing: number, end: number): void {
  const leaf = state.leaf
  const cursor = state.cursor
  const src = state.src
  const attribute = rowAttributeStart(src, closing, end)
  writeEvent(state, eventTag(ENTER, ROW, 0), cursor.pos, attribute < 0 ? 0 : attribute)
  const head: HeadTest = {
    headers: 0, others: 0, starts: [], widths: [], owner: -1, above: leaf.tableWidths, first: leaf.tableHeadRows === 0,
  }
  let pipe = cursor.pos
  for (const next of separatorPipes(src, pipe + 1, closing + 1)) {
    const flags = writeCell(state, pipe, next)
    if (leaf.tableHeadOpen) testHeadCell(head, flags)
    pipe = next
  }
  writeEvent(state, eventTag(EXIT, ROW, 0), end, 0)
  state.contentEnd = end
  leaf.tableRows++
  // C2-B-178: the head is the leading rows made only of header cells; C2-B-186, C2-B-209: a valid `header-rows` count
  // makes it the first N rows whatever their cells, and a count past the last row is the number of rows.
  if (leaf.tableHeadLimit >= 0) {
    if (leaf.tableHeadOpen) leaf.tableHeadRows++
    leaf.tableHeadOpen = leaf.tableHeadRows < leaf.tableHeadLimit
  } else {
    leaf.tableHeadOpen = leaf.tableHeadOpen && head.headers > 0 && head.others === 0
    if (leaf.tableHeadOpen) leaf.tableHeadRows++
  }
  leaf.tableWidths = head.starts.map((start) => head.widths[start]!)
}

/** The head test of one row (C2-B-178): its cells counted, and for each column the start of the cell that covers it. */
interface HeadTest {
  headers: number
  others: number
  starts: number[]
  /** The width of each cell, by the column where it starts. */
  widths: number[]
  /** The column where the cell to the left starts, or -1 when no cell of this row is there to extend. */
  owner: number
  above: number[]
  first: boolean
}

/**
 * C2-B-174: a mark that joins a cell, a `<` with a cell to its left or a `^` below a cell of one column, is
 * part of that cell, and only its header mark counts; a mark that joins nothing counts as the cell it is.
 */
function testHeadCell(head: HeadTest, flags: number): void {
  const column = head.starts.length
  const header = (flags & FLAG_HEADER) !== 0
  if ((flags & FLAG_SPAN_LEFT) !== 0 && head.owner >= 0) {
    head.starts.push(head.owner)
    head.widths[head.owner]!++
    if (header) head.headers++
    return
  }
  head.starts.push(column)
  head.widths[column] = 1
  if ((flags & FLAG_SPAN_UP) !== 0 && !head.first && head.above[column] === 1) {
    // C2-B-172: a cell joined upward leaves no cell of this row to its left.
    head.owner = -1
    if (header) head.headers++
    return
  }
  if (header) head.headers++
  else head.others++
  head.owner = column
}

/** Writes the cell between the pipes at `pipe` and `next` and returns its flags. */
function writeCell(state: BlockState, pipe: number, next: number): number {
  const src = state.src
  // C2-B-171: the header cell mark, a glued brace block, one space.
  let p = pipe + 1
  let flags = 0
  if (src.charCodeAt(p) === EQUALS && isHeaderMarkEnd(src, p + 1, next)) {
    flags = FLAG_HEADER
    p++
  }
  const blocksEnd = attributeBlocksEnd(src, p, next, true)
  // C2-B-182: the alignment marks come first in the brace block, the horizontal one in the low byte.
  const alignment = blocksEnd > p ? alignmentMarks(src, p) : 0
  if (blocksEnd > p) flags |= FLAG_CELL_ATTRIBUTES
  const content = skipSpaces(src, blocksEnd, next)
  const contentEnd = trimEnd(src, content, next)
  // C2-B-171, C2-B-172: the prefix is no content, so a cell behind one may hold only a span mark too.
  if (contentEnd - content === 1) flags |= spanMark(src.charCodeAt(content))
  writeEvent(state, eventTag(ENTER, CELL, flags), pipe, alignment)
  writeEvent(state, SPAN_TAG, content, contentEnd)
  writeEvent(state, eventTag(EXIT, CELL, 0), next, 0)
  return flags
}

/** C2-B-171: `=` is the header mark only before a space, a tab, `{`, an alignment mark or the end of the cell. */
function isHeaderMarkEnd(src: string, at: number, next: number): boolean {
  if (at >= next) return true
  const code = src.charCodeAt(at)
  return code === SPACE || code === TAB || code === BRACE_OPEN || code === LESS || code === GREATER || code === QUESTION ||
    code === TILDE
}

function alignmentMarks(src: string, pos: number): number {
  const marks = cellMarksLength(src, pos)
  if (marks === 0) return 0
  const horizontal = src.charCodeAt(pos + 1)
  return (horizontal === QUESTION ? 0 : horizontal) | (marks === 2 ? src.charCodeAt(pos + 2) << 8 : 0)
}

/** C2-B-172: a cell that holds only `<` or `^` is a span mark. */
function spanMark(code: number): number {
  if (code === LESS) return FLAG_SPAN_LEFT
  return code === CARET ? FLAG_SPAN_UP : 0
}

/** C2-B-092: held pending until the next line. C2-B-102: consecutive lines merge. */
function openAttributeLine(state: BlockState, end: number): boolean {
  const above = state.above
  const cursor = state.cursor
  if (!isAttributeLine(state.src, cursor.pos, end)) return false
  if (!above.takeAttributes) above.attributesStart = cursor.pos
  above.attributesEnd = end
  writeLeafLine(state, enterTag(state, ATTRIBUTES, 0), ATTRIBUTES, end)
  above.attributesDepth = state.containers.depth
  return true
}

/** C2-B-236: a snippet definition, a block of one line at column 0 outside every container. */
function openSnippetDefinition(state: BlockState, lineStart: number, end: number): boolean {
  const cursor = state.cursor
  const src = state.src
  if (state.containers.depth !== 1 || cursor.pos !== lineStart) return false
  if (snippetValueStart(src, end, readSnippetMarker(src, cursor.pos, end)) < 0) return false
  const above = state.above
  if (above.takeAttributes && attributeLinesHoldId(src, above.attributesStart, above.attributesEnd)) return false
  writeLeafLine(state, enterTag(state, SNIPPET_DEFINITION, 0), SNIPPET_DEFINITION, end)
  return true
}

function openLeafExtension(state: BlockState, end: number): boolean {
  if (leafExtensionParts(state.src, state.cursor.pos, end) === null) return false
  writeLeafLine(state, enterTag(state, LEAF_EXTENSION, 0), LEAF_EXTENSION, end)
  return true
}

function openInclude(state: BlockState, end: number): boolean {
  // C2-B-237: a block snippet use is tested before the include directive.
  if (isBlockSnippetUse(state.src, state.cursor.pos, end)) {
    // C2-B-096: a block use takes no attribute line, which stays a paragraph (C2-B-092).
    state.above.takeAttributes = false
    writeLeafLine(state, enterTag(state, SNIPPET_USE, 0), SNIPPET_USE, end)
    return true
  }
  const parts = readInclude(state.src, state.cursor.pos, end)
  if (parts === null) return false
  writeLeafLine(state, enterTag(state, INCLUDE, 0), INCLUDE, end)
  // C2-B-147: a code include takes a caption.
  if (parts.options.code !== undefined) state.above.captionDepth = state.containers.depth
  return true
}

/**
 * C2-B-081: a link or abbreviation definition stands at column 0 outside every container. It stays open while
 * lines below it may continue it (C2-B-083, C2-B-084).
 */
function openDefinitionLine(state: BlockState, kind: number, lineStart: number, end: number): boolean {
  const cursor = state.cursor
  const src = state.src
  if (cursor.pos !== lineStart || state.containers.depth !== 1) return false
  const pos = cursor.pos
  const matches = kind === LINK_DEFINITION ? isLinkDefinition(src, pos, end) : isAbbreviation(src, pos, end)
  if (!matches) return false
  const tail = kind === LINK_DEFINITION ? definitionTailLeft(src, pos, end) : 0
  if (kind === LINK_DEFINITION && tail === 0) {
    writeLeafLine(state, enterTag(state, kind, 0), kind, end)
    return true
  }
  writeEvent(state, enterTag(state, kind, 0), pos, 0)
  writeEvent(state, SPAN_TAG, pos, end)
  state.leaf.kind = kind
  state.leaf.definitionTail = tail
  return true
}

/**
 * C2-B-083, C2-B-084: a line indented past column 0 directly below an open definition continues it: the missing tail
 * of a link definition, a title line then an attribute block line, or a text line of an abbreviation expansion, which
 * a line that interrupts a heading continuation ends. Any other line closes the definition first.
 */
function definitionLine(state: BlockState, lineStart: number, end: number): boolean {
  const leaf = state.leaf
  if (leaf.kind !== LINK_DEFINITION && leaf.kind !== ABBREVIATION) return false
  const pos = state.cursor.pos
  let left = 0
  let continues = pos > lineStart && pos < end && !isLineComment(state.src, pos, end)
  if (continues && leaf.kind === ABBREVIATION) continues = !interruptsLeaf(state, 1, lineStart, end)
  else if (continues) {
    left = definitionTailLineLeft(state.src, pos, end, leaf.definitionTail)
    continues = left >= 0
  }
  if (!continues) {
    closeLeaf(state)
    return false
  }
  writeEvent(state, SPAN_TAG, pos, end)
  state.contentEnd = end
  if (leaf.kind === LINK_DEFINITION) {
    leaf.definitionTail = left
    if (left === 0) closeLeaf(state)
  }
  return true
}

/** A leaf of one line whose span is the line from the cursor on. */
function writeLeafLine(state: BlockState, tag: number, kind: number, end: number): void {
  const cursor = state.cursor
  writeEvent(state, tag, cursor.pos, 0)
  writeEvent(state, SPAN_TAG, cursor.pos, end)
  writeEvent(state, eventTag(EXIT, kind, 0), end, 0)
}

function writeComment(state: BlockState, end: number): void {
  writeLeafLine(state, eventTag(ENTER, COMMENT, 0), COMMENT, end)
  state.contentEnd = end
}

function openTextLeaf(state: BlockState, kind: number, contentStart: number, end: number): void {
  const leaf = state.leaf
  writeEvent(state, SPAN_TAG, contentStart, end)
  leaf.kind = kind
  leaf.start = contentStart
  leaf.end = end
  leaf.lines = 1
}

function openOpaqueLeaf(state: BlockState, kind: number, fenceChar: number, length: number): void {
  const leaf = state.leaf
  const cursor = state.cursor
  leaf.kind = kind
  leaf.fenceChar = fenceChar
  leaf.fenceLength = length
  leaf.fenceColumn = cursor.column - cursor.origin
  leaf.stanzaOpen = false
  leaf.commentRun = 0
  leaf.commentColumn = 0
  state.above.heldBlankLine = NO_LINE
}

/** C2-B-067, C2-B-069, C2-B-075: a term is one leaf of its description list. */
function openTerm(state: BlockState, end: number): boolean {
  const containers = state.containers
  const cursor = state.cursor
  const markEnd = termMarkEnd(state.src, cursor.pos, end)
  if (markEnd < 0) return false
  if (containers.kind[containers.depth - 1] !== DESCRIPTION_LIST) {
    if (containers.depth > MAX_DEPTH) return false
    push(state, DESCRIPTION_LIST, 0, cursor.pos, 0, cursor.column - cursor.origin)
  }
  writeEvent(state, enterTag(state, TERM, 0), cursor.pos, 0)
  openTextLeaf(state, TERM, skipSpaces(state.src, markEnd, end), end)
  state.leaf.column = cursor.column - cursor.origin
  return true
}

/** C2-B-125: a bare colon run closes the innermost open div it is long enough for, and otherwise opens an anonymous div. */
function openBareRun(state: BlockState, end: number): boolean {
  const containers = state.containers
  const cursor = state.cursor
  const src = state.src
  const length = divLength(state, end)
  if (length === 0 || skipSpaces(src, cursor.pos + length, end) !== end) return false
  for (let index = containers.depth - 1; containers.kind[index] === DIV; index--) {
    if (containers.column[index]! > length) continue
    const captioned = (containers.style[index]! & (FLAG_QUOTE_FENCE | FLAG_FIGURE)) !== 0
    state.contentEnd = end
    closeTo(state, index, index)
    // C2-B-147: a quote fence and a figure group take a caption.
    if (captioned) state.above.captionDepth = containers.depth
    return true
  }
  return pushDiv(state, 0, length)
}

/** C2-B-126: a colon run followed by a name or a sigil always opens a div or a line block. */
function openDiv(state: BlockState, end: number): boolean {
  const src = state.src
  const pos = state.cursor.pos
  const length = divLength(state, end)
  const runEnd = pos + length
  if (length === 0 || skipSpaces(src, runEnd, end) === end) return false
  const sigil = divSigil(src, runEnd, end)
  if (sigil === PIPE) {
    // C2-B-190: a line block is a div and counts toward the cap.
    if (state.containers.depth > MAX_DEPTH) return false
    // C2-B-123: the body of a line block is one leaf.
    writeEvent(state, enterTag(state, LINE_BLOCK, 0), pos, length)
    openOpaqueLeaf(state, LINE_BLOCK, COLON, length)
    state.leaf.fenceColumn = lineBlockStrip(state, state.containers.depth)
    return true
  }
  let style = 0
  if (sigil === BACKSLASH) style = FLAG_HARD_BREAKS
  else if (sigil === GREATER) style = FLAG_QUOTE_FENCE
  else if (isFigureOpener(src, runEnd) && !insideFigureGroup(state)) style = FLAG_FIGURE
  return pushDiv(state, style, length)
}

/** C2-B-127: a figure group does not nest; a bare figure opener anywhere in its body opens a plain div. */
function insideFigureGroup(state: BlockState): boolean {
  const containers = state.containers
  for (let index = 1; index < containers.depth; index++) {
    if (containers.kind[index] === DIV && (containers.style[index]! & FLAG_FIGURE) !== 0) return true
  }
  return false
}

/** Opens a div. Its run length stands in the column slot of the stack. Returns false at the depth cap. */
function pushDiv(state: BlockState, style: number, length: number): boolean {
  const containers = state.containers
  if (containers.depth > MAX_DEPTH) return false
  push(state, DIV, style, state.cursor.pos, length, length)
  containers.style[containers.depth - 1] = style
  return true
}

/** The tag of an enter event. The first block of a line takes the pending attribute lines (C2-B-091). */
function enterTag(state: BlockState, kind: number, flags: number): number {
  const above = state.above
  if (above.takeAttributes) {
    above.takeAttributes = false
    flags |= FLAG_ATTRIBUTES
  }
  return eventTag(ENTER, kind, flags)
}

function push(state: BlockState, kind: number, flags: number, pos: number, aux: number, column: number): void {
  const containers = state.containers
  const depth = containers.depth
  containers.kind[depth] = kind
  containers.column[depth] = column
  containers.content[depth] = isIndentContainer(kind) ? -1 : 0
  containers.style[depth] = 0
  containers.loose[depth] = 0
  containers.depth = depth + 1
  writeEvent(state, enterTag(state, kind, flags), pos, aux)
}

/** Closes the open leaf or table. The facts of a leaf are set here (C2-B-191). */
function closeLeaf(state: BlockState): void {
  const leaf = state.leaf
  const kind = leaf.kind
  if (kind === NO_LEAF) return
  leaf.kind = NO_LEAF
  if (kind === TABLE) {
    // C2-B-187: an empty `body-rows` ends the head above a footer count up to the rows, so all the rows leave no head.
    const rows = leaf.tableRows
    const foot = leaf.tableFooterRows
    if (leaf.tableHeadEndsAtFoot && foot <= rows && leaf.tableHeadRows > rows - foot) leaf.tableHeadRows = rows - foot
    // C2-B-147: a table takes a caption.
    writeEvent(state, eventTag(EXIT, TABLE, 0), state.contentEnd, leaf.tableHeadRows)
    state.above.captionDepth = state.containers.depth
    return
  }
  writeEvent(state, eventTag(EXIT, kind, leafFacts(state, kind)), state.contentEnd, 0)
}

function leafFacts(state: BlockState, kind: number): number {
  const leaf = state.leaf
  const above = state.above
  if (isOpaqueLeaf(kind)) {
    if (above.heldBlankLine !== NO_LINE) {
      // C2-B-113: the blank lines an unclosed leaf did not take stand between blocks.
      above.blankCount = state.lineCount - 1 - above.heldBlankLine
      above.heldBlankLine = NO_LINE
    }
    // C2-B-111, C2-B-163.
    return FLAG_UNCLOSED
  }
  if (kind !== PARAGRAPH || leaf.lines !== 1) return 0
  // C2-B-157, C2-B-158: a paragraph that closes holding nothing but one image or one display math span (block image, block math).
  if (isImageOnly(state.src, leaf.start, leaf.end)) return FLAG_IMAGE
  return isDisplayMathOnly(state.src, leaf.start, leaf.end) ? FLAG_BLOCK_MATH : 0
}

/**
 * Closes the open leaf and the containers above stack index `depth`. Tightness is set here (C2-B-191), and a div
 * other than `closed`, the one its closer ends, is marked as ending without one (C2-B-111).
 */
function closeTo(state: BlockState, depth: number, closed = -1): void {
  closeLeaf(state)
  const containers = state.containers
  while (containers.depth > depth) {
    const index = --containers.depth
    const kind = containers.kind[index]!
    let flags = isList(kind) && containers.loose[index] === 0 ? FLAG_TIGHT : 0
    if (kind === DIV && index !== closed) flags = FLAG_UNCLOSED
    writeEvent(state, eventTag(EXIT, kind, flags), state.contentEnd, 0)
  }
}
