// The state of the scan at an offset where no note is open that may close and no open image may cover a `%%` in front, so
// that a later part of the content can be read again from there. Nothing behind such an offset changes what stands in
// front of it (C2-I-074, C2-I-089).
import { dropDeadEntries } from './inline-depth.ts'
import { type InlineState, NONE, TOKEN_B, TOKEN_C, TOKEN_OPEN, TOKEN_START } from './inline-state.ts'

/** Copies the first `length` entries. The lists are kept, since a content may have many parts. */
function copy(from: Int32Array | Int8Array, length: number, to: number[]): void {
  to.length = 0
  for (let at = 0; at < length; at++) to.push(from[at] ?? 0)
}

export class ScanMark {
  pos = 0
  /** Where a first pass goes on from here: a code span may hide the text in front of that from it. */
  firstFrom = 0
  /** The open image openers. */
  openers = 0
  private tokenLength = 0
  private tokenEnd = 0
  private labelComments = 0
  // The memos of failed searches, which hold behind the place where each began.
  private codeRunEnd = 0
  private xrefFailEnd = NONE
  private doubleQuoteFailEnd = NONE
  private singleQuoteFailEnd = NONE
  private valueFailEnd = NONE
  /** The open brackets, as token offsets: plain ones and those of inline extensions. */
  private readonly brackets: number[] = []
  private readonly starts: number[] = []
  /** The tokens in front of the mark that an image dropped which formed behind it, from the offset `droppedFrom` on. */
  private dropped: Int32Array | null = null
  private droppedFrom = 0
  private readonly depthClass: number[] = []
  private readonly depthToken: number[] = []
  private readonly depthSlash: number[] = []
  private readonly depthStar: number[] = []
  private depthLive = 0
  private depthTextNotes = 0
  private depthFloor = NONE
  private depthLastSlash = NONE
  private depthLastStar = NONE

  save(state: InlineState, pos: number): void {
    this.pos = pos
    this.firstFrom = state.firstEnd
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
    dropDeadEntries(state)
    copy(state.brackets, state.bracketDepth, this.brackets)
    this.starts.length = 0
    for (const open of this.brackets) this.starts.push(state.tokens[open + TOKEN_START]!)
    copy(state.depthClass, state.depthLength, this.depthClass)
    copy(state.depthToken, state.depthLength, this.depthToken)
    copy(state.depthSlash, state.depthLength, this.depthSlash)
    copy(state.depthStar, state.depthLength, this.depthStar)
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
    if (this.dropped !== null) state.tokens.set(this.dropped, this.droppedFrom)
    this.dropped = null
    state.tokenLength = this.tokenLength
    state.tokenEnd = this.tokenEnd
    state.labelComments.length = this.labelComments
    state.codeRunEnd = this.codeRunEnd
    state.xrefFailEnd = this.xrefFailEnd
    state.doubleQuoteFailEnd = this.doubleQuoteFailEnd
    state.singleQuoteFailEnd = this.singleQuoteFailEnd
    state.valueFailEnd = this.valueFailEnd
    state.bracketDepth = this.brackets.length
    state.depthLength = this.depthClass.length
    if (this.brackets.length > 0) this.restoreBrackets(state)
    if (this.depthClass.length > 0) {
      state.depthClass.set(this.depthClass)
      state.depthToken.set(this.depthToken)
      state.depthSlash.set(this.depthSlash)
      state.depthStar.set(this.depthStar)
    }
    state.depthLive = this.depthLive
    state.depthTextNotes = this.depthTextNotes
    state.depthFloor = this.depthFloor
    state.depthLastSlash = this.depthLastSlash
    state.depthLastStar = this.depthLastStar
  }

  /** No bracket here stands in a note. A closer behind the mark may have settled it. */
  private restoreBrackets({ brackets, tokens }: InlineState): void {
    brackets.set(this.brackets)
    for (const [at, open] of this.brackets.entries()) {
      tokens[open] = TOKEN_OPEN
      tokens[open + TOKEN_START] = this.starts[at]!
      tokens[open + TOKEN_B] = NONE
      tokens[open + TOKEN_C] = 0
    }
  }
}
