// The shortest edit script between two runs of codes (Myers, "An O(ND) Difference Algorithm"), bounded in its work.

/** Edits searched at most; the search keeps one row for each. */
const MAX_EDITS = 600
/** Codes times edits searched at most, so that a long run with many edits stays linear. */
const MAX_WORK = 8_000_000

/** For each code of `from`, the place of the code of `to` it is aligned with, or -1. Null past the bounds. */
export function alignRuns(from: readonly number[], to: readonly number[]): Int32Array | null {
  const targets = new Int32Array(from.length).fill(-1)
  let start = 0
  while (start < from.length && start < to.length && from[start] === to[start]) targets[start] = start++
  let end = 0
  while (end < from.length - start && end < to.length - start && from[from.length - 1 - end] === to[to.length - 1 - end]) {
    end++
    targets[from.length - end] = to.length - end
  }
  const rows = searchRows(from, to, start, end)
  if (rows === null) return null
  traceRows(rows, from.length - start - end, to.length - start - end, start, targets)
  slideGaps(from, targets)
  return targets
}

/** Moves each run of unaligned codes as far back as equal codes allow: of equal characters, a line end takes the last. */
function slideGaps(from: readonly number[], targets: Int32Array): void {
  // The unaligned run directly before `place` starts at `gap`.
  let gap = 0
  for (let place = 0; place < targets.length; place++) {
    const target = targets[place] ?? -1
    if (target < 0) continue
    // A code below zero is a mark, not a character.
    if (gap < place && from[gap] === from[place] && (from[gap] ?? -1) >= 0) {
      targets[gap++] = target
      targets[place] = -1
    } else gap = place + 1
  }
}

/** The furthest place on each diagonal after each number of edits, up to the first that reaches both ends. */
function searchRows(from: readonly number[], to: readonly number[], start: number, end: number): Int32Array[] | null {
  const width = from.length - start - end
  const height = to.length - start - end
  const limit = Math.min(MAX_EDITS, width + height, Math.floor(MAX_WORK / (width + height + 1)))
  const rows: Int32Array[] = []
  let last = new Int32Array(3)
  for (let edits = 0; edits <= limit; edits++) {
    const row = new Int32Array(2 * edits + 3)
    for (let diagonal = -edits; diagonal <= edits; diagonal += 2) {
      let x = edits === 0 ? 0 : furthest(last, edits, diagonal)
      while (x < width && x - diagonal < height && from[start + x] === to[start + x - diagonal]) x++
      row[diagonal + edits + 1] = x
      if (diagonal === width - height && x >= width) {
        rows.push(row)
        return rows
      }
    }
    rows.push(row)
    last = row
  }
  return null
}

function at(row: Int32Array, place: number): number {
  return row[place] ?? 0
}

/** Whether the script reaches `diagonal` with its edit number `edits` by an insertion. */
function inserts(last: Int32Array, edits: number, diagonal: number): boolean {
  return diagonal === -edits || (diagonal !== edits && at(last, diagonal + edits - 1) < at(last, diagonal + edits + 1))
}

/** `last` is the row of `edits - 1`, so its diagonal `d` stands at `d + edits`. */
function furthest(last: Int32Array, edits: number, diagonal: number): number {
  return inserts(last, edits, diagonal) ? at(last, diagonal + edits + 1) : at(last, diagonal + edits - 1) + 1
}

function traceRows(rows: readonly Int32Array[], width: number, height: number, start: number, targets: Int32Array): void {
  let x = width
  let y = height
  for (let edits = rows.length - 1; edits >= 0; edits--) {
    const diagonal = x - y
    const last = rows[edits - 1]
    const before = last === undefined ? 0 : furthest(last, edits, diagonal)
    while (x > before) {
      x--
      targets[start + x] = start + x - diagonal
    }
    if (last === undefined) return
    y = x - diagonal
    if (inserts(last, edits, diagonal)) y--
    else x--
  }
}
