import { type Diagnostic } from '../src/diagnostics.ts'

interface Keyed { entry: Diagnostic, starts: number[] }

// An entry without a range comes after the ranged entries of its file.
function keyed(entry: Diagnostic): Keyed {
  const starts = (entry.includedBy ?? []).map((step) => step.range.startOffset)
  starts.push(entry.range?.startOffset ?? Number.POSITIVE_INFINITY)
  return { entry, starts }
}

// C2-W-164: a key that is the beginning of another sorts first, so an include's own entries come before the
// entries of the file it reads.
function compareStarts(a: Keyed, b: Keyed): number {
  const shared = Math.min(a.starts.length, b.starts.length)
  for (let index = 0; index < shared; index++) {
    const left = a.starts[index] ?? 0
    const right = b.starts[index] ?? 0
    if (left !== right) return left < right ? -1 : 1
  }
  return a.starts.length - b.starts.length
}

function compare(a: Keyed, b: Keyed): number {
  const starts = compareStarts(a, b)
  if (starts !== 0) return starts
  if (a.entry.code !== b.entry.code) return a.entry.code < b.entry.code ? -1 : 1
  return (a.entry.range?.endOffset ?? 0) - (b.entry.range?.endOffset ?? 0)
}

/** C2-W-164: the entries of a lint record in source order; entries alike in every key keep their order. */
export function sourceOrder(entries: Diagnostic[]): Diagnostic[] {
  return entries.map(keyed).sort(compare).map((item) => item.entry)
}
