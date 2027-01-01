// How a first pass stands where a part of a content ends. It reads every caret pair, so it may leave other entries open
// than the later passes do (C2-I-089), and the first pass over the next part goes on from there (C2-I-118).
import { FLOOR, roomLeft } from './inline-depth.ts'
import { type InlineState, NONE, OPEN_FOOTNOTE, TOKEN_A, TOKEN_START, TOKEN_WIDTH } from './inline-state.ts'
import { DEPTH_CAP } from './inline-tables.ts'
import { ScanMark } from './scan-mark.ts'

// What a walk over the named tokens does with each: it lists it, or gives it the place of the kept one, or another base.
const COLLECT = 0
const PLACE = 1
const SHIFT = 2

// A mark keeps all tokens of the pass up to so many, and beyond that only those that its stacks name.
const MOST_KEPT = 8 * DEPTH_CAP * TOKEN_WIDTH

// Where each token is kept, by its number. Only the entries that one save wrote are read.
let PLACES = new Int32Array(256)

function doubled(from: Int32Array): Int32Array<ArrayBuffer> {
  const larger = new Int32Array(2 * from.length)
  larger.set(from)
  return larger
}

/** The tokens of the pass give way to those of the later ones, so the mark keeps each that its stacks name. */
export class FirstMark extends ScanMark {
  /** How many notes are open, and how many other brackets in the last of them, or without one. */
  private notes = 0
  above = 0
  /** How many brackets are open, and how many more entries may be. */
  depth = 0
  room = 0
  /** The last `%%` that the pass met and that is not settled, or -1. */
  met = -1
  /**
   * The tokens that it keeps. The stacks name them as if they stood from the offset `base` on. Closed ones name each other
   * too, so they may only go back there: elsewhere just those that the stacks name are kept, which are all open.
   */
  private kept = new Int32Array(8 * TOKEN_WIDTH)
  private keptLength = 0
  private base = 0
  private onlyNamed = false
  /** The tokens that the stacks name, some of them more than once. */
  private names = new Int32Array(16)
  private named = 0

  override save(state: InlineState, pos: number): void {
    super.save(state, pos)
    this.depth = state.bracketDepth
    this.room = roomLeft(state)
    this.notes = state.notesOpen
    this.above = 0
    const { tokens, brackets } = state
    let at = state.bracketDepth
    while (--at >= 0 && tokens[(brackets[at] ?? 0) + TOKEN_A] !== OPEN_FOOTNOTE) this.above++
    const from = state.firstBase
    if (from === NONE || state.tokenLength - from > MOST_KEPT) this.keepNamed(tokens, 0)
    else this.keepFrom(tokens, from, state.tokenLength)
  }

  private keepFrom(tokens: Int32Array, from: number, to: number): void {
    while (to - from > this.kept.length) this.kept = doubled(this.kept)
    this.kept.set(tokens.subarray(from, to))
    this.keptLength = to - from
    this.base = from
    this.onlyNamed = false
  }

  /** Whether `notes` holds one that is open here. */
  hasOpenNote(notes: { has: (at: number) => boolean }): boolean {
    for (const open of this.brackets.saved) {
      const at = open - this.base
      if (this.kept[at + TOKEN_A] === OPEN_FOOTNOTE && notes.has(this.kept[at + TOKEN_START] ?? NONE)) return true
    }
    return false
  }

  /** Keeps the named tokens in their order, and lets the stacks name the kept ones. `tokens` start at the offset `base`. */
  private keepNamed(tokens: Int32Array, base: number): void {
    this.named = 0
    this.nameTokens(COLLECT, 0)
    const named = this.names.subarray(0, this.named).sort()
    let length = 0
    let last = NONE
    for (const token of named) {
      if (token === last) continue
      last = token
      PLACES[token / TOKEN_WIDTH] = length
      if (length + TOKEN_WIDTH > this.kept.length) this.kept = doubled(this.kept)
      for (let at = 0; at < TOKEN_WIDTH; at++) this.kept[length + at] = tokens[token - base + at] ?? 0
      length += TOKEN_WIDTH
    }
    this.keptLength = length
    this.base = 0
    this.onlyNamed = true
    this.nameTokens(PLACE, 0)
  }

  /** Reads or changes the name of each token that a stack names, as `mode` tells. */
  private nameTokens(mode: number, base: number): void {
    const classes = this.depthClass.saved
    const tokens = this.depthToken.saved
    for (const saved of [this.brackets.saved, this.depthSlash.saved, this.depthStar.saved]) {
      for (let at = 0; at < saved.length; at++) saved[at] = this.name(saved[at] ?? NONE, mode, base)
    }
    for (let at = 0; at < tokens.length; at++) {
      // The entry of a bracket names the entry of the bracket around it.
      if ((classes[at] ?? FLOOR) < FLOOR) tokens[at] = this.name(tokens[at] ?? NONE, mode, base)
    }
    this.depthLastSlash = this.name(this.depthLastSlash, mode, base)
    this.depthLastStar = this.name(this.depthLastStar, mode, base)
  }

  private name(token: number, mode: number, base: number): number {
    if (token === NONE) return NONE
    if (mode === PLACE) return PLACES[token / TOKEN_WIDTH] ?? NONE
    if (mode === SHIFT) return token + base
    if (this.named === this.names.length) this.names = doubled(this.names)
    this.names[this.named++] = token
    if (token / TOKEN_WIDTH >= PLACES.length) PLACES = new Int32Array(2 * token / TOKEN_WIDTH)
    return token
  }

  /** Lets the first pass go on from here, in a part that starts at `mark`. */
  goOn(state: InlineState, mark: ScanMark): void {
    const base = mark.restoreTokens(state)
    if (base !== this.base && !this.onlyNamed) this.keepNamed(this.kept, this.base)
    while (base + this.keptLength > state.tokens.length) state.tokens = doubled(state.tokens)
    state.tokens.set(this.kept.subarray(0, this.keptLength), base)
    state.tokenLength = base + this.keptLength
    if (base !== this.base) this.nameTokens(SHIFT, base - this.base)
    this.base = base
    this.restoreStacks(state)
    state.firstBase = base
    state.tokenEnd = this.tokenEnd
    state.notesOpen = this.notes
  }
}
