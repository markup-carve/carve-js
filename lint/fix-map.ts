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

/** Where a line ends, and how far before that an escaped plus stands that only blanks follow, or 0. */
interface Line { end: number, escape: number }

function textLines(bytes: Uint8Array): Line[] {
  const lines: Line[] = []
  for (let start = 0; start <= bytes.length;) {
    const feed = bytes.indexOf(0x0a, start)
    const end = feed < 0 ? bytes.length : feed
    let plus = end - 1
    while (plus > start && (bytes[plus] === 0x20 || bytes[plus] === 0x09 || bytes[plus] === 0x0d)) plus--
    lines.push({ end, escape: plus > start && bytes[plus] === 0x2b && bytes[plus - 1] === 0x5c ? end - plus : 0 })
    start = end + 1
  }
  return lines
}

/** The distance to the end of the line in the other text, where a plus that would take effect gets a backslash. */
function tailIn(to: Line, from: Line, tail: number): number {
  if (to.escape > 0 && from.escape === 0 && tail > to.escape) return tail + 1
  return from.escape > 0 && to.escape === 0 && tail > from.escape ? tail - 1 : tail
}

/** The offset in one text that has the same line and tail, counted from the end, as `offset` in the other. */
function alignedOffset(from: readonly Line[], to: readonly Line[], offset: number): number {
  let low = 0
  let high = from.length - 1
  while (low < high) {
    const middle = (low + high) >>> 1
    if ((from[middle]?.end ?? 0) < offset) low = middle + 1
    else high = middle
  }
  const index = to.length - from.length + low
  const own = from[low]
  const line = to[index]
  // `- +` is joined with the line below it, so what stands before the plus is counted from the start.
  if (own === undefined || line === undefined) return offset
  const start = (to[index - 1]?.end ?? -1) + 1
  const at = line.end - tailIn(line, own, own.end - offset)
  return at < start && low === 0 ? offset : Math.max(start, at)
}

/** The edits of one pass, none of which meets another, as a map of byte offsets. */
export class EditMap {
  readonly #edits: Edit[]
  readonly #shifts: number[] = []
  readonly #lines = new Map<Edit, { old: Line[], new: Line[] }>()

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
    const lines = edit && this.#linesOf(edit)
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
    const shift = this.#shifts[last] ?? 0
    if (offset >= edit.end + shift) return offset - shift
    const lines = offset > start ? this.#linesOf(edit) : undefined
    return edit.start + (lines === undefined ? 0 : alignedOffset(lines.new, lines.old, offset - start))
  }

  #linesOf(edit: Edit): { old: Line[], new: Line[] } | undefined {
    if (edit.lines === undefined) return undefined
    let ends = this.#lines.get(edit)
    if (ends === undefined) {
      ends = { old: textLines(edit.lines), new: textLines(encoder.encode(edit.text)) }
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
