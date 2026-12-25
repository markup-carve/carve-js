// C2-I-074: the line starts of a pass, each with how far down the rest closes the brackets that are open there. A later
// pass that has the same entries there down to that depth reads the rest alike, so it knows which of its open images form.
import { DEPTH_CAP } from './inline-tables.ts'
import { firstAbove, type OpenStack, sameEntries } from './open-entries.ts'

export interface LineStart {
  at: number
  /** The open brackets. */
  brackets: number
  /** How many more entries could be open. */
  room: number
  stack: OpenStack
}

export class OpenLines {
  /** The line starts so far, with ascending offsets. */
  private readonly starts: LineStart[] = []
  private readonly offsets: number[] = []
  /**
   * The runs of line starts behind which the rest closes the brackets down to the same depth, or to -1 where it closes one
   * more than are open: the number of the first start of each, and that depth, in ascending order.
   */
  private readonly firsts: number[] = []
  private readonly lowest: number[] = []
  /** The most entries that were open where the pass read an opener. */
  private peak = 0
  /** Per image that formed, in the order of their ends: its end, and the first opener of it and of those behind it. */
  private ends: number[] = []
  private openers: number[] = []
  /** Where the pass ended, and whether that is the end of the content. */
  end = 0
  private whole = false
  /** The last `%%` settled since the pass, or -1. What stands in front of it may read in another way now. */
  settled = -1

  start(line: LineStart): void {
    this.firsts.push(this.starts.length)
    this.lowest.push(line.brackets)
    this.starts.push(line)
    this.offsets.push(line.at)
  }

  /** A closing bracket leaves `depth` brackets open, or -1 where none was. */
  close(depth: number): void {
    const { firsts, lowest } = this
    let first = -1
    while ((lowest.at(-1) ?? -1) > depth) {
      lowest.pop()
      first = firsts.pop() ?? -1
    }
    if (first < 0) return
    firsts.push(first)
    lowest.push(depth)
  }

  forget(): void {
    this.starts.length = 0
    this.offsets.length = 0
    this.firsts.length = 0
    this.lowest.length = 0
    this.end = 0
  }

  /** The pass ended at `end`, with the content or not, and formed `images`, in the order of their ends. */
  finish(end: number, whole: boolean, peak: number, images: readonly { start: number, end: number }[]): void {
    this.end = end
    this.whole = whole
    this.settled = -1
    this.peak = peak
    this.ends = images.map(({ end }) => end)
    this.openers = []
    let first = Infinity
    for (const { start } of [...images].reverse()) this.openers.push(first = Math.min(first, start))
    this.openers.reverse()
  }

  /**
   * The offset of the first image opener in front of `line` that forms an image behind it, or Infinity for none. NaN where
   * the pass does not tell: the entries that the rest closes are others, there is other room (C2-I-118), or the pass ended
   * before each of those images closed.
   */
  formsFrom(line: LineStart): number {
    if (line.at <= this.settled) return Number.NaN
    const number = firstAbove(this.offsets, line.at - 1)
    const known = this.starts[number]
    if (known?.at !== line.at || !this.sameRoom(known, line.room)) return Number.NaN
    const low = this.lowest[firstAbove(this.firsts, number) - 1] ?? -1
    const closed = known.brackets - low
    if (!this.whole && line.brackets - closed > line.stack.belowImages) return Number.NaN
    if (low < 0 && known.brackets !== line.brackets) return Number.NaN
    if (!sameEntries(line.stack, known.stack, closed, low < 0)) return Number.NaN
    const opener = this.openers[firstAbove(this.ends, line.at - 1)] ?? Infinity
    return opener < line.at ? opener : Infinity
  }

  /** Whether the pass came to the end of the content and tells that no bracket which is open at `line` closes behind it. */
  staysOpen(line: LineStart): boolean {
    const number = firstAbove(this.offsets, line.at - 1)
    const low = this.lowest[firstAbove(this.firsts, number) - 1]
    return low === this.starts[number]?.brackets && !Number.isNaN(this.formsFrom(line))
  }

  /** As much room as the pass had, or enough for all that it opened where it found room for every opener. */
  private sameRoom(known: LineStart, room: number): boolean {
    return room === known.room || (this.peak < DEPTH_CAP && this.peak - (DEPTH_CAP - known.room) < room)
  }
}
