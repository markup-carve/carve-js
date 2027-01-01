// The code spans that the texts of a tree would read as: what stands between two backtick runs of one length.

/** How much of each end of a long value is compared. */
const EDGE = 64

/** `text[start..end)`, or its length and ends: the values between nested runs overlap, so whole ones would add up. */
function brief(text: string, start: number, end: number): string {
  if (end - start <= 2 * EDGE) return text.slice(start, end)
  return `${end - start} ${text.slice(start, start + EDGE)} ${text.slice(end - EDGE, end)}`
}

export class TickedTexts {
  private readonly briefs = new Set<string>()
  private readonly keep: (text: string) => string
  private readonly mark: string | undefined

  /** `keep` leaves out the characters that do not count, one by one. With `mark`, only values that hold it are noted. */
  constructor(keep: (text: string) => string, mark?: string) {
    this.keep = keep
    this.mark = mark
  }

  /** Notes what stands between each backtick run of `text` and the next one of its length. */
  add(text: string): void {
    const runs: { length: number, start: number, end: number, marks: number }[] = []
    let kept = ''
    let from = 0
    let marks = 0
    for (const { 0: run, index } of text.matchAll(/`+/gu)) {
      const part = text.slice(from, index)
      if (this.mark !== undefined) marks += part.split(this.mark).length - 1
      kept += this.keep(part)
      const start = kept.length
      kept += this.keep(run)
      runs.push({ length: run.length, start, end: kept.length, marks })
      from = index + run.length
    }
    const nextOfLength = new Map<number, { start: number, marks: number }>()
    for (const run of runs.reverse()) {
      const closer = nextOfLength.get(run.length)
      nextOfLength.set(run.length, run)
      if (closer === undefined || (this.mark !== undefined && closer.marks === run.marks)) continue
      this.briefs.add(brief(kept, run.end, closer.start))
    }
  }

  has(value: string): boolean {
    if (this.briefs.size === 0) return false
    const kept = this.keep(value)
    return this.briefs.has(brief(kept, 0, kept.length))
  }
}
