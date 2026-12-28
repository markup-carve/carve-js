// The inline pass over one content (C2-I-004): the scan with its atoms and the bracket stack,
// then the delimiter stack, then the events with the attached attribute blocks.
import { AltImages, type ReadEnd } from './alt-images.ts'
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
import { BARE_MARKS, BRACED_MARKS, CHARACTER_CLASSES, CLASS_SMART_TRIGGER, DEPTH_CAP } from './inline-tables.ts'
import { roomLeft } from './inline-depth.ts'
import { ScanMark } from './scan-mark.ts'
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
  if (pos + 1 < state.end && state.text.charCodeAt(pos + 1) === BRACKET_OPEN) {
    if (state.closedNotes !== null) settleNote(state, pos)
    return scanFootnoteOpen(state, pos)
  }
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

/** The start of a content. It is never saved to. */
const START = new ScanMark()

/** Whether this is a first pass over a part, which tells the parts behind of all brackets there. */
function recordsBrackets({ images, closedNotes }: InlineState): boolean {
  return images.inParts && images.partsInNotes && closedNotes === null
}

/** Where a pass over the part behind `mark` starts: the first one goes on behind a code span that it read before. */
function startOfPass({ closedNotes }: InlineState, mark: ScanMark): number {
  return closedNotes === null ? Math.max(mark.pos, mark.firstFrom) : mark.pos
}

/** Where a first pass over a part comes to the end of the content, at `pos`, it tells of all brackets there. */
function finishRecord(state: InlineState, pos: number): void {
  if (pos === state.end && recordsBrackets(state)) state.noteRecord.finishOpened(state.text)
}

/** Sets the state back to `mark`. */
function resetScan(state: InlineState, mark: ScanMark): void {
  mark.restore(state)
  state.notesOpen = 0
  state.images.startPass(mark.openers)
  state.mark = mark
  state.passNotes.clear()
  state.noteInNote = false
  state.noteRecord.on = false
  if (recordsBrackets(state)) state.noteRecord.startOpened(mark.pos, state.end)
  state.depthPeak = 0
  state.refusedFrom = Infinity
}

/** Forgets what the scans of another content found. What they found in this one holds for each pass and part. */
function forgetContent(state: InlineState): void {
  state.nestedValues = null
  state.tailStart = NONE
  state.tailEnd = NONE
  state.codeRuns = null
  state.commentCloserMissingFrom = NONE
  state.editorialCloserMissingFrom = NONE
  state.labelCloserMissingFrom = NONE
  state.labelCommentFrom = NONE
  state.labelCommentAt = NONE
  forgetReads(state)
}

/** The notes of the content have their whole allowance again, and nothing is known of them. */
function forgetReads(state: InlineState): void {
  state.ownReadsLeft = FREE_OWN_READS + OWN_READS * state.end
  state.shortReadsLeft = state.end
  state.noteRecord.forget()
  state.endedInNotes.length = 0
  state.retriesLeft = VAIN_RETRIES
}

/** Whether no note that may close is open at `pos`, and no note that is text spans it. */
function outsideNotes(state: InlineState, pos: number): boolean {
  if (state.notesOpen > 0 || state.textNotes === null) return state.notesOpen === 0
  return state.images.partsInNotes && !state.textNotes.covers(pos)
}

/**
 * Whether a part ends at `pos`: nothing behind it changes how the text in front reads, and the part holds something that
 * took or may take another read. A `%%` that is a comment whatever follows ends a read inside a note too, as long as no
 * caret pair stands in one: the note reads the same up to there whether it closes or not.
 */
function endsPart(state: InlineState, pos: number): boolean {
  const { images } = state
  if (pos < state.hiddenTo || images.undecidedAt(pos)) return false
  if (!outsideNotes(state, pos)) return endsAtLoose(state)
  return images.unsettled || images.settledBefore(pos) || state.caretInNote || state.closedNotes !== null
}

/** Whether a read ends in a note at a `%%` that is a comment whatever follows. */
function endsAtLoose({ images, closedNotes, caretInNote }: InlineState): boolean {
  return images.partsInNotes && closedNotes === null && !caretInNote && images.settlesLoose()
}

