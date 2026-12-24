// Which lines of a pass no later bracket reaches back into. Where a comment takes the rest of such a line, the entries
// its text closed stay open below everything that follows, so what follows reads as it did.

export interface Line {
  /** The offset of the line end. An atom that crosses the end of an earlier line makes that line a part of this one. */
  end: number
  /** The open brackets at the line end. */
  depth: number
  /** The kept `%%` of the line, as a range of their numbers. */
  from: number
  to: number
  /** The most entries that the text behind such a `%%` closes and a comment there leaves open. */
  reopened: number
  /** Whether that text leaves entries open that a comment there never opens. */
  opens: boolean
  /** Whether a comment there reopens a note, which may change how the caret pairs on later lines read (C2-I-089). */
  reopensNote: boolean
}

export class ClosedLines {
  /** The lines nothing reached back into so far, with the depths in ascending order. */
  private readonly lines: Line[] = []
  /** The kept `%%` up to the last line end, and in all. */
  private ended = 0
  private kept = 0
  /** On the line that is open, from its first kept `%%` on: the most open entries there, and the fewest brackets since. */
  private most = 0
  private fewest = 0
  /** Whether a note that holds a kept `%%` of that line closed there. */
  private closesNote = false
  /** How many of the lines, from the first on, stand in front of a label that may read in another way. */
  private inDoubt = 0

  start(): void {
    this.forget()
    this.ended = 0
    this.kept = 0
  }

  get empty(): boolean {
    return this.lines.length === 0
  }

  /** A `%%` is kept inside `brackets` open brackets and `delimiters` open delimiters. */
  keep(brackets: number, delimiters: number): void {
    const first = this.kept++ === this.ended
    const open = brackets + delimiters
    this.most = first ? open : Math.max(this.most, open)
    if (first) {
      this.fewest = brackets
      this.closesNote = false
    }
  }

  /** The line ends at `end` inside `brackets` open brackets and `delimiters` open delimiters, and in no atom. */
  end(end: number, brackets: number, delimiters: number): void {
    const { ended, kept } = this
    if (kept === ended) return
    this.lines.push({
      end, depth: brackets, from: ended, to: kept, reopened: this.most - this.fewest, opens: brackets + delimiters > this.fewest,
      reopensNote: this.closesNote,
    })
    this.ended = kept
  }

  /** A closing bracket leaves `depth` open brackets, or -1 where none was open. */
  close(depth: number): void {
    if (this.kept === 0) return
    this.fewest = Math.min(this.fewest, Math.max(depth, 0))
    while (this.lines.length > 0 && this.lines.at(-1)!.depth > depth) this.lines.pop()
    this.inDoubt = Math.min(this.inDoubt, this.lines.length)
  }

  /** The bracket that closes is that of a note with a kept `%%` in it. */
  closeNote(): void {
    this.closesNote = true
  }

  /** Gives up every line so far. */
  forget(): void {
    this.lines.length = 0
    this.inDoubt = 0
  }

  /** Puts every line so far in doubt: a label behind them may end on a later line once they are settled. */
  doubt(): void {
    this.inDoubt = this.lines.length
  }

  /** Whether what follows `line` may depend on a note or a label. */
  doubts(line: Line): boolean {
    return line.reopensNote || (this.inDoubt > 0 && line.from <= this.lines[this.inDoubt - 1]!.from)
  }

  /** The line of the `%%` number `at`, if it is such a line; for numbers asked in ascending order. */
  sweep(): (at: number) => Line | undefined {
    let next = 0
    return (at) => {
      while (next < this.lines.length && this.lines[next]!.to <= at) next++
      const line = this.lines[next]
      return line !== undefined && line.from <= at ? line : undefined
    }
  }
}
