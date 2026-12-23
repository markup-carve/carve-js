// The inline pass over one content (C2-I-004): the scan with its atoms and the bracket stack,
// then the delimiter stack, then the events with the attached attribute blocks.
import {
  AT_SIGN, BACKSLASH, BACKTICK, BANG, BRACE_OPEN, BRACKET_CLOSE, BRACKET_OPEN, CARET, COLON, DOLLAR, HASH, LESS, LF,
  PERCENT,
} from './chars.ts'
import {
  scanAtSign, scanBackslash, scanBacktick, scanBrace, scanColon, scanDollar, scanHash, scanLess, scanLineBreak,
  scanLiteralSpan, scanPercent,
} from './inline-atoms.ts'
import {
  failOpenBrackets, openBracket, scanBracketClose, scanBracketOpen, scanFootnoteOpen, scanImageOpen,
} from './inline-brackets.ts'
import { pairDelimiters, scanBareMark, scanBracedMark } from './inline-delimiters.ts'
import { writeEvents } from './inline-emit.ts'
import {
  acquireInlineState, type InlineState, NONE, releaseInlineState, setContent, TOKEN_C, TOKEN_END, TOKEN_START, TOKEN_WIDTH,
} from './inline-state.ts'
import { IMAGE } from './inline-kinds.ts'
import { BARE_MARKS, BRACED_MARKS, CHARACTER_CLASSES, CLASS_SMART_TRIGGER } from './inline-tables.ts'
import { isSpaceOrTab } from './source.ts'
import { TextNotes } from './text-notes.ts'
import { BIDI_FIRST, BIDI_LAST, holdsBidiControl, isBidiControl } from './unicode.ts'

type Scanner = (state: InlineState, pos: number) => number

const ASCII = 128

function scanBang(state: InlineState, pos: number): number {
  const next = pos + 1 < state.end ? state.text.charCodeAt(pos + 1) : NONE
  if (next === BACKTICK) return scanLiteralSpan(state, pos)
  return next === BRACKET_OPEN ? scanImageOpen(state, pos) : pos + 1
}

function scanCaret(state: InlineState, pos: number): number {
  if (pos + 1 < state.end && state.text.charCodeAt(pos + 1) === BRACKET_OPEN) return scanFootnoteOpen(state, pos)
  return scanBracedMark(state, pos)
}

function scanSigilColon(state: InlineState, pos: number): number {
  return scanColon(state, pos, openBracket)
}

/** The scanner of each ASCII character that can start a token. Every other character is text. */
function scanners(): readonly (Scanner | undefined)[] {
  const table = new Array<Scanner | undefined>(ASCII).fill(undefined)
  for (const mark of BRACED_MARKS) table[mark.charCodeAt(0)] = scanBracedMark
  for (const mark of BARE_MARKS) table[mark.charCodeAt(0)] = scanBareMark
  table[BACKSLASH] = scanBackslash
  table[LF] = scanLineBreak
  table[BACKTICK] = scanBacktick
  table[BANG] = scanBang
  table[DOLLAR] = scanDollar
  table[LESS] = scanLess
  table[PERCENT] = scanPercent
  table[BRACE_OPEN] = scanBrace
  table[AT_SIGN] = scanAtSign
  table[HASH] = scanHash
  table[COLON] = scanSigilColon
  table[BRACKET_OPEN] = scanBracketOpen
  table[BRACKET_CLOSE] = scanBracketClose
  table[CARET] = scanCaret
  return table
}

const SCANNERS = scanners()
// Whether a character has a scanner, as bytes: the scan asks this once per character of text.
const STARTS_TOKEN = Uint8Array.from(SCANNERS, (scanner) => (scanner === undefined ? 0 : 1))
// Whether a character is text wherever it stands: it starts no token and no smart punctuation.
const ALWAYS_TEXT = Uint8Array.from(STARTS_TOKEN, (starts, code) => {
  const smart = (CHARACTER_CLASSES[code]! & CLASS_SMART_TRIGGER) !== 0
  return starts === 0 && !smart ? 1 : 0
})

/**
 * True when `src[start, end)`, one line, is one run of text for the inline pass: ASCII characters
 * that are text wherever they stand, with no space or tab at either end (C2-I-002). Such a content
 * needs no pass, and half of the contents of an ordinary document are of this kind.
 */
export function isPlainText(src: string, start: number, end: number): boolean {
  if (start >= end || isSpaceOrTab(src.charCodeAt(start)) || isSpaceOrTab(src.charCodeAt(end - 1))) return false
  for (let pos = start; pos < end; pos++) {
    const code = src.charCodeAt(pos)
    if (code >= ASCII || ALWAYS_TEXT[code] === 0) return false
  }
  return true
}

