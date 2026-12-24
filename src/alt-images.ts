// C2-I-074 with C2-I-024: the alt text of an image is source, so no line comment starts in it, but an opener that forms
// no image leaves a `%%` behind it a comment. Whether an image forms is known only behind its alt. Each read of the
// content therefore keeps a `%%` as text in every open image not refused so far, and the first one it kept where no
// image formed shows which openers to refuse: up to there the read is right.

// Openers that hide one another take a read each. A content may read this many characters again, or this many times its
// length, so the cost stays linear in a document of many contents. Past that the images narrow along with the notes, in
// a bounded number of passes: only those that formed in the pass before keep a `%%`, and it cuts every label but those
// in the images that were already right. The space behind a `%%` is not counted: the writer adds one (C2-A-074), and what
// it wrote has to get as many reads as the source had.
const FREE_CHARACTERS = 1 << 14
const EXACT_READS = 8
const SPACED_PERCENT = '%% '

/** An image that formed: the start of its `![` and the offset of its `]`. */
interface FormedImage {
  start: number
  end: number
}

/**
 * A `%%` read as alt text. Its place is its offset, or two characters before the label it would cut, where no `%%` can
 * stand: one that is a comment in a label may still be alt text outside it.
 */
interface KeptPercent {
  at: number
  place: number
  /** The start of the outermost open image that kept it. */
  image: number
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
  /** The start of the outermost of them. */
  private outermost = Infinity
  /** What the pass read: its openers in source order, and the images in the order of their ends. */
  private readonly openers: number[] = []
  private readonly formed: FormedImage[] = []
  /** Each `%%` some pass of the read kept, since what an earlier pass read of the notes rests on those it kept. */
  private kept: KeptPercent[] = []
  /** The length of `kept` where the pass started. */
  private keptBefore = 0
  /**
   * The `%%` that are text in every pass of an exact read, whichever images are open there (C2-I-074), with the start of
   * the outermost image that kept each: a label in front of that image is still cut.
   */
  private readonly text = new Map<number, number>()
  /** The passes of the read so far, the offsets of the `%%` that each of them kept, and the labels one of them cut. */
  private passes = 0
  private readonly alwaysKept = new Set<number>()
  private readonly cutLabels = new Set<number>()
  /** The places the reads so far showed to be comments. */
  private readonly comments = new Set<number>()

  reset(): void {
    this.exactReads = 0
    this.reads = 0
    this.refused.clear()
    this.comments.clear()
    this.confirmed = this.exact ? null : new Set()
    this.narrowed = null
    this.narrows = false
  }

  startPass(): void {
    this.keptBefore = this.kept.length
    this.keeping = 0
    this.keepingLabels = 0
    this.outermost = Infinity
    this.openers.length = 0
    this.formed.length = 0
  }

  startRead(): void {
    if (this.kept.length > 0) this.kept = []
    if (this.text.size > 0) this.text.clear()
    if (this.alwaysKept.size > 0) this.alwaysKept.clear()
    if (this.cutLabels.size > 0) this.cutLabels.clear()
    this.passes = 0
  }

  /**
   * Makes text each `%%` the last pass kept, up to the last one in an image, for the rest of an exact read. Returns
   * whether an earlier pass took one of them as a comment, also in a label.
   */
  settleKept(): boolean {
    if (this.exhausted) return false
    const first = this.passes++ === 0
    if (this.kept.length === this.keptBefore) {
      if (this.alwaysKept.size > 0) this.alwaysKept.clear()
      return false
    }
    const inImage = this.imageSweep(this.formed)
    let last = this.kept.length
    while (last > this.keptBefore && !inImage(this.kept[last - 1]!.place)) last--
    let misread = false
    for (const { at, place, image } of this.kept.slice(this.keptBefore, last)) {
      const before = this.text.get(at)
      if (before === undefined || image < before) this.text.set(at, image)
      const comment = !first && before === undefined && !this.alwaysKept.has(at)
      if (comment || (place !== at && this.cutLabels.has(place))) misread = true
    }
    this.narrowAlwaysKept(first)
    return misread
  }

  private narrowAlwaysKept(first: boolean): void {
    const { alwaysKept, kept, keptBefore } = this
    if (first) {
      for (const { at } of kept) alwaysKept.add(at)
    } else if (alwaysKept.size > 0) {
      const now = new Set(kept.slice(keptBefore).map(({ at }) => at))
      for (const at of alwaysKept) if (!now.has(at)) alwaysKept.delete(at)
    }
  }

  /** Whether the `%%` at `at` is alt text. */
  keeps(at: number): boolean {
    if ((this.keeping === 0 && !this.text.has(at)) || this.isComment(at)) return false
    this.keep(at, at)
    return true
  }

  /** Whether the `%%` at `at` is alt text and does not cut the label with the place `place`. */
  keepsInLabel(at: number, place: number): boolean {
    if (this.isComment(place)) return false
    if (this.keepingLabels > 0 || (this.text.get(at) ?? Infinity) < place) return true
    this.cutLabels.add(place)
    return false
  }

  /** Keeps the `%%` at `at`, or the label with the place `place` that holds it. */
  keep(at: number, place: number): void {
    this.kept.push({ at, place, image: Math.min(this.outermost, this.text.get(at) ?? Infinity) })
  }

  /** Past the exact reads the first pass keeps every `%%`, so that no comment hides an opener from it. */
  private isComment(place: number): boolean {
    return !this.exhausted && this.comments.has(place)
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
    const misread = this.misread()
    const right = this.rightEnd(misread, textEnd)
    if (right < 0) return false
    for (const { place } of misread) if (place <= right) this.comments.add(place)
    for (const start of this.failed()) if (start < right) this.refused.add(start)
    if (this.exactReads === 0) this.exactReads = exactReads(text)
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
    if (this.keeping === 0) this.outermost = Infinity
    else if (this.outermost === Infinity) this.outermost = start
  }

  /**
   * The offset up to which the last pass is right, or -1 when all of it is: the first `%%` that was kept where no image
   * formed and is a comment that takes more than text, or else the last one kept so.
   */
  private rightEnd(misread: readonly KeptPercent[], textEnd: (at: number) => number): number {
    let right = -1
    let lineEnd = -1
    for (const { at, place } of misread) {
      right = place
      if (place !== at) break
      if (at < lineEnd) continue
      lineEnd = textEnd(at)
      if (lineEnd < 0) break
    }
    return right
  }

  /** Each `%%` that was kept and stands in no image, in source order. A refused opener that forms one later keeps none. */
  private misread(): KeptPercent[] {
    const { formed, refused } = this
    const inImage = this.imageSweep(refused.size === 0 ? formed : formed.filter(({ start }) => !refused.has(start)))
    return this.kept.sort((a, b) => b.place - a.place).filter(({ place }) => !inImage(place)).reverse()
  }

  /** A test whether an offset stands in one of `images` of the last pass, for offsets asked from the last to the first. */
  private imageSweep(images: readonly FormedImage[]): (at: number) => boolean {
    let outermost = Infinity
    let next = images.length - 1
    return (at) => {
      for (let image = images[next]; image !== undefined && image.end > at; image = images[--next]) {
        outermost = Math.min(outermost, image.start)
      }
      return at >= outermost
    }
  }
}
