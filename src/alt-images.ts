// C2-I-074 with C2-I-024: the alt text of an image is source, so no line comment starts in it, but an opener that forms
// no image leaves a `%%` behind it a comment. Whether an image forms is known only behind its alt. Each read of the
// content therefore keeps a `%%` as text in every open image not refused so far, and the first one it kept where no
// image formed shows which openers to refuse: up to there the read is right.

// Openers that hide one another take a read each. A content may read this many characters again, or this many times its
// length, so the cost stays linear in a document of many contents. Past that the images narrow along with the notes, in
// a bounded number of passes: only those that formed in the pass before keep a `%%`, and it cuts every label but those
// in the images that were already right. The space behind a `%%` is not counted: the writer adds one (C2-A-074), and what
// it wrote has to get as many reads as the source had.
import { OffsetSpans } from './text-notes.ts'

const FREE_CHARACTERS = 1 << 14
const EXACT_READS = 8
const SPACED_PERCENT = '%% '

/** An image that formed: the start of its `![` and the offset of its `]`. */
interface FormedImage {
  start: number
  end: number
}

/** A `%%` read as alt text, or the place of a label that holds one. */
interface KeptPercent {
  at: number
  inLabel: boolean
}

/** How often a content may be read exactly for its images. */
export function exactReads(text: string): number {
  let { length } = text
  for (let at = text.indexOf(SPACED_PERCENT); at >= 0; at = text.indexOf(SPACED_PERCENT, at + SPACED_PERCENT.length)) length--
  return Math.max(EXACT_READS, Math.floor(FREE_CHARACTERS / length))
}

export class AltImages {
  /** Whether contents are read exactly; if not, each is read as one past its exact reads. */
  exact = true
  /** The openers that form no image. */
  private readonly refused = new Set<number>()
  private reads = 0
  /** How often the content may be read, or 0 where that is not counted yet. */
  private exactReads = 0
  /** Past the exact reads: the images in the part that was right, and those that formed in each pass since. */
  private confirmed: Set<number> | null = null
  private narrowed: Set<number> | null = null
  private narrows = false
  /** The open images that keep a `%%`, and those of them that keep it in a label too. */
  private keeping = 0
  private keepingLabels = 0
  /** What the pass read: its openers in source order, and the images in the order of their ends. */
  private readonly openers: number[] = []
  private readonly formed: FormedImage[] = []
  /** Each `%%` some pass of the read kept, since what an earlier pass read of the notes rests on those it kept. */
  private kept: KeptPercent[] = []
  /** The length of `kept` where the pass started. */
  private keptBefore = 0
  /** The images whose `%%` are text in every pass of the read, whether the pass forms them or not. */
  private text = new OffsetSpans()
  /** The places the reads so far showed to be comments. */
  private readonly comments: number[] = []

  reset(): void {
    this.exactReads = 0
    this.reads = 0
    this.refused.clear()
    this.comments.length = 0
    this.confirmed = this.exact ? null : new Set()
    this.narrowed = null
    this.narrows = false
  }

  startPass(): void {
    this.keptBefore = this.kept.length
    this.keeping = 0
    this.keepingLabels = 0
    this.openers.length = 0
    this.formed.length = 0
  }

  startRead(): void {
    if (this.kept.length > 0) this.kept = []
  }

  dropText(): void {
    if (this.text.size > 0) this.text = new OffsetSpans()
  }

  /** Keeps as text the images of `keepsText` that the last pass formed again. */
  keepFormedText(): void {
    const text = new OffsetSpans()
    for (const { start, end } of this.formed) if (this.text.has(start)) text.add(start, end)
    this.text = text
  }

  /**
   * C2-I-089 with C2-I-074: the first pass opens every caret pair and may so close an image early and read its `%%` as a
   * comment. Where the pass that reads those pairs as brackets forms the image, its `%%` is text, and the notes settle
   * again with it. Returns whether the last pass showed such an image.
   */
  keepsText(): boolean {
    if (this.exhausted || this.kept.length === this.keptBefore) return false
    const before = new Set(this.kept.slice(0, this.keptBefore).map(({ at }) => at))
    const text = new OffsetSpans()
    for (const { start, end } of this.formed) {
      if (!this.refused.has(start) && !this.comments.some((at) => at > start && at < end)) text.add(start, end)
    }
    if (!this.kept.slice(this.keptBefore).some(({ at }) => !before.has(at) && text.covers(at))) return false
    this.text = text
    return true
  }

