// C2-I-074 with C2-I-024: the alt text of an image is source, so no line comment starts in it, but a `%%` that stands in
// no image once it is read as text is a comment. The leftmost such `%%` is settled first, since it takes the brackets
// behind it, and the content is read again. Each read here therefore keeps every `%%` that may stand in an image, and
// what it kept where no image formed is settled up to the first one whose comment changes what follows.

import { ClosedLines } from './closed-lines.ts'

// A part of a content may read this many characters again, or this many times its length, so the cost stays linear. Past
// that a few reads settle every `%%` they show outside an image at once. The space behind a `%%` is not counted: the
// writer adds one (C2-A-074), and what it wrote has to get as many reads as the source had.
const FREE_CHARACTERS = 1 << 14
const EXACT_READS = 8
/** The reads past the exact ones. After the last of them every `%%` that is left is a comment. */
export const HASTY_READS = 8
const SPACED_PERCENT = '%% '
/** Up to the line end: a closing bracket, or the start of an atom or a footnote label that may cross the line end. */
const REACHES_OUT = /[^\n\]{`<]*?(?:[\]{`<]|\[\^)/y

/** What the end of a read shows of its content. */
export interface ReadEnd {
  /** The part of the content that was read. */
  from: number
  to: number
  /** The end of the line of a `%%` when it takes only text, or -1. */
  textEnd: (at: number) => number
  /** How many more entries may be open before an opener is text (C2-I-118), and the first bracket that was. */
  room: number
  refused: number
}

/** An image that formed: the start of its `![` and the offset of its `]`. */
interface FormedImage {
  start: number
  end: number
}

/** The characters that a read of `text` counts. */
function charge(text: string): number {
  let { length } = text
  for (let at = text.indexOf(SPACED_PERCENT); at >= 0; at = text.indexOf(SPACED_PERCENT, at + SPACED_PERCENT.length)) length--
  return length
}

/** How often a content that is one part may be read exactly for its images. */
export function exactReads(text: string): number {
  return Math.max(EXACT_READS, Math.floor(FREE_CHARACTERS / charge(text)))
}

export class AltImages {
  /**
   * Whether a `%%` in the alt text of an image cuts a label there. The writer reads its spelling of an alt text this way
   * too, since behind many images that never form a `%%` may end as a comment.
   */
  cutsLabels = false
  /** The `%%` the reads so far showed to be comments. */
  private comments = new Set<number>()
  /** After the last read: the `%%` that are text, all in front of the first one not settled. The rest are comments. */
  private texts: Set<number> | null = null
  /** The reads of the part so far, the characters they count, and those of them past the bound. */
  private reads = 0
  private spent = 0
  private hasty = 0
  /** The last comment settled in the part, or -1, and whether the pass read a settled comment of any part. */
  private settledTo = -1
  private passedComment = false
  /** The open images that keep a `%%`. */
  private keeping = 0
  /** The first `%%` the pass kept that no image covers so far, or -1, and the last one that a part in front kept, or -1. */
  private loose = -1
  private keptInFront = -1
  /** Where the read first met a caret pair whose brackets pair in a way that the notes still decide (C2-I-089). */
  private caretFrom = Infinity
  private text = ''
  /** The first `![` and the last `]` of the content, or null before they are asked for. */
  private bounds: readonly [number, number] | null = null
  /** What the pass read: the images in the order of their ends, the `%%` it kept, and those it cut a label at. */
  private readonly formed: FormedImage[] = []
  private readonly kept: number[] = []
  private readonly cut = new Set<number>()
  readonly lines = new ClosedLines()
  /** The `%%` that the earlier passes of the read kept, and those that some pass kept in a label. */
  private readonly earlier = new Set<number>()
  private readonly inLabels = new Set<number>()
  /** Whether the bracket that closes now is an image opener with a kept `%%` behind it: the image rests on its label. */
  private closing = false
  /** For a note read on its own ahead of the pass: what that pass cut a label at. */
  private cutBefore: ReadonlySet<number> | null = null
  /** The last `%%` that `hides` looked behind, since many labels may be cut at the same one. */
  private hidden: { at: number, reaches: boolean } | null = null

  reset(text: string): void {
    this.text = text
    this.bounds = null
    this.hidden = null
    this.keptInFront = -1
    if (this.comments.size > 0) this.comments.clear()
    this.startPart()
  }

  /** Starts a part of the content with a bound of its own. Returns whether the content may be read in parts. */
  startPart(): boolean {
    this.reads = 0
    this.spent = 0
    this.hasty = 0
    this.settledTo = -1
    this.texts = null
    return true
  }

