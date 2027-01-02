// C2-I-074 with C2-I-024: the alt text of an image is source, so no line comment starts in it, but a `%%` that stands in
// no image once it is read as text is a comment. The leftmost such `%%` is settled first, since it takes the brackets
// behind it, and the content is read again. Each read here therefore keeps every `%%` that may stand in an image, and
// what it kept where no image formed is settled up to the first one whose comment changes what follows.

import { ClosedLines, type Line } from './closed-lines.ts'
import { firstAbove } from './open-entries.ts'
import { type LineStart, OpenLines } from './open-lines.ts'
import { SeenSigns } from './seen-signs.ts'

// A part of a content may read this many characters again, or this many times its length, so the cost stays linear. Past
// that a few reads settle every `%%` they show outside an image at once. The space behind a `%%` is not counted: the
// writer adds one (C2-A-074), and what it wrote has to get as many reads as the source had.
const FREE_CHARACTERS = 1 << 14
const EXACT_READS = 8

// So many runs of comments may end early in a part without counting towards the bound on its reads. More of them count, and
// end early only while that many more reads are left for the others.
const SHORT_RUNS = 12
const READS_KEPT = 3
/** The reads past the exact ones. After the last of them every `%%` that is left is a comment. */
export const HASTY_READS = 8
// The attempts of a content may read this many characters, and this many times its length.
const FREE_ASIDE = 1 << 14
const READS_ASIDE = 8
const SPACED_PERCENT = '%% '
/** Up to the line end: a closing bracket, or the start of an atom that may cross the line end. */
const REACHES_OUT = /[^\n\]{`<]*[\]{`<]/y

/** Up to the line end: the start of a footnote label, which may cross the line end. */
const OPENS_LABEL = /[^\n]*?\[\^/y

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
  /** How many characters the passes of the read took. */
  read: number
}

/** Where the part stood before the run that ended at a line in doubt. */
interface Attempt {
  /** How many comments were settled in the part, and the last one of them. */
  settled: number
  settledTo: number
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

/** The reads of a part that count towards one bound, and their characters. */
class ReadBound {
  private reads = 0
  private spent = 0

  start(): void {
    this.reads = 0
    this.spent = 0
  }

  add(characters: number): void {
    this.reads++
    this.spent += characters
  }

