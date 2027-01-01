// The bracket stack of the inline scan (C2-I-006): openers, the closing bracket and what is
// glued to it, the link tail, reference labels and footnote references.
import { emptyBlockEnd, readAttributeBlock } from './attributes.ts'
import { cellKeySource, foldLabel } from './ast-attributes.ts'
import {
  APOSTROPHE, AT_SIGN, BACKSLASH, BRACE_OPEN, BRACKET_CLOSE, BRACKET_OPEN, CARET, LF, PAREN_CLOSE, PAREN_OPEN,
  PERCENT, QUOTE_MARK, SPACE,
} from './chars.ts'
import {
  ATTRIBUTE_BLOCK, BRACKET_SPAN, CODE_SPAN, ESCAPE, FLAG_COLLAPSED, FLAG_SHORTCUT, FOOTNOTE_REF, IMAGE, INLINE_EXTENSION,
  INLINE_FOOTNOTE, LABEL, LINK, LITERAL, MATH, RAW_INLINE,
} from './inline-kinds.ts'
import { atDepthCap, enterBracket, enterTextNote, leaveBracket, roomLeft } from './inline-depth.ts'
import {
  closerMissing, type InlineState, NONE, OPEN_EXTENSION, OPEN_FOOTNOTE, OPEN_IMAGE, OPEN_PLAIN, pushToken, TOKEN_B, TOKEN_C,
  TOKEN_A, TOKEN_CLOSE, TOKEN_END, TOKEN_OPEN, TOKEN_START, TOKEN_TAIL, TOKEN_TEXT, TOKEN_WIDTH,
} from './inline-state.ts'
import { isBoundarySpace, isWhitespace } from './unicode.ts'

/** Pushes a bracket opener that spans `[start, end)`. C2-I-118: past the cap it is text, and the scan goes on behind it. */
export function openBracket(state: InlineState, start: number, end: number, form: number): number {
  if (state.noteRecord.on) state.noteRecord.open(start, state.bracketDepth)
  if (atDepthCap(state)) {
    state.refusedFrom = Math.min(state.refusedFrom, start)
    if (form === OPEN_EXTENSION) state.noteRecord.refuseExtension()
    return end
  }
  if (state.bracketDepth === state.brackets.length) {
    const larger = new Int32Array(state.brackets.length * 2)
    larger.set(state.brackets)
    state.brackets = larger
  }
  state.brackets[state.bracketDepth++] = pushToken(state, TOKEN_OPEN, start, end, form, NONE, 0, NONE)
  if (form === OPEN_FOOTNOTE) {
    state.notesOpen++
    state.passNotes.set(start, NONE)
    if (state.closedNotes?.has(start) === true) state.noteRecord.start(start, state.end, roomLeft(state))
  }
  if (form === OPEN_IMAGE) state.images.enter(start)
  if (form === OPEN_EXTENSION && state.noteRecord.on) state.noteRecord.openExtension(state.bracketDepth - 1)
  enterBracket(state)
  return end
}

/** Whether `[start, end)` holds only spaces, tabs and line breaks: such a label has no key (C2-I-079). */
function isBlank(text: string, start: number, end: number): boolean {
  for (let p = start; p < end; p++) if (!isWhitespace(text.charCodeAt(p))) return false
  return true
}

/** C2-I-023: `%%` after whitespace starts a line comment where line comments are read. */
function startsLineComment(state: InlineState, p: number): boolean {
  return state.lineComments && state.text.charCodeAt(p + 1) === PERCENT && isBoundarySpace(state.text.charCodeAt(p - 1))
}

/**
 * C2-I-076: the offset of the next `]` that no backslash escapes, from `pos` on, or NONE.
 * C2-I-077: a line comment that starts inside the label takes its closer. None starts in the alt text of an image, a
 * label there included (C2-I-074).
 */
