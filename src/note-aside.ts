// C2-I-074 with C2-I-089: a read of the whole content that knows no note keeps the first open one open, and each caret pair
// behind it is an ordinary bracket then. The reads in parts know that note and skip this pass, so it is made here on the
// side where a `%%` may show only in it.
import { AltImages } from './alt-images.ts'
import type { Passes } from './note-walk.ts'
import { NoteRecord } from './note-record.ts'
import { FirstMark } from './first-mark.ts'
import { type InlineState, NONE } from './inline-state.ts'
import { DEPTH_CAP } from './inline-tables.ts'
import { ScanMark } from './scan-mark.ts'

const NO_TOKENS = new ScanMark()

// A mark saves no more open entries than the depth limit lets in.
const MOST_OPEN = 2 * DEPTH_CAP

/**
 * What a pass on the side writes to in place of what the scan holds. The memory is kept for the next one.
 *
 * A part starts where the scan stands between two tokens, but this pass may be in the middle of one there: a bracket in
 * front that closes no note in it may take a label. So it goes on from a place of its own.
 */
export class NoteAside {
  private readonly images = new AltImages()
  private readonly noteRecord = new NoteRecord()
  private tokens = new Int32Array(1 << 9)
  private brackets = new Int32Array(MOST_OPEN)
  private depthClass = new Int8Array(MOST_OPEN)
  private depthToken = new Int32Array(MOST_OPEN)
  private depthSlash = new Int32Array(MOST_OPEN)
  private depthStar = new Int32Array(MOST_OPEN)
  /** Once a part ended in the note: where the pass goes on, and the notes that close in front of it. */
  private mark: FirstMark | null = null
  private closed = new Map<number, number>()

  /** A part ended in the note that the pass keeps open. It started at `mark`, or with the content, with the notes `closed`. */
  endPart(mark: FirstMark | null, closed: Iterable<number>): void {
    this.mark = mark ?? new FirstMark()
    this.closed = new Map()
    for (const at of closed) this.closed.set(at, NONE)
  }

  /**
   * Reads up to `to` with the note at `note` open, which stands in the part from `mark` on or in front of it, and returns the
   * `%%` from there on that are text then.
   */
  read(state: InlineState, step: Passes['step'], mark: ScanMark, note: number, to: number): ReadonlySet<number> {
    const before = { ...state }
    const goesOn = note < mark.pos ? this.mark : null
    const closed = goesOn === null ? state.closedNotes ?? new Map<number, number>() : this.closed
    // The pass only looks notes up. A copy for each read would cost the square of the length.
    const isAdded = !closed.has(note)
    if (isAdded) closed.set(note, NONE)
    this.lend(state, closed)
    if (goesOn !== null) this.goOn(state, step, goesOn, note, mark.pos)
    this.pass(state, step, goesOn ?? mark.onSide, note, (pos) => pos <= to)
    const shown = new Set(this.images.takeKept())
    this.images.leave()
    if (isAdded) closed.delete(note)
    this.takeBack(state)
    const { charactersRead } = state
    Object.assign(state, before, { charactersRead })
    return shown
  }

  /** Moves `mark` up to the last place in front of the part at `start` where the pass is between two tokens. */
  private goOn(state: InlineState, step: Passes['step'], mark: FirstMark, note: number, start: number): void {
    let last = mark.pos
    this.pass(state, step, mark, note, (pos) => {
      if (pos <= start) last = pos
      return pos < start
    })
    if (last === mark.pos) return
    this.pass(state, step, mark, note, (pos) => pos < last)
    mark.save(state, last)
  }

  /** Reads on from `mark`, or from the start of the content, as long as `goes` says so. */
  private pass(
    state: InlineState, step: Passes['step'], mark: FirstMark | null, note: number, goes: (pos: number) => boolean,
  ): void {
    const { images, noteRecord } = this
    const from = mark?.pos ?? 0
    noteRecord.on = false
    if (mark === null) NO_TOKENS.restore(state)
    else mark.goOn(state, NO_TOKENS)
    images.startRead()
    images.startPass(mark?.openers ?? 0)
    images.caretInNote(-1)
    if (note < from) noteRecord.resume(from, state.end)
    let pos = from
    while (pos < state.end && goes(pos)) pos = step(state, pos)
    state.charactersRead += pos - from
  }

  private lend(state: InlineState, closedNotes: Map<number, number>): void {
    const { images, noteRecord, tokens, brackets, depthClass, depthToken, depthSlash, depthStar } = this
    Object.assign(state, {
      images: state.images.onSide(images), noteRecord, tokens, brackets, depthClass, depthToken, depthSlash, depthStar,
      closedNotes, textNotes: null, passNotes: new Map(), openEntries: null,
      labelComments: [], mark: null, ownReadsLeft: 0, depthPeak: 0, refusedFrom: Infinity,
    })
  }

  /** Keeps what had to grow. */
  private takeBack({ tokens, brackets, depthClass, depthToken, depthSlash, depthStar }: InlineState): void {
    Object.assign(this, { tokens, brackets, depthClass, depthToken, depthSlash, depthStar })
  }
}