/** Whether a part ends at the line start `pos` with images open that an earlier read tells to leave a `%%` in front out. */
function endsInImages(state: InlineState, pos: number): boolean {
  return state.images.undecidedAt(pos) && outsideNotes(state, pos) && state.images.staysLoose(pos)
}

/**
 * Whether the first pass may stop at the line start `pos` in notes that an earlier read tells to stay open while every
 * caret pair opens. The next pass finds whether they close with the caret pairs as brackets.
 */
function endsInNotes(state: InlineState, pos: number): boolean {
  if (state.closedNotes !== null || state.notesOpen === 0 || !state.images.partsInNotes) return false
  if (!state.noteRecord.staysOpened(pos, roomLeft(state))) return false
  state.caretInNote = true
  state.notesStayOpen = true
  return true
}

/**
 * Whether the first pass may stop at a line start in an open note that holds a caret pair: the next pass reads that note
 * anew, and where it closes there, it does not matter what the first pass would have found behind.
 */
function stopsShort(state: InlineState): boolean {
  return state.closedNotes === null && state.caretInNote && state.notesOpen > 0 && state.shortReadsLeft > 0
}

/** C2-H-172: what a scanner stepped over can still end up as text. */
function findBidi(state: InlineState, from: number, to: number): void {
  if (!state.bidi) state.bidi = holdsBidiControl(state.text, from, to)
}

/** Whether the pass may stop at the line start `pos`. */
function stopsAtLine(state: InlineState, pos: number): boolean {
  if (pos < state.hiddenTo) return false
  return endsInImages(state, pos) || endsInNotes(state, pos) || stopsShort(state)
}

/** Reads on from `mark` to the first end of a part at `goal` or behind it, or to the end, and returns the offset there. */
function scanPass(state: InlineState, mark: ScanMark, goal: number): number {
  const { text, end } = state
  resetScan(state, mark)
  let pos = startOfPass(state, mark)
  while (pos < end && !(pos >= goal && endsPart(state, pos))) {
    const code = text.charCodeAt(pos)
    if (code >= ASCII) {
      state.bidi ||= code >= BIDI_FIRST && code <= BIDI_LAST && isBidiControl(code)
      pos++
    } else if (STARTS_TOKEN[code] === 1) {
      const next = SCANNERS[code]!(state, pos)
      if (next > pos + 1) findBidi(state, pos + 1, next)
      pos = next
      if (code === LF && pos >= goal && stopsAtLine(state, pos)) break
    } else {
      pos++
    }
  }
  state.charactersRead += pos - mark.pos
  finishRecord(state, pos)
  return pos
}

// A note whose closing depends on how a caret pair in it reads has no reading; this bounds the passes such notes take.
const MAX_NOTE_PASSES = 8

/**
 * Keeps the notes that closed in the last pass, and returns whether the content needs another one. After the first pass a
 * note that stayed open is tried with its caret pairs read as brackets: it closes there, or it never closes. One that
 * opened and no longer closes closed only because a caret pair in it opened, so it is text from now on (C2-I-089). What
 * the pass read behind it settles the notes there.
 */
function narrowsNotes(state: InlineState): boolean {
  const { closedNotes, passNotes, noteRecord } = state
  if (closedNotes === null) {
    state.closedNotes = new Map(passNotes)
    return true
  }
  let changed = false
  for (const [start, end] of passNotes) {
    const before = closedNotes.get(start)
    if (end === NONE) {
      if (before === undefined) continue
      closedNotes.delete(start)
      addTextNote(state, start, before)
      noteRecord.finish(state.end)
      changed = true
    } else if (before === undefined || before === NONE) {
      // A note that first closes in this pass closes too: a caret pair inside it opens nothing in the next.
      closedNotes.set(start, end)
      changed ||= before === undefined
    }
  }
  return changed
}

/** C2-I-089: a note that is text demotes the caret pairs it closed over; one that never closed holds only its `^[`. */
function addTextNote(state: InlineState, start: number, end: number): void {
  ;(state.textNotes ??= new TextNotes()).add(start, end === NONE ? start + 1 : end)
}

// The notes of a content may read this many characters on their own, and this many times its length.
const FREE_OWN_READS = 1 << 16
const OWN_READS = 8