  /** Whether fewer than `more` reads of as many characters may follow the next one. */
  isLast(characters: number, more = 1): boolean {
    return this.reads + more >= EXACT_READS && this.spent + (1 + more) * characters > FREE_CHARACTERS
  }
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
  private exact = new ReadBound()
  private shortRuns = 0
  /** Whether the last run ended early at no cost. */
  private isFree = false
  /**
   * The first line in doubt starts an attempt: each run ends at such a line. Where the attempt takes too many reads, what
   * it settled is taken back, and the rest of the part is read as if no line were in doubt.
   */
  private attempt: Attempt | null = null
  private mayAttempt = true
  private readonly careful = new ReadBound()
  /** The characters that attempts read in all parts. */
  aside = 0
  /** Both bounds before the careful parts, and how many comments were settled before the last attempt and before that of the content. */
  private exactBefore = this.exact
  private asideBefore = 0
  private commentsBefore = 0
  private contentBefore = 0
  /** Whether a careful part passed its bound. */
  gaveUp = false
  /** The comments settled in the part. */
  private readonly settledHere: number[] = []
  /** The reads past the bound. */
  private hasty = 0
  /** The last comment settled in the part, or -1, and whether the pass read a settled comment of any part. */
  settledTo = -1
  private passedComment = false
  /** The open images that keep a `%%`. */
  private keeping = 0
  /** The first `%%` the pass kept that no image covers so far, or -1, and the last one that a part in front kept, or -1. */
  private loose = -1
  private keptInFront = -1
  /** How many of the open images opened in front of it, and the first one that opened behind it, or Infinity. */
  private covering = 0
  private behind = Infinity
  /** From where on a kept `%%` may stand in an image that is still open, or null where no earlier read told. */
  private openFrom: number | null = null
  /** Where the read first met a caret pair whose brackets pair in a way that the notes still decide (C2-I-089). */
  caretFrom = Infinity
  private text = ''
  /** The last line end that was looked for, and from where on it is the next one. */
  private lineFrom = 0
  private lineTo = -1
  /** The last `%%` that was looked for: from where on, and where the first one stands. */
  private percentAfter = 0
  private percentAt = -1
  /** The first `![` and the last `]` of the content, or null before they are asked for. */
  private bounds: readonly [number, number] | null = null
  /**
   * What the pass read: the images that no other one holds, in source order, the `%%` it kept, and those it cut a label
   * at.
   */
  private readonly formed: FormedImage[] = []
  private readonly kept: number[] = []
  private readonly cut = new Set<number>()
  readonly lines = new ClosedLines()
  /**
   * The `%%` that the earlier passes of the read kept, and those that some pass kept in a label. In parts, what an earlier
   * read tells of the notes saves the pass that would show the label again.
   */
  private readonly earlier = new SeenSigns()
  private readonly inLabels = new Set<number>()
  /**
   * In parts that may end in notes: how many of `earlier` the pass has not come to, and those of them that it read in an atom
   * and that no image covers so far.
   */
  private before = 0
  private readonly hiddenLoose: number[] = []
  /** Whether the bracket that closes now is an image opener with a kept `%%` behind it: the image rests on its label. */
  private closing = false
  /** For a note read on its own ahead of the pass: what that pass reads by. */
  private pass: AltImages | null = null
  /**
   * Once the content is read in parts: the line starts of the pass, those of the last one that reached the end, and those
   * of the one that came furthest since, or of a later one that these two did not tell enough.
   */
  inParts = false
  /** The last `%%` that the pass met and that is not settled, or -1. */
  met = -1
  /** Whether a part may also end where only what an earlier read recorded tells what stays open. */
  partsInNotes = false
  /**
   * Whether `%%` may be settled past the bounds, where the rule may have them in an image. Otherwise the read stops there,
   * and `stopped` tells.
   */
  mayGuess = true
  stopped = false
  private starts = new OpenLines()
  private record = new OpenLines()
  private near = new OpenLines()
  private untold = false
  /** The last line start of the pass outside every note. */
  private line: LineStart | null = null
  /** The last `%%` settled since the brackets of the notes were last read, or -1, and the last one before that. */
  settledNow = -1
  private settledFirst = -1
  /** What the passes of the read had kept when `startPasses` was called. */
  private keptFirst: readonly number[] = []
  /** Whether the last pass kept each `%%` that the last read settled. */
  settledShown = true
  /** The last `%%` the pass cut a label at, or -1. */
  private cutTo = -1
  /** The last `%%` that the read took as a comment though it is not settled, or -1: another front may keep it. */
  unsureTo = -1
  /** The last `%%` that `hides` looked behind, since many labels may be cut at the same one. */
  private hidden: { at: number, reaches: boolean, label: boolean } | null = null

  /**
   * Whether anything here differs from the start of a content. An image, a caret pair in a note or a `%%` changes it, and
   * most contents hold none of them. Every method that changes a field behind this one sets it.
   */
  private touched = false

  reset(text: string): void {
    this.text = text
    if (!this.touched) return
    this.bounds = null
    this.lineTo = -1
    this.percentAt = -1
    this.hidden = null
    this.keptInFront = -1
    this.aside = 0
    this.inParts = false
    this.stopped = false
    this.inLabels.clear()
    this.forgetLines()
    this.line = null
    this.settledNow = -1
    this.settledFirst = -1
    this.keptFirst = []
    if (this.comments.size > 0) this.comments.clear()
    this.startPart()
    this.startRead()
    this.startPass(0)
    this.touched = false
  }

  /** The content goes on in parts. */
  readInParts(): void {
    this.touched = true
    this.inParts = true
  }

  /** The content is read again as if nothing were known of it but its comments. */
  forgetSigns(): void {
    this.earlier.clear()
    this.kept.length = 0
  }

  /** A line starts outside every note. */
  startLine(line: LineStart): void {
    this.line = line
    if (line.at > this.cutTo) this.starts.start(line)
  }

  /** A closing bracket leaves `depth` open brackets, or -1 where none was open. */
  closeBracket(depth: number): void {
    this.lines.close(depth)
    this.starts.close(depth)
  }

  private forgetLines(): void {
    this.record.forget()
    this.near.forget()
  }

