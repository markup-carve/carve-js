// How a first pass stands where a part of a content ends. It reads every caret pair, so it may leave other entries open
// than the later passes do (C2-I-089), and the first pass over the next part goes on from there (C2-I-118).
import { FLOOR, roomLeft } from './inline-depth.ts'
import { type InlineState, NONE, OPEN_FOOTNOTE, pushToken, TOKEN_A, TOKEN_START, TOKEN_WIDTH } from './inline-state.ts'
import { ScanMark } from './scan-mark.ts'

/** The tokens of the pass give way to those of the later ones, so the mark keeps each that its stacks name. */
export class FirstMark extends ScanMark {
  /** The starts of the notes that are open. */
  readonly openNotes: number[] = []
  /** How many other brackets are open in the last of them. */
  above = 0
  /** How many more entries may be open. */
  room = 0
  /** The last `%%` that the pass met and that is not settled, or -1. */
  met = -1
  private readonly kept: number[] = []

  override save(state: InlineState, pos: number): void {
    super.save(state, pos)
    this.room = roomLeft(state)
    this.openNotes.length = 0
    this.above = 0
    for (const open of this.brackets.saved) {
      this.above++
      if (state.tokens[open + TOKEN_A] !== OPEN_FOOTNOTE) continue
      this.openNotes.push(state.tokens[open + TOKEN_START] ?? NONE)
      this.above = 0
    }
    this.keepNamed(state.tokens)
  }

  /** Keeps the named tokens in their order, and lets the stacks name the kept ones. */
  private keepNamed(tokens: Int32Array): void {
    const named = new Set<number>()
    this.rename((token) => {
      named.add(token)
      return token
    })
    const places = new Map<number, number>()
    this.kept.length = 0
    for (const token of [...named].sort((a, b) => a - b)) {
      places.set(token, this.kept.length)
      for (let at = token; at < token + TOKEN_WIDTH; at++) this.kept.push(tokens[at] ?? 0)
    }
    this.rename((token) => places.get(token) ?? NONE)
  }

  /** Gives each token that a stack names another name. */
  private rename(name: (token: number) => number): void {
    const renamed = (token: number): number => (token === NONE ? NONE : name(token))
    const classes = this.depthClass.saved
    for (const { saved } of [this.brackets, this.depthSlash, this.depthStar]) saved.set(saved.map(renamed))
    const tokens = this.depthToken.saved
    // The entry of a bracket names the entry of the bracket around it.
    for (const [at, token] of tokens.entries()) if ((classes[at] ?? FLOOR) < FLOOR) tokens[at] = renamed(token)
    this.depthLastSlash = renamed(this.depthLastSlash)
    this.depthLastStar = renamed(this.depthLastStar)
  }

  /** Lets the first pass go on from here, in a part that starts at `mark`. */
  goOn(state: InlineState, mark: ScanMark): void {
    mark.restore(state)
    const base = state.tokenLength
    for (let at = 0; at < this.kept.length; at += TOKEN_WIDTH) {
      const [kind = 0, start = 0, end = 0, a = 0, b = 0, c = 0, d = 0] = this.kept.slice(at, at + TOKEN_WIDTH)
      pushToken(state, kind, start, end, a, b, c, d)
    }
    this.rename((token) => token + base)
    this.restoreStacks(state)
    this.rename((token) => token - base)
    state.tokenEnd = this.tokenEnd
    state.notesOpen = this.openNotes.length
  }
}
