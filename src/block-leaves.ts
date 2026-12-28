// Leaf blocks of the block pass: headings, fences, comments, divs, terms, definitions and the one-line leaves.
import { BACKSLASH, BACKTICK, COLON, EQUALS, GREATER, PERCENT, PIPE } from './chars.ts'
import {
  SHAPE_ABBREVIATION_DEFINITION, SHAPE_ATTRIBUTE_LINE, SHAPE_CODE_FENCE_OPENER, SHAPE_COMMENT_BLOCK_OPENER, SHAPE_COMMENT_ONLY,
  SHAPE_DIV_BARE_RUN, SHAPE_DIV_OPENER, SHAPE_HEADING, SHAPE_INCLUDE, SHAPE_LEAF_EXTENSION, SHAPE_LINK_DEFINITION, SHAPE_TABLE_ROW,
  SHAPE_TERM, SHAPE_THEMATIC_BREAK,
} from './dispatch.ts'
import { eventTag, EXIT } from './events.ts'
import {
  ABBREVIATION, ATTRIBUTES, CODE, COMMENT_BLOCK, DESCRIPTION_LIST, DIV, FLAG_DELIMITED, FLAG_FIGURE, FLAG_HARD_BREAKS, FLAG_QUOTE_FENCE,
  FLAG_RAW, HEADING, INCLUDE, LEAF_EXTENSION, LINE_BLOCK, LINK_DEFINITION, PARAGRAPH, SNIPPET_DEFINITION, SNIPPET_USE, TERM,
  THEMATIC_BREAK,
} from './kinds.ts'
import {
  attributeKeyValue, definitionTailLeft, definitionTailLineLeft, divSigil, fenceOpenerLength, fenceRunLength, headingLevel,
  isAbbreviation, isAttributeLine, isLineComment, isLinkDefinition, isThematicBreak, leafExtensionParts, skipSpaces, termMarkEnd,
} from './lines.ts'
import { attributeLinesHoldId, isBlockSnippetUse, readSnippetMarker, snippetValueStart } from './snippets.ts'
import { readInclude } from './include.ts'
import { isFigureOpener, readOpenerInfo } from './opener.ts'
import { type BlockState, MAX_DEPTH, writeEvent } from './state.ts'
import { FENCE_SHAPES, interruptsLeaf } from './block-interrupts.ts'
import {
  closeLeaf, closeTo, divLength, enterTag, lineBlockStrip, openOpaqueLeaf, openTextLeaf, pendingAttributeSpans, pendingAttributeValues,
  push, shapesAt, SPAN_TAG, writeComment, writeLeafLine,
} from './block-stack.ts'
import { openTable } from './block-tables.ts'

const LEAF_SHAPES = FENCE_SHAPES | SHAPE_COMMENT_ONLY | SHAPE_HEADING | SHAPE_THEMATIC_BREAK | SHAPE_TERM |
  SHAPE_ATTRIBUTE_LINE | SHAPE_INCLUDE | SHAPE_LEAF_EXTENSION | SHAPE_LINK_DEFINITION | SHAPE_ABBREVIATION_DEFINITION | SHAPE_TABLE_ROW

/** Tries the leaf shapes the first character allows, in the order of their bits. C2-B-011: else a paragraph. */
export function openLeaf(state: BlockState, lineStart: number, end: number): void {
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

const TABLE_KEY = ['table']

/** C2-B-189: the fence opens whether or not a closer follows. */
function openFence(state: BlockState, end: number): boolean {
  const above = state.above
  const cursor = state.cursor
  const src = state.src
  const length = fenceOpenerLength(src, cursor.pos, end)
  if (length === 0) return false
  const info = readOpenerInfo(src, cursor.pos + length)
  const word = src.slice(info.wordStart, info.wordEnd)
  let flags = word.charCodeAt(0) === EQUALS ? FLAG_RAW : 0
  // C2-B-180: a `csv` or `tsv` fence that the `table` attribute marks is a delimited table.
  if (word === 'csv' || word === 'tsv') {
    const marked = above.takeAttributes && pendingAttributeValues(state, TABLE_KEY)[0] !== null
    if (marked || (info.attributesStart !== undefined && attributeKeyValue(src, info.attributesStart, end, 'table') !== null)) {
      flags = FLAG_DELIMITED
    }
  }
  writeEvent(state, enterTag(state, CODE, flags), cursor.pos, length)
  openOpaqueLeaf(state, CODE, BACKTICK, length)
  state.leaf.raw = flags === FLAG_RAW
  return true
}

/** C2-B-092: held pending until the next line. C2-B-102: consecutive lines merge. */
function openAttributeLine(state: BlockState, end: number): boolean {
  const above = state.above
  const cursor = state.cursor
  if (!isAttributeLine(state.src, cursor.pos, end)) return false
  if (!above.takeAttributes) {
    above.attributesStart = cursor.pos
    above.attributesEvent = state.eventLength
    above.attributesSplit = false
  }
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
  if (above.takeAttributes && pendingAttributeSpans(state).some(([start, stop]) => attributeLinesHoldId(src, start, stop))) return false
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
export function definitionLine(state: BlockState, lineStart: number, end: number): boolean {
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