  /** The last pass ended at `end`, and its notes are settled. */
  finishPass(end: number, peak: number): void {
    if (!this.inParts || this.texts !== null) return
    const { starts } = this
    const whole = end === this.text.length
    if (!whole && !this.partsInNotes) return
    if (!whole && !this.untold && end <= this.near.end) return
    this.starts = whole ? this.record : this.near
    if (whole) this.record = starts
    else this.near = starts
    starts.finish(end, whole, peak, this.formed)
    this.starts.forget()
  }

  /** Whether an earlier pass tells that no image which is open at the line start `at` forms over the first loose `%%`. */
  staysLoose(at: number): boolean {
    if (this.texts !== null || at <= this.cutTo || this.line?.at !== at) return false
    if (!this.partsInNotes) return this.record.staysOpen(this.line)
    let from = this.record.formsFrom(this.line)
    if (Number.isNaN(from)) from = this.near.formsFrom(this.line)
    if (Number.isNaN(from)) this.untold = true
    if (Number.isNaN(from) || from < this.firstLoose) return false
    this.openFrom = from
    return true
  }

  /**
   * Whether the first loose `%%` is a comment whatever follows, since no image opener in front of it is open. The images
   * that opened behind it do not count.
   */
  settlesLoose(): boolean {
    return this.loose >= 0 && this.covering === 0 && this.texts === null
  }

  /** The `%%` at `at` is no text here, but may be behind another front that leaves an image open. */
  private forgetStarts(at: number): void {
    if (this.comments.has(at)) return
    this.unsureTo = Math.max(this.unsureTo, at)
    if (this.inParts) this.starts.forget()
  }

  private addComment(at: number): void {
    this.comments.add(at)
    this.settledNow = Math.max(this.settledNow, at)
    this.record.settled = Math.max(this.record.settled, at)
    this.near.settled = Math.max(this.near.settled, at)
  }

  /** Whether an attempt is open. */
  get attempts(): boolean {
    return this.attempt !== null
  }

  /** The attempt of the content goes on in parts, each with an attempt of its own. */
  startCarefulParts(): void {
    this.contentBefore = this.commentsBefore
    this.exactBefore = this.exact
    this.exact = new ReadBound()
    this.asideBefore = this.aside + this.text.length
    this.aside = 0
    this.gaveUp = false
    this.startPart()
  }

  /**
   * The careful parts take too many reads: from `pos` on, where one of them ended, the content is read as if the attempt
   * had been taken back.
   */
  endCarefulParts(pos: number): void {
    for (const at of [...this.comments].slice(this.contentBefore)) if (at >= pos) this.comments.delete(at)
    this.forgetLines()
    this.stopped = false
    this.keptInFront = -1
    this.startPart()
    this.exact = this.exactBefore
    this.aside = this.asideBefore
    this.mayAttempt = false
  }

  /** Starts a part of the content with a bound of its own. Returns whether the content may be read in parts. */
  startPart(): boolean {
    this.exact.start()
    this.shortRuns = 0
    this.attempt = null
    this.mayAttempt = this.aside <= FREE_ASIDE + READS_ASIDE * this.text.length
    this.settledHere.length = 0
    this.hasty = 0
    this.settledTo = -1
    this.texts = null
    return true
  }

  /** The part ends at `end`. A `%%` behind it that cut a label in front of it is a comment there too. */
  endPart(end: number): void {
    for (const at of this.cut) if (at >= end) this.addComment(at)
    this.keptInFront = this.kept.at(-1) ?? this.keptInFront
    this.startPart()
  }

  /** Reads `%%` as this does, for a note read on its own ahead of the pass, which learns nothing from it. */
  ahead(into: AltImages): AltImages {
    into.touched = true
    into.text = this.text
    into.comments = this.comments
    into.texts = this.texts
    into.bounds = this.bounds
    into.cutsLabels = this.cutsLabels
    into.startRead()
    into.startPass(this.keeping)
    into.caretFrom = this.caretFrom
    into.keptInFront = this.keptInFront
    into.pass = this
    return into
  }

  /** What `ahead` gives, for a pass that cuts labels by itself. */
  onSide(into: AltImages): AltImages {
    this.ahead(into)
    into.pass = null
    return into
  }

  /** Lets go of what `ahead` shared. */
  leave(): void {
    this.text = ''
    this.comments = new Set()
    this.texts = null
    this.pass = null
  }

