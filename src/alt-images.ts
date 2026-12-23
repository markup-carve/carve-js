// C2-I-074 with C2-I-024: the alt text of an image is source, so no line comment starts in it, but an opener that forms
// no image leaves a `%%` behind it a comment. Whether an image forms is known only behind its alt. Each read of the
// content therefore keeps a `%%` as text in every open image not refused so far, and the first one it kept where no
// image formed shows which openers to refuse: up to there the read is right.

// Openers that hide one another take a read each. Past the first limit the reads start over with a `%%` cutting every
// label, so that a label hides no opener. Only the images that formed in some pass of the first such read, notes settled
// or not, and in each read since stay. Past the second limit none does: every `%%` is a comment then.
const MAX_EXACT_READS = 8
const MAX_READS = 16

export class AltImages {
  /** The openers that form no image. */
  private refused: Set<number> | null = null
  /** Past the exact reads: a `%%` cuts a label in alt text too, and these are the only openers that may still form. */
  private cutsLabels = false
  private allowed: Set<number> | null = null
  private readonly formedInAnyPass = new Set<number>()
  private reads = 0
  /** The open images that keep a `%%`. */
  private keeping = 0
  /** What the pass read, in source order: its image openers, and each `%%` it kept. */
  private readonly openers: number[] = []
  private readonly kept: number[] = []
  /** The images that formed, in the order of their ends: the start of the `![` and the offset of the `]`. */
  private readonly formed: { start: number, end: number }[] = []

  reset(): void {
    this.refused = null
    this.allowed = null
    this.cutsLabels = false
    this.reads = 0
  }

  startPass(): void {
    if (this.cutsLabels && this.allowed === null) this.addFormed(this.formedInAnyPass)
    this.keeping = 0
    this.openers.length = 0
    this.kept.length = 0
    this.formed.length = 0
  }

  /** Whether a label read now stands in the alt text of an image and keeps a `%%`. */
  get keepsInLabel(): boolean {
    return this.keeping > 0 && !this.cutsLabels
  }

  /** Whether the `%%` at `pos` is alt text. */
  keeps(pos: number): boolean {
    if (this.keeping === 0) return false
    this.kept.push(pos)
    return true
  }

  open(start: number): void {
    this.openers.push(start)
    if (this.mayForm(start)) this.keeping++
  }

  /** The bracket of the opener at `start` closes, whether an image forms or not. */
  close(start: number): void {
    if (this.mayForm(start)) this.keeping--
  }

  form(start: number, end: number): void {
    this.formed.push({ start, end })
  }

  /** Refuses the openers the last pass showed to form no image; returns whether the content needs another read. */
  refuses(): boolean {
    if (this.kept.length === 0) return false
    const misread = this.firstMisread()
    if (misread < 0) return false
    const formed = this.addFormed(new Set())
    if (this.reads++ < MAX_EXACT_READS) {
      const refused = this.refused ??= new Set()
      for (const start of this.openers) if (start < misread && !formed.has(start)) refused.add(start)
      return true
    }
    if (!this.cutsLabels) {
      this.cutsLabels = true
      this.refused = null
      this.formedInAnyPass.clear()
      this.formed.length = 0
      return true
    }
    const { allowed } = this
    if (this.reads > MAX_READS) this.allowed = new Set()
    else if (allowed === null) this.allowed = this.addFormed(new Set(this.formedInAnyPass))
    else this.allowed = new Set([...formed].filter((start) => allowed.has(start)))
    return true
  }

  private addFormed(images: Set<number>): Set<number> {
    for (const image of this.formed) images.add(image.start)
    return images
  }

  private mayForm(start: number): boolean {
    if (this.allowed !== null) return this.allowed.has(start)
    return this.refused === null || !this.refused.has(start)
  }

  /** The first `%%` that was kept where no image formed, or -1. */
  private firstMisread(): number {
    let misread = -1
    let outermost = Infinity
    let next = this.formed.length - 1
    for (const percent of this.kept.slice().reverse()) {
      for (let image = this.formed[next]; image !== undefined && image.end > percent; image = this.formed[--next]) {
        outermost = Math.min(outermost, image.start)
      }
      if (percent < outermost) misread = percent
    }
    return misread
  }
}
