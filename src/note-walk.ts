// C2-I-074 with C2-I-089: the `%%` inside a note that closes for now. One that becomes a comment may take the closer of
// the note away, and then the note closes further out. Reading the whole part again for each of them costs the square of
// its length, so they are settled from inside the note, in the order in which the reads of the part would settle them.
import type { InlineState } from './inline-state.ts'
import { NONE, OPEN_FOOTNOTE, TOKEN_A, TOKEN_START } from './inline-state.ts'
import { FirstMark } from './first-mark.ts'
import { roomLeft } from './inline-depth.ts'
import { BRACE_CLOSE, COLON, LF } from './chars.ts'
import { ScanMark } from './scan-mark.ts'
import type { TextNotes } from './text-notes.ts'

/** What the scan lends to the walk. */
export interface Passes {
  /** Sets the state back to `mark`, or for a first pass that goes on, to where it stood. */
  reset: (state: InlineState, mark: ScanMark, from: FirstMark | null) => void
  /** Reads the token or the character at `pos` and returns the offset behind it. */
  step: (state: InlineState, pos: number) => number
}

// The walk may read each character that it passes this often, and so many characters besides.
const READS_OF_WALK = 48
const FREE_IN_WALK = 1 << 12
// The most notes in front that the walk checks at each step.
const MOST_IN_FRONT = 16

export class NoteWalk {
  private readonly state: InlineState
  private readonly passes: Passes
  /** The note, and the notes that the last read of the part left as text in front of it. */
  private readonly note: number
  private readonly inFront: number[] = []
  /** Those of them that never closed in the first pass. */
  private readonly unclosed: number[] = []
  /** What the last read of the part settled about the notes. */
  private readonly closedNotes: Map<number, number>
  private readonly textNotes: TextNotes | null
  /** Where the next pass inside the note starts, with no `%%` in front that is not settled, and the next such place. */
  private mark = new ScanMark()
  private next = new ScanMark()
  /** The same for the pass in which every caret pair opens. */
  private first = new FirstMark()
  private nextFirst = new FirstMark()
  /** The last place that this pass came to in front of the other one's mark: its next mark is made there. */
  private firstTo = NONE

  constructor(state: InlineState, passes: Passes, note: number) {
    this.state = state
    this.passes = passes
    this.note = note
    this.closedNotes = state.closedNotes ?? new Map<number, number>()
    this.textNotes = state.textNotes
  }

  /**
   * Settles `%%` inside the note as long as it closes and nothing in front of it depends on them. The part starts at
   * `start`, and its last read settled a `%%` inside the note.
   */
  walk(start: ScanMark): void {
    const { state } = this
    if (!this.enter(start)) return
    const from = state.charactersRead
    while (state.charactersRead - from <= FREE_IN_WALK + READS_OF_WALK * (this.mark.pos - this.note)) {
      const at = this.firstOutside()
      if (at === NONE || !this.goOn(at)) break
      state.images.settleInNote(at)
    }
    state.noteRecord.on = false
    this.mark.restore(state)
  }

  /** Reads up to the note, in the first pass and in the last one, and returns whether the walk may start there. */
  private enter(start: ScanMark): boolean {
    const { state, passes, note } = this
    for (const at of this.textNotes?.startsIn(start.pos, note) ?? []) this.inFront.push(at)
    this.unclosed.push(...this.inFront.filter((at) => this.textNotes?.wasUnclosed(at) === true))
    if (this.inFront.length > MOST_IN_FRONT || !state.noteRecord.keepInFront(this.inFront, note)) return false
    const from = start.first
    if (from !== null && from.pos > note) return false
    this.readAs(null, null)
    passes.reset(state, start, from)
    const first = this.readTo(from?.pos ?? start.pos, note)
    this.first.save(state, first)
    this.readAs(this.closedNotes, this.textNotes)
    passes.reset(state, start, null)
    if (this.readTo(start.pos, note) !== note || state.notesOpen > 0) return false
    this.mark.save(state, passes.step(state, note))
    return state.notesOpen === 1
  }

  private readAs(closedNotes: Map<number, number> | null, textNotes: TextNotes | null): void {
    this.state.closedNotes = closedNotes
    this.state.textNotes = textNotes
  }

  private readTo(from: number, to: number): number {
    let pos = from
    while (pos < to) pos = this.passes.step(this.state, pos)
    this.state.charactersRead += pos - from
    return pos
  }