/** Makes the note at `pos` text when it does not close, where the record of a note in front of it can tell. */
function settleNote(state: InlineState, pos: number): void {
  const { noteRecord, textNotes } = state
  const room = roomLeft(state)
  if (noteRecord.on || room <= 0 || textNotes?.has(pos) === true || textNotes?.covers(pos) === true) return
  if (state.notesOpen === 0) findHiddenNote(state, pos)
  const end = state.closedNotes?.get(pos)
  if (end === undefined || noteRecord.empty) return
  if (settledClosing(state, pos, room) !== false) return
  addTextNote(state, pos, end)
  // Where the first pass stopped short, a caret pair behind may still close the note, and then the note spans that far.
  state.spanUnknown ||= state.images.partsInNotes && state.stoppedShort && end === NONE
}

/** Whether the note at `pos` closes, or null where the reads of notes on their own are used up. */
function settledClosing(state: InlineState, pos: number, room: number): boolean | null {
  const { noteRecord } = state
  const known = noteRecord.closes(pos, room)
  if (known !== null) return known
  // Half of the reads are kept for the notes whose answer is open even without the delimiters that found no room.
  const likely = noteRecord.closes(pos, room, true)
  const kept = likely === null ? 0 : (FREE_OWN_READS + OWN_READS * state.end) / 2
  if (state.ownReadsLeft <= kept) return likely
  return closesOnItsOwn(state, pos, false) ?? closesOnItsOwn(state, pos, true)
}

const IMAGES_AHEAD = new AltImages()
const HIDDEN_AHEAD = new AltImages()

/** Reads the token or the character at `pos` and returns the offset behind it. */
function step(state: InlineState, pos: number): number {
  const code = state.text.charCodeAt(pos)
  return code < ASCII && STARTS_TOKEN[code] === 1 ? SCANNERS[code]!(state, pos) : pos + 1
}

/** Runs `read` ahead of the pass from `pos` on, and sets the scan back. `read` returns the offset where it stopped. */
function readAhead(state: InlineState, pos: number, into: AltImages, read: () => number): void {
  const { images } = state
  const {
    tokenLength, tokenEnd, bracketDepth, notesOpen, noteInNote, depthLength, depthLive, depthFloor, depthLastSlash,
    depthLastStar, depthPeak, depthTextNotes, refusedFrom, codeRunEnd, xrefFailEnd, doubleQuoteFailEnd,
    singleQuoteFailEnd, valueFailEnd,
  } = state
  const labelComments = state.labelComments.length
  state.images = images.ahead(into)
  const at = read()
  state.images = images
  images.unsureTo = Math.max(images.unsureTo, into.unsureTo)
  into.leave()
  state.labelComments.length = labelComments
  Object.assign(state, {
    tokenLength, tokenEnd, bracketDepth, notesOpen, noteInNote, depthLength, depthLive, depthFloor, depthLastSlash,
    depthLastStar, depthPeak, depthTextNotes, refusedFrom, codeRunEnd, xrefFailEnd, doubleQuoteFailEnd,
    singleQuoteFailEnd, valueFailEnd,
  })
  state.charactersRead += at - pos
  state.ownReadsLeft -= at - pos
}

/**
 * A note that an atom or the depth cap hid from the passes in front may close too, where it closes as this pass reads it
 * with its caret pairs open. Found ahead of the pass, it does not cost a pass of its own. Asked where no note is open.
 */
function findHiddenNote(state: InlineState, pos: number): void {
  const { closedNotes, textNotes, passNotes, noteRecord, end } = state
  if (state.ownReadsLeft <= 0 || closedNotes === null || closedNotes.has(pos)) return
  const notes = new Map<number, number>()
  state.passNotes = notes
  state.textNotes = new TextNotes(textNotes)
  readAhead(state, pos, HIDDEN_AHEAD, () => {
    let at = scanFootnoteOpen(state, pos)
    while (at < end && notes.get(pos) === NONE) at = step(state, at)
    return at
  })
  noteRecord.on = false
  state.passNotes = passNotes
  state.textNotes = textNotes
  const close = notes.get(pos) ?? NONE
  if (close === NONE) return
  closedNotes.set(pos, close)
  state.hiddenTo = Math.max(state.hiddenTo, close + 1)
}

