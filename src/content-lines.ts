// Where the block pass read the lines of each paragraph, heading, caption and term, which the source alone does not tell.
// Lint reads the content of a comment again with it (C2-I-077).
import type { LayoutTrace } from './ast-inline.ts'
import { isTextLeaf } from './kinds.ts'

export class ContentLines {
  /** The start and the end of each line of a content behind the prefixes of its containers, in source order. */
  private readonly contents: (readonly number[])[] = []
  private readonly labelEnds: ReadonlySet<number>

  /** Keeps only the contents of several lines, and none of a source without comments: lint holds on to them. */
  constructor(source: string, trace: LayoutTrace) {
    this.labelEnds = trace.labelEnds
    if (!source.includes('%%')) return
    for (const { kind, spans } of trace.blocks.values()) {
      if (spans !== null && spans.length > 2 && isTextLeaf(kind)) this.contents.push(spans)
    }
    this.contents.sort((a, b) => (a[0] ?? 0) - (b[0] ?? 0))
  }

  /** C2-B-234: whether the comment at `offset` would, as text, end the heading, caption or term that holds it. */
  endsLabel(offset: number): boolean {
    return this.labelEnds.has(offset)
  }

  /** The lines of the content of several lines that holds `offset`. */
  around(offset: number): readonly number[] | undefined {
    let low = 0
    let high = this.contents.length
    while (low < high) {
      const middle = (low + high) >> 1
      if ((this.contents[middle]?.[0] ?? 0) <= offset) low = middle + 1
      else high = middle
    }
    const spans = this.contents[low - 1]
    return spans !== undefined && offset < (spans.at(-1) ?? 0) ? spans : undefined
  }
}