  /** Starts a read, or reads the same part `again`: what the passes of the first read kept counts too. */
  startRead(again = false): void {
    if (!this.touched) return
    this.caretFrom = Infinity
    this.unsureTo = -1
    if (again) this.earlier.add(this.kept)
    else this.earlier.clear()
    this.kept.length = 0
    if (!this.inParts || !this.partsInNotes) this.inLabels.clear()
  }

  /**
   * The last `%%` that was settled when this read starts, or the one `again`. What was recorded since holds behind it. A
   * later one that is settled from now on may stand in front of it.
   */
  startSettling(again: boolean): number {
    this.settledFirst = again ? Math.max(this.settledFirst, this.settledNow) : this.settledNow
    this.settledNow = -1
    return this.settledFirst
  }

  /** The passes start that settle the notes, from those that the first pass has read so far. */
  startPasses(): void {
    this.keptFirst = this.earlier.with(this.kept, Infinity)
  }

  /**
   * The first pass has to read on, and may find that other notes close. What the later ones kept since `startPasses` is no
   * part of the read then: an atom may hold it in each pass that goes by the right notes.
   */
  dropPasses(): void {
    this.forgetSigns()
    this.earlier.add(this.keptFirst)
  }

  /** Starts a pass where `openers` images are open. */
  startPass(openers: number): void {
    if (!this.touched) return
    this.passedComment = false
    this.keeping = openers
    this.loose = -1
    this.openFrom = null
    this.untold = false
    this.formed.length = 0
    this.earlier.add(this.kept)
    this.kept.length = 0
    this.before = this.partsInNotes ? this.earlier.size : 0
    this.hiddenLoose.length = 0
    this.lines.start()
    if (this.cut.size > 0) this.cut.clear()
    this.cutTo = -1
    this.met = -1
    this.starts.forget()
  }

  /** A caret pair at `at` stands in an open note, and its brackets pair in another way where the caret is text. */
  caretInNote(at: number): void {
    this.touched = true
    this.caretFrom = Math.min(this.caretFrom, at)
  }

  /**
   * The `%%` at `at` is a comment since no image is open. One that is open once a line above is settled may keep it, and
   * then a closing bracket or an atom behind it changes what follows.
   */
  private hides(at: number): void {
    if (this.lines.empty || this.comments.has(at)) return
    this.touched = true
    if (this.hidden?.at !== at) this.hidden = { at, reaches: this.reachesOut(at), label: this.opensLabel(at) }
    if (this.hidden.reaches) this.lines.forget()
    else if (this.hidden.label) this.lines.doubt()
  }

  /** Whether a footnote label starts behind the `%%` at `at` on its line. */
  private opensLabel(at: number): boolean {
    OPENS_LABEL.lastIndex = at
    return OPENS_LABEL.test(this.text)
  }

  private reachesOut(at: number): boolean {
    REACHES_OUT.lastIndex = at
    return REACHES_OUT.test(this.text)
  }

  /** Whether the `%%` at `at`, inside `brackets` open brackets and `delimiters` open delimiters, is text for now. */
  keeps(at: number, brackets: number, delimiters: number): boolean {
    if (!this.mayKeep(at)) {
      this.hides(at)
      this.forgetStarts(at)
      return false
    }
    this.lines.keep(brackets, delimiters)
    this.keep(at)
    return true
  }

  private keep(at: number): void {
    this.touched = true
    this.kept.push(at)
    if (this.loose < 0) this.loosen(at)
  }

  private loosen(at: number): void {
    this.loose = at
    this.covering = this.keeping
    this.behind = Infinity
  }

  /** Whether the `%%` at `at` is text for now and does not cut the label it stands in. A comment in a label is one behind it. */
  keepsInLabel(at: number): boolean {
    if (this.cutsLabels) return false
    if (this.mayKeep(at) || (this.closing && this.texts === null && !this.comments.has(at))) return true
    this.touched = true
    this.cut.add(at)
    this.cutTo = Math.max(this.cutTo, at)
    this.hides(at)
    this.forgetStarts(at)
    // As text the label may end on a later line.
    if (!this.comments.has(at)) this.lines.doubt()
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
    this.met = at
    if (this.hasCut(at)) return false
    return this.keeping > 0 || (at > this.caretFrom && this.inBounds(at))
  }

