// C2-I-089 with C2-I-118: the brackets that were read behind a note, those past the depth cap included. Inside a note
// that closes each caret pair is an ordinary bracket, as it is inside every later note read on its own. So once a note
// stays open, its brackets tell of each later note whether it closes, and one more pass settles all of them.

const OPENS = 1
const CLOSES = -1

/** The brackets of one reading, from the note at `from` up to `to`. */
class BracketReading {
  from = Infinity
  to = 0
  /** The most delimiters that were open at once behind the note, which take room from the brackets. */
  delimiters = 0
  /** Per offset, the bracket that was read there: it opens, it closes, or 0 for none. */
  private steps = new Int8Array(0)
  private next = 0
  /** Per offset, over the brackets from there on: how far the depth falls below where it starts, and from its highest point. */
  private below = new Int32Array(0)
  private fall = new Int32Array(0)

  start(start: number, length: number): void {
    if (this.steps.length <= length) {
      this.steps = new Int8Array(length + 1)
      this.below = new Int32Array(length + 1)
      this.fall = new Int32Array(length + 1)
    }
    this.from = start
    this.next = start
    this.delimiters = 0
    this.write(start + 1, OPENS)
  }

  write(at: number, step: number): void {
    this.steps.fill(0, this.next, at)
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
    for (let at = end - 1; at >= this.from; at--) {
      fall[at] = Math.max(fall[at + 1]!, below[at + 1]!)
      below[at] = Math.max(0, below[at + 1]! - steps[at]!)
    }
  }

  /** Whether the reading holds a bracket at `at`. Another one that meets it there goes on like it. */
  meets(at: number): boolean {
    return at >= this.from && at < this.to && this.steps[at] !== 0
  }

  /** See `NoteRecord.closes`. */
  closes(start: number, room: number): boolean | null {
    if (this.below[start + 2]! > 0) return true
    const fall = this.fall[start + 1]!
    if (fall >= room) return true
    return fall + this.delimiters < room ? false : null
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

  /** Forgets what the passes of another read recorded. */
  forget(): void {
    this.on = false
    if (this.joined !== null) this.spare.push(this.joined)
    this.joined = null
    this.spare.push(...this.whole.splice(0))
  }

  get empty(): boolean {
    return this.whole.length === 0
  }

  /** The note at `start` opens in a content of `length` characters. */
  start(start: number, length: number): void {
    this.on = true
    this.current.start(start, length)
  }

  open(at: number): void {
    this.current.write(at, OPENS)
  }

  close(at: number): void {
    this.current.write(at, CLOSES)
  }

  /** A delimiter opened, and `open` are open behind the note. */
  delimiter(open: number): void {
    this.current.delimiters = Math.max(this.current.delimiters, open)
  }

  /** The note stayed open to the end of the content at `end`. */
  finish(end: number): void {
    this.current.finish(end, null)
    this.whole.push(this.current)
    this.current = (this.whole.length > MOST_READINGS ? this.whole.shift() : this.spare.pop()) ?? new BracketReading()
    this.on = false
  }

  /** The reading of an earlier note that goes on from `at` like the one that is recorded now, if there is one. */
  meeting(at: number): BracketReading | null {
    for (const reading of this.whole) if (reading.meets(at)) return reading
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
   * any later point closes the note too.
   */
  closes(start: number, room: number): boolean | null {
    if (this.joined?.meets(start + 1) === true) return this.joined.closes(start, room)
    return this.meeting(start + 1)?.closes(start, room) ?? null
  }
}