function labelEnd(state: InlineState, pos: number): number {
  if (closerMissing(state.labelCloserMissingFrom, pos)) return NONE
  const known = pos >= state.labelCommentFrom && pos <= state.labelCommentAt
  const cut = known ? state.labelCommentAt : labelStop(state, pos, true)
  let stop = cut
  if (cut < state.end && state.text.charCodeAt(cut) === PERCENT) {
    // Passes that stand in different places take turns here, so the range keeps its start.
    if (!known) state.labelCommentFrom = pos
    state.labelCommentAt = cut
    if (!state.images.keepsInLabel(cut)) {
      state.labelComments.push(cut)
      return NONE
    }
    stop = closerBehind(state, cut)
    if (stop < state.end) {
      state.images.keepInLabel(cut)
      state.noteRecord.keepPercent(cut)
    }
  }
  if (stop < state.end) return stop
  // No later label can find a closer either.
  state.labelCloserMissingFrom = pos
  return NONE
}

/** The offset of the `]` that ends a label with the `%%` at `cut`, or the end. Many labels may have the same one. */
function closerBehind(state: InlineState, cut: number): number {
  if (cut < state.labelCloserFrom || cut > state.labelCloserAt) {
    state.labelCloserAt = labelStop(state, cut, false)
    state.labelCloserFrom = cut
  }
  return state.labelCloserAt
}

/** The offset of the `]` that ends the label from `pos` on, of the line comment before it where `comments` holds, or the end. */
function labelStop(state: InlineState, pos: number, comments: boolean): number {
  const text = state.text
  for (let p = pos; p < state.end; p++) {
    const code = text.charCodeAt(p)
    if (code === BRACKET_CLOSE) return p
    if (code === BACKSLASH) p++
    else if (comments && code === PERCENT && startsLineComment(state, p)) return p
  }
  return state.end
}

/** C2-I-087: a footnote reference. With no label the bracket is text. */
function footnoteReference(state: InlineState, pos: number): number {
  const close = labelEnd(state, pos + 2)
  if (close === NONE || isBlank(state.text, pos + 2, close)) return pos + 1
  pushToken(state, FOOTNOTE_REF, pos, close + 1, pos + 2, close, 0, NONE)
  return close + 1
}

export function scanBracketOpen(state: InlineState, pos: number): number {
  if (state.text.charCodeAt(pos + 1) === CARET && !demotedInNote(state, pos)) return footnoteReference(state, pos)
  return openBracket(state, pos, pos + 1, OPEN_PLAIN)
}

/** C2-I-089: `^[` opens an inline footnote; inside an open one the caret is text and the bracket an ordinary one. */
export function scanFootnoteOpen(state: InlineState, pos: number): number {
  if (demotedInNote(state, pos)) return pos + 1
  if (state.textNotes?.has(pos) === true) {
    if (state.images.partsInNotes) state.noteMayClose ||= !state.noteRecord.staysText(pos, roomLeft(state))
    if (state.textNotes.wasUnclosed(pos)) enterTextNote(state)
    return pos + 2
  }
  return openBracket(state, pos, pos + 2, OPEN_FOOTNOTE)
}

