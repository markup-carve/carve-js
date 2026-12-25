// C2-I-118: the count of entries open on the bracket stack and the delimiter stack when an opener
// is read. The scan keeps it with a shadow of the delimiter stack that pairs as the pairing pass
// will, an open bracket standing as the bound of a construct until its closing bracket settles it.
// The pairing pass stays the authority on what pairs; this shadow only decides which openers are pushed.
import {
  BETWEEN_WORDS, CAN_CLOSE, CAN_OPEN, type InlineState, NONE, TOKEN_A, TOKEN_C, TOKEN_END, TOKEN_START, TOKEN_TEXT,
} from './inline-state.ts'
import { BARE_MARKS, BRACED_MARKS, DEPTH_CAP } from './inline-tables.ts'

const SLASH_MARK = BRACED_MARKS.indexOf(BARE_MARKS[0]!)
// Classes of a shadow entry: the braced marks, the two bare delimiters, an open bracket, an entry that left.
const BARE_CLASS = BRACED_MARKS.length
const FLOOR = BARE_CLASS + BARE_MARKS.length
const DEAD = FLOOR + 1
// The `^[` of an unclosed note that a later pass reads as text: it bounds the entries above it as it did when pushed.
const NOTE_FLOOR = DEAD + 1

/** Whether an opener read now is text: 200 entries are open. */
export function atDepthCap(state: InlineState): boolean {
  const open = state.bracketDepth + state.depthLive + state.depthTextNotes
  if (open > state.depthPeak) state.depthPeak = open
  return open >= DEPTH_CAP
}

/** How many more entries may be open. */
export function roomLeft(state: InlineState): number {
  return DEPTH_CAP - state.bracketDepth - state.depthLive - state.depthTextNotes
}

function grow(state: InlineState): void {
  const size = state.depthClass.length * 2
  const classes = new Int8Array(size)
  classes.set(state.depthClass)
  state.depthClass = classes
  for (const key of ['depthToken', 'depthSlash', 'depthStar'] as const) {
    const larger = new Int32Array(size)
    larger.set(state[key])
    state[key] = larger
  }
}

function push(state: InlineState, entryClass: number, token: number): void {
  const at = state.depthLength
  if (at === state.depthClass.length) grow(state)
  state.depthClass[at] = entryClass
  state.depthToken[at] = token
  state.depthSlash[at] = state.depthLastSlash
  state.depthStar[at] = state.depthLastStar
  state.depthLength = at + 1
}

function trim(state: InlineState): void {
  while (state.depthLength > 0 && state.depthClass[state.depthLength - 1] === DEAD) state.depthLength--
}

/** Removes the entries that left below others. The open brackets are linked by their places, so the links move with them. */
export function dropDeadEntries(state: InlineState): void {
  const { depthClass, depthToken, depthSlash, depthStar } = state
  let length = 0
  let floor = NONE
  for (let at = 0; at < state.depthLength; at++) {
    if (depthClass[at] === DEAD) continue
    if (length < at) {
      depthClass[length] = depthClass[at] ?? DEAD
      depthToken[length] = depthToken[at] ?? NONE
      depthSlash[length] = depthSlash[at] ?? NONE
      depthStar[length] = depthStar[at] ?? NONE
    }
    if (depthClass[length] === FLOOR) {
      depthToken[length] = floor
      floor = length
    }
    length++
  }
  state.depthLength = length
  state.depthFloor = floor
}

/** The nearest open entry of `entryClass` above the innermost open bracket, or NONE. */
function find(state: InlineState, entryClass: number): number {
  for (let at = state.depthLength - 1; at > state.depthFloor; at--) if (state.depthClass[at] === entryClass) return at
  return NONE
}

/** C2-I-051: the entry `at` closes and every entry above it is removed. */
function closeWithAbove(state: InlineState, at: number): void {
  for (let entry = at; entry < state.depthLength; entry++) if (state.depthClass[entry]! < FLOOR) state.depthLive--
  state.depthLength = at
  trim(state)
}

/** The entry `at` leaves alone; the entries above it stay (C2-I-053, C2-I-061). */
function leave(state: InlineState, at: number): void {
  state.depthClass[at] = DEAD
  state.depthLive--
  trim(state)
}

export function enterBracket(state: InlineState, floorClass = FLOOR): void {
  push(state, floorClass, state.depthFloor)
  state.depthFloor = state.depthLength - 1
  state.depthLastSlash = NONE
  state.depthLastStar = NONE
}

/** C2-I-118: an unclosed note read as text still bounds what was read inside it while it was pushed. */
export function enterTextNote(state: InlineState): void {
  state.depthTextNotes++
  enterBracket(state, NOTE_FLOOR)
}

function unwindFloor(state: InlineState): number {
  const at = state.depthFloor
  state.depthFloor = state.depthToken[at]!
  state.depthLastSlash = state.depthSlash[at]!
  state.depthLastStar = state.depthStar[at]!
  return at
}

