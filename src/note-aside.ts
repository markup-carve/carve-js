// C2-I-074 with C2-I-089: a read of the whole content that knows no note keeps the first open one open, and each caret pair
// behind it is an ordinary bracket then. The reads in parts know that note and skip this pass, so it is made here on the
// side where a `%%` may show only in it.
import { AltImages } from './alt-images.ts'
import type { Passes } from './note-walk.ts'
import { NoteRecord } from './note-record.ts'
import { type InlineState, NONE } from './inline-state.ts'
import { DEPTH_CAP } from './inline-tables.ts'
import { ScanMark } from './scan-mark.ts'

const NO_TOKENS = new ScanMark()

// A mark saves no more open entries than the depth limit lets in.
const MOST_OPEN = 2 * DEPTH_CAP

/** What a pass on the side writes to in place of what the scan holds. The memory is kept for the next one. */
export class NoteAside {
  private readonly images = new AltImages()
  private readonly noteRecord = new NoteRecord()
  private tokens = new Int32Array(1 << 9)
  private brackets = new Int32Array(MOST_OPEN)
  private depthClass = new Int8Array(MOST_OPEN)
  private depthToken = new Int32Array(MOST_OPEN)
  private depthSlash = new Int32Array(MOST_OPEN)
  private depthStar = new Int32Array(MOST_OPEN)

  /** Reads from `mark` on up to `to` with the note at `note` open, and returns the `%%` that are text then. */
  read(state: InlineState, step: Passes['step'], mark: ScanMark, note: number, to: number): ReadonlySet<number> {
    const before = { ...state }
    this.lend(state, note)
    this.start(state, mark)
    if (note < mark.pos) {
      state.notesOpen = 1
      this.noteRecord.resume(mark.pos, state.end)
    }
    let { pos } = mark
    while (pos <= to) pos = step(state, pos)
    const shown = new Set(this.images.takeKept())
    this.images.leave()
    this.takeBack(state)
    Object.assign(state, before, { charactersRead: before.charactersRead + pos - mark.pos })
    return shown
  }

  private lend(state: InlineState, note: number): void {
    const { images, noteRecord, tokens, brackets, depthClass, depthToken, depthSlash, depthStar } = this
    const closedNotes = new Map<number, number>([...state.closedNotes?.keys() ?? [], note].map((at) => [at, NONE]))
    Object.assign(state, {
      images: state.images.showingAll(images), noteRecord, tokens, brackets, depthClass, depthToken, depthSlash, depthStar,
      closedNotes, textNotes: null, passNotes: new Map(), openEntries: null, labelComments: [], mark: null, ownReadsLeft: 0,
      depthPeak: 0, refusedFrom: Infinity,
    })
  }

  private start(state: InlineState, mark: ScanMark): void {
    this.noteRecord.on = false
    if (mark.onSide === null) NO_TOKENS.restore(state)
    else mark.onSide.goOn(state, NO_TOKENS)
    this.images.startPass(mark.openers)
  }

  /** Keeps what had to grow. */
  private takeBack({ tokens, brackets, depthClass, depthToken, depthSlash, depthStar }: InlineState): void {
    Object.assign(this, { tokens, brackets, depthClass, depthToken, depthSlash, depthStar })
  }
}