  /** Whether the pass, or the one it reads ahead of, cut a label at `at`. */
  private hasCut(at: number): boolean {
    return this.cut.has(at) || this.pass?.hasCut(at) === true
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

  /** Whether an open image may still cover a `%%` in front of `pos` that no image covers so far. */
  undecidedAt(pos: number): boolean {
    if (!this.partsInNotes) return this.keeping > 0 && this.loose >= 0
    if (this.before > 0) this.passBefore(pos)
    return (this.loose >= 0 && this.covering > 0) || (this.hiddenLoose.length > 0 && this.keeping > 0)
  }

  /** The pass went on to `pos`. A `%%` that an earlier one kept in front of it may stand in an atom now. */
  private passBefore(pos: number): void {
    const { earlier, hiddenLoose, kept } = this
    for (;;) {
      const at = earlier.at(this.before - 1)
      if (at >= pos) return
      this.before--
      if (kept[firstAbove(kept, at) - 1] !== at && !isCovered(this.formed, at)) hiddenLoose.push(at)
    }
  }

  /** The first `%%` of the read that no image covers so far, or Infinity. */
  private get firstLoose(): number {
    return Math.min(this.hiddenLoose[0] ?? Infinity, this.loose < 0 ? Infinity : this.loose)
  }

  enter(start: number): void {
    this.touched = true
    if (this.keeping === this.covering) this.behind = start
    this.keeping++
  }

  /** The bracket of the opener at `start` closes, whether an image forms or not. */
  close(start: number): void {
    this.keeping--
    if (this.keeping <= this.covering) {
      this.covering = this.keeping
      this.behind = Infinity
    }
    this.closing = (this.kept.at(-1) ?? this.keptInFront) > start
  }

  /** The bracket of the note at `start` closes. */
  closeNote(start: number): void {
    if ((this.kept.at(-1) ?? -1) > start) this.lines.closeNote()
  }

  /** What is glued to the closed bracket was read. */
  closed(): void {
    this.closing = false
  }

  form(start: number, end: number): void {
    while ((this.formed.at(-1)?.start ?? -1) > start) this.formed.pop()
    this.formed.push({ start, end })
    while ((this.hiddenLoose.at(-1) ?? -1) > start) this.hiddenLoose.pop()
    if (this.loose < start) return
    // One in the label behind the alt text is not covered.
    const last = this.kept.at(-1) ?? -1
    if (last > end) this.loosen(last)
    else this.loose = -1
  }

  /** Whether a settled comment stands in the part, in front of `pos`. */
  settledBefore(pos: number): boolean {
    return this.passedComment || (this.settledTo >= 0 && this.settledTo < pos)
  }

  private settle(at: number): void {
    if (!this.comments.has(at)) this.settledHere.push(at)
    this.settledShown &&= this.shows(at)
    this.addComment(at)
    this.settledTo = Math.max(this.settledTo, at)
  }

  /** Whether the read that ended at `end` left no `%%` to settle. */
  settledIn(end: number): boolean {
    return this.misread(end).length === 0
  }

  /** Whether the last pass kept the `%%` at `at`, and not only one in front of it. */
  shows(at: number): boolean {
    return this.kept[firstAbove(this.kept, at) - 1] === at
  }

  /** Settles the `%%` at `at`, which a walk inside a note found outside every image. */
  settleInNote(at: number): void {
    this.settle(at)
  }

  /**
   * The `%%` from `from` on, in a part that ends at `to`, that no pass of the read kept and no image of the last one holds,
   * up to the first misread one. A pass that reads by other notes may show them.
   */
  unshown(from: number, to: number): number[] {
    return this.unshownIn(from, this.misread(to)[0] ?? to)
  }

  private unshownIn(from: number, end: number, most = Infinity): number[] {
    const known = new Set(this.earlier.with(this.kept, end))
    const unshown: number[] = []
    let next = 0
    for (let at = this.percentFrom(from); at < end; at = this.percentFrom(at + 2)) {
      while ((this.formed[next]?.end ?? Infinity) < at) next++
      const covered = (this.formed[next]?.start ?? Infinity) < at
      if (!covered && !known.has(at) && !this.comments.has(at) && this.inBounds(at)) unshown.push(at)
      if (unshown.length >= most) break
    }
    return unshown
  }

  /** The first `%%` from `from` on, or Infinity. The parts ask for the same one many times. */
  private percentFrom(from: number): number {
    if (from < this.percentAfter || from > this.percentAt) {
      const at = this.text.indexOf('%%', from)
      this.percentAfter = from
      this.percentAt = at < 0 ? Infinity : at
    }
    return this.percentAt
  }

  /** Settles the `%%` at `at`, which only a pass on the side shows, unless the part has used up its reads. */
  settlesHidden(at: number, end: ReadEnd): boolean {
    if (this.isLastRead(end)) {
      this.gaveUp = true
      this.stopped = true
      return false
    }
    this.exact.add(this.charged(end))
    this.settle(at)
    return true
  }

  /** Whether the pass kept a `%%` that no image covers so far. */
  get hasLoose(): boolean {
    return this.loose >= 0
  }

  /** The `%%` that the pass kept. */
  takeKept(): readonly number[] {
    return [...this.kept]
  }

  /** The images that the pass formed and that no other one holds, in source order. */
  takeFormed(): readonly FormedImage[] {
    return [...this.formed]
  }

  /** Whether no image around the note at `note` formed so far, and an earlier pass tells that none forms behind the last line start. */
  outerStayOpen(note: number): boolean {
    const { line } = this
    if (line === null || (this.formed[0]?.start ?? Infinity) < note) return false
    return this.record.formsFrom(line) === Infinity || this.near.formsFrom(line) === Infinity
  }

  /** The first `%%` in front of `to` that a pass of the read kept and that none of the images `formed` holds, or -1. */
  firstOutside(formed: readonly FormedImage[], to: number): number {
    return this.outside(formed, to, 1)[0] ?? -1
  }

  /** Whether the read kept a `%%`, so that `settles` has to look at it. */
  get unsettled(): boolean {
    return this.touched && this.unsettledBefore(Infinity)
  }

  /** Whether the read kept a `%%` in front of `pos`, or the last pass any. */
  unsettledBefore(pos: number): boolean {
    return this.kept.length > 0 || this.earlier.first < pos
  }

  /**
   * Settles the leftmost `%%` the last pass kept outside an image as a comment; returns whether the content needs
   * another read. The next one is settled along with it where what follows does not depend on the comment.
   */
  settles(end: ReadEnd): boolean {
    this.settledShown = true
    const misread = this.misread(end.to)
    if (misread.length === 0) return false
    if (this.texts !== null) {
      if (this.texts.size === 0) return false
      this.texts.clear()
      return true
    }
    if (this.attempt !== null) this.goOn(this.attempt, misread, end)
    else if (this.hasty === 0 && !this.exact.isLast(this.charged(end))) this.settleExactly(misread, end)
    else {
      this.gaveUp = true
      if (!this.mayGuess) {
        this.stopped = true
        return false
      }
      this.hasty++
      this.settleAll(misread, end.refused)
    }
    if (this.hasty > HASTY_READS) this.texts = new Set(this.kept.filter((at) => at < misread[0]!))
    return true
  }

  private settleExactly(misread: readonly number[], end: ReadEnd): void {
    const before = { settled: this.settledHere.length, settledTo: this.settledTo }
    const comments = this.comments.size
    if (this.settleRun(misread, end, this.mayAttempt)) {
      this.attempt = before
      this.commentsBefore = comments
      this.careful.start()
      this.countAside(end)
    } else if (!this.isFree) this.exact.add(this.charged(end))
  }

  /** Settles the next run of the attempt, or takes the attempt back. */
  private goOn(attempt: Attempt, misread: readonly number[], end: ReadEnd): void {
    if (!this.careful.isLast(this.charged(end))) {
      this.settleRun(misread, end, true)
      this.countAside(end)
      return
    }
    this.aside += end.read
    for (const at of this.settledHere.splice(attempt.settled)) this.comments.delete(at)
    this.forgetLines()
    this.settledTo = attempt.settledTo
    this.attempt = null
    this.mayAttempt = false
    this.gaveUp = true
  }

  private countAside(end: ReadEnd): void {
    if (!this.isFree) this.careful.add(this.charged(end))
    this.aside += end.read
  }

  /** Whether the part may not be read `more` times within its bound after the read that ended so. */
  isLastRead(end: ReadEnd, more = 1): boolean {
    return (this.attempt === null ? this.exact : this.careful).isLast(this.charged(end), more)
  }

  private charged({ from, to }: ReadEnd): number {
    return charge(this.text.slice(from, to))
  }

  /**
   * Makes the leading `%%` of `misread` comments, up to the first one that what follows depends on. A `careful` run ends
   * at a line in doubt too. Returns whether that is where it ended.
   */
  private settleRun(misread: readonly number[], end: ReadEnd, careful: boolean): boolean {
    const lineOf = this.lineTest(end, this.inParts && this.partsInNotes && !careful)
    let lineEnd = -1
    for (const at of this.upToUnshown(misread, end)) {
      this.settle(at)
      if (at < lineEnd) continue
      if (this.inLabels.has(at)) return false
      lineEnd = end.textEnd(at)
      if (lineEnd >= 0) continue
      lineEnd = this.lineEndBehind(at)
      const line = lineEnd === this.text.length ? null : lineOf(at, lineEnd)
      if (line === null) return false
      if (careful && this.lines.doubts(line)) return true
    }
    return false
  }

  /**
   * The leading ones of `misread` up to the first `%%` between them that no pass shows. Once one in front is a comment,
   * another note may be the first that stays open, and its pass may show that one.
   */
  private upToUnshown(misread: readonly number[], end: ReadEnd): readonly number[] {
    this.isFree = false
    if (!this.partsInNotes || (this.shortRuns >= SHORT_RUNS && this.isLastRead(end, 1 + READS_KEPT))) return misread
    const [hidden] = this.unshownIn(misread[0] ?? 0, misread.at(-1) ?? 0, 1)
    if (hidden === undefined) return misread
    this.isFree = this.shortRuns++ < SHORT_RUNS
    return misread.slice(0, firstAbove(misread, hidden))
  }

  /** The end of the line of `at`. Many parts may settle a `%%` of the same long line. */
  private lineEndBehind(at: number): number {
    if (at < this.lineFrom || at > this.lineTo) {
      const end = this.text.indexOf('\n', at)
      this.lineFrom = at
      this.lineTo = end < 0 ? this.text.length : end
    }
    return this.lineTo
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

  /**
   * Gives the line of the `%%` at `at` where the text behind it reads the same once that is a comment, or null, asked in
   * source order. A `strict` test leaves out a line where the comment reopens a note.
   */
  private lineTest({ room }: ReadEnd, strict: boolean): (at: number, lineEnd: number) => Line | null {
    if (this.caretFrom !== Infinity) return () => null
    const lineOf = this.lines.sweep()
    let number = 0
    let left = room
    return (at, lineEnd) => {
      number = this.kept.indexOf(at, number)
      // One that only an earlier pass kept stands on no line of this one.
      if (number < 0) return null
      const line = lineOf(number)
      // Where openers were text for want of room, one entry less lets another in.
      if (line?.end !== lineEnd || (room < 0 && line.opens)) return null
      if (strict && line.reopensNote) return null
      left -= line.reopened
      return line.reopened === 0 || left > 0 ? line : null
    }
  }

  /** From where on the `%%` of a read that ended at `to` are left to a later one. A first pass may read on behind `to`. */
  private leftFrom(to: number): number {
    return Math.min(to, this.openFrom ?? (this.covering === 0 ? this.behind : Infinity))
  }

  /**
   * Each `%%` that some pass of the read kept and that stands in no image, in source order. One that the last pass read
   * in another atom still cuts a label in an earlier pass.
   * One that a read behind its end `to` decides is left out.
   */
  private misread(to: number): number[] {
    return this.outside(this.formed, this.partsInNotes && to < this.text.length ? this.leftFrom(to) : Infinity)
  }

  /** The first `most` of the `%%` in front of `to` that some pass of the read kept outside the images `formed`. */
  private outside(formed: readonly FormedImage[], to: number, most = Infinity): number[] {
    const outside: number[] = []
    let next = 0
    for (const at of this.earlier.with(this.kept, to)) {
      while ((formed[next]?.end ?? Infinity) < at) next++
      if ((formed[next]?.start ?? Infinity) < at) continue
      outside.push(at)
      if (outside.length === most) break
    }
    return outside
  }
}

/** Whether one of the images `formed`, of which none holds another, in source order, holds `at`. */
function isCovered(formed: readonly FormedImage[], at: number): boolean {
  let low = 0
  let high = formed.length
  while (low < high) {
    const middle = (low + high) >> 1
    if ((formed[middle]?.end ?? Infinity) > at) high = middle
    else low = middle + 1
  }
  return (formed[low]?.start ?? Infinity) < at
}