  /** The first `%%` in the note that is to be settled, or NONE where there is none or the reading of the part may change. */
  private firstOutside(): number {
    const { state } = this
    const close = this.readNote()
    if (close === NONE) return NONE
    const formed = state.images.takeFormed()
    if (this.mark.openers > 0 && !this.outerStayOpen(close)) return NONE
    if (!this.readFirst(close)) return NONE
    return state.images.firstOutside(formed, close)
  }

  /** Reads the note from the mark on, and returns the offset of its closer, or NONE where it stays open. */
  private readNote(): number {
    const { state, note, mark, passes } = this
    const { images, noteRecord } = state
    images.startRead()
    images.caretInNote(note)
    this.readAs(this.closedNotes, this.textNotes)
    passes.reset(state, mark, null)
    state.notesOpen = 1
    state.passNotes.set(note, NONE)
    noteRecord.resume(mark.pos, state.end)
    this.next.pos = NONE
    let pos = mark.pos
    while (pos < state.end && state.notesOpen > 0) {
      const breaks = state.text.charCodeAt(pos) === LF
      pos = passes.step(state, pos)
      if (!breaks || images.hasLoose) continue
      this.next.save(state, pos)
      state.mark = this.next
    }
    state.charactersRead += pos - mark.pos
    const close = state.passNotes.get(note) ?? NONE
    if (close === NONE) return NONE
    return noteRecord.inFrontStayOpen(close) ? close : NONE
  }

  /** Whether no image that is open around the note, which closed at `close`, forms behind it. */
  private outerStayOpen(close: number): boolean {
    const { state } = this
    const lineEnd = state.text.indexOf('\n', close)
    if (lineEnd < 0) return this.closesNothing(close, state.end)
    if (state.text.slice(close, lineEnd).includes('^')) return false
    this.readTo(close + 1, lineEnd + 1)
    return state.images.outerStayOpen()
  }
  private closesNothing(from: number, to: number): boolean {
    return !this.state.text.slice(from + 1, to).includes(']')
  }

  /**
   * Reads on in the pass in which every caret pair opens, until it is behind `close`. Returns whether the notes in front
   * stay open there.
   */
  private readFirst(close: number): boolean {
    const { state, passes, first, next } = this
    const base = next.pos === NONE ? this.mark : next
    this.readAs(null, null)
    passes.reset(state, base, first)
    const { firstTo } = this
    this.nextFirst.pos = NONE
    let pos = first.pos
    while (pos < state.end && !this.mayStop(pos, close)) {
      if (pos === firstTo && pos > first.pos) this.nextFirst.save(state, pos)
      if (pos <= base.pos && this.mayStart(pos)) this.firstTo = pos
      pos = passes.step(state, pos)
    }
    state.charactersRead += pos - first.pos
    if (pos === state.end) state.noteRecord.finishOpened(state.text)
    return this.openedStay(pos)
  }

  /** Whether that pass may end at `pos`, where the record of the last one tells the rest. */
  private mayStop(pos: number, close: number): boolean {
    return pos > close && (this.unclosed.length === 0 || this.state.noteRecord.openedMeets(pos))
  }

  /** Whether a pass may start at `pos`: nothing that it reads looks back at a token in front. */
  private mayStart(pos: number): boolean {
    const before = this.state.text.charCodeAt(pos - 1)
    return before !== BRACE_CLOSE && before !== COLON
  }

  private openedStay(pos: number): boolean {
    const { state, unclosed: open } = this
    if (open.length === 0) return true
    if (open.some((at) => (state.passNotes.get(at) ?? NONE) !== NONE)) return false
    if (pos >= state.end) return true
    return state.noteRecord.openedStays(pos, state.bracketDepth, this.aboveLast(open), roomLeft(state))
  }

  /** How many brackets are open above the last of the notes `open`. */
  private aboveLast(open: readonly number[]): number {
    const { brackets, bracketDepth, tokens } = this.state
    const last = open.at(-1) ?? NONE
    let above = 0
    for (let at = bracketDepth - 1; at >= 0; at--) {
      const token = brackets[at] ?? 0
      if (tokens[token + TOKEN_A] === OPEN_FOOTNOTE && tokens[token + TOKEN_START] === last) break
      above++
    }
    return above
  }

  /** The `%%` at `at` is settled next: the passes start behind what stands in front of it. Returns whether they can. */
  private goOn(at: number): boolean {
    if (at < this.mark.pos) return false
    if (this.next.pos !== NONE) {
      if (this.next.pos > at) return false
      const { mark } = this
      this.mark = this.next
      this.next = mark
    }
    if (this.nextFirst.pos !== NONE && this.nextFirst.pos <= at) {
      const { first } = this
      this.first = this.nextFirst
      this.nextFirst = first
    }
    return this.first.pos <= at
  }
}
