// The entries that are open at a line start, as the text behind it sees them (C2-I-008, C2-I-118). Two passes that have
// the same ones there read the rest alike.

/** What an entry is to the text behind it: a delimiter, a bracket, or a note that is text and still bounds what follows. */
export const DELIMITER = 0
export const BRACKET = 1
export const TEXT_NOTE = 2

/** An open entry above `below`. */
export interface OpenEntry {
  readonly below: OpenEntry | null
  readonly role: number
  /** Equal codes stand for entries that what follows treats alike. */
  readonly code: number
  /** The offset of the opener of a bracket, or -1. */
  readonly start: number
}

/** The open entries at a line start, with the places of the last marks between words in front of it. */
export interface OpenStack {
  readonly top: OpenEntry | null
  readonly marks: number
  /** How many brackets are open below the first image opener, or Infinity without one. */
  readonly belowImages: number
}

/** The entries of the last line start. The lower ones most often stay for the next one. */
export class EntryList {
  private readonly entries: OpenEntry[] = []
  private count = 0
  top: OpenEntry | null = null

  restart(): void {
    this.count = 0
    this.top = null
  }

  add(role: number, code: number, start: number): void {
    const known = this.entries[this.count]
    const same = known !== undefined && known.below === this.top && known.role === role && known.code === code && known.start === start
    this.top = same ? known : { below: this.top, role, code, start }
    this.entries[this.count++] = this.top
  }
}

/**
 * Whether two stacks are the same down to where `closed` brackets are gone, and in the delimiters that are open above the
 * next floor then. Where the rest closes a bracket that is not open, `whole` stacks have to be the same.
 */
export function sameEntries(one: OpenStack, other: OpenStack, closed: number, whole: boolean): boolean {
  if (one.marks !== other.marks) return false
  let left = closed
  let a = one.top
  let b = other.top
  while (a !== b) {
    if (!whole && left === 0 && isFloor(a) && isFloor(b)) return true
    if (a === null || b === null || a.role !== b.role || a.code !== b.code || a.start !== b.start) return false
    if (a.role === BRACKET) left--
    a = a.below
    b = b.below
  }
  return true
}

function isFloor(entry: OpenEntry | null): boolean {
  return entry === null || entry.role !== DELIMITER
}

/** The number of the first of the ascending `values` that is above `value`, or how many there are. */
export function firstAbove(values: readonly number[], value: number): number {
  let low = 0
  let high = values.length
  while (low < high) {
    const middle = (low + high) >> 1
    if ((values[middle] ?? Infinity) > value) high = middle
    else low = middle + 1
  }
  return low
}
