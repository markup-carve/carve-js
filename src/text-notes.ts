// C2-I-089: the notes that would close only because a caret pair inside them opens. Each is text, and inside the span
// it closed over when every caret pair was read, a caret pair is an ordinary bracket; behind that span reading goes on
// as usual.

/** Ranges of a content by their start, asked whether one of them holds an offset. */
export class OffsetSpans {
  protected readonly spans = new Map<number, number>()
  protected starts: number[] = []
  /** Per entry of `starts`, the furthest end of the spans up to it. */
  private reach: number[] = []

  get size(): number {
    return this.spans.size
  }

  /** Whether a span starts at `start`. */
  has(start: number): boolean {
    return this.spans.has(start)
  }

  add(start: number, end: number): void {
    const last = this.starts.at(-1) ?? -1
    // A pass that settles notes adds them in source order, between two questions.
    if (this.reach.length === this.spans.size && start > last) {
      this.starts.push(start)
      this.reach.push(Math.max(this.reach.at(-1) ?? -1, end))
    } else this.reach = []
    this.spans.set(start, end)
  }

  /** Whether `pos` stands inside a span. */
  covers(pos: number): boolean {
    if (this.reach.length !== this.spans.size) {
      this.starts = [...this.spans.keys()].sort((a, b) => a - b)
      let furthest = -1
      this.reach = this.starts.map((at) => (furthest = Math.max(furthest, this.spans.get(at)!)))
    }
    // Most places stand behind every span.
    if ((this.reach[this.reach.length - 1] ?? -1) <= pos) return false
    let low = 0
    let high = this.starts.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (this.starts[middle]! < pos) low = middle + 1
      else high = middle
    }
    return low > 0 && this.reach[low - 1]! > pos
  }
}

/** The notes that are text, each with the offset its `]` stood at in the pass it closed in. */
export class TextNotes extends OffsetSpans {
  /** The notes that are text for the pass which this one reads ahead of. */
  private readonly around: TextNotes | null

  constructor(around: TextNotes | null = null) {
    super()
    this.around = around
  }

  override has(start: number): boolean {
    return super.has(start) || this.around?.has(start) === true
  }

  override covers(pos: number): boolean {
    return super.covers(pos) || this.around?.covers(pos) === true
  }

  /** Whether no note stands in front of the one at `start`. */
  isFirst(start: number): boolean {
    return !this.covers(start) && this.starts[0] === start
  }

  /** Adds the starts of the notes to `into`. */
  collect(into: number[]): void {
    into.push(...this.spans.keys())
  }

  /** The starts of the notes in `[from, to)`, in source order. */
  startsIn(from: number, to: number): number[] {
    return [...this.spans.keys()].filter((start) => start >= from && start < to).sort((a, b) => a - b)
  }

  /** The start of the last note that closed over some text, or -1. */
  get lastSpan(): number {
    let last = -1
    for (const [start, end] of this.spans) if (end > start + 1 && start > last) last = start
    return last
  }

  /** An unclosed note was pushed during an earlier scan, even though its caret pair is now text. */
  wasUnclosed(start: number): boolean {
    return (this.spans.get(start) ?? this.around?.spans.get(start)) === start + 1
  }
}