  /** Whether a `%%` was kept for an image of `keepsText` that did not form again around it. */
  keptOutside(): boolean {
    if (this.text.size === 0) return false
    const formed = new OffsetSpans()
    for (const { start, end } of this.formed) formed.add(start, end)
    return this.kept.some(({ at }) => this.text.covers(at) && !formed.covers(at))
  }

  /** Whether the label at `at` stands in the alt text of an image and keeps a `%%`. */
  keepsInLabel(at: number): boolean {
    return this.keepingLabels > 0 || this.text.covers(at)
  }

  /** Whether the `%%` at `at`, or in the label at `at`, is alt text. */
  keeps(at: number, inLabel: boolean): boolean {
    if (this.keeping === 0 && !this.text.covers(at)) return false
    this.kept.push({ at, inLabel })
    return true
  }

  open(start: number): void {
    this.openers.push(start)
    this.count(start, 1)
  }

  /** The bracket of the opener at `start` closes, whether an image forms or not. */
  close(start: number): void {
    this.count(start, -1)
  }

  form(start: number, end: number): void {
    this.formed.push({ start, end })
  }

  /** Whether the exact reads are used up; `narrow` takes over then. */
  get exhausted(): boolean {
    return this.confirmed !== null
  }

  /**
   * Refuses the openers the last pass showed to form no image; returns whether the content `text` needs another read. A comment
   * at `at` that takes only text ends at `textEnd(at)`, else -1: what is read behind such a one does not depend on it.
   */
  refuses(text: string, textEnd: (at: number) => number): boolean {
    if (this.kept.length === 0) return false
    const right = this.rightEnd(textEnd)
    if (right < 0) return false
    for (const start of this.failed()) if (start < right) this.refused.add(start)
    if (this.exactReads === 0) this.exactReads = exactReads(text)
    this.comments.push(right)
    if (++this.reads >= this.exactReads) this.confirmed = this.rightImages(right)
    return true
  }

  /** Past the exact reads: keeps the images of the last pass that formed again, and returns whether that changed them. */
  narrow(): boolean {
    this.narrows ||= this.kept.length > 0
    if (!this.narrows) return false
    const { narrowed } = this
    const formed = this.formed.map((image) => image.start)
    this.narrowed = new Set(narrowed === null ? formed : formed.filter((start) => narrowed.has(start)))
    return this.narrowed.size !== narrowed?.size
  }

  /** The openers that formed no image in the last pass and are not refused yet. */
  private failed(): number[] {
    const formed = new Set(this.formed.map((image) => image.start))
    return this.openers.filter((start) => !formed.has(start) && !this.refused.has(start))
  }

  private rightImages(right: number): Set<number> {
    // The image whose own label holds the last right place will not form, so what stands in it is open again.
    const limit = this.formed.find((image) => image.end === right)?.start ?? right
    const images = this.formed.filter((image) => image.end < limit && !this.refused.has(image.start))
    return new Set(images.map((image) => image.start))
  }

  private count(start: number, change: number): void {
    const { confirmed } = this
    const exact = confirmed === null ? !this.refused.has(start) : confirmed.has(start)
    if (exact) this.keepingLabels += change
    if (exact || (confirmed !== null && this.narrowed?.has(start) !== false)) this.keeping += change
  }

  /**
   * The offset up to which the last pass is right, or -1 when all of it is: the first `%%` that was kept where no image
   * formed and is a comment that takes more than text, or else the last one kept so.
   */
  private rightEnd(textEnd: (at: number) => number): number {
    let right = -1
    let lineEnd = -1
    for (const { at, inLabel } of this.misread()) {
      right = at
      if (inLabel) break
      if (at < lineEnd) continue
      lineEnd = textEnd(at)
      if (lineEnd < 0) break
    }
    return right
  }

  /** Each `%%` that was kept behind an opener that failed and where no image formed, in source order. */
  private misread(): KeptPercent[] {
    const failed = this.failed()[0] ?? Infinity
    let outermost = Infinity
    let next = this.formed.length - 1
    const misread = this.kept.sort((a, b) => b.at - a.at).filter(({ at }) => {
      for (let image = this.formed[next]; image !== undefined && image.end > at; image = this.formed[--next]) {
        outermost = Math.min(outermost, image.start)
      }
      return at < outermost && at > failed
    })
    return misread.reverse()
  }
}