function resetScan(state: InlineState): void {
  if (state.codeRuns !== null) {
    state.codeRuns = null
    state.codeRunCursors.clear()
  }
  state.codeRunEnd = 0
  state.tokenLength = 0
  state.tokenEnd = 0
  state.bracketDepth = 0
  state.notesOpen = 0
  state.images.startPass()
  state.passNotes.clear()
  state.swallowedNotes.length = 0
  state.closedNotesOpen = 0
  state.probesOpen = 0
  state.ownReads.stop()
  state.depthLength = 0
  state.depthLive = 0
  state.depthTextNotes = 0
  state.depthFloor = NONE
  state.depthLastSlash = NONE
  state.depthLastStar = NONE
  state.commentCloserMissingFrom = NONE
  state.editorialCloserMissingFrom = NONE
  state.labelCloserMissingFrom = NONE
  state.labelCommentFrom = NONE
  state.labelCommentAt = NONE
  state.labelComments.length = 0
  state.xrefFailEnd = NONE
  state.doubleQuoteFailEnd = NONE
  state.singleQuoteFailEnd = NONE
  state.valueFailEnd = NONE
  state.nestedValues = null
  state.tailStart = NONE
  state.tailEnd = NONE
}

function scanPass(state: InlineState): void {
  const text = state.text
  const end = state.end
  state.charactersRead += end
  resetScan(state)
  for (let pos = 0; pos < end;) {
    const code = text.charCodeAt(pos)
    if (code >= ASCII) {
      if (code >= BIDI_FIRST && code <= BIDI_LAST && isBidiControl(code)) state.bidi = true
      pos++
    } else if (STARTS_TOKEN[code] === 1) {
      const next = SCANNERS[code]!(state, pos)
      // C2-H-172: what a scanner stepped over can still end up as text.
      if (next > pos + 1 && !state.bidi) state.bidi = holdsBidiControl(text, pos + 1, next)
      pos = next
    } else {
      pos++
    }
  }
}

// A note whose closing depends on how a caret pair in it reads has no reading; this bounds the passes such notes take.
const MAX_NOTE_PASSES = 8

/**
 * Keeps the notes of the last pass that closed again, and returns whether that changed the set. One that opened and no
 * longer closes closed only because a caret pair in it opened, so it is text from now on (C2-I-089). One whose `^[` an
 * enclosing note swallowed was not read on its own, so it keeps its place until a pass opens it, unless `settle` holds
 * and `settlesSwallowed` decides it already. One that first closes in the last pass joins them. After the first pass a
 * note that stayed open is tried with its caret pairs read as brackets: it closes there, or it never closes.
 */
function narrowsNotes(state: InlineState, notes: Map<number, number>, settle: boolean): boolean {
  const before = state.closedNotes
  if (before === null) {
    state.closedNotes = new Map(notes)
    return true
  }
  let changed = false
  for (const [start, end] of before) {
    const now = notes.get(start)
    if (now === undefined) continue
    if (now !== NONE) {
      if (end === NONE) before.set(start, now)
      continue
    }
    before.delete(start)
    ;(state.textNotes ??= new TextNotes()).add(start, textEnd(start, end))
    changed = true
  }
  // A note that first closes in this pass closes too: a caret pair inside it opens nothing in the next.
  for (const [start, end] of notes) {
    if (end === NONE || before.has(start)) continue
    before.set(start, end)
    changed = true
  }
  const settled = settle && settlesSwallowed(state, before)
  return changed || settled
}

/** C2-I-089: a note that is text demotes the caret pairs it closed over; one that never closed holds only its `^[`. */
function textEnd(start: number, end: number): number {
  return end === NONE ? start + 1 : end
}

/**
 * Makes text every swallowed note of `candidates` that stands outside every note that is text and whose bracket stayed
 * open to the end of the pass, and returns whether there was one. Behind its `^[` every caret pair was read as text, as
 * it is inside that note, so the note cannot close either. This settles a run of such notes in one pass, not one each.
 */