const PLAIN_REFERENCE = /\[\^[\w-]+\](?![([{])/y

/** Whether a footnote reference starts at `pos` whose brackets pair with each other too where the caret is text. */
function isPlainReference(text: string, pos: number): boolean {
  PLAIN_REFERENCE.lastIndex = pos
  return PLAIN_REFERENCE.test(text)
}

/** Whether a note that closes is open at the scan, or a note that is text spans `pos`: a caret pair here opens nothing (C2-I-089). */
function demotedInNote(state: InlineState, pos: number): boolean {
  if (state.textNotes?.covers(pos) === true) return true
  if (state.notesOpen === 0) return false
  if (state.closedNotes === null) {
    state.caretInNote = true
    if (pos < state.images.caretFrom && !isPlainReference(state.text, pos)) state.images.caretInNote(pos)
    return false
  }
  return state.noteRecord.on
}

/** C2-I-074: `![` opens what may become an image. */
export function scanImageOpen(state: InlineState, pos: number): number {
  return openBracket(state, pos, pos + 2, OPEN_IMAGE)
}

/**
 * Scans the destination run that starts at `pos`: up to the next whitespace, with the depth of
 * parentheses before each character and the lowest depth from each character on. A later tail
 * that starts inside the run reads its fate from these tables instead of scanning again.
 */
function scanDestinationRun(state: InlineState, pos: number): void {
  const text = state.text
  const depth = state.tailDepth
  let level = 0
  let p = pos
  for (; p < state.end && !isWhitespace(text.charCodeAt(p)); p++) {
    const code = text.charCodeAt(p)
    depth[p] = level
    if (code === PAREN_OPEN) level++
    else if (code === PAREN_CLOSE) level--
    else if (code === BACKSLASH && isDestinationEscape(text.charCodeAt(p + 1)) && p + 1 < state.end) depth[++p] = level
  }
  depth[p] = level
  const lowest = state.tailLowest
  lowest[p] = level
  for (let q = p - 1; q >= pos; q--) lowest[q] = Math.min(lowest[q + 1]!, depth[q + 1]!)
  state.tailStart = pos
  state.tailEnd = p
  state.tailTitleFailed = false
}

/** C2-I-013: a destination reads only the escaped parenthesis and the escaped backslash. */
function isDestinationEscape(code: number): boolean {
  return code === PAREN_OPEN || code === PAREN_CLOSE || code === BACKSLASH
}

/** C2-I-068: a quoted title behind the one space at `pos`, optional spaces and `)`. Returns the offset behind the tail, or NONE. */
/**
 * The offset of the quote `quote` that closes a title, from `p` on and within its line, or NONE. A
 * backslash escapes the character behind it.
 */
function closingQuote(text: string, p: number, end: number, quote: number): number {
  while (p < end && text.charCodeAt(p) !== quote && text.charCodeAt(p) !== LF) {
    // C2-I-069: the tail stands on one line, so a backslash does not carry the scan over a line break.
    p += text.charCodeAt(p) === BACKSLASH && text.charCodeAt(p + 1) !== LF ? 2 : 1
  }
  return p < end && text.charCodeAt(p) === quote ? p : NONE
}

function titleEnd(state: InlineState, pos: number): number {
  const text = state.text
  const quote = text.charCodeAt(pos + 1)
  if (quote !== QUOTE_MARK && quote !== APOSTROPHE) return NONE
  const close = closingQuote(text, pos + 2, state.end, quote)
  if (close === NONE) return NONE
  let p = close + 1
  while (p < state.end && text.charCodeAt(p) === SPACE) p++
  if (p >= state.end || text.charCodeAt(p) !== PAREN_CLOSE) return NONE
  state.tailTitleStart = pos + 1
  return p + 1
}

/**
 * C2-I-066 to C2-I-069: the link tail whose `(` is at `pos`. Returns the offset behind its `)`,
 * or NONE, and leaves the end of the destination and the start of the title in the state.
 */
function linkTail(state: InlineState, pos: number): number {
  const from = pos + 1
  if (from < state.tailStart || from > state.tailEnd || state.tailStart === NONE) scanDestinationRun(state, from)
  const depth = state.tailDepth
  const base = depth[from]!
  const runEnd = state.tailEnd
  state.tailTitleStart = NONE
  if (state.tailLowest[from]! < base) {
    // The parenthesis that closes the tail stands in the run.
    let p = from
    while (depth[p + 1]! >= base) p++
    state.tailDestinationEnd = p
    return p + 1
  }
  if (depth[runEnd] !== base || state.tailTitleFailed || state.text.charCodeAt(runEnd) !== SPACE) return NONE
  state.tailDestinationEnd = runEnd
  const end = titleEnd(state, runEnd)
  if (end === NONE) state.tailTitleFailed = true
  return end
}

/** C2-I-072, C2-I-078: the label glued at `pos`. Returns the offset behind its `]`, or NONE. */
function referenceLabel(state: InlineState, pos: number, textStart: number, textEnd: number): number {
  const text = state.text
  const first = text.charCodeAt(pos + 1)
  if (first === BRACKET_CLOSE) return isBlank(text, textStart, textEnd) ? NONE : pos + 2
  // A label that starts with a caret is a footnote reference behind the pair (C2-I-087).
  if (first === AT_SIGN || first === CARET) return NONE
  const close = labelEnd(state, pos + 1)
  return close === NONE || isBlank(text, pos + 1, close) ? NONE : close + 1
}

/** Pushes the run of attribute blocks glued at `pos` (C2-I-064) and returns the offset behind it. */
function attributeRun(state: InlineState, pos: number): number {
  const text = state.text
  for (;;) {
    let end = text.charCodeAt(pos) === BRACE_OPEN ? readAttributeBlock(text, pos, state.end, state, null) : NONE
    // C2-I-040: the block with no part is valid only here.
    if (end === NONE) end = emptyBlockEnd(text, pos, state.end)
    if (end === NONE) return pos
    pushToken(state, ATTRIBUTE_BLOCK, pos, end, NONE, NONE, 0, NONE)
    pos = end
  }
}

/** Pushes the closing bracket at `pos` of the pair that `open` starts and that forms a node of `kind`. */
function closePair(state: InlineState, open: number, pos: number, kind: number): void {
  // C2-I-074: the alt text of an image is source, so the tokens inside it are dropped.
  if (kind === IMAGE) {
    state.mark?.keepTokens(state.tokens, open + TOKEN_WIDTH)
    state.tokenLength = open + TOKEN_WIDTH
    state.images.form(state.tokens[open + TOKEN_START]!, pos)
  }
  const close = pushToken(state, TOKEN_CLOSE, pos, pos + 1, open, NONE, 0, NONE)
  // Read the array behind the push, which may have replaced it.
  state.tokens[open + TOKEN_B] = close
  state.tokens[open + TOKEN_C] = kind
  // A walk gives its tokens up, and it would come over those of the whole note once per step.
  if (kind === INLINE_FOOTNOTE && !state.walks) caretPairsToText(state, open, close)
}

/**
 * C2-I-089: in the content of an inline footnote, at any depth, a footnote reference is text, as an escape keeps it. So is
 * a note, which only one that first forms in a pass holds.
 */
function caretPairsToText(state: InlineState, open: number, close: number): void {
  const { tokens } = state
  for (let at = open + TOKEN_WIDTH; at < close; at += TOKEN_WIDTH) {
    if (tokens[at] === TOKEN_OPEN && tokens[at + TOKEN_C] === INLINE_FOOTNOTE) {
      state.noteInNote = true
      tokens[tokens[at + TOKEN_B]!] = TOKEN_TEXT
      tokens[at] = TOKEN_TEXT
    }
    if (tokens[at] !== FOOTNOTE_REF) continue
    tokens[at] = ESCAPE
    tokens[at + TOKEN_A] = tokens[at + TOKEN_START]!
    tokens[at + TOKEN_B] = tokens[at + TOKEN_END]!
  }
}

/** What is glued to the closing bracket at `pos` decides the construct (C2-I-006). Returns the offset behind it, or NONE. */
/** Closes a link or an image whose `]` at `pos` is followed by its destination in parentheses. */
function closeInlineLink(state: InlineState, open: number, pos: number, image: boolean): number {
  const end = linkTail(state, pos + 1)
  if (end === NONE) return NONE
  closePair(state, open, pos, image ? IMAGE : LINK)
  pushToken(state, TOKEN_TAIL, pos + 1, end, pos + 2, state.tailDestinationEnd, state.tailTitleStart, NONE)
  return end
}

/** Closes a link or an image whose `]` at `pos` is followed by a reference label. */
function closeReference(state: InlineState, open: number, pos: number, image: boolean): number {
  const end = referenceLabel(state, pos + 1, state.tokens[open + TOKEN_END]!, pos)
  if (end === NONE) return NONE
  closePair(state, open, pos, image ? IMAGE : LINK)
  pushToken(state, LABEL, pos + 1, end, pos + 2, end - 1, end === pos + 3 ? FLAG_COLLAPSED : 0, NONE)
  return end
}

/** Closes a span whose `]` at `pos` is followed by an attribute block. */
function closeSpan(state: InlineState, open: number, pos: number, image: boolean): number {
  const text = state.text
  if (readAttributeBlock(text, pos + 1, state.end, state, null) === NONE && emptyBlockEnd(text, pos + 1, state.end) === NONE) return NONE
  // C2-I-074: before a span the `!` is text.
  if (image) state.tokens[open + TOKEN_START]!++
  closePair(state, open, pos, BRACKET_SPAN)
  return attributeRun(state, pos + 1)
}

function closeConstruct(state: InlineState, open: number, pos: number): number {
  const image = state.tokens[open + TOKEN_A] === OPEN_IMAGE
  const next = pos + 1 < state.end ? state.text.charCodeAt(pos + 1) : NONE
  if (next === PAREN_OPEN) return closeInlineLink(state, open, pos, image)
  if (next === BRACKET_OPEN) return closeReference(state, open, pos, image)
  return next === BRACE_OPEN ? closeSpan(state, open, pos, image) : NONE
}

/** C2-I-072: only a defined key turns an otherwise plain pair into a shortcut reference. */
function closeShortcut(state: InlineState, open: number, pos: number): number {
  const definitions = state.definitions
  if (definitions === null || definitions.size === 0) return NONE
  const next = state.text.charCodeAt(pos + 1)
  // C2-I-069, C2-I-078: these failed tails have a specified text reading.
  if (next === PAREN_OPEN || (next === BRACKET_OPEN &&
    (state.text.charCodeAt(pos + 2) === CARET || state.text.charCodeAt(pos + 2) === AT_SIGN))) return NONE
  const start = state.tokens[open + TOKEN_END]!
  // C2-I-101: a citation-shaped pair keeps its core reading as text and a mention.
  if (state.text.charCodeAt(start) === AT_SIGN) return NONE
  const image = state.tokens[open + TOKEN_A] === OPEN_IMAGE
  const source = state.text.slice(start, pos)
  const cellKey = state.cell && source.includes('\\|')
  const key = foldLabel(cellKey ? cellKeySource(state.text, start, pos, image ? null : codeRanges(state, open)) : source)
  if (key === '' || !definitions.has(key)) return NONE
  closePair(state, open, pos, image ? IMAGE : LINK)
  pushToken(state, LABEL, pos + 1, pos + 1, start, pos, FLAG_SHORTCUT, NONE)
  return pos + 1
}

/**
 * C2-B-224: the code spans read behind the opener `open`, as pairs of offsets. An image's text is its alt, which is
 * not parsed (C2-I-074), so an image takes none.
 */
function codeRanges(state: InlineState, open: number): number[] {
  const ranges: number[] = []
  const tokens = state.tokens
  for (let at = open + TOKEN_WIDTH; at < state.tokenLength; at += TOKEN_WIDTH) {
    const kind = tokens[at]
    if (kind === CODE_SPAN || kind === LITERAL || kind === MATH || kind === RAW_INLINE) {
      ranges.push(tokens[at + TOKEN_START]!, tokens[at + TOKEN_END]!)
    }
  }
  return ranges
}

/** No bracket is open for the `]` at `pos`. It may close one that a later read leaves open. */
function closeNothing(state: InlineState, pos: number): number {
  if (state.noteRecord.on) state.noteRecord.close(state.text, pos, NONE, NONE)
  return pos + 1
}

/** C2-I-006: a closing bracket pairs with the nearest open one. With none it is text. */
export function scanBracketClose(state: InlineState, pos: number): number {
  state.images.closeBracket(state.bracketDepth - 1)
  if (state.bracketDepth === 0) return closeNothing(state, pos)
  const open = state.brackets[--state.bracketDepth]!
  const form = state.tokens[open + TOKEN_A]!
  const start = state.tokens[open + TOKEN_START]!
  if (state.noteRecord.on) state.noteRecord.close(state.text, pos, state.bracketDepth, start)
  if (form === OPEN_FOOTNOTE) {
    state.notesOpen--
    state.images.closeNote(start)
    state.passNotes.set(start, pos)
    if (state.closedNotes?.has(start) === true) state.noteRecord.on = false
  }
  if (form >= OPEN_FOOTNOTE) {
    closePair(state, open, pos, form === OPEN_FOOTNOTE ? INLINE_FOOTNOTE : INLINE_EXTENSION)
    leaveBracket(state, true)
    return form === OPEN_FOOTNOTE ? pos + 1 : attributeRun(state, pos + 1)
  }
  // C2-I-077: the image's own label stands behind its alt text.
  if (form === OPEN_IMAGE) state.images.close(start)
  const end = closeConstruct(state, open, pos)
  state.images.closed()
  const formed = end !== NONE || (state.definitions !== null && closeShortcut(state, open, pos) !== NONE)
  leaveBracket(state, formed)
  if (end !== NONE) return end
  // C2-I-072: the pair forms no construct. It is text and bounds nothing.
  if (!formed) state.tokens[open] = TOKEN_TEXT
  return pos + 1
}

/** C2-I-119: at the end of the content every bracket that is still open is text. */
export function failOpenBrackets(state: InlineState): void {
  while (state.bracketDepth > 0) state.tokens[state.brackets[--state.bracketDepth]!] = TOKEN_TEXT
}
