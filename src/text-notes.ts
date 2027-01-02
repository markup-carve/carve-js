// C2-I-089: the notes that would close only because a caret pair inside them opens. Each is text, and inside the span
// it closed over when every caret pair was read, a caret pair is an ordinary bracket; behind that span reading goes on
// as usual.
import { pushAll } from './arrays.ts'

/** A start, and the furthest end of the spans up to it. */
interface Reach {
  readonly start: number
  end: number
}

/**
 * The spans in source order. Each most often comes next to the last one, from the front or from the back, so the list is
 * kept in two halves that meet there, and no other entry moves.
 */
class SpanList {
  private readonly front: Reach[] = []
  /** The ones behind, from the last to the first. */
  private readonly behind: Reach[] = []

  get length(): number {
    return this.front.length + this.behind.length
  }

  at(index: number): Reach | undefined {
    const { front, behind } = this
    return index < front.length ? front[index] : behind[this.length - 1 - index]
  }

  /** The index of the first start at or behind `pos`. */
  indexOf(pos: number): number {
    let low = 0
    let high = this.length
    while (low < high) {
      const middle = (low + high) >> 1
      if ((this.at(middle)?.start ?? Infinity) < pos) low = middle + 1
      else high = middle
    }
    return low
  }

  insert(index: number, entry: Reach): void {
    const { front, behind } = this
    move(front, behind, front.length - index)
    move(behind, front, index - front.length)
    front.push(entry)
  }

  clear(): void {
    this.front.length = 0
    this.behind.length = 0
  }
}

/** Moves the last `count` entries of `from` to the end of `to`, one by one. */
function move(from: Reach[], to: Reach[], count: number): void {
  for (let left = count; left > 0; left--) {
    const entry = from.pop()
    if (entry !== undefined) to.push(entry)
  }
}

/** Ranges of a content by their start, asked whether one of them holds an offset. */
export class OffsetSpans {
  protected readonly spans = new Map<number, number>()
  /** The first start, or Infinity. */
  first = Infinity
  private readonly list = new SpanList()
  /** Whether `list` holds every span. A span that shrinks can't be taken back from it. */
  private isListed = true

  get size(): number {
    return this.spans.size
  }

  /** Whether a span starts at `start`. */
  has(start: number): boolean {
    return this.spans.has(start)
  }

  add(start: number, end: number): void {
    const known = this.spans.get(start)
    this.spans.set(start, end)
    this.first = Math.min(this.first, start)
    if (!this.isListed) return
    if (known !== undefined && end < known) this.isListed = false
    else this.put(start, end, known === undefined)
  }

  private put(start: number, end: number, isNew: boolean): void {
    const { list } = this
    // Mostly the spans come in source order. One in front of others reaches over few of them.
    let at = start > (list.at(list.length - 1)?.start ?? -1) ? list.length : list.indexOf(start)
    if (isNew) list.insert(at, { start, end: Math.max(list.at(at - 1)?.end ?? -1, end) })
    if (isNew) at++
    for (let entry = list.at(at); entry !== undefined && entry.end < end; entry = list.at(++at)) entry.end = end
  }

  /** Whether `pos` stands inside a span. */
  covers(pos: number): boolean {
    const { list } = this
    if (!this.isListed) {
      list.clear()
      for (const [start, end] of [...this.spans].sort(([a], [b]) => a - b)) this.put(start, end, true)
      this.isListed = true
    }
    // Most places stand behind every span.
    if ((list.at(list.length - 1)?.end ?? -1) <= pos) return false
    return (list.at(list.indexOf(pos) - 1)?.end ?? -1) > pos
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

  /** Adds the starts of the notes to `into`, in source order. */
  collect(into: number[]): void {
    pushAll(into, [...this.spans.keys()].sort((a, b) => a - b))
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
