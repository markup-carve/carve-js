// The findings that a fix adds, and the edits held back for them.
import { type Diagnostic } from '../src/diagnostics.ts'
import { CATALOG } from './catalog.ts'
import { type Candidate } from './fix-verify.ts'

const encoder = new TextEncoder()

export function lineStarts(bytes: Uint8Array): number[] {
  const starts = [0]
  for (let at = 0; at < bytes.length; at++) if (bytes[at] === 0x0a) starts.push(at + 1)
  return starts
}

export function lineAt(starts: readonly number[], offset: number): number {
  let low = 0
  let high = starts.length
  while (low + 1 < high) {
    const middle = (low + high) >>> 1
    if (starts[middle]! <= offset) low = middle
    else high = middle
  }
  return low + 1
}

export function counts(entries: readonly Diagnostic[]): Map<string, number> {
  const result = new Map<string, number>()
  for (const entry of entries) result.set(entry.code, (result.get(entry.code) ?? 0) + 1)
  return result
}

export function sites(entries: readonly Diagnostic[], bytes: Uint8Array): Map<string, number> {
  const result = new Map<string, number>()
  const starts = lineStarts(bytes)
  for (const entry of entries) {
    if (entry.range === undefined) continue
    const key = `${entry.code}:${lineAt(starts, entry.range.startOffset)}`
    result.set(key, (result.get(key) ?? 0) + 1)
  }
  return result
}

export interface Site { line: number, column: number }

/** A migration notice on the fixed source reports how a 0.1 or Djot reader reads it, so it does not withhold a fix (CC-1354). */
const NOTICES: ReadonlySet<string> = new Set(Object.entries(CATALOG).filter(([, row]) => row.default === 'upgrade').map(([id]) => id))

export const SEPARATOR_ROW = 'markdown-table-separator-row'

/** The columns of these markers were uneven in the source already, so they do not withhold a `+` bullet (carve#8985). */
export const MARKER_COLUMNS: readonly string[] = ['uneven-list-indent', 'list-marker-below-content-column', 'list-item-body-below-content-column']

/** `shown`: the findings that a fixed `+` bullet shows and that do not withhold it. */
export function addedSites(
  after: readonly Diagnostic[], output: string, baseline: Map<string, number>, originalSites: Map<string, number>,
  allowPlusRefused: boolean, shown: readonly string[],
): Site[] {
  const badCodes = new Set([...counts(after)].filter(([code, count]) =>
    !(allowPlusRefused && code === 'plus-refused') && !NOTICES.has(code) &&
    !shown.includes(code) && count > (baseline.get(code) ?? 0))
    .map(([code]) => code))
  if (badCodes.size === 0) return []
  const bytes = encoder.encode(output)
  const afterSites = sites(after, bytes)
  const starts = lineStarts(bytes)
  const found: Site[] = []
  for (const entry of after) {
    if (!badCodes.has(entry.code) || entry.range === undefined) continue
    const line = lineAt(starts, entry.range.startOffset)
    const key = `${entry.code}:${line}`
    if ((afterSites.get(key) ?? 0) > (originalSites.get(key) ?? 0)) {
      found.push({ line, column: entry.range.startOffset - starts[line - 1]! })
    }
  }
  return found
}

/** The attempts that hold back one edit per site. After them the number doubles, which bounds the attempts. */
export const SINGLE_EXCLUSIONS = 20

function laterSite(a: Site, b: Site): number {
  return b.line - a.line || b.column - a.column
}

/** Holds back the last `count` edits at or before each site. */
export function excludeCause(sites: readonly Site[], excluded: Set<string>, chosen: readonly Candidate[], count: number): boolean {
  const before = excluded.size
  const edits = chosen.filter((candidate) => !excluded.has(candidate.key)).sort(laterSite)
  let at = 0
  let previous: Site | undefined
  for (const site of [...sites].sort(laterSite)) {
    if (previous !== undefined && laterSite(previous, site) === 0) continue
    previous = site
    while (at < edits.length && laterSite(edits[at]!, site) < 0) at++
    for (const { key } of edits.slice(at, at + count)) excluded.add(key)
    at = Math.min(edits.length, at + count)
  }
  return excluded.size > before
}
