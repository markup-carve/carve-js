// C2-I-074: the line starts of a pass behind which no bracket closes that is open there. What follows such a line start
// reads the same behind any front that leaves an image open, so a later part knows there that its open images stay open.
import { DEPTH_CAP } from './inline-tables.ts'

interface LineStart {
  at: number
  /** The open brackets. */
  brackets: number
  /** How many more entries could be open. */
  room: number
  /** The delimiters above the innermost bracket. Those below it stay as they are, since the bracket never closes. */
  delimiters: string
}

export class OpenLines {
  /** The line starts so far, with ascending offsets and brackets. */
  private readonly starts: LineStart[] = []
  /** The most entries that were open where the pass read an opener. */
  private peak = 0

  start(at: number, brackets: number, room: number, delimiters: string): void {
    this.starts.push({ at, brackets, room, delimiters })
  }

  /** A closing bracket leaves `depth` brackets open, or -1 where none was. */
  close(depth: number): void {
    while (this.starts.length > 0 && this.starts.at(-1)!.brackets > depth) this.starts.pop()
  }

  forget(): void {
    this.starts.length = 0
  }

  /** The pass reached the end of the content. */
  finish(peak: number): void {
    this.peak = peak
  }

  /**
   * Whether what is open at the line start `at` stays open for a pass inside `delimiters` with `room` for more entries: as
   * much as this pass had, or enough for all it opened where it found room for every opener (C2-I-118).
   */
  staysOpen(at: number, room: number, delimiters: string): boolean {
    const start = this.find(at)
    if (start?.at !== at || start.delimiters !== delimiters) return false
    return room === start.room || (this.peak < DEPTH_CAP && this.peak - (DEPTH_CAP - start.room) < room)
  }

  /** The first line start at `at` or behind it. */
  private find(at: number): LineStart | undefined {
    let low = 0
    let high = this.starts.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (this.starts[middle]!.at < at) low = middle + 1
      else high = middle
    }
    return this.starts[low]
  }
}
