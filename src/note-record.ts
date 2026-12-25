// C2-I-089 with C2-I-118: the brackets that were read behind a note, those past the depth cap included. Inside a note
// that closes each caret pair is an ordinary bracket, as it is inside every later note read on its own. So once a note
// stays open, its brackets tell of each later note whether it closes, and one more pass settles all of them.

const OPENS = 1
const CLOSES = -1
const NO_EXTENSION = 255

/** The brackets of one reading, from the note at `from` up to `to`. */
class BracketReading {
  from = Infinity
  to = 0
  /** The most delimiters that were open at once behind the note, which take room from the brackets. */
  delimiters = 0
  /** The delimiters that found no room. A later note may have it. */
  refused = 0
  /** Whether an extension bracket found no room. Where a later note has it, the closer takes no link tail. */
  refusedExtension = false
  /** The places of the open extension brackets on the bracket stack. */
  readonly extensions: number[] = []
  /** Per offset, the bracket that was read there: it opens, it closes, or 0 for none. */
  private steps = new Int8Array(0)
  private next = 0
  private readonly lines = new Set<number>()
  /** Per bracket, how many others stood above the last open extension bracket when it was read, or `NO_EXTENSION`. */
  private above = new Uint8Array(0)
  /** Per offset, over the brackets from there on: how far the depth falls below where it starts, and from its highest point. */
  private below = new Int32Array(0)
  private fall = new Int32Array(0)

  /** The reading starts at `start`, with the bracket of a note or, for all brackets of a content, with none. */
  start(start: number, length: number, note = true): void {
    if (this.steps.length <= length) {
      this.steps = new Int8Array(length + 1)
      this.above = new Uint8Array(length + 1)
      this.below = new Int32Array(length + 1)
      this.fall = new Int32Array(length + 1)
    }
    this.from = start
    this.next = start
    this.delimiters = 0
    this.refused = 0
    this.refusedExtension = false
    this.extensions.length = 0
    this.lines.clear()
    if (note) this.write(start + 1, OPENS, 0)
  }

  /** The bracket at `at` was read while `open` were open. */
  write(at: number, step: number, open: number): void {
    this.steps.fill(0, this.next, at)
    const extension = this.extensions.at(-1)
    this.above[at] = extension === undefined ? NO_EXTENSION : open - extension - 1
    this.steps[at] = step
    this.next = at + 1
  }

  /** The reading ends at `end`: with the content, or where `rest` reads the same from there on. */
  finish(end: number, rest: BracketReading | null): void {
    const { steps, below, fall } = this
    this.to = end
    steps.fill(0, this.next, end)
    below[end] = rest?.below[end] ?? 0
    fall[end] = rest?.fall[end] ?? 0
    this.delimiters = Math.max(this.delimiters, rest?.delimiters ?? 0)
    this.refused += rest?.refused ?? 0
    this.refusedExtension ||= rest?.refusedExtension ?? false
    for (let at = end - 1; at >= this.from; at--) {
      fall[at] = Math.max(fall[at + 1]!, below[at + 1]!)
      below[at] = Math.max(0, below[at + 1]! - steps[at]!)
    }
  }

  /** The reading holds only behind `at` from now on, where the text reads as it did. */
  holdBehind(at: number): void {
    this.from = Math.max(this.from, at + 1)
  }

  /** A line of the content starts at `at` outside every atom. */
  startLine(at: number): void {
    this.lines.add(at)
  }

  /** Whether each bracket that is open at the line start `at` stays open behind it, with `room` for more entries. */
  staysOpen(at: number, room: number): boolean {
    return at >= this.from && this.lines.has(at) && !this.refusedExtension && this.below[at] === 0 &&
      (this.fall[at] ?? 0) + this.delimiters + this.refused < room
  }

  /** Whether the reading holds a bracket at `at`. */
  holds(at: number): boolean {
    return at >= this.from && at < this.to && this.steps[at] !== 0
  }

  /**
   * Whether another reading with `open` brackets behind its note, none of an extension, goes on like this one from the
   * bracket at `at` until its note closes: the closer of an extension takes no link tail, so none may close here either.
   */
  goesOnFrom(at: number, open: number): boolean {
    return this.holds(at) && this.above[at]! >= open
  }

  /** See `NoteRecord.closes`. */
  closes(start: number, room: number, likely: boolean): boolean | null {
    if (this.refusedExtension && !likely) return null
    if (this.below[start + 2]! > 0) return true
    const fall = this.fall[start + 1]!
    if (fall >= room) return true
    return fall + this.delimiters + (likely ? 0 : this.refused) < room ? false : null
  }
}