/** C2-I-006, C2-I-007: a construct removes the entries inside it; a pair that forms none bounds nothing. */
export function leaveBracket(state: InlineState, formed: boolean): void {
  // A text note inside the closing bracket ends with it.
  while (state.depthFloor !== NONE && state.depthClass[state.depthFloor] === NOTE_FLOOR) state.depthClass[unwindFloor(state)] = DEAD
  if (state.depthFloor === NONE) {
    trim(state)
    return
  }
  const at = unwindFloor(state)
  if (formed) {
    closeWithAbove(state, at)
    return
  }
  state.depthClass[at] = DEAD
  trim(state)
}

/** How many of the ascending `tokens` stand up to `mark`. */
function countUpTo(tokens: readonly number[], mark: number): number {
  let low = 0
  let high = tokens.length
  while (low < high) {
    const middle = (low + high) >> 1
    if ((tokens[middle] ?? Infinity) <= mark) low = middle + 1
    else high = middle
  }
  return low
}

/**
 * The delimiters open above the innermost open bracket, spelled so that what follows treats them alike where the spelling
 * is the same: the class of each, and in front of which of them the last marks between words stood that it saved.
 */
export function openDelimiters(state: InlineState): string {
  if (state.depthLive === 0) return ''
  const { depthClass, depthToken, depthSlash, depthStar, depthLength } = state
  const open: number[] = []
  for (let at = state.depthFloor + 1; at < depthLength; at++) if ((depthClass[at] ?? DEAD) < FLOOR) open.push(at)
  if (open.length === 0) return ''
  const tokens = open.map((at) => depthToken[at] ?? NONE)
  const place = (mark: number): number => countUpTo(tokens, mark)
  const slashes = open.map((at) => place(depthSlash[at] ?? NONE))
  const stars = open.map((at) => place(depthStar[at] ?? NONE))
  return [open.map((at) => depthClass[at]), [...slashes, place(state.depthLastSlash)], [...stars, place(state.depthLastStar)]].join(';')
}

/** A bare delimiter `token` (C2-I-051, C2-I-053). At the cap one that would open is text. */
export function countBare(state: InlineState, token: number): void {
  const tokens = state.tokens
  const flags = tokens[token + TOKEN_C]!
  const slash = tokens[token + TOKEN_A] === SLASH_MARK
  if ((flags & BETWEEN_WORDS) !== 0) {
    if (slash) state.depthLastSlash = token
    else state.depthLastStar = token
    return
  }
  const entryClass = slash ? BARE_CLASS : BARE_CLASS + 1
  const at = (flags & CAN_CLOSE) !== 0 ? find(state, entryClass) : NONE
  if (at !== NONE) closeBare(state, at, slash ? state.depthLastSlash : state.depthLastStar)
  else if ((flags & CAN_OPEN) !== 0) openBare(state, token, entryClass)
}

function closeBare(state: InlineState, at: number, lastBetweenWords: number): void {
  if (lastBetweenWords < state.depthToken[at]!) closeWithAbove(state, at)
  else leave(state, at)
}

function openBare(state: InlineState, token: number, entryClass: number): void {
  const tokens = state.tokens
  const flags = tokens[token + TOKEN_C]!
  if (atDepthCap(state)) {
    state.noteRecord.refuse()
    tokens[token + TOKEN_C] = flags & ~CAN_OPEN
    if ((flags & CAN_CLOSE) === 0) tokens[token] = TOKEN_TEXT
    return
  }
  push(state, entryClass, token)
  state.depthLive++
  if (state.noteRecord.on) state.noteRecord.delimiter(state.depthLive)
}

/** C2-I-024: the token of the innermost braced opener open above the innermost open bracket, or NONE. */
export function innermostBracedOpener(state: InlineState): number {
  for (let at = state.depthLength - 1; at > state.depthFloor; at--) if (state.depthClass[at]! < BARE_CLASS) return state.depthToken[at]!
  return NONE
}

export function countBracedOpen(state: InlineState, token: number): void {
  push(state, state.tokens[token + TOKEN_A]!, token)
  state.depthLive++
  if (state.noteRecord.on) state.noteRecord.delimiter(state.depthLive)
}

/** C2-I-057, C2-I-061: a braced closer `token`. With no opener of its mark it is read as a bare delimiter. */
export function countBracedClose(state: InlineState, token: number): void {
  const tokens = state.tokens
  const at = find(state, tokens[token + TOKEN_A]!)
  if (at === NONE) {
    if (tokens[token + TOKEN_C] !== 0) countBare(state, token)
    return
  }
  state.depthLastSlash = state.depthSlash[at]!
  state.depthLastStar = state.depthStar[at]!
  if (tokens[state.depthToken[at]! + TOKEN_END] === tokens[token + TOKEN_START]) leave(state, at)
  else closeWithAbove(state, at)
}
