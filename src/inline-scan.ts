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
import { FirstMark } from './first-mark.ts'
import { roomLeft } from './inline-depth.ts'
import { NoteAside } from './note-aside.ts'
import { NoteWalk, type Passes } from './note-walk.ts'
import { firstAbove } from './open-entries.ts'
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

/** A pass starts at `pos` in parts that may end in notes. The first one tells the parts behind of all brackets there. */
function startOpened(state: InlineState, pos: number): void {
  if (state.closedNotes === null) state.noteRecord.startOpened(pos, state.end, state.bracketDepth, roomLeft(state))
}

/** That pass ended at `pos`. */
function finishOpened(state: InlineState, pos: number): void {
  if (pos === state.end && state.closedNotes === null) state.noteRecord.finishOpened(state.text, state.depthPeak)
}

/** Sets the state back to `mark`, or for a first pass that goes on, to where it stood. */
function resetScan(state: InlineState, mark: ScanMark, from: FirstMark | null): void {
  if (from === null) mark.restore(state)
  else from.goOn(state, mark)
  state.images.startPass((from ?? mark).openers)
  state.mark = mark
  state.passNotes.clear()
  state.noteInNote = false
  state.noteMayClose = false
  state.noteRecord.on = false
  if (state.images.partsInNotes) startOpened(state, (from ?? mark).pos)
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
  state.labelCloserAt = NONE
  forgetReads(state)
}

/** The notes of the content have their whole allowance again, and nothing is known of them. */
function forgetReads(state: InlineState): void {
  state.ownReadsLeft = FREE_OWN_READS + OWN_READS * state.end
  state.shortReadsLeft = state.end
  // Other reads forget the notes of the last one themselves.
  if (state.images.partsInNotes) state.noteRecord.forget()
  state.endedInNotes.length = 0
  state.retriesLeft = VAIN_RETRIES
  state.walked = 0
  state.spanTo = NONE
  state.walks = false
}

/** Whether no note that may close is open at `pos`, and no note that is text spans it or may still close behind it. */
function outsideNotes(state: InlineState, pos: number): boolean {
  if (state.notesOpen > 0 || state.textNotes === null) return state.notesOpen === 0
  return state.images.partsInNotes && !state.noteMayClose && !state.textNotes.covers(pos)
}

/**
 * Whether a part ends at `pos`: nothing behind it changes how the text in front reads, and the part holds something that
 * took or may take another read.
 */
function endsPart(state: InlineState, pos: number): boolean {
  if (pos < state.hiddenTo || state.images.undecidedAt(pos) || !outsideNotes(state, pos)) return false
  return state.images.unsettledBefore(pos) || state.images.settledBefore(pos) || state.caretInNote || state.closedNotes !== null
}

/** Whether a part ends at the line start `pos` with images open that an earlier read tells to leave a `%%` in front out. */
function endsInImages(state: InlineState, pos: number): boolean {
  return state.images.undecidedAt(pos) && outsideNotes(state, pos) && state.images.staysLoose(pos)
}

/** Whether the first pass may stop at the line start `pos` in notes that an earlier read tells to stay open there. */
function endsInNotes(state: InlineState, pos: number): boolean {
  if (state.closedNotes !== null || state.notesOpen === 0 || !state.images.partsInNotes) return false
  if (!state.noteRecord.staysOpened(pos, roomLeft(state))) return false
  state.caretInNote = true
  return true
}

/**
 * Whether the first pass may stop at a line start in an open note that holds a caret pair: the next pass reads that note
 * anew, and where it closes there, it does not matter what the first pass would have found behind.
 */
function stopsShort(state: InlineState): boolean {
  return state.closedNotes === null && state.caretInNote && state.notesOpen > 0 && state.shortReadsLeft > 0
}

/** Whether the pass may stop at the line start `pos`, at `goal` or behind it. */
function stopsAtLine(state: InlineState, pos: number, goal: number): boolean {
  if (pos < goal) return false
  if (pos < state.hiddenTo) return false
  return endsInImages(state, pos) || endsInNotes(state, pos) || stopsShort(state)
}

