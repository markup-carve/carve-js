// The columns that row spans cover, for the placement of the cells of a table (C2-A-093).

/** The columns `start` to before `end`, halved only where a range covers a part of them. */
class Stretch {
  readonly start: number
  readonly end: number
  /** The last row in which every column is covered. */
  lastRow = -1
  private left: Stretch | null
  private right: Stretch | null = null

  constructor(start: number, end: number, left: Stretch | null = null) {
    this.start = start
    this.end = end
    this.left = left
  }

  cover(from: number, to: number, lastRow: number): void {
    if (lastRow <= this.lastRow || to <= this.start || from >= this.end) return
    if (from <= this.start && to >= this.end) {
      this.lastRow = lastRow
      return
    }
    const middle = (this.start + this.end) / 2
    this.left ??= new Stretch(this.start, middle)
    this.right ??= new Stretch(middle, this.end)
    this.left.cover(from, to, lastRow)
    this.right.cover(from, to, lastRow)
    this.lastRow = Math.max(this.lastRow, Math.min(this.left.lastRow, this.right.lastRow))
  }

  /** The first column from `column` on that is free in `row`, or `end`. `column` is not before `start`. */
  firstFree(column: number, row: number): number {
    if (column >= this.end) return column
    if (this.lastRow >= row) return this.end
    const at = this.left === null ? column : this.left.firstFree(column, row)
    return this.right === null || at < this.right.start ? at : this.right.firstFree(at, row)
  }
}

/** Ranges of columns, each covered down to a row, in any order and with any overlap. Both calls take logarithmic time. */
export class CoveredColumns {
  private root: Stretch | null = null

  /** Covers the columns `from` to before `to`, both safe integers, down to the row `lastRow`. */
  cover(from: number, to: number, lastRow: number): void {
    if (from >= to) return
    let root = this.root ?? new Stretch(0, 1)
    while (root.end < to) root = new Stretch(0, root.end * 2, root)
    root.cover(from, to, lastRow)
    this.root = root
  }

  /** The first column from `column` on that no range covers in `row`. Rows are asked for in ascending order. */
  firstFree(column: number, row: number): number {
    return this.root === null ? column : this.root.firstFree(column, row)
  }
}