  /** The part ends at `end`. A `%%` behind it that cut a label in front of it is a comment there too. */
  endPart(end: number): void {
    for (const at of this.cut) if (at >= end) this.comments.add(at)
    this.keptInFront = this.kept.at(-1) ?? this.keptInFront
    this.startPart()
  }

  /** Reads `%%` as this does, for a note read on its own ahead of the pass, which learns nothing from it. */
  ahead(into: AltImages): AltImages {
    into.text = this.text
    into.comments = this.comments
    into.texts = this.texts
    into.bounds = this.bounds
    into.cutsLabels = this.cutsLabels
    into.startRead()
    into.startPass(this.keeping)
    into.caretFrom = this.caretFrom
    into.keptInFront = this.keptInFront
    into.cutBefore = this.cut
    return into
  }

  /** Lets go of what `ahead` shared. */
  leave(): void {
    this.text = ''
    this.comments = new Set()
    this.texts = null
    this.cutBefore = null
  }

  startRead(): void {
    this.caretFrom = Infinity
    this.kept.length = 0
    if (this.earlier.size > 0) this.earlier.clear()
    if (this.inLabels.size > 0) this.inLabels.clear()
  }

  /** Starts a pass where `openers` images are open. */
  startPass(openers: number): void {
    this.passedComment = false
    this.keeping = openers
    this.loose = -1
    this.formed.length = 0
    for (const at of this.kept) this.earlier.add(at)
    this.kept.length = 0
    this.lines.start()
    if (this.cut.size > 0) this.cut.clear()
  }

  /** A caret pair at `at` stands in an open note, and its brackets pair in another way where the caret is text. */
  caretInNote(at: number): void {
    this.caretFrom = Math.min(this.caretFrom, at)
  }

  /**
   * The `%%` at `at` is a comment since no image is open. One that is open once a line above is settled may keep it, and
   * then a closing bracket or an atom behind it changes what follows.
   */
  private hides(at: number): void {
    if (this.lines.empty || this.comments.has(at)) return
    if (this.hidden?.at !== at) this.hidden = { at, reaches: this.reachesOut(at) }
    if (this.hidden.reaches) this.lines.forget()
  }

  private reachesOut(at: number): boolean {
    REACHES_OUT.lastIndex = at
    return REACHES_OUT.test(this.text)
  }

  /** Whether the `%%` at `at`, inside `brackets` open brackets and `delimiters` open delimiters, is text for now. */
  keeps(at: number, brackets: number, delimiters: number): boolean {
    if (!this.mayKeep(at)) {
      this.hides(at)
      return false
    }
    this.lines.keep(brackets, delimiters)
    this.keep(at)
    return true
  }

  private keep(at: number): void {
    this.kept.push(at)
    if (this.loose < 0) this.loose = at
  }

  /** Whether the `%%` at `at` is text for now and does not cut the label it stands in. A comment in a label is one behind it. */
  keepsInLabel(at: number): boolean {
    if (this.cutsLabels) return false
    if (this.mayKeep(at) || (this.closing && this.texts === null && !this.comments.has(at))) return true
    this.cut.add(at)
    // As text the label may end on a later line.
    if (!this.comments.has(at)) this.lines.forget()
    return false
  }

  /** Keeps the `%%` at `at` in a label that closes. */
  keepInLabel(at: number): void {
    this.lines.keep(0, 0)
    this.keep(at)
    this.inLabels.add(at)
  }

  /**
   * Where no image is open, none can close over the `%%`, unless the notes turn a caret pair in front of it into a
   * bracket: an opener that stood in its label is open then.
   */
  private mayKeep(at: number): boolean {
    if (this.texts !== null) return this.texts.has(at)
    if (this.comments.has(at)) {
      this.passedComment = true
      return false
    }
    if (this.cut.has(at) || this.cutBefore?.has(at) === true) return false
    return this.keeping > 0 || (at > this.caretFrom && this.inBounds(at))
  }

  private inBounds(at: number): boolean {
    this.bounds ??= [this.text.indexOf('!['), this.text.lastIndexOf(']')]
    const [first, last] = this.bounds
    return first >= 0 && first < at && at < last
  }

  /** How many openers are open that may form an image. */
  get openers(): number {
    return this.keeping
  }

  /** Whether an open image may still cover a `%%` that no image covers so far. */
  get undecided(): boolean {
    return this.keeping > 0 && this.loose >= 0
  }

  enter(): void {
    this.keeping++
  }

  /** The bracket of the opener at `start` closes, whether an image forms or not. */
  close(start: number): void {
    this.keeping--
    this.closing = (this.kept.at(-1) ?? this.keptInFront) > start
  }

  /** What is glued to the closed bracket was read. */
  closed(): void {
    this.closing = false
  }