/**
 * Reads the note at `pos` ahead of the pass and returns whether it closes. Unless it has to be read `whole`, it is read
 * only up to where the record reads the same, and that tells the rest or null.
 */
function closesOnItsOwn(state: InlineState, pos: number, whole: boolean): boolean | null {
  const { noteRecord, end, bracketDepth } = state
  if (state.ownReadsLeft <= 0) return null
  const room = roomLeft(state)
  let closed = false
  let rest: ReturnType<typeof noteRecord.meeting> = null
  readAhead(state, pos, IMAGES_AHEAD, () => {
    let at = scanFootnoteOpen(state, pos)
    while (at < end && noteRecord.on && (whole || (rest = noteRecord.meeting(at, state.bracketDepth - bracketDepth - 1)) === null)) {
      at = step(state, at)
    }
    closed = !noteRecord.on
    if (rest !== null) noteRecord.join(at, rest)
    else if (!closed) noteRecord.finish(end)
    return at
  })
  state.passNotes.delete(pos)
  return rest === null ? closed : noteRecord.closes(pos, room)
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

/**
 * Reads the part of the content from `mark` on and settles its notes (C2-I-089): inside a note that closes, a caret pair
 * opens nothing. The notes that close with every caret pair read are taken first; a pass that reads them as text may
 * leave one unclosed, which is text from then on. Returns the end of the part, at `goal` or behind it, or NONE where a
 * later pass ran on to the end of the content: then the first one has to read that far too.
 */
function readNotes(state: InlineState, mark: ScanMark, goal: number): number {
  const { images, noteRecord } = state
  if (images.inParts && images.partsInNotes) noteRecord.holdBehind(Math.max(images.settledNow, images.unsureTo))
  else noteRecord.forget()
  images.settledNow = -1
  images.startRead()
  state.notesStayOpen = false
  state.stoppedShort = false
  state.spanUnknown = false
  state.closedNotes = null
  state.textNotes = null
  state.hiddenTo = 0
  // Behind a code span that the first pass read across the start of the part, the later ones find the notes in it.
  state.caretInNote = mark.firstFrom > mark.pos
  if (state.caretInNote) images.caretInNote(mark.pos)
  state.firstEnd = 0
  const end = scanPass(state, mark, goal)
  return state.caretInNote ? settleNotes(state, mark, end) : finishNotes(state, end)
}

/** Up to two characters that may start a note, or an atom other than a code span. */
const OPENS_ATOM = /^(?:[$<%{:@#!\\]|\[\^|\^\[|\][([{])/

/** Settles the notes behind `mark` where the first pass ended at `first`, and returns what `readNotes` does. */
function settleNotes(state: InlineState, mark: ScanMark, first: number): number {
  state.stoppedShort = first < state.end && state.notesOpen > 0 && !state.notesStayOpen
  const { images, stoppedShort: short } = state
  let end = first
  state.firstEnd = first
  // A note that first formed in the last pass and holds a note is read once more, with the caret pairs in it as text.
  for (let pass = 0; pass < MAX_NOTE_PASSES + (state.noteInNote ? 1 : 0); pass++) {
    if (!narrowsNotes(state)) return finishNotes(state, end)
    const to = scanPass(state, mark, end)
    if (state.spanUnknown) return NONE
    if (to > end && !goesOnTo(state, mark, end, to)) return NONE
    if (images.partsInNotes && to > first && (images.hidesPercent(first, to) || (short && state.text.slice(first, to).includes('^[')))) {
      state.ranTo = to
      return NONE
    }
    end = to
  }
  return short ? NONE : end
}

/**
 * Where the first pass, which ended at `firstEnd`, comes to if it goes on to `to`: a code span may take it further. NONE
 * where only that pass tells, as in front of a note, which it would find.
 */
function firstReadsTo(state: InlineState, to: number): number {
  const { text, tokenLength, tokenEnd, codeRunEnd, firstEnd } = state
  let at = firstEnd
  while (at < to && at !== NONE) {
    if (text.charCodeAt(at) === BACKTICK) at = scanBacktick(state, at)
    else at = OPENS_ATOM.test(text.slice(at, at + 2)) ? NONE : at + 1
  }
  Object.assign(state, { tokenLength, tokenEnd, codeRunEnd })
  return at === NONE && state.noteRecord.startsLine(to) && !text.slice(firstEnd, to).includes('^[') ? to : at
}

/** Whether the part may end at `to`, where a later pass ended behind `end`: not at the end of the content. */
function goesOnTo(state: InlineState, mark: ScanMark, end: number, to: number): boolean {
  if (to === state.end) {
    if (state.stoppedShort) state.shortReadsLeft -= to - mark.pos
    return false
  }
  if (!state.stoppedShort || state.images.partsInNotes) {
    state.firstEnd = firstReadsTo(state, to)
    if (state.firstEnd === NONE) {
      state.ranTo = to
      return false
    }
  }
  // The passes find the notes there ahead (`findHiddenNote`).
  state.images.caretInNote(end)
  return true
}

/** The notes up to `end` are settled, and the last pass tells later ones of its images. */
function finishNotes(state: InlineState, end: number): number {
  if (state.images.partsInNotes || state.textNotes === null) state.images.finishPass(end, state.depthPeak)
  return end
}

// So many parts may be tried once more in vain.
const VAIN_RETRIES = 8

// So often the first pass of a part reads on to where a later one ended.
const LONGER_READS = 4

/** Does what `readNotes` does, with a first pass that reads as far as the later ones. */
function readAsFar(state: InlineState, mark: ScanMark, goal: number): number {
  let end = NONE
  state.ranTo = goal
  for (let left = LONGER_READS; end === NONE && state.ranTo !== NONE && left > 0; left--) {
    const to = state.ranTo
    state.ranTo = NONE
    end = readNotes(state, mark, to)
  }
  return end
}

/** Reads the part of the content from `mark` on, at least to `goal`, and returns its end. */
function readPart(state: InlineState, mark: ScanMark, goal: number): number {
  const first = state.images.partsInNotes ? readAsFar(state, mark, goal) : readNotes(state, mark, goal)
  if (first !== NONE) return first
  // Most often a note is left open there, and the part takes the rest of the content.
  const whole = readNotes(state, mark, state.end)
  if (!state.images.inParts || !state.images.partsInNotes || goal >= whole || state.retriesLeft === 0) return whole
  // That read may tell that the note stays open. It does so only until a `%%` behind the note is settled.
  const again = readNotes(state, mark, goal)
  if (again !== NONE && again < whole) return again
  state.retriesLeft--
  return again === NONE ? readNotes(state, mark, state.end) : again
}

/**
 * Reads the part from `mark` on until its percent signs are settled (C2-I-074), or a `careful` part passes its bound, and
 * returns its end.
 */
function settlePart(state: InlineState, mark: ScanMark, goal: number, careful: boolean): number {
  for (;;) {
    const before = state.charactersRead
    const end = readPart(state, mark, goal)
    if (!state.images.unsettled || !state.images.settles(readEnd(state, mark.pos, end, before))) return end
    if (careful && state.images.gaveUp) return end
  }
}

// The scan may read each character of a part this often. What a part takes beyond that, where an opener looks far ahead
// for its closer and then ends near, comes out of an allowance of the content: `FREE_AHEAD` characters and
// `READS_AHEAD` times its length. Once it is used up, the rest of the content is one part.
const READS_OF_PART = 64
const FREE_AHEAD = 1 << 14
const READS_AHEAD = 8

/**
 * Reads the content from `mark` on as one part. Returns whether that used up the bound on its reads and left percent signs
 * to settle.
 */
function exceedsReads(state: InlineState, mark: ScanMark): boolean {
  const { images, end } = state
  for (;;) {
    const before = state.charactersRead
    readPart(state, mark, end)
    if (!images.unsettled) return false
    const read = readEnd(state, mark.pos, end, before)
    // A comment takes the rest of a cell, so nothing behind it is left to settle.
    if (!state.cell && images.isLastRead(read)) return images.attempts || images.startPart()
    if (!images.settles(read)) return false
  }
}

// The careful parts may read each character this often, so that taking them back stays cheap.
const READS_OF_CAREFUL_PART = 16

/** Ends a part at `mark`, and records its notes that are text: what is settled behind may close one after all. */
function endPartAt(state: InlineState, mark: ScanMark): void {
  state.images.endPart(mark.pos)
  if (mark.pos < state.end) state.textNotes?.collect(state.endedInNotes)
}

/**
 * Reads the content from `mark` on in parts, so that the bound on the reads of one part does not depend on what stands in
 * front of it. What is settled by then stays. Returns whether it came to the end: careful parts stop where one passes its bound or all
 * of them the allowance, and `closed` is then the end of the last one behind which nothing was open.
 */
function readInParts(state: InlineState, mark: ScanMark, closed: ScanMark | null = null): boolean {
  const { images, end } = state
  images.readInParts()
  const careful = closed !== null
  const readsOfPart = careful ? READS_OF_CAREFUL_PART : READS_OF_PART
  let goal = 0
  let ahead = FREE_AHEAD + READS_AHEAD * end
  while (mark.pos < end) {
    const { pos } = mark
    const before = state.charactersRead - images.aside
    const to = settlePart(state, mark, goal, careful)
    if ((careful && images.gaveUp) || images.stopped) return false
    mark.save(state, to)
    if (careful && roomLeft(state) === DEPTH_CAP) closed.save(state, to)
    endPartAt(state, mark)
    ahead -= Math.max(0, state.charactersRead - images.aside - before - readsOfPart * (mark.pos - pos))
    if (ahead < 0) {
      if (careful) return false
      goal = end
    }
  }
  return true
}

/**
 * Where a part ended in a note, reads the content once more as a whole and settles what that shows outside an image.
 * Returns whether each of those notes is text then: a `%%` that was settled behind one may close it after all, and then
 * what the parts settled inside it does not hold.
 */
function confirmsNotes(state: InlineState): boolean {
  const { endedInNotes, passNotes } = state
  if (endedInNotes.length === 0) return true
  state.images.startPart()
  settlePart(state, START, state.end, false)
  return endedInNotes.every((start) => (passNotes.get(start) ?? NONE) === NONE)
}

/**
 * Reads the content. Where its percent signs take too many reads, it goes on in parts: first as carefully as the attempt
 * that was open then, and where that takes too many reads too, less carefully. Returns where the part starts that would
 * need a guess, unless `mayGuess`, or null.
 */
function readInReads(state: InlineState): ScanMark | null {
  const { images, end } = state
  let mark = new ScanMark()
  if (!exceedsReads(state, mark)) return null
  if (images.attempts) {
    images.startCarefulParts()
    const closed = new ScanMark()
    if (readInParts(state, mark, closed) || mark.pos === end) return null
    mark = closed
    images.endCarefulParts(mark.pos)
    if (!exceedsReads(state, mark)) return null
  }
  return readInParts(state, mark) ? null : mark
}

/** Reads the content from its start on, with no part that ends in a note. */
function readAnew(state: InlineState, mayGuess: boolean): ScanMark | null {
  const { images } = state
  images.partsInNotes = false
  images.mayGuess = mayGuess
  images.reset(state.text)
  forgetContent(state)
  return readInReads(state)
}

/**
 * Goes on from `mark`, where the read before would have to guess, with parts that may end in notes which stay open.
 * Returns whether that leaves no guess, or less than half of the text that the read before would guess in.
 */
function readsFurther(state: InlineState, mark: ScanMark): boolean {
  const { images, end } = state
  const unread = end - images.guessedFrom
  const guessesLess = (): boolean => 2 * (end - images.guessedFrom) < unread
  images.goOnInNotes()
  forgetReads(state)
  readInParts(state, mark)
  return guessesLess() && confirmsNotes(state) && guessesLess()
}

/** Reads the content. Parts that end in notes take over only where the allowance does not last without them. */
function readContent(state: InlineState): void {
  const mark = readAnew(state, state.cell)
  if (mark !== null && !readsFurther(state, mark)) readAnew(state, true)
}

/** The end of a read of `[from, to)` that started when the scan had read `before` characters. */
function readEnd(state: InlineState, from: number, to: number, before: number): ReadEnd {
  return {
    from, to,
    textEnd: (at) => commentTextEnd(state, at), room: DEPTH_CAP - state.depthPeak - 1,
    refused: state.refusedFrom, read: state.charactersRead - before,
  }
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
  readContent(state)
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
