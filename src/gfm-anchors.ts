// The anchors GitHub gives the headings of a Markdown document: the export writes them, the GFM import reads them.

/** The anchor of a heading text before repeats are numbered: lower case, punctuation dropped, spaces as hyphens. */
export function gfmAnchor(text: string): string {
  // Only ASCII: the same rule without the Unicode classes.
  if (/^[ -~]*$/u.test(text)) return text.toLowerCase().replace(/[^\w -]+/gu, '').replace(/ /gu, '-')
  return text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '').replace(/ /gu, '-')
}

/** Numbers the anchors of one document. A repeat counts up until the anchor is free, as in 0.1 (carve#8794). */
export class GfmAnchorNumbers {
  private readonly taken = new Set<string>()
  private readonly counts = new Map<string, number>()

  next(base: string): string {
    let anchor = base
    if (this.taken.has(base)) {
      let count = this.counts.get(base) ?? 0
      do anchor = `${base}-${++count}`
      while (this.taken.has(anchor))
      this.counts.set(base, count)
    }
    this.taken.add(anchor)
    return anchor
  }
}
