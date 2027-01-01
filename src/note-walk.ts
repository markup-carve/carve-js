// C2-I-074 with C2-I-089: the `%%` inside a note that closes for now. One that becomes a comment may take the closer of
// the note away, and then the note closes further out. Reading the whole part again for each of them costs the square of
// its length, so they are settled from inside the note, in the order in which the reads of the part would settle them.
import type { InlineState } from './inline-state.ts'
import { NONE, OPEN_FOOTNOTE, TOKEN_A, TOKEN_START } from './inline-state.ts'
import { FirstMark } from './first-mark.ts'
import { scanFootnoteOpen } from './inline-brackets.ts'
import { roomLeft } from './inline-depth.ts'
import { BRACE_CLOSE, COLON, LF } from './chars.ts'
import { firstAbove } from './open-entries.ts'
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
// A note is followed so far behind its last closer, and so many times its length up to there. One that stays open would be
// read to the end of the content for nothing.
const FREE_BEHIND = 1 << 9
const LENGTHS_BEHIND = 4
// The most notes in front that the walk checks at each step.
const MOST_IN_FRONT = 16

/** A pass beside the one in the note: where it starts next. */
class Trail {
  mark = new FirstMark()
  next = new FirstMark()
  /** The last place that the pass came to in front of the mark in the note: its next mark is made there. */
  goal = NONE

  /** The `%%` at `at` is settled next. */
  advance(at: number): void {
    const { mark, next } = this
    if (next.pos === NONE || next.pos > at) return
    this.mark = next
    this.next = mark
  }
}

/** Whether a pass may start at `pos`: nothing that it reads looks back at a token in front. */
function mayStart({ text }: InlineState, pos: number): boolean {
  const before = text.charCodeAt(pos - 1)
  return before !== BRACE_CLOSE && before !== COLON
}

export class NoteWalk {
  private readonly state: InlineState
  private readonly passes: Passes
  /** The note, and the notes that the last read of the part left as text in front of it. */
  private readonly note: number
  private readonly inFront: number[] = []
  /** Those of them that never closed in the first pass. */
  private readonly unclosed: number[] = []
  /** Where the note closed last. */
  private closer: number
  /** What the last read of the part settled about the notes. */
  private readonly closedNotes: Map<number, number>
  private readonly textNotes: TextNotes | null
  /** Where the next pass inside the note starts, with no `%%` in front that is not settled, and the next such place. */
  private mark = new ScanMark()
  private next = new ScanMark()
  /** The same for the first pass, in which every caret pair opens. */
  private readonly first = new Trail()
  /** Where the first pass does not open the note, it closes only if it does with its caret pairs open, as `hidden` tells. */
  private readonly hidden = new Trail()
  private isHidden = false
  /** The notes that this pass opened in the note. */
  private inHidden: number[] = []
  /** How many image openers are open around the note. */
  private around = 0
  /** Where images are open around the note, the line start behind it that the passes read on to, or NONE. */
  private behind = NONE
  /** The notes that the first pass opened behind the start of the note, in their order. */
  private readonly opened: number[] = []

  constructor(state: InlineState, passes: Passes, note: number) {
    this.state = state
    this.passes = passes
    this.note = note
    this.closer = state.passNotes.get(note) ?? note
    this.closedNotes = state.closedNotes ?? new Map<number, number>()
    this.textNotes = state.textNotes
  }

  /**
   * Settles `%%` inside the note as long as it closes and nothing in front of it depends on them. The part starts at
   * `start`, and its last read settled a `%%` inside the note.
   */
  walk(start: ScanMark): void {
    const { state } = this
    const from = state.charactersRead
    state.walks = true
    if (this.mayGoOn(from) && this.enter(start)) this.settleSigns(from)
    state.walks = false
    state.walked += state.charactersRead - from
  }

  /** Whether the walk that started when the scan had read `from` characters may read on, alone and with those before it. */
  private mayGoOn(from: number): boolean {
    const { state } = this
    const read = state.charactersRead - from
    return read <= FREE_IN_WALK + READS_OF_WALK * (this.closer - this.note) &&
      state.walked + read <= FREE_IN_WALK + READS_OF_WALK * state.end
  }

  private settleSigns(from: number): void {
    const { state } = this
    while (this.mayGoOn(from)) {
      const at = this.firstOutside()
      if (at === NONE || !this.goOn(at)) break
      state.images.settleInNote(at)
    }
    state.noteRecord.on = false
    // The mark of the last pass keeps the tokens in front that an image dropped.
    state.mark?.restore(state)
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
    this.isHidden = first !== note || roomLeft(state) <= 0
    if (this.hidesInFront(start.pos)) return false
    this.first.mark.save(state, first)
    this.readAs(this.closedNotes, this.textNotes)
    passes.reset(state, start, null)
    if (this.readTo(start.pos, note) !== note || state.notesOpen > 0) return false
    this.mark.save(state, scanFootnoteOpen(state, note))
    this.around = this.mark.openers
    if (this.isHidden) this.hidden.mark.save(state, this.mark.pos)
    return state.notesOpen === 1
  }

