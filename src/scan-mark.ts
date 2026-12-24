// The state of the scan at an offset where no image opener and no note is open, so that a later part of the content can be
// read again from there. Nothing behind such an offset changes what stands in front of it (C2-I-074, C2-I-089).
import { dropDeadEntries } from './inline-depth.ts'
import { type InlineState, NONE, TOKEN_B, TOKEN_C, TOKEN_OPEN } from './inline-state.ts'

/** Copies the first `length` entries. The lists are kept, since a content may have many parts. */
function copy(from: Int32Array | Int8Array, length: number, to: number[]): void {
  to.length = 0
  for (let at = 0; at < length; at++) to.push(from[at] ?? 0)
}

export class ScanMark {
  pos = 0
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
  private readonly depthClass: number[] = []
  private readonly depthToken: number[] = []
  private readonly depthSlash: number[] = []
  private readonly depthStar: number[] = []
  private depthLive = 0
  private depthFloor = NONE
  private depthLastSlash = NONE
  private depthLastStar = NONE

  save(state: InlineState, pos: number): void {
    this.pos = pos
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
    copy(state.depthClass, state.depthLength, this.depthClass)
    copy(state.depthToken, state.depthLength, this.depthToken)
    copy(state.depthSlash, state.depthLength, this.depthSlash)
    copy(state.depthStar, state.depthLength, this.depthStar)
    this.depthLive = state.depthLive
    this.depthFloor = state.depthFloor
    this.depthLastSlash = state.depthLastSlash
    this.depthLastStar = state.depthLastStar
  }

  restore(state: InlineState): void {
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
    state.depthFloor = this.depthFloor
    state.depthLastSlash = this.depthLastSlash
    state.depthLastStar = this.depthLastStar
  }

  /** No bracket here stands in a note. A closer behind the mark may have settled it. */
  private restoreBrackets({ brackets, bracketProbes, tokens }: InlineState): void {
    brackets.set(this.brackets)
    bracketProbes.fill(0, 0, this.brackets.length)
    for (const open of this.brackets) {
      tokens[open] = TOKEN_OPEN
      tokens[open + TOKEN_B] = NONE
      tokens[open + TOKEN_C] = 0
    }
  }
}
