// C2-I-089 with C2-I-118: the brackets that were read behind a note, those past the depth cap included. Inside a note
// that closes each caret pair is an ordinary bracket, as it is inside every later note read on its own. So once a note
// stays open, its brackets tell of each later note whether it closes, and one more pass settles all of them.
import type { NoteSigns } from './alt-images.ts'
import { DEPTH_CAP } from './inline-tables.ts'
import { BACKSLASH, BACKTICK, BRACKET_CLOSE, BRACKET_OPEN, LF } from './chars.ts'

const OPENS = 1
const CLOSES = -1
const NO_EXTENSION = 255

/** Stands for more brackets than may be open. */
const ANY = 1 << 29

// The numbers of a `WorstFall` that are kept per offset.
const WORST_WIDTH = 6

/** A label, a destination or a block that reads alike where the closer in front of it does not take it. */
const PLAIN_TAIL = /\[[\w ^-]*\]|\([\w ^-]*\)|\{[\w .#-]*\}|[^[({]|$/y

/**
 * Whether the text behind the closer at `at` holds other brackets where the closer takes it as its tail. One of a note or
 * of an extension takes none, and neither does one that closes nothing.
 */
function changesTail(text: string, at: number): boolean {
  PLAIN_TAIL.lastIndex = at + 1
  return !PLAIN_TAIL.test(text)
}

/**
 * How far the depth falls behind an offset at most, whatever becomes of each `%%` there: a comment takes the rest of its
 * line, and an atom that starts in it then reads as text up to the next line that starts outside every atom.
 */
class WorstFall {
  below = 0
  fall = 0
  private textBelow = 0
  private textFall = 0
  private lineBelow = 0
  private lineFall = 0
  private readonly text: string

  constructor(text: string) {
    this.text = text
  }

  /** Keeps what holds at `at` in `states`, so that another reading can go back from there. */
  save(states: Int32Array, at: number): void {
    const place = at * WORST_WIDTH
    states[place] = this.below
    states[place + 1] = this.fall
    states[place + 2] = this.textBelow
    states[place + 3] = this.textFall
    states[place + 4] = this.lineBelow
    states[place + 5] = this.lineFall
  }

  restore(states: Int32Array, at: number): void {
    const [below = 0, fall = 0, textBelow = 0, textFall = 0, lineBelow = 0, lineFall = 0] =
      states.subarray(at * WORST_WIDTH, (at + 1) * WORST_WIDTH)
    Object.assign(this, { below, fall, textBelow, textFall, lineBelow, lineFall })
  }

  /** Goes back over the character at `at`, where the bracket `step` was read and a `percent` sign that may be a comment. */
  back(at: number, step: number, startsLine: boolean, percent: boolean): void {
    this.fall = Math.max(this.fall, this.below)
    this.below = Math.max(0, this.below - step)
    this.textFall = Math.max(this.textFall, this.textBelow)
    // Capped, since the sums of many such steps would not fit where they are saved.
    this.textBelow = Math.min(ANY, Math.max(0, this.textBelow - this.textStep(at)))
    if (percent) this.mayHideLine()
    if (startsLine) {
      this.textBelow = this.below
      this.textFall = this.fall
    }
    if (at > 0 && this.text.charCodeAt(at - 1) === LF) {
      this.lineBelow = this.textBelow
      this.lineFall = this.textFall
    }
  }

  private mayHideLine(): void {
    this.below = Math.max(this.below, this.lineBelow)
    this.fall = Math.max(this.fall, this.lineFall)
    this.textBelow = Math.max(this.textBelow, this.lineBelow)
    this.textFall = Math.max(this.textFall, this.lineFall)
  }

  /** The bracket at `at` where no atom hides it. A code span may hide any number of them. */
  private textStep(at: number): number {
    const code = this.text.charCodeAt(at)
    if (code === BACKTICK) return -ANY
    if (code === BRACKET_CLOSE) return changesTail(this.text, at) ? -ANY : CLOSES
    return code === BRACKET_OPEN && this.text.charCodeAt(at - 1) !== BACKSLASH ? OPENS : 0
  }
}

let finished = 0

/** The brackets of one reading, from the note at `from` up to `to`. */
class BracketReading {
  /** Tells it from every other one that finished, since the memory is used again. */
  number = 0
  from = Infinity
  to = 0
  /** The most delimiters that were open at once behind the note, which take room from the brackets. */
  delimiters = 0
  /** The most entries that were open where an opener was read. */
  peak = 0
  /** The delimiters that found no room. A later note may have it. */
  refused = 0
  /** Whether an extension bracket found no room. Where a later note has it, the closer takes no link tail. */
  refusedExtension = false
  /** The places of the open extension brackets on the bracket stack. */
  readonly extensions: number[] = []
  /** Per offset, the bracket that was read there: it opens, it closes, or 0 for none. */
  private steps = new Int8Array(0)
  private next = 0
  /** The line starts outside every atom, each with how many brackets were open there and how many more entries could be. */
  private readonly lines = new Map<number, { depth: number, room: number }>()
  /** The `%%` that were read as text, which may yet be comments. */
  readonly percents = new Set<number>()
  /** The last line start, and the last closer of a bracket in front of its line whose tail depends on what it closes. */
  private line = 0
  private tailTo = -1
  /** Per bracket, how many others stood above the last open extension bracket when it was read, or `NO_EXTENSION`. */
  private above = new Uint8Array(0)
  /** Per offset, over the brackets from there on: how far the depth falls below where it starts, and from its highest point. */
  private below = new Int32Array(0)
  private fall = new Int32Array(0)
  /** The `WorstFall` per offset, or null where nothing asks for it. */
  private worst: Int32Array | null = null

  /** Where the reading starts, behind the bracket of its note, with how many brackets open, and the room for more. */
  private first = 0
  private firstDepth = 0
  room = 0
  /** The reading that this one goes on like from where it ends, if it ends in front of the content. */
  private rest: BracketReading | null = null
  /** How far `depthAt` counted, and the brackets that were open there. */
  private walked = 0
  private walkedDepth = 0

  /** The reading starts at `start`, with the bracket of a note or, for all brackets of a content, with none. */
  start(start: number, length: number, room: number, note = true, depth = 0): void {
    this.first = note ? start + 2 : start
    this.firstDepth = depth
    this.room = room
    this.walked = this.first
    this.walkedDepth = depth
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
    this.line = start
    this.tailTo = -1
    this.percents.clear()
    if (note) this.write(start + 1, OPENS, 0)
  }

  /** The bracket at `at` was read while `open` were open. */
  write(at: number, step: number, open: number): void {
    if (at > this.next) this.steps.fill(0, this.next, at)
    const extension = this.extensions.at(-1)
    this.above[at] = extension === undefined ? NO_EXTENSION : open - extension - 1
    this.steps[at] = step
    this.next = at + 1
  }

  /** The reading ends at `end`: with the content `text`, or where `rest` reads the same from there on. */
  finish(text: string, end: number, rest: BracketReading | null, tellsWorst: boolean): void {
    this.number = ++finished
    this.to = end
    this.rest = rest
    this.steps.fill(0, this.next, end)
    this.below[end] = rest?.below[end] ?? 0
    this.fall[end] = rest?.fall[end] ?? 0
    this.delimiters = Math.max(this.delimiters, rest?.delimiters ?? 0)
    this.refused += rest?.refused ?? 0
    this.refusedExtension ||= rest?.refusedExtension ?? false
    this.finishFalls(end)
    if (tellsWorst) this.finishWorst(text, end, rest)
    else this.worst = null
  }

  /** Tells per offset in front of `end` how far the depth falls from there on. */
  private finishFalls(end: number): void {
    const { from, steps, below, fall } = this
    let falls = fall[end]!
    let depth = below[end]!
    // This runs once per character, so it keeps to locals.
    for (let at = end - 1; at >= from; at--) {
      if (depth > falls) falls = depth
      depth -= steps[at]!
      if (depth < 0) depth = 0
      fall[at] = falls
      below[at] = depth
    }
  }

  private finishWorst(text: string, end: number, rest: BracketReading | null): void {
    const size = this.steps.length * WORST_WIDTH
    const states = this.worst?.length === size ? this.worst : new Int32Array(size)
    const worst = new WorstFall(text)
    if (rest?.worst) worst.restore(rest.worst, end)
    worst.save(states, end)
    for (let at = end - 1; at >= this.from; at--) {
      worst.back(at, this.steps[at]!, this.lines.has(at), this.percents.has(at))
      worst.save(states, at)
    }
    this.worst = states
  }

  /** The reading holds only behind `at` from now on, where the text reads as it did. */
  holdBehind(at: number): void {
    this.from = Math.max(this.from, at + 1)
  }

  /** A line of the content starts at `at` outside every atom. */
  startLine(at: number, depth: number, room: number): void {
    this.lines.set(at, { depth, room })
    this.line = at
  }

  /**
   * Whether the text from the line start `at` on finds room as it did where now `depth` brackets are open there and `room`
   * is left: it stands alike, or each opener finds room in both.
   */
  hadRoomAt(at: number, depth: number, room: number): boolean {
    const line = this.lines.get(at)
    if (line === undefined || at < this.from) return false
    return (line.depth === depth && line.room === room) || (this.peak < DEPTH_CAP && this.peak - (DEPTH_CAP - line.room) < room)
  }

  /** The closer at `at` closed the bracket that opened at `open` in the content `text`, or none for -1. */
  noteTail(text: string, at: number, open: number): void {
    if (open < this.line && changesTail(text, at)) this.tailTo = at
  }

  /** Whether each closer behind `at` takes the same tail where it closes another bracket in front of its line. */
  keepsTails(at: number): boolean {
    return at > this.tailTo
  }

  /** Whether a line of the content is known to start at `at` outside every atom. */
  startsLine(at: number): boolean {
    return at >= this.from && this.lines.has(at)
  }

  /**
   * Whether each bracket that is open at `at`, a line start or the start of a bracket, but the last `above` of them, stays
   * open behind it with `room` for more entries, whatever becomes of each `%%` there.
   */
  staysOpen(at: number, room: number, above: number): boolean {
    const place = at * WORST_WIDTH
    return this.worst !== null && !this.refusedExtension && (this.worst[place] ?? Infinity) <= above &&
      (this.worst[place + 1] ?? 0) + this.delimiters + this.refused < room
  }

  /** How many brackets were open in the reading at `at`, where an opener without room is text (C2-I-118). */
  depthAt(at: number): number {
    if (at < this.walked) {
      this.walked = this.first
      this.walkedDepth = this.firstDepth
    }
    const most = this.firstDepth + this.room
    for (; this.walked < at; this.walked++) {
      const { steps } = this.walked < this.to ? this : (this.rest ?? this)
      this.walkedDepth = Math.max(0, Math.min(most, this.walkedDepth + (steps[this.walked] ?? 0)))
    }
    return this.walkedDepth
  }

  /** Whether delimiters took room from the brackets, or an extension bracket found none. */
  get plain(): boolean {
    return this.delimiters + this.refused === 0 && !this.refusedExtension
  }

  /** Whether the last `above` brackets and one more are enough for all that close behind `at`, with `room` for more. */
  fallsWithin(at: number, above: number, room: number): boolean {
    return !this.refusedExtension && (this.below[at] ?? Infinity) <= above &&
      (this.fall[at] ?? Infinity) + this.delimiters + this.refused < room
  }

  /** The reading that tells what stands at `at`, this one or the one that it goes on like, or null. */
  tellerAt(at: number): BracketReading | null {
    if (at < this.to) return this.holds(at) ? this : null
    return this.rest !== null && this.rest.from <= this.to && this.rest.holds(at) ? this.rest : null
  }

  /** Whether the text reads on alike from `at`: a bracket stands there or a line starts there. */
  meetsAt(at: number): boolean {
    return this.holds(at) || this.startsLine(at)
  }

  /** The `%%` that were read as text from the one or the other on. */
  * signs(): Generator<number> {
    yield* this.percents
    if (this.rest !== null) for (const at of this.rest.signs()) if (at >= this.to) yield at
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
  /** Whether the readings also tell what holds whatever becomes of each `%%`, as parts that may end in notes ask. */
  tellsWorst = false
  private current = new BracketReading()
  /** The readings up to the end of the content, and the last one that met one of them. */
  private readonly whole: BracketReading[] = []
  private joined: BracketReading | null = null
  private readonly spare: BracketReading[] = []
  /** The brackets of the last pass over the rest of the content in which every caret pair opened, or null. */
  private opened: BracketReading | null = null
  /** The readings of the notes in front of a walk, each with the brackets that are open in it when the note closes. */
  private readonly inFront = new Map<BracketReading, { depth: number, above: number, room: number }>()

  /** The text behind `at` reads as it did, so what earlier reads recorded holds there. */
  holdBehind(at: number): void {
    this.on = false
    for (const reading of [...this.whole, this.joined, this.opened]) reading?.holdBehind(at)
  }

  /**
   * A pass in which every caret pair opens starts at `start` with `depth` brackets open, in a content of `length`
   * characters.
   */
  startOpened(start: number, length: number, depth: number, room: number): void {
    this.on = true
    this.current.start(start, length, room, false, depth)
  }

  /** That pass came to the end of the content `text`. */
  finishOpened(text: string, peak: number): void {
    this.current.peak = peak
    this.current.finish(text, text.length, null, this.tellsWorst)
    const last = this.opened
    this.opened = this.current
    this.current = last ?? this.spare.pop() ?? new BracketReading()
    this.on = false
  }

  startLine(at: number, depth: number, room: number): void {
    this.current.startLine(at, depth, room)
  }

  /** The `%%` at `at` was read as text. */
  keepPercent(at: number): void {
    if (this.on) this.current.percents.add(at)
  }

  /**
   * Whether the notes that are open at the line start `at` stay open where every caret pair opens, with `room` for more
   * entries and `above` other brackets open in the last of them.
   */
  staysOpened(at: number, room: number, above = 0): boolean {
    const { opened } = this
    return opened?.startsLine(at) === true && (above === 0 || opened.keepsTails(at)) && opened.staysOpen(at, room, above)
  }

  /** Whether the note at `start` stays open with `room` for more entries, whatever becomes of each `%%` behind it. */
  staysText(start: number, room: number): boolean {
    return this.reading(start)?.staysOpen(start + 2, room - 1, 0) === true
  }

  /** Forgets what the passes of another read recorded. */
  forget(): void {
    this.on = false
    if (this.joined !== null) this.spare.push(this.joined)
    this.joined = null
    if (this.opened !== null) this.spare.push(this.opened)
    this.opened = null
    if (this.whole.length > 0) this.spare.push(...this.whole.splice(0))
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
  start(start: number, length: number, room: number): void {
    this.on = true
    this.current.start(start, length, room)
  }

  /** A pass goes on at `at` inside a note that closes. */
  resume(at: number, length: number): void {
    this.on = true
    this.current.start(at, length, 0, false)
  }

  /**
   * Keeps the readings that tell of the `notes` in front of the note at `note` that they stay open. Returns whether there
   * is one for each.
   */
  keepInFront(notes: readonly number[], note: number): boolean {
    this.inFront.clear()
    for (const start of notes) {
      const reading = this.reading(start)
      if (reading === undefined) return false
      const outside = reading.depthAt(start + 2)
      const depth = reading.depthAt(note) + 1
      // The last note has the fewest brackets above it.
      this.inFront.set(reading, { depth, above: depth - outside, room: reading.room - outside })
    }
    return true
  }

  /** Whether the notes in front stay open where the closer at `at` is now the one of the note that `keepInFront` was given. */
  inFrontStayOpen(at: number): boolean {
    for (const [reading, { depth, above, room }] of this.inFront) {
      const teller = reading.tellerAt(at)
      if (teller === null) return false
      if (reading.plain && depth >= reading.depthAt(at)) continue
      if (!teller.fallsWithin(at, above, room)) return false
    }
    return true
  }

  /** Whether the last pass with every caret pair open had `depth` brackets open at `at`, and nothing but brackets counts. */
  openedStandsAt(at: number, depth: number): boolean {
    const { opened } = this
    return opened?.meetsAt(at) === true && opened.keepsTails(at) && opened.plain && opened.depthAt(at) === depth
  }

  /**
   * Whether the notes behind `at` open and close as in the last pass with every caret pair open, where it now has `depth`
   * brackets open and `room` for more.
   */
  openedReadsOn(at: number, depth: number, room: number): boolean {
    const { opened } = this
    if (opened?.meetsAt(at) !== true || !opened.keepsTails(at)) return false
    return opened.hadRoomAt(at, depth, room)
  }

  /** Whether the last pass with every caret pair open tells what stands behind `at`. */
  openedMeets(at: number): boolean {
    return this.opened?.meetsAt(at) === true
  }

  /**
   * Whether the notes that the pass with every caret pair open left open stay so, where it now has `depth` brackets open at
   * `at`, `above` of them above the last of these notes, and `room` for more.
   */
  openedStays(at: number, depth: number, above: number, room: number): boolean {
    const { opened } = this
    if (opened?.meetsAt(at) !== true || !opened.keepsTails(at)) return false
    return (opened.plain && depth >= opened.depthAt(at)) || opened.fallsWithin(at, above, room)
  }

  /** An opener at `at` was read above `open` brackets, with room for it or not. */
  open(at: number, open: number): void {
    this.current.write(at, OPENS, open)
  }

  /** The bracket that opened last was one of an extension, at `place` on the bracket stack. */
  openExtension(place: number): void {
    this.current.extensions.push(place)
  }

  /** The bracket at `place` on the stack, which opened at `open`, closed at `at` in the content `text`. */
  close(text: string, at: number, place: number, open: number): void {
    const { current } = this
    if (this.tellsWorst) current.noteTail(text, at, open)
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

  /** The note stayed open to the end of the content `text`. */
  finish(text: string): void {
    this.current.finish(text, text.length, null, this.tellsWorst)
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
  join(text: string, at: number, rest: BracketReading): void {
    this.current.finish(text, at, rest, this.tellsWorst)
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
    return this.reading(start)?.closes(start, room, likely) ?? null
  }

  /** The `%%` that were read as text behind the note at `start` while it was open, or null where no reading tells. */
  signsBehind(start: number): NoteSigns | null {
    const reading = this.reading(start)
    return reading === undefined ? null : { number: reading.number, signs: () => reading.signs() }
  }

  /** The reading that holds the note at `start`. */
  private reading(start: number): BracketReading | undefined {
    return this.joined?.holds(start + 1) === true ? this.joined : this.whole.find((one) => one.holds(start + 1))
  }
}
