// carve-js#6190: a CRLF is one line ending (C2-B-010), so djot.js reads the input with each CRLF as LF. Read alone,
// djot.js takes the CR for content where it backtracks out of attributes. Every offset it reports maps back to the input.

/** Offsets of djot.js events on the input with each CRLF read as LF, mapped back to the input. */
export class LineEnds {
  readonly read: string
  /** The offset in `read` of each LF that ended a CRLF of the input, ascending. */
  private readonly lfs: number[] = []

  constructor(input: string) {
    for (let at = input.indexOf('\r\n'); at >= 0; at = input.indexOf('\r\n', at + 2)) this.lfs.push(at - this.lfs.length)
    this.read = this.lfs.length === 0 ? input : input.replaceAll('\r\n', '\n')
  }

  /** The event with input offsets; a start at an LF that ended a CRLF moves to its CR. */
  event<T extends { startpos: number, endpos: number }>(event: T): T {
    if (this.lfs.length === 0) return event
    return { ...event, startpos: this.start(event.startpos), endpos: this.offset(event.endpos) }
  }

  start(at: number): number {
    const offset = this.offset(at)
    const removed = offset - at
    return removed > 0 && this.lfs[removed - 1] === at ? offset - 1 : offset
  }

  /** The offset `at` of `read` plus the number of CRs removed at or before it. */
  offset(at: number): number {
    let low = 0
    let high = this.lfs.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (this.lfs[middle]! <= at) low = middle + 1
      else high = middle
    }
    return at + low
  }
}

const NONE = new LineEnds('')
let active = NONE

/** The line ends of the parse that runs now, which the recorders of event offsets map through. */
export function activeLineEnds(): LineEnds {
  return active
}

export function withLineEnds<T>(lineEnds: LineEnds, run: () => T): T {
  const previous = active
  active = lineEnds
  try { return run() } finally { active = previous }
}
