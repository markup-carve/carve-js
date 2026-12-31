// C2-W-088: what the escape of all backticks in write-stray-code.ts leaves out, and what it changes without a report.
import { emptyMemo, readAttributeBlock } from './attributes.ts'
import { type DocumentNode, type Node, nodeAt, type TableRowNode, type TextNode } from './ast.ts'
import { treeListKey } from './ast-json.ts'
import type { Diagnostic } from './diagnostics.ts'
import { braceBlockEnd } from './lines.ts'
import { isCovered, lossAt, rowsOf } from './write-joined-cells.ts'
import { CODE_MARK, OPEN_BRACE } from './write-tables.ts'

/** The places in `text` of the backticks in a valid attribute block. */
export function blockTicks(text: string): Set<number> {
  const places = new Set<number>()
  const scans = new Map<number, number>()
  const memo = emptyMemo()
  let at = text.indexOf(OPEN_BRACE)
  while (at >= 0) {
    const end = braceBlockEnd(text, at, text.length, scans)
    const isBlock = end >= 0 && readAttributeBlock(text, at, end, memo, null) === end
    if (isBlock) for (let place = at; place < end; place++) if (text[place] === CODE_MARK) places.add(place)
    at = text.indexOf(OPEN_BRACE, isBlock ? end : at + 1)
  }
  return places
}

/** `blockTicks` for each of `texts`, where those in `joined` continue the text before them. */
export function blockTicksOf(texts: readonly TextNode[], joined: ReadonlySet<Node>): Map<TextNode, Set<number>> {
  const found = new Map<TextNode, Set<number>>()
  const settle = (run: readonly TextNode[]): void => {
    const places = [...blockTicks(run.map(({ value }) => value).join(''))]
    let start = 0
    let next = 0
    for (const text of run) {
      const own = new Set<number>()
      const end = start + text.value.length
      for (let place = places[next]; place !== undefined && place < end; place = places[++next]) own.add(place - start)
      if (own.size > 0) found.set(text, own)
      start = end
    }
  }
  let run: TextNode[] = []
  for (const text of texts) {
    if (!joined.has(text)) {
      settle(run)
      run = []
    }
    run.push(text)
  }
  settle(run)
  return found
}

/** The part of a leaf that this file reads. */
interface Content {
  readonly children: readonly Node[]
  readonly row: TableRowNode | undefined
  /** The nodes that a line comment takes. */
  readonly taken: ReadonlySet<Node>
}

type Contents = ReadonlyMap<string, Content>

// The end of a line loses its blanks without a report (C2-W-151), so no blank counts, and no text of blanks alone.
const contentKey = ({ children }: Content): string =>
  treeListKey(children).replaceAll(/\s+/gu, '').replaceAll(/,?\{"type":"text","value":""\}/gu, '')

/**
 * The reports of the leaves `own` that the source with the escapes, read as `after`, does not hold, where it escapes them
 * (`chosen`) or the source with the stand-ins, read as `before`, holds them. Those that `reports` name are left out, and
 * those in a row with a report among `joined`.
 */
export function changedLeafLosses(document: DocumentNode, own: Contents, chosen: ReadonlySet<string>, before: Contents, after: Contents,
  decode: (key: string) => string, joined: ReadonlySet<string>, named: ReadonlySet<string>, reports: readonly Diagnostic[]): Diagnostic[] {
  const stood = new Set([...before.values()].map((leaf) => decode(contentKey(leaf))))
  const left = new Map<string, number>()
  const read = new Map([...after].map(([path, leaf]) => [path, contentKey(leaf)]))
  for (const key of read.values()) left.set(key, (left.get(key) ?? 0) + 1)
  const isTaken = (key: string): boolean => {
    const count = left.get(key) ?? 0
    left.set(key, count - 1)
    return count > 0
  }
  const moved = [...own].map(([path, leaf]) => ({ path, leaf, key: contentKey(leaf) }))
    .filter(({ path, key }) => read.get(path) !== key || !isTaken(key))
  if (moved.length === 0) return []
  const known = new Set(reports.map(({ path }) => path))
  const rows = new Map(rowsOf(document).map(({ row, path }) => [row, path]))
  const isNamed = ({ path, leaf: { row } }: typeof moved[number]): boolean =>
    named.has(path) || isCovered(path, known) || (row !== undefined && joined.has(rows.get(row) ?? ''))
  // Of leaves with the same content, those without a report are the ones that stand.
  return moved.filter((each) => !isNamed(each)).flatMap(({ path, leaf, key }) => {
    if (isTaken(key) || !(stood.has(key) || (chosen.has(path) && leaf.taken.size === 0))) return []
    const end = path.lastIndexOf('/')
    const host = nodeAt(document, path.slice(0, end))
    return host === null ? [] : [lossAt(host, path.endsWith('/title') ? 'title' : null, path.slice(0, end))]
  })
}