  form(start: number, end: number): void {
    this.formed.push({ start, end })
    if (this.loose < start) return
    // One in the label behind the alt text is not covered.
    const last = this.kept.at(-1) ?? -1
    this.loose = last > end ? last : -1
  }

  /** Whether a settled comment stands in the part, in front of `pos`. */
  settledBefore(pos: number): boolean {
    return this.passedComment || (this.settledTo >= 0 && this.settledTo < pos)
  }

  private settle(at: number): void {
    this.comments.add(at)
    this.settledTo = Math.max(this.settledTo, at)
  }

  /** Whether the read kept a `%%`, so that `settles` has to look at it. */
  get unsettled(): boolean {
    return this.kept.length > 0 || this.earlier.size > 0
  }

  /**
   * Settles the leftmost `%%` the last pass kept outside an image as a comment; returns whether the content needs
   * another read. The next one is settled along with it where what follows does not depend on the comment.
   */
  settles(end: ReadEnd): boolean {
    const misread = this.misread()
    if (misread.length === 0) return false
    if (this.texts !== null) {
      if (this.texts.size === 0) return false
      this.texts.clear()
      return true
    }
    if (this.readsExactly(end)) this.settleRun(misread, end)
    else {
      this.hasty++
      this.settleAll(misread, end.refused)
    }
    if (this.hasty > HASTY_READS) this.texts = new Set(this.kept.filter((at) => at < misread[0]!))
    return true
  }

  /** Whether the part may not be read once more within its bound after the read that ended so. */
  isLastRead({ from, to }: ReadEnd): boolean {
    return this.reads + 1 >= EXACT_READS && this.spent + 2 * charge(this.text.slice(from, to)) > FREE_CHARACTERS
  }

  /** Counts a read, and returns whether the part may be read once more within its bound. */
  private readsExactly(end: ReadEnd): boolean {
    const last = this.isLastRead(end)
    this.reads++
    this.spent += charge(this.text.slice(end.from, end.to))
    return this.hasty === 0 && !last
  }

  /** Makes the leading `%%` of `misread` comments, up to the first one that what follows depends on. */
  private settleRun(misread: readonly number[], end: ReadEnd): void {
    const followsAlone = this.lineTest(end)
    let lineEnd = -1
    for (const at of misread) {
      this.settle(at)
      if (at < lineEnd) continue
      if (this.inLabels.has(at)) return
      lineEnd = end.textEnd(at)
      if (lineEnd >= 0) continue
      lineEnd = this.text.indexOf('\n', at)
      if (lineEnd < 0 || !followsAlone(at, lineEnd)) return
    }
  }

  /**
   * Makes each `%%` of `misread` a comment, but those that a comment in front of them may bring into an image: behind the
   * opener `refused`, or in a label that such a comment takes the opener of.
   */
  private settleAll(misread: readonly number[], refused: number): void {
    const before = misread.filter((at) => at < refused)
    const settled = before.length > 0 ? before : misread
    const free = settled.filter((at) => !this.inLabels.has(at))
    this.settle(settled[0]!)
    for (const at of free.length > 0 ? free : settled) this.settle(at)
  }

  /** A test whether the text behind the line of the `%%` at `at` reads the same once that is a comment, asked in source order. */
  private lineTest({ room }: ReadEnd): (at: number, lineEnd: number) => boolean {
    if (this.caretFrom !== Infinity) return () => false
    const lineOf = this.lines.sweep()
    let number = 0
    let left = room
    return (at, lineEnd) => {
      number = this.kept.indexOf(at, number)
      // One that only an earlier pass kept stands on no line of this one.
      if (number < 0) return false
      const line = lineOf(number)
      // Where openers were text for want of room, one entry less lets another in.
      if (line?.end !== lineEnd || (room < 0 && line.opens)) return false
      left -= line.reopened
      return line.reopened === 0 || left > 0
    }
  }

  /**
   * Each `%%` that some pass of the read kept and that stands in no image, in source order. One that the last pass read
   * in another atom still cuts a label in an earlier pass.
   */
  private misread(): number[] {
    const { formed, earlier } = this
    const kept = earlier.size === 0 ? this.kept : [...new Set([...earlier, ...this.kept])].sort((a, b) => a - b)
    const outside: number[] = []
    let outermost = Infinity
    let next = formed.length - 1
    for (let index = kept.length - 1; index >= 0; index--) {
      const at = kept[index]!
      for (let image = formed[next]; image !== undefined && image.end > at; image = formed[--next]) {
        outermost = Math.min(outermost, image.start)
      }
      if (at < outermost) outside.push(at)
    }
    return outside.reverse()
  }
}
