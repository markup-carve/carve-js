// Where an offset of a source stands after the edits of a fix pass.

export interface Edit {
  start: number
  end: number
  text: string
  /** The bytes a plus fix replaces. Counted from its end, each line keeps its place and its tail; only prefixes change. */
  lines?: Uint8Array
}

export interface Region {
  start: number
  end: number
}

const encoder = new TextEncoder()
const lengths = new Map<string, number>()

function byteLength(text: string): number {
  let length = lengths.get(text)
  if (length === undefined) {
    length = encoder.encode(text).length
    if (text.length < 8) lengths.set(text, length)
  }
  return length
}

/** The offset of the end of each line. */
function lineEnds(bytes: Uint8Array): number[] {
  const ends: number[] = []
  for (let at = bytes.indexOf(0x0a); at >= 0; at = bytes.indexOf(0x0a, at + 1)) ends.push(at)
  ends.push(bytes.length)
  return ends
}

/** The offset in one text that has the same line and tail, counted from the end, as `offset` in the other. */
function alignedOffset(from: readonly number[], to: readonly number[], offset: number): number {
  let low = 0
  let high = from.length - 1
  while (low < high) {
    const middle = (low + high) >>> 1
    if ((from[middle] ?? 0) < offset) low = middle + 1
    else high = middle
  }
  const line = to.length - from.length + low
  const start = line <= 0 ? 0 : (to[line - 1] ?? 0) + 1
  const at = (to[line] ?? -1) - ((from[low] ?? 0) - offset)
  // `- +` is joined with the line below it, so what stands before the plus is counted from the start.
  if (at < start && low === 0) return offset
  return Math.max(start, at)
}

/** The edits of one pass, none of which meets another, as a map of byte offsets. */
export class EditMap {
  readonly #edits: Edit[]
  readonly #shifts: number[] = []
  readonly #lines = new Map<Edit, { old: number[], new: number[] }>()

  constructor(edits: readonly Edit[]) {
    this.#edits = [...edits].sort((a, b) => a.start - b.start || a.end - b.end)
    let shift = 0
    for (const edit of this.#edits) {
      shift += byteLength(edit.text) - (edit.end - edit.start)
      this.#shifts.push(shift)
    }
  }

  /** The offset before anything inserted at it. */
  before(offset: number): number {
    return offset + (this.#shifts[this.#count((edit) => edit.start < offset && edit.end <= offset) - 1] ?? 0)
  }

  /** The offset after anything inserted at it. */
  after(offset: number): number {
    return offset + (this.#shifts[this.#count((edit) => edit.end <= offset) - 1] ?? 0)
  }

  /** The offset lies within a replaced text, so it has no place of its own afterwards. */
  replaces(offset: number): boolean {
    const edit = this.#edits[this.#count((candidate) => candidate.start < offset) - 1]
    return edit !== undefined && edit.end > offset
  }

  /** The offsets before and after anything inserted at it, or null where an edit replaced it. A plus fix keeps its lines. */
  places(offset: number): readonly [number, number] | null {
    if (!this.replaces(offset)) return [this.before(offset), this.after(offset)]
    const index = this.#count((candidate) => candidate.start < offset) - 1
    const edit = this.#edits[index]
    const lines = edit && this.#lineEnds(edit)
    if (edit === undefined || lines === undefined) return null
    const at = edit.start + (this.#shifts[index - 1] ?? 0) + alignedOffset(lines.old, lines.new, offset - edit.start)
    return [at, at]
  }

  /** The region afterwards, or null where an edit replaced text around one of its ends. */
  region(region: Region): Region | null {
    if (this.replaces(region.start) || this.replaces(region.end)) return null
    return { start: this.before(region.start), end: this.before(region.end) }
  }

  /** The offset before the edits that stands at `offset` after them; a place in a replacement stands for its edit. */
  source(offset: number): number {
    const last = this.#count((edit, index) => edit.start + (this.#shifts[index - 1] ?? 0) <= offset) - 1
    const edit = this.#edits[last]
    if (edit === undefined) return offset
    const start = edit.start + (this.#shifts[last - 1] ?? 0)
    if (offset >= start + byteLength(edit.text)) return offset - (this.#shifts[last] ?? 0)
    const lines = offset > start ? this.#lineEnds(edit) : undefined
    return edit.start + (lines === undefined ? 0 : alignedOffset(lines.new, lines.old, offset - start))
  }

  #lineEnds(edit: Edit): { old: number[], new: number[] } | undefined {
    if (edit.lines === undefined) return undefined
    let ends = this.#lines.get(edit)
    if (ends === undefined) {
      ends = { old: lineEnds(edit.lines), new: lineEnds(encoder.encode(edit.text)) }
      this.#lines.set(edit, ends)
    }
    return ends
  }

  #count(holds: (edit: Edit, index: number) => boolean): number {
    let low = 0
    let high = this.#edits.length
    while (low < high) {
      const middle = (low + high) >>> 1
      if (holds(this.#edits[middle]!, middle)) low = middle + 1
      else high = middle
    }
    return low
  }
}