function settlesSwallowed(state: InlineState, candidates: Map<number, number>): boolean {
  if (state.swallowedNotes.length === 0) return false
  const unclosed = new Set<number>()
  for (let at = 0; at < state.bracketDepth; at++) unclosed.add(state.tokens[state.brackets[at]! + TOKEN_START]!)
  // Past the cap (C2-I-118) a closer may pop a swallowed `[` that its own reading keeps open.
  if (state.ownReads.on) state.ownReads.unclosed(unclosed)
  const settled: number[] = []
  // The swallowed notes come in source order; one inside a note settled before it is covered by that note.
  let reach = -1
  for (const start of state.swallowedNotes) {
    if (start < reach || !unclosed.has(start + 1) || !candidates.has(start) || state.textNotes?.covers(start) === true) continue
    settled.push(start)
    reach = textEnd(start, candidates.get(start)!)
  }
  for (const start of settled) {
    ;(state.textNotes ??= new TextNotes()).add(start, textEnd(start, candidates.get(start)!))
    candidates.delete(start)
  }
  return settled.length > 0
}

/** The end of the line of the `%%` at `at` when only percent signs and characters that start no token follow it, or NONE. */
function commentTextEnd({ text, end }: InlineState, at: number): number {
  for (let pos = at; pos < end; pos++) {
    const code = text.charCodeAt(pos)
    if (code === LF) return pos
    if (code < ASCII && code !== PERCENT && STARTS_TOKEN[code] === 1) return NONE
  }
  return end
}

/** Reads the content for the images the state holds. */
function readContent(state: InlineState): void {
  const { images } = state
  images.dropText()
  settleNotes(state, true)
  if (images.keptOutside()) {
    images.keepFormedText()
    settleNotes(state, false)
  }
  if (images.keptOutside()) {
    images.dropText()
    settleNotes(state, false)
  }
}

/**
 * Settles the notes from the start (C2-I-089): inside a note that
 * closes, a caret pair opens nothing. The notes that close with every caret pair read are taken first; a pass that reads
 * them as text may leave one unclosed, which is text from then on. Past the exact reads the images narrow in the same
 * passes; a pass whose images narrowed reads differently, so a swallowed note waits for a pass that opens it. With
 * `keepText`, the notes settle again where the first pass read alt text as a comment.
 */
function settleNotes(state: InlineState, keepText: boolean): void {
  state.images.startRead()
  readFirstPass(state)
  for (let pass = 0; pass < MAX_NOTE_PASSES; pass++) {
    const images = state.images.exhausted && state.images.narrow()
    const notes = state.caretInNote && narrowsNotes(state, state.passNotes, !images)
    if (!notes && !images) return
    scanPass(state)
    if (keepText && pass === 0 && state.images.keepsText()) readFirstPass(state)
  }
}

/** The pass that opens every caret pair, with no note settled. */
function readFirstPass(state: InlineState): void {
  state.closedNotes = null
  state.textNotes = null
  state.caretInNote = false
  scanPass(state)
}

/** Reads the atoms and the brackets of a content and leaves them as tokens in the state; `scanInline` takes the rest. */
export function scanTokens(
  state: InlineState, src: string, spans: ArrayLike<number>, from: number, to: number, lineComments: boolean,
  cell = false,
): void {
  setContent(state, src, spans, from, to)
  const text = state.text
  // C2-I-002: the content holds no spaces at the end of a line (setContent).
  const end = text.length
  state.end = end
  state.lineComments = lineComments
  state.cell = cell
  state.commentLines = null
  state.images.reset()
  readContent(state)
  // C2-I-074: an image forms when the `%%` in its alt is read as text, so every open image keeps it until it fails.
  const textEnd = (at: number): number => commentTextEnd(state, at)
  while (!state.images.exhausted && state.images.refuses(text, textEnd)) readContent(state)
}

/** The offset behind the image that the inline scan reads at `pos` on the line that ends at `end`, or -1. */
export function imageEnd(src: string, pos: number, end: number): number {
  const state = acquireInlineState()
  try {
    scanTokens(state, src, [pos, end], 0, 2, true)
    const { tokens } = state
    // An image leaves three tokens: its `![`, its `]` and the link tail or the label.
    const formed = state.tokenLength >= 3 * TOKEN_WIDTH && tokens[TOKEN_START] === 0 && tokens[TOKEN_C] === IMAGE
    return formed ? pos + (tokens[2 * TOKEN_WIDTH + TOKEN_END] ?? NONE) : NONE
  } finally {
    releaseInlineState(state)
  }
}

/**
 * Reads the inline content of the source spans `spans[from..to)` (start and end pairs) and
 * leaves its events in the state. A line block reads no line comment (C2-B-135).
 */
export function scanInline(
  state: InlineState, src: string, spans: ArrayLike<number>, from: number, to: number, lineComments: boolean,
  cell = false,
): void {
  scanTokens(state, src, spans, from, to, lineComments, cell)
  failOpenBrackets(state)
  pairDelimiters(state)
  writeEvents(state)
}