/** Notes may read what follows in more than one way, since an atom that starts in one of them may hide a bracket of the next. */
const MOST_READINGS = 4

export class NoteRecord {
  /** Whether a note that may close is open, so that its brackets are recorded. */
  on = false
  private current = new BracketReading()
  /** The readings up to the end of the content, and the last one that met one of them. */
  private readonly whole: BracketReading[] = []
  private joined: BracketReading | null = null
  private readonly spare: BracketReading[] = []
  /** The brackets of the last pass over the rest of the content in which every caret pair opened, or null. */
  private opened: BracketReading | null = null

  /** The text behind `at` reads as it did, so what earlier reads recorded holds there. */
  holdBehind(at: number): void {
    this.on = false
    for (const reading of [...this.whole, this.joined, this.opened]) reading?.holdBehind(at)
  }

  /** A pass in which every caret pair opens starts at `start`, in a content of `length` characters. */
  startOpened(start: number, length: number): void {
    this.on = true
    this.current.start(start, length, false)
  }

  /** That pass came to the end of the content at `end`. */
  finishOpened(end: number): void {
    this.current.finish(end, null)
    const last = this.opened
    this.opened = this.current
    this.current = last ?? this.spare.pop() ?? new BracketReading()
    this.on = false
  }

  startLine(at: number): void {
    this.current.startLine(at)
  }

  /** Whether the notes that are open at the line start `at` stay open, with `room` for more entries, where every caret pair opens. */
  staysOpened(at: number, room: number): boolean {
    return this.opened?.staysOpen(at, room) === true
  }

  /** Forgets what the passes of another read recorded. */
  forget(): void {
    this.on = false
    if (this.joined !== null) this.spare.push(this.joined)
    this.joined = null
    if (this.opened !== null) this.spare.push(this.opened)
    this.opened = null
    this.spare.push(...this.whole.splice(0))
  }

  /** Gives back the memory of a content that needed it. */
  release(): void {
    this.forget()
    if (this.spare.length === 0) return
    this.spare.length = 0
    this.current = new BracketReading()
  }

  get empty(): boolean {
    return this.whole.length === 0
  }

  /** The note at `start` opens in a content of `length` characters. */
  start(start: number, length: number): void {
    this.on = true
    this.current.start(start, length)
  }

  /** An opener at `at` was read above `open` brackets, with room for it or not. */
  open(at: number, open: number): void {
    this.current.write(at, OPENS, open)
  }

  /** The bracket that opened last was one of an extension, at `place` on the bracket stack. */
  openExtension(place: number): void {
    this.current.extensions.push(place)
  }

  /** The bracket at `place` on the stack closed at `at`. */
  close(at: number, place: number): void {
    const { current } = this
    current.write(at, CLOSES, place + 1)
    if (current.extensions.at(-1) === place) current.extensions.pop()
  }

  /** A delimiter opened, and `open` are open behind the note. */
  delimiter(open: number): void {
    this.current.delimiters = Math.max(this.current.delimiters, open)
  }

  /** A delimiter found no room. */
  refuse(): void {
    if (this.on) this.current.refused++
  }

  /** An extension bracket found no room. */
  refuseExtension(): void {
    if (this.on) this.current.refusedExtension = true
  }

  /** The note stayed open to the end of the content at `end`. */
  finish(end: number): void {
    this.current.finish(end, null)
    this.whole.push(this.current)
    this.current = (this.whole.length > MOST_READINGS ? this.whole.shift() : this.spare.pop()) ?? new BracketReading()
    this.on = false
  }

  /** The reading of an earlier note that goes on from `at` like the one recorded now with `open` brackets, if there is one. */
  meeting(at: number, open: number): BracketReading | null {
    if (this.current.extensions.length > 0) return null
    for (const reading of this.whole) if (reading.goesOnFrom(at, open)) return reading
    return null
  }

  /** The note is open where its reading meets `rest`, at `at`. */
  join(at: number, rest: BracketReading): void {
    this.current.finish(at, rest)
    const free = this.joined ?? this.spare.pop() ?? new BracketReading()
    this.joined = this.current
    this.current = free
    this.on = false
  }

  /**
   * Whether the note at `start` closes when `room` more entries may be open, itself included, or null where only reading
   * it tells. Past the room an opener is text and its closer pops one in front of it. So a fall by the whole room from
   * any later point closes the note too. A `likely` answer leaves out the delimiters that found no room.
   */
  closes(start: number, room: number, likely = false): boolean | null {
    const reading = this.joined?.holds(start + 1) === true ? this.joined : this.whole.find((one) => one.holds(start + 1))
    return reading?.closes(start, room, likely) ?? null
  }
}
