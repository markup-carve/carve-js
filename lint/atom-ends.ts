// Where an atom that opens in a comment read as text closes behind the comment (C2-I-077).
import { backtickRun } from './open-brackets.ts'

/** The closers of atoms in one content. The positions asked for only grow, so each closer is found once. */
export class AtomEnds {
  private readonly source: string
  /** The last closer found for each closer text, -1 where none is left. */
  private readonly found = new Map<string, number>()
  /** The starts of the lines that hold only a line comment, ascending. */
  private commentLines: number[] | null = null

  constructor(source: string) { this.source = source }

  /**
   * The end of the first `closer` from `from` on, or -1. A backtick closer is a run of exactly that length. C2-B-138: no
   * atom runs past a line that holds only a line comment.
   */
  close(closer: string, from: number): number {
    let at = this.found.get(closer)
    if (at === undefined || (at >= 0 && at < from)) {
      at = this.search(closer, from)
      this.found.set(closer, at)
    }
    return at >= 0 && at < this.limit(from) ? at + closer.length : -1
  }

  private search(closer: string, from: number): number {
    let at = this.source.indexOf(closer, from)
    if (closer[0] !== '`') return at
    while (at >= 0 && (this.source[at - 1] === '`' || this.source[at + closer.length] === '`')) {
      at = this.source.indexOf(closer, at + backtickRun(this.source, at))
    }
    return at
  }

  /** The start of the first comment-only line behind `from`, or the end of the content. */
  private limit(from: number): number {
    const lines = this.commentLines ??= commentOnlyLines(this.source)
    let low = 0
    let high = lines.length
    while (low < high) {
      const middle = (low + high) >> 1
      if ((lines[middle] ?? Infinity) <= from) low = middle + 1
      else high = middle
    }
    return lines[low] ?? this.source.length
  }
}

function commentOnlyLines(source: string): number[] {
  const starts: number[] = []
  for (let feed = source.indexOf('\n'); feed >= 0; feed = source.indexOf('\n', feed + 1)) {
    let at = feed + 1
    // A quote's markers stand in the content of a quoted paragraph.
    while (source[at] === ' ' || source[at] === '\t' || source[at] === '>') at++
    if (source.startsWith('%%', at) && source[at + 2] !== '%') starts.push(feed + 1)
  }
  return starts
}