  /**
   * Whether a note from `from` on closes in front of the walk that the first pass, which stands there, did not open. What
   * is settled behind it may open it again.
   */
  private hidesInFront(from: number): boolean {
    const { state, note, closedNotes, textNotes } = this
    return [...closedNotes.keys()].some((at) => {
      return at >= from && at < note && !state.passNotes.has(at) && textNotes?.has(at) !== true
    })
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
    if (this.isHidden && !this.readHidden()) return NONE
    const close = this.readNote()
    if (close === NONE) return NONE
    const formed = state.images.takeFormed()
    const kept = state.images.takeKept()
    this.behind = NONE
    if (this.around > 0 && !this.outerStayOpen(close)) return NONE
    if (!this.readFirst(close) || this.inHidden.some((at) => this.hasOpened(at))) return NONE
    const first = state.images.firstOutside(formed, close)
    // One that only a pass of another note shows changes how that note reads, which the records here do not tell.
    return kept[firstAbove(kept, first) - 1] === first ? first : NONE
  }

  /** Reads the note from the mark on, and returns the offset of its closer, or NONE where it stays open or that lies far behind. */
  private readNote(): number {
    const { state, note, mark, passes } = this
    const { images, noteRecord } = state
    images.startRead()
    images.startBehindNotes(Math.max(mark.pos, images.settledNow + 1), images.behindNotes)
    images.caretInNote(note)
    this.readAs(this.closedNotes, this.textNotes)
    passes.reset(state, mark, null)
    state.notesOpen = 1
    state.passNotes.set(note, NONE)
    noteRecord.resume(mark.pos, state.end)
    this.next.pos = NONE
    const end = Math.min(state.end, this.closer + FREE_BEHIND + LENGTHS_BEHIND * (this.closer - note))
    let pos = mark.pos
    while (pos < end && state.notesOpen > 0) {
      const breaks = state.text.charCodeAt(pos) === LF
      pos = passes.step(state, pos)
      if (!breaks || images.hasLoose) continue
      this.next.save(state, pos)
      state.mark = this.next
    }
    state.charactersRead += pos - mark.pos
    const close = state.passNotes.get(note) ?? NONE
    if (close === NONE) return NONE
    this.closer = close
    return noteRecord.inFrontStayOpen(close) ? close : NONE
  }

  /** Whether no image that is open around the note, which closed at `close`, forms behind it. */
  private outerStayOpen(close: number): boolean {
    const { state } = this
    const lineEnd = state.text.indexOf('\n', close)
    if (lineEnd < 0) return this.closesNothing(close, state.end)
    if (state.text.slice(close, lineEnd).includes('^')) return false
    this.behind = this.readTo(close + 1, lineEnd + 1)
    return state.images.outerStayOpen(this.note)
  }

  /** Whether no bracket closes in `(from, to)`. */
  private closesNothing(from: number, to: number): boolean {
    return !this.state.text.slice(from + 1, to).includes(']')
  }

  /**
   * Reads on in the pass in which every caret pair opens, until it is behind `close`. Returns whether the notes in front
   * stay open there.
   */
  private readFirst(close: number): boolean {
    const { state, next } = this
    this.readAs(null, null)
    const from = this.first.mark.pos
    const pos = this.readOn(this.first, next.pos === NONE ? this.mark : next, (at) => this.mayStop(at, close))
    if (pos === state.end) state.noteRecord.finishOpened(state.text, state.depthPeak)
    while ((this.opened.at(-1) ?? NONE) >= from) this.opened.pop()
    for (const at of state.passNotes.keys()) if (at >= from) this.opened.push(at)
    if (this.behind !== NONE && !this.meetsBehind(pos)) return false
    return this.openedStay(pos)
  }

  private hasOpened(note: number): boolean {
    return this.opened[firstAbove(this.opened, note) - 1] === note
  }

  /**
   * Reads the note with its caret pairs open, as the scan does ahead of a pass for a note that the first one does not
   * open. Returns whether it closes. A note inside it that the first pass opens would read in another way, so the walk
   * ends where there is one.
   */
  private readHidden(): boolean {
    const { state, note } = this
    this.readAs(new Map(), null)
    this.readOn(this.hidden, this.mark, () => (state.passNotes.get(note) ?? NONE) !== NONE)
    if ((state.passNotes.get(note) ?? NONE) === NONE) return false
    this.inHidden = [...state.passNotes.keys()].filter((at) => at !== note)
    return true
  }

  /** Reads on along `trail` until `stops`, with the tokens behind those of `base`, and returns the offset there. */
  private readOn(trail: Trail, base: ScanMark, stops: (pos: number) => boolean): number {
    const { state, passes } = this
    const { mark, goal } = trail
    passes.reset(state, base, mark)
    trail.next.pos = NONE
    let { pos } = mark
    while (pos < state.end && !stops(pos)) {
      if (pos === goal && pos > mark.pos) trail.next.save(state, pos)
      if (pos <= base.pos && mayStart(state, pos)) trail.goal = pos
      pos = passes.step(state, pos)
    }
    state.charactersRead += pos - mark.pos
    return pos
  }

  /**
   * Whether the first pass stands at `pos`, the line start behind the note, as the last one did there. Else the notes
   * behind may read in another way, and then so may the images around the note.
   */
  private meetsBehind(pos: number): boolean {
    const { state, behind } = this
    if (pos >= state.end) return true
    return pos === behind && state.noteRecord.openedStandsAt(pos, state.bracketDepth)
  }

  /** Whether that pass may end at `pos`, where the record of the last one tells the rest. */
  private mayStop(pos: number, close: number): boolean {
    if (this.behind !== NONE) return pos >= this.behind
    return pos > close && (this.unclosed.length === 0 || this.state.noteRecord.openedMeets(pos))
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
    this.first.advance(at)
    this.hidden.advance(at)
    return this.first.mark.pos <= at
  }
}
