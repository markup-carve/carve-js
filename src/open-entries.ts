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

const NO_BRACKET = -1

/**
 * The entries of the last line start, by their places on the shadow stack. The lower ones most often stay for the next
 * one, also where the scan was set back to the same mark in between.
 */
export class EntryList {
  private readonly entries: (OpenEntry | null)[] = []
  /** Per entry: how many brackets are open up to it, and the number of the first that opens an image, or -1. */
  private readonly brackets: Int32Array
  private readonly images: Int32Array
  /** The mark that the scan was last set back to, and how many entries are the same as there. */
  private mark = NO_BRACKET
  private sameAsMark = 0
  /** The mark that the scan was set back to since the last line start, or the one before. */
  private lastMark = NO_BRACKET
  private isSetBack = false
  /** The lowest entries that changed since the scan was set back, and since the last line start. */
  private changedSinceMark = 0
  private changed = 0

  constructor(most: number) {
    this.brackets = new Int32Array(most)
    this.images = new Int32Array(most)
  }

  /** The entry at `at` is another one now. */
  change(at: number): void {
    if (at < this.changed) this.changed = at
    if (at < this.changedSinceMark) this.changedSinceMark = at
  }

  setBack(mark: number): void {
    this.lastMark = mark
    this.isSetBack = true
    this.changedSinceMark = Infinity
  }

  /** A line starts with `length` entries. Returns how many of them are known. */
  start(length: number): number {
    let known = this.changed
    if (this.isSetBack) known = this.mark === this.lastMark ? Math.min(this.sameAsMark, this.changedSinceMark) : 0
    known = Math.min(known, length)
    this.sameAsMark = this.changedSinceMark >= known ? Math.min(this.changedSinceMark, length) : Math.min(this.sameAsMark, known)
    this.mark = this.lastMark
    this.isSetBack = false
    this.changed = Infinity
    return known
  }

  /** The entry at `at` left. */
  skip(at: number): void {
    this.put(at, this.entries[at - 1] ?? null, 0, NO_BRACKET)
  }

  add(at: number, role: number, code: number, start: number, isImage: boolean): void {
    const image = isImage ? this.bracketsBelow(at) : NO_BRACKET
    this.put(at, { below: this.entries[at - 1] ?? null, role, code, start }, role === BRACKET ? 1 : 0, image)
  }

  private put(at: number, entry: OpenEntry | null, brackets: number, image: number): void {
    const before = at > 0 ? this.images[at - 1] ?? NO_BRACKET : NO_BRACKET
    this.entries[at] = entry
    this.brackets[at] = this.bracketsBelow(at) + brackets
    this.images[at] = before === NO_BRACKET ? image : before
  }

  /** How many brackets are open below the entry at `at`. */
  bracketsBelow(at: number): number {
    return at > 0 ? this.brackets[at - 1] ?? 0 : 0
  }

  /** The stack of `length` entries. */
  stack(length: number, marks: number): OpenStack {
    const image = length > 0 ? this.images[length - 1] ?? NO_BRACKET : NO_BRACKET
    return { top: this.entries[length - 1] ?? null, marks, belowImages: image === NO_BRACKET ? Infinity : image }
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
