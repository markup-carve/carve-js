// Where an offset of a source stands after the edits of a fix pass.

export interface Edit {
  start: number
  end: number
  text: string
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

/** The edits of one pass, none of which meets another, as a map of byte offsets. */
export class EditMap {
  readonly #edits: Edit[]
  readonly #shifts: number[] = []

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
    return offset < start + byteLength(edit.text) ? edit.start : offset - (this.#shifts[last] ?? 0)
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
