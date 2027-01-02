// The state of the scan at an offset where no note is open that may close and no open image may cover a `%%` in front, so
// that a later part of the content can be read again from there. Nothing behind such an offset changes what stands in
// front of it (C2-I-074, C2-I-089).
import { dropDeadEntries } from './inline-depth.ts'
import type { FirstMark } from './first-mark.ts'
import { type InlineState, NONE, TOKEN_B, TOKEN_C, TOKEN_OPEN, TOKEN_START } from './inline-state.ts'

/** The first entries of a list of the state. The memory is kept, since a content may have many parts. */
class SavedEntries {
  private entries = new Int32Array(8)
  length = 0

  save(from: Int32Array | Int8Array, length: number): void {
    if (length > this.entries.length) this.entries = new Int32Array(2 * length)
    if (length > 0) this.entries.set(from.subarray(0, length))
    this.length = length
  }

  /** Saves where the open brackets start. */
  saveStarts({ tokens, brackets, bracketDepth }: InlineState): void {
    if (bracketDepth > this.entries.length) this.entries = new Int32Array(2 * bracketDepth)
    const { entries } = this
    for (let at = 0; at < bracketDepth; at++) entries[at] = tokens[(brackets[at] ?? 0) + TOKEN_START] ?? 0
    this.length = bracketDepth
  }

  get saved(): Int32Array {
    return this.entries.subarray(0, this.length)
  }
}

// Each save of a mark has a number of its own.
let saves = 0

export class ScanMark {
  pos = 0
  /** How the first pass stood here or behind, where the later ones read the text in front in another way. */
  first: FirstMark | null = null
  /** The same place with the tokens that the stacks name, for a pass on the side. */
  onSide: FirstMark | null = null
  /** The open image openers. */
  openers = 0
  private number = 0
  private tokenLength = 0
  protected tokenEnd = 0
  private labelComments = 0
  // The memos of failed searches, which hold behind the place where each began.
  private codeRunEnd = 0
  private xrefFailEnd = NONE
  private doubleQuoteFailEnd = NONE
  private singleQuoteFailEnd = NONE
  private valueFailEnd = NONE
  /** The open brackets, as token offsets: plain ones and those of inline extensions. */
  protected readonly brackets = new SavedEntries()
  private readonly starts = new SavedEntries()
  /** The tokens in front of the mark that an image dropped which formed behind it, from the offset `droppedFrom` on. */
  private dropped: Int32Array | null = null
  private droppedFrom = 0
  protected readonly depthClass = new SavedEntries()
  protected readonly depthToken = new SavedEntries()
  protected readonly depthSlash = new SavedEntries()
  protected readonly depthStar = new SavedEntries()
  private depthLive = 0
  private depthTextNotes = 0
  private depthFloor = NONE
  protected depthLastSlash = NONE
  protected depthLastStar = NONE

  save(state: InlineState, pos: number): void {
    this.pos = pos
    this.number = ++saves
    this.openers = state.images.openers
    this.dropped = null
    this.tokenLength = state.tokenLength
    this.tokenEnd = state.tokenEnd
    this.labelComments = state.labelComments.length
    this.codeRunEnd = state.codeRunEnd
    this.xrefFailEnd = state.xrefFailEnd
    this.doubleQuoteFailEnd = state.doubleQuoteFailEnd
    this.singleQuoteFailEnd = state.singleQuoteFailEnd
    this.valueFailEnd = state.valueFailEnd
    // Without the dead ones the entries are bounded by the depth cap.
    if (state.depthLength > state.bracketDepth + state.depthLive + state.depthTextNotes) dropDeadEntries(state)
    this.brackets.save(state.brackets, state.bracketDepth)
    this.starts.saveStarts(state)
    this.depthClass.save(state.depthClass, state.depthLength)
    this.depthToken.save(state.depthToken, state.depthLength)
    this.depthSlash.save(state.depthSlash, state.depthLength)
    this.depthStar.save(state.depthStar, state.depthLength)
    this.depthLive = state.depthLive
    this.depthTextNotes = state.depthTextNotes
    this.depthFloor = state.depthFloor
    this.depthLastSlash = state.depthLastSlash
    this.depthLastStar = state.depthLastStar
  }

  /** Keeps the tokens from the offset `from` on up to the mark, before others take their place. */
  keepTokens(tokens: Int32Array, from: number): void {
    const to = this.dropped === null ? this.tokenLength : this.droppedFrom
    if (from >= to) return
    const kept = new Int32Array(this.tokenLength - from)
    kept.set(tokens.subarray(from, to))
    if (this.dropped !== null) kept.set(this.dropped, to - from)
    this.dropped = kept
    this.droppedFrom = from
  }

  restore(state: InlineState): void {
    this.restoreTokens(state)
    state.tokenEnd = this.tokenEnd
    state.notesOpen = 0
    state.firstBase = NONE
    this.restoreStacks(state)
    if (this.brackets.length > 0) this.restoreBrackets(state)
  }

  /** Sets back the tokens in front of the mark, but not what became of the open brackets, and returns their length. */
  restoreTokens(state: InlineState): number {
    if (this.dropped !== null) state.tokens.set(this.dropped, this.droppedFrom)
    this.dropped = null
    state.tokenLength = this.tokenLength
    // Setting a length calls into the engine, also where it stays the same.
    if (state.labelComments.length !== this.labelComments) state.labelComments.length = this.labelComments
    return this.tokenLength
  }

  /** Sets back the stacks and the memos. */
  protected restoreStacks(state: InlineState): void {
    state.openEntries?.setBack(this.number)
    state.codeRunEnd = this.codeRunEnd
    state.xrefFailEnd = this.xrefFailEnd
    state.doubleQuoteFailEnd = this.doubleQuoteFailEnd
    state.singleQuoteFailEnd = this.singleQuoteFailEnd
    state.valueFailEnd = this.valueFailEnd
    state.bracketDepth = this.brackets.length
    state.depthLength = this.depthClass.length
    if (this.brackets.length > 0) state.brackets.set(this.brackets.saved)
    if (this.depthClass.length > 0) {
      state.depthClass.set(this.depthClass.saved)
      state.depthToken.set(this.depthToken.saved)
      state.depthSlash.set(this.depthSlash.saved)
      state.depthStar.set(this.depthStar.saved)
    }
    state.depthLive = this.depthLive
    state.depthTextNotes = this.depthTextNotes
    state.depthFloor = this.depthFloor
    state.depthLastSlash = this.depthLastSlash
    state.depthLastStar = this.depthLastStar
  }

  /** No bracket here stands in a note. A closer behind the mark may have settled it. */
  private restoreBrackets({ tokens }: InlineState): void {
    const { saved } = this.brackets
    const starts = this.starts.saved
    for (let at = 0; at < saved.length; at++) {
      const open = saved[at] ?? 0
      tokens[open] = TOKEN_OPEN
      tokens[open + TOKEN_START] = starts[at] ?? 0
      tokens[open + TOKEN_B] = NONE
      tokens[open + TOKEN_C] = 0
    }
  }
}