/** Reads on from `mark` to the first end of a part at `goal` or behind it, or to the end, and returns the offset there. */
function scanPass(state: InlineState, mark: ScanMark, goal: number): number {
  resetScan(state, mark, null)
  const to = scanFrom(state, mark.pos, goal, NONE)
  if (state.images.partsInNotes) finishOpened(state, to)
  return to
}

/**
 * The first pass goes on `from` where it stood. It leaves the end of the part to the later ones, so it stops at `goal`
 * once at most `mostNotes` notes are open.
 */
function scanFirst(state: InlineState, mark: ScanMark, goal: number, from: FirstMark, mostNotes: number): number {
  resetScan(state, mark, from)
  const to = scanFrom(state, from.pos, goal, mostNotes)
  finishOpened(state, to)
  return to
}

function endsPass(state: InlineState, pos: number, mostNotes: number): boolean {
  return state.notesOpen <= mostNotes || endsPart(state, pos)
}

function scanFrom(state: InlineState, start: number, goal: number, mostNotes: number): number {
  const { text, end } = state
  let pos = start
  while (pos < end && !(pos >= goal && endsPass(state, pos, mostNotes))) {
    const code = text.charCodeAt(pos)
    if (code >= ASCII) {
      state.bidi ||= code >= BIDI_FIRST && code <= BIDI_LAST && isBidiControl(code)
      pos++
    } else if (STARTS_TOKEN[code] === 1) {
      const next = SCANNERS[code]!(state, pos)
      // C2-H-172: what a scanner stepped over can still end up as text.
      if (next > pos + 1) state.bidi ||= holdsBidiControl(text, pos + 1, next)
      pos = next
      if (code === LF && stopsAtLine(state, pos, goal)) break
    } else {
      pos++
    }
  }
  state.charactersRead += pos - start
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
      noteRecord.finish(state.text)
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
  if (state.images.partsInNotes) state.hiddenTo = Math.max(state.hiddenTo, close + 1)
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
    if (rest !== null) noteRecord.join(state.text, at, rest)
    else if (!closed) noteRecord.finish(state.text)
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
 * later pass ran on past the first: then the first one has to read that far too, unless it stopped short of a part's end.
 */
function readNotes(state: InlineState, mark: ScanMark, goal: number, again = false): number {
  const { images, noteRecord } = state
  if (images.partsInNotes) noteRecord.holdBehind(Math.max(images.startSettling(again), images.unsureTo))
  else noteRecord.forget()
  images.startRead(again)
  state.closedNotes = null
  state.textNotes = null
  state.hiddenTo = 0
  state.caretInNote = false
  if (images.partsInNotes) return readNotesFurther(state, mark, goal)
  const end = scanPass(state, mark, goal)
  return state.caretInNote ? settleNotes(state, mark, end) : finishNotes(state, end)
}

/** Settles the notes behind `mark` where the first pass ended at `first`, and returns what `readNotes` does. */
function settleNotes(state: InlineState, mark: ScanMark, first: number): number {
  const short = first < state.end && state.notesOpen > 0
  let end = first
  // A note that first formed in the last pass and holds a note is read once more, with the caret pairs in it as text.
  for (let pass = 0; pass < MAX_NOTE_PASSES + (state.noteInNote ? 1 : 0); pass++) {
    if (!narrowsNotes(state)) return finishNotes(state, end)
    const to = scanPass(state, mark, end)
    if (to > end) {
      if (!short) return NONE
      if (to === state.end) {
        state.shortReadsLeft -= to - mark.pos
        return NONE
      }
      state.images.caretInNote(end)
    }
    end = to
  }
  return short ? NONE : end
}

/** The notes up to `end` are settled, and the last pass tells later ones of its images. */
function finishNotes(state: InlineState, end: number): number {
  if (!state.images.inParts) return end
  if (state.images.partsInNotes || state.textNotes === null) state.images.finishPass(end, state.depthPeak)
  if (end === state.end) state.spanTo = state.textNotes?.lastSpan ?? NONE
  return end
}

/** How the first pass stands. Most contents need no such mark, so the first one that does makes it. */
function firstPassOf(state: InlineState): FirstMark {
  return state.firstPass ??= new FirstMark()
}

/**
 * The first pass ended at `end`: the later ones start from the notes that it read, and it may go on from there. A part ends
 * in a note only as long as no comment behind it lets the first pass close that note: else the note spans the part, which
 * has to be read again with other caret pairs, so the reads in parts stop.
 */
function keepFirst(state: InlineState, mark: ScanMark, notes: Map<number, number>, end: number): void {
  const { endedInNotes } = state
  for (const [start, close] of state.passNotes) {
    notes.set(start, close)
    if (start >= mark.pos || close === NONE) continue
    if (endedInNotes[firstAbove(endedInNotes, start) - 1] === start) state.images.stopped = true
  }
  const firstPass = firstPassOf(state)
  firstPass.save(state, end)
  firstPass.met = state.images.met
}

/**
 * Does what `readNotes` does for parts that may end in notes. The first pass goes on from where it stood at the end of
 * the part in front, and then as far as the later ones come, so that each reads what it would in the whole content.
 */
function readNotesFurther(state: InlineState, mark: ScanMark, goal: number): number {
  const { images } = state
  const { first } = mark
  const notes = new Map<number, number>()
  // The later passes may stand in an image that this one closed, and the other way round, from the start of the part on.
  if (first !== null) images.caretInNote(mark.pos - 1)
  const least = Math.max(goal, mark.pos + 1)
  let end = first === null ? scanPass(state, mark, least) : scanFirst(state, mark, least, first, 0)
  state.wentOn = first !== null || state.caretInNote
  if (!state.wentOn) return finishNotes(state, end)
  keepFirst(state, mark, notes, end)
  for (let left = LONGER_READS; left > 0; left--) {
    images.startPasses()
    const to = narrowNotes(state, mark, end, new Map(notes))
    if (to === NONE) return NONE
    const { pos, met } = firstPassOf(state)
    if (to < pos && met >= to) {
      // The first pass met a `%%` behind that may yet be a comment, so the later ones go on to where it stands.
      end = pos
      images.dropPasses()
      continue
    }
    if (to <= pos && staysAsRead(state) && readsOnAlike(state, to)) return finishNotes(state, to)
    images.dropPasses()
    end = readFirstOn(state, mark, to, notes)
  }
  return NONE
}

/**
 * The later passes ended at `to`: the first one goes on up to there, or where it stands there and a note that it left open
 * is text, to where that note closes or is known to stay open. Returns how far the later ones have to come next.
 */
function readFirstOn(state: InlineState, mark: ScanMark, to: number, notes: Map<number, number>): number {
  const firstPass = firstPassOf(state)
  const ahead = to > firstPass.pos
  state.closedNotes = null
  state.textNotes = null
  state.caretInNote = false
  const end = scanFirst(state, mark, ahead ? to : firstPass.pos + 1, firstPass, ahead ? Infinity : 0)
  keepFirst(state, mark, notes, end)
  return ahead ? to : end
}

/** Runs the later passes from the notes that the first one read, and returns their end, or NONE where they settle nothing. */
function narrowNotes(state: InlineState, mark: ScanMark, goal: number, notes: Map<number, number>): number {
  state.closedNotes = notes
  state.textNotes = null
  state.hiddenTo = 0
  let end = goal
  for (let pass = 0; pass < MAX_NOTE_PASSES + (state.noteInNote ? 1 : 0); pass++) {
    end = scanPass(state, mark, end)
    if (!narrowsNotes(state)) return end
  }
  return NONE
}

/** Whether each note that is text and that the first pass still leaves open stays open in it: else it spans what it closes over. */
function staysAsRead(state: InlineState): boolean {
  const { textNotes, noteRecord, end } = state
  const firstPass = firstPassOf(state)
  if (textNotes === null || firstPass.pos === end) return true
  if (!firstPass.hasOpenNote(textNotes)) return true
  return noteRecord.staysOpened(firstPass.pos, firstPass.room, firstPass.above)
}

/**
 * Whether the notes behind the part that ends at `to` are those of the earlier read which told that the images open there
 * form nothing. Near the depth limit that depends on how the first pass stands.
 */
function readsOnAlike(state: InlineState, to: number): boolean {
  if (to > state.spanTo || to === state.end || !state.images.undecidedAt(to)) return true
  const { pos, depth, room } = firstPassOf(state)
  return pos === state.end || state.noteRecord.openedReadsOn(pos, depth, room)
}

// So many parts may be tried once more in vain.
const VAIN_RETRIES = 8

// So often the first pass of a part reads on to where a later one ended.
const LONGER_READS = 4

/**
 * Does what `readPart` does for parts that may end in notes. A read that comes to the end of the content may tell that a
 * note stays open, so that the part ends near its `goal` after all.
 */
function readPartFurther(state: InlineState, mark: ScanMark, goal: number): number {
  const { end } = state
  const first = readNotes(state, mark, goal)
  if (first !== NONE && first < end) return first
  const whole = first === NONE ? readNotes(state, mark, end, true) : first
  if (goal >= end || state.textNotes === null || state.retriesLeft === 0 || state.images.settledIn(whole)) return whole
  const again = readNotes(state, mark, goal, true)
  if (again !== NONE && again < end) return again
  state.retriesLeft--
  return again === NONE ? readNotes(state, mark, end, true) : again
}

/** Reads the part of the content from `mark` on, at least to `goal`, and returns its end. */
function readPart(state: InlineState, mark: ScanMark, goal: number): number {
  if (state.images.partsInNotes) return readPartFurther(state, mark, goal)
  const end = readNotes(state, mark, goal)
  // Most often a note is left open there, and the part takes the rest of the content.
  return end === NONE ? readNotes(state, mark, state.end) : end
}

const PASSES: Passes = { reset: resetScan, step }

/** Where the last read of the part from `mark` on settled a `%%` inside a note that closes, settles more of them in there. */
function walkNote(state: InlineState, mark: ScanMark): void {
  if (!state.images.partsInNotes || !state.images.settledShown || state.closedNotes === null) return
  const at = state.images.settledNow
  for (const [start, end] of state.passNotes) {
    if (start < at && at < end) {
      new NoteWalk(state, PASSES, start).walk(mark)
      return
    }
  }
}

/**
 * Settles the first `%%` that the passes of the part read in an atom and that stands in no image, where the pass in which the
 * first open note is still open shows it as text. Returns whether there was one. Where that takes too many reads, they stop.
 */
function settlesHidden(state: InlineState, mark: ScanMark, end: number, before: number): boolean {
  const { images, endedInNotes, textNotes } = state
  if (!images.partsInNotes) return false
  const note = Math.min(endedInNotes[0] ?? Infinity, textNotes?.first ?? Infinity)
  if (note === Infinity) return false
  const unshown = images.unshown(Math.max(mark.pos, note + 1), end)
  const last = unshown.at(-1)
  if (last === undefined) return false
  const shown = (state.aside ??= new NoteAside()).read(state, step, mark, note, last)
  const at = unshown.find((one) => shown.has(one))
  return at !== undefined && images.settlesHidden(at, readEnd(state, mark.pos, end, before))
}

/**
 * Reads the part from `mark` on until its percent signs are settled (C2-I-074), or a `careful` part passes its bound, and
 * returns its end.
 */
function settlePart(state: InlineState, mark: ScanMark, goal: number, careful: boolean): number {
  for (;;) {
    const before = state.charactersRead
    const end = readPart(state, mark, goal)
    // Notes that the passes did not settle leave the part to a guess.
    if (end === NONE) state.images.stopped = true
    if (state.images.stopped) return end
    if (settlesHidden(state, mark, end, before)) continue
    if (state.images.stopped) return end
    if (!state.images.unsettled || !state.images.settles(readEnd(state, mark.pos, end, before))) return end
    if (careful && state.images.gaveUp) return end
    walkNote(state, mark)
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

/**
 * Ends a part at `mark`, keeps how the first pass stood there, and records its notes that are text: what is settled behind
 * may close one after all.
 */
function endPartAt(state: InlineState, mark: ScanMark): void {
  state.images.endPart(mark.pos)
  if (!state.images.partsInNotes) return
  const { first } = mark
  mark.first = state.wentOn ? firstPassOf(state) : null
  if (state.wentOn) state.firstPass = first
  if (mark.pos === state.end) return
  const endedBefore = state.endedInNotes.length > 0
  state.textNotes?.collect(state.endedInNotes)
  if (endedBefore) return
  if (state.endedInNotes.length === 0) (mark.onSide ??= new FirstMark()).save(state, mark.pos)
  else (state.aside ??= new NoteAside()).endPart(mark.onSide, state.closedNotes?.keys() ?? [])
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
  // A walk may settle percent signs far behind its part. The reads that took count for the text up to there, once.
  let counted = mark.pos
  while (mark.pos < end) {
    const before = state.charactersRead - images.aside - state.walked
    const to = settlePart(state, mark, goal, careful)
    if ((careful && images.gaveUp) || images.stopped) return false
    mark.save(state, to)
    if (careful && roomLeft(state) === DEPTH_CAP) closed.save(state, to)
    const reached = images.partsInNotes ? Math.max(counted, mark.pos, images.settledTo) : mark.pos
    endPartAt(state, mark)
    ahead -= Math.max(0, state.charactersRead - images.aside - state.walked - before - readsOfPart * (reached - counted))
    counted = reached
    if (ahead >= 0) continue
    images.stopped = !careful && !images.mayGuess
    if (careful || images.stopped) return false
    goal = end
  }
  return true
}

/**
 * Reads the content. Where its percent signs take too many reads, it goes on in parts: first as carefully as the attempt
 * that was open then, and where that takes too many reads too, less carefully.
 */
function readInReads(state: InlineState): void {
  if (!exceedsReads(state, START)) return
  const { images, end } = state
  let mark = new ScanMark()
  if (images.attempts) {
    images.startCarefulParts()
    const closed = new ScanMark()
    if (readInParts(state, mark, closed) || mark.pos === end) return
    mark = closed
    images.endCarefulParts(mark.pos)
    if (!exceedsReads(state, mark)) return
  }
  readInParts(state, mark)
}

/** Reads the content from its start on, and returns whether that takes no guess, unless `mayGuess`. */
function readAnew(state: InlineState, partsInNotes: boolean, mayGuess: boolean): boolean {
  const { images } = state
  images.reset(state.text)
  images.partsInNotes = partsInNotes
  images.mayGuess = mayGuess
  state.noteRecord.tellsWorst = partsInNotes
  forgetContent(state)
  if (partsInNotes) return readInParts(state, new ScanMark()) && confirmsNotes(state)
  readInReads(state)
  return !images.stopped
}

/**
 * Reads the content once more as a whole, as if nothing were known of its notes. Returns whether that leaves nothing to
 * settle and each note that a part ended in is text: a `%%` that was settled behind one may close it after all, and then
 * what the parts settled inside it does not hold. Nor does what they settled behind a `%%` that only this read meets.
 */
function confirmsNotes(state: InlineState): boolean {
  const { endedInNotes, passNotes, images } = state
  images.startPart()
  images.forgetSigns()
  state.noteRecord.forget()
  settlePart(state, START, state.end, false)
  return !images.stopped && images.settledTo < 0 && endedInNotes.every((start) => (passNotes.get(start) ?? NONE) === NONE)
}

/**
 * Reads the content. Where its percent signs would take a guess, it is read in parts that may end in notes which stay
 * open, and that counts only where it takes no guess at all.
 */
function readContent(state: InlineState): void {
  if (!readAnew(state, false, state.cell) && !readAnew(state, true, false)) readAnew(state, false, true)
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
