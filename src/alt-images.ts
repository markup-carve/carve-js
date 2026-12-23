// C2-I-074 with C2-I-024: the alt text of an image is source, so no line comment starts in it, but an opener that forms
// no image leaves a `%%` behind it a comment. Whether an image forms is known only behind its alt. Each read of the
// content therefore keeps a `%%` as text in every open image not refused so far, and the first one it kept where no
// image formed shows which openers to refuse: up to there the read is right.

// Openers that hide one another take a read each. A content may read this many characters again, or this many times its
// length, so the cost stays linear in a document of many contents. Past that a `%%` cuts every label but those in the
// images that formed in the last exact read, so that no other label hides an opener, and each read refuses every opener
// that formed no image. After `LATER_READS` of them only the images before the last right place stay.
const FREE_CHARACTERS = 1 << 14
const EXACT_READS = 8
const LATER_READS = 8

/** An image that formed: the start of its `![` and the offset of its `]`. */
interface FormedImage {
  start: number
  end: number
}

export class AltImages {
  /** The openers that form no image. */
  private refused: Set<number> | null = null
  /** Past the exact reads: the images that formed in the last of them, whose labels keep a `%%`. */
  private settled: Set<number> | null = null
  /** Those of them that stand in the part that is right. */
  private confirmed = new Set<number>()
  /** Past the later reads: no other image keeps a `%%`. */
  private closed = false
  private readonly formedInAnyPass = new Set<number>()
  private reads = 0
  private exactReads = EXACT_READS
  /** The open images that keep a `%%`, and those of them that keep it in a label past the exact reads. */
  private keeping = 0
  private keepingSettled = 0
  /** The last label a `%%` cut: its start and that `%%`. */
  private cutFrom = -1
  private cutAt = -1
  /** What the pass read: its image openers and each `%%` it kept, in source order, and the images in the order of their ends. */
  private readonly openers: number[] = []
  private readonly kept: { at: number, inLabel: boolean }[] = []
  private readonly formed: FormedImage[] = []

  reset(length: number): void {
    this.exactReads = Math.max(EXACT_READS, Math.floor(FREE_CHARACTERS / length))
    this.refused = null
    this.settled = null
    this.closed = false
    this.reads = 0
  }

  startPass(): void {
    if (this.settled !== null) this.addFormed(this.formedInAnyPass)
    this.keeping = 0
    this.keepingSettled = 0
    this.cutAt = -1
    this.openers.length = 0
    this.kept.length = 0
    this.formed.length = 0
  }

  /** Whether a label read now stands in the alt text of an image and keeps a `%%`. */
  get keepsInLabel(): boolean {
    return this.settled === null ? this.keeping > 0 : this.keepingSettled > 0
  }

  /** Whether the `%%` at `at`, or in the label at `at`, is alt text. */
  keeps(at: number, inLabel: boolean): boolean {
    if (this.keeping === 0) return false
    // The comment that cut a label stays one, unless a later opener may take it as its alt text.
    if (at === this.cutAt && (this.openers.at(-1) ?? -1) < this.cutFrom) return false
    this.kept.push({ at, inLabel })
    return true
  }

  cutsLabel(from: number, at: number): void {
    this.cutFrom = from
    this.cutAt = at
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

  /**
   * Refuses the openers the last pass showed to form no image; returns whether the content needs another read. A comment
   * at `at` that takes only text ends at `textEnd(at)`, else -1: what is read behind such a one does not depend on it.
   */
  refuses(textEnd: (at: number) => number): boolean {
    if (this.kept.length === 0) return false
    const right = this.rightEnd(textEnd)
    if (right < 0) return false
    const formed = this.addFormed(new Set())
    const refused = this.refused ??= new Set()
    this.reads++
    if (this.settled !== null) this.refuseLater(formed, refused, this.settled)
    else {
      for (const start of this.openers) if (start < right && !formed.has(start)) refused.add(start)
      if (this.reads >= this.exactReads) this.settle(right, refused)
    }
    this.formedInAnyPass.clear()
    this.formed.length = 0
    return true
  }

  /** An image that formed in some pass of the read, notes settled or not, is tried once more. */
  private refuseLater(formed: Set<number>, refused: Set<number>, settled: Set<number>): void {
    const tried = this.reads === this.exactReads + 1 ? this.addFormed(this.formedInAnyPass) : formed
    for (const start of this.openers) if (!tried.has(start)) refused.add(start)
    this.settled = new Set([...settled].filter((start) => formed.has(start)))
    if (this.reads <= this.exactReads + LATER_READS) return
    this.settled = this.closed ? new Set() : this.confirmed
    this.closed = true
  }

  private settle(right: number, refused: Set<number>): void {
    const images = this.formed.filter((image) => !refused.has(image.start))
    this.settled = new Set(images.map((image) => image.start))
    // The image whose own label holds the last right place will not form, so what stands in it is open again.
    const limit = this.formed.find((image) => image.end === right)?.start ?? right
    this.confirmed = new Set(images.filter((image) => image.end < limit).map((image) => image.start))
  }

  private count(start: number, change: number): void {
    const settled = this.settled?.has(start) === true
    if (settled) this.keepingSettled += change
    if (settled || this.mayForm(start)) this.keeping += change
  }

  private mayForm(start: number): boolean {
    return !this.closed && this.refused?.has(start) !== true
  }

  private addFormed(images: Set<number>): Set<number> {
    for (const image of this.formed) images.add(image.start)
    return images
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

  /** Each `%%` that was kept where no image formed, in source order. */
  private misread(): { at: number, inLabel: boolean }[] {
    let outermost = Infinity
    let next = this.formed.length - 1
    const misread = this.kept.slice().reverse().filter(({ at }) => {
      for (let image = this.formed[next]; image !== undefined && image.end > at; image = this.formed[--next]) {
        outermost = Math.min(outermost, image.start)
      }
      return at < outermost
    })
    return misread.reverse()
  }
}
