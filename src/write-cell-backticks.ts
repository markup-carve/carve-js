import { pushAll, pushReversed } from './arrays.ts'
import { childNodes, forEachSlot, type Node, type TableCellNode, type TableRowNode, type TextNode } from './ast.ts'
import { braceBlock } from './write-attributes.ts'
import { codeSpan } from './write-code-span.ts'
import type { Writer } from './write-state.ts'

/**
 * A run of backticks as written: the lengths it offers as a closer, and as an opener. A `bare` one stands in a destination,
 * a title or an attribute block, and `cell` is the place of its cell in the row.
 */
interface Run { node: TextNode | null, offsets: number[], closes: number[], opens: number[], bare?: boolean, cell?: number }

const runLengths = (text: string): number[] => Array.from(text.matchAll(/`+/g), ([found]) => found.length)

/** The lengths of the runs that `node` writes behind its content: a destination, a title and its attributes. */
function lengthsBehind(node: Node): number[] {
  const parts = node.type === 'link' ? [node.href, node.tooltip] : node.type === 'image' ? [node.src, node.tooltip] : []
  const block = 'attrs' in node && node.attrs !== undefined ? braceBlock(node) : ''
  return [...parts, block].flatMap((part) => runLengths(part ?? ''))
}

/** A backslash is content inside a code span, so a closer counts its escaped backtick and an opener does not. */
function textRun(node: TextNode, start: number, length: number, escaped: ReadonlySet<number>): Run {
  const offsets = Array.from({ length }, (_, at) => start + at)
  const starts = offsets.filter((at) => at === start || escaped.has(at))
  const closes = starts.map((at, nth) => (starts[nth + 1] ?? start + length) - at)
  const opens = closes.map((size, nth) => escaped.has(starts[nth] ?? start) ? size - 1 : size)
  return { node, offsets, closes, opens }
}

/** The runs of one fragment of a cell, and whether a hard break stands before it, so that it starts a line of its own. */
interface Fragment { runs: Run[], broken: boolean }

/** The backticks behind the last backslash of a text, now and with its last run escaped: they join the delimiter behind it. */
function gluedLengths(w: Writer, node: Node, before: Node | undefined): number[] {
  // A `$` or `!` stands before the delimiter of math and of a literal.
  if (before?.type !== 'text' || (node.type !== 'code' && node.type !== 'raw_inline')) return []
  let start = before.value.length
  while (before.value[start - 1] === '`') start--
  const length = before.value.length - start
  return length === 0 ? [] : [1, textRun(before, start, length, new Set(w.escapes.get(before))).closes.at(-1) ?? 1]
}

/** Collects the runs of a cell by fragment, in the order it is written. */
class CellRuns {
  private readonly fragments: Fragment[] = [{ runs: [], broken: false }]
  private readonly w: Writer
  /** Nothing is written behind the last hard break, so a wrap here is the same line end. */
  private fresh = false

  constructor(w: Writer) {
    this.w = w
  }

  add(node: Node, before: Node | undefined): void {
    if (this.w.wrapStarts?.has(node) === true) this.wrap()
    if (node.type === 'hard_break') this.start(true)
    else if (node.type === 'text') this.text(node)
    else if (node.type === 'code' || node.type === 'math' || node.type === 'literal_inline' || node.type === 'raw_inline') {
      const closes = Array.from(codeSpan(node.value).matchAll(/`+/g), ([found]) => found.length)
      pushAll(closes, gluedLengths(this.w, node, before).map((size) => size + (closes[0] ?? 0)))
      this.push({ node: null, offsets: [], closes, opens: [] })
    } else if (childNodes(node).length === 0) this.fresh = false
  }

  /** Adds the runs of `lengths`, which stand outside of the texts. */
  addBare(lengths: readonly number[]): void {
    for (const size of lengths) this.fragments.at(-1)?.runs.push({ node: null, offsets: [], closes: [size], opens: [size], bare: true })
  }

  /** A hard break at the end of a cell writes no line. */
  written(): Fragment[] {
    return this.fresh ? this.fragments.slice(0, -1) : this.fragments
  }

  private text(node: TextNode): void {
    const escaped = new Set(this.w.escapes.get(node))
    const points = this.w.wrapPoints?.get(node) ?? []
    let next = 0
    const wrapUpTo = (index: number): void => {
      for (let point = points[next]; point !== undefined && point <= index; point = points[++next]) {
        this.fresh &&= point === 0
        this.wrap()
      }
    }
    for (const { 0: found, index } of node.value.matchAll(/`+/g)) {
      wrapUpTo(index)
      this.push(textRun(node, index, found.length, escaped))
    }
    wrapUpTo(node.value.length)
    this.fresh &&= node.value === ''
  }

  private push(found: Run): void {
    this.fresh = false
    this.fragments.at(-1)?.runs.push(found)
  }

  private wrap(): void {
    if (!this.fresh) this.start(false)
    this.fresh = false
  }

  private start(broken: boolean): void {
    this.fragments.push({ runs: [], broken })
    this.fresh = broken
  }
}

function cellFragments(w: Writer, cell: Node): Fragment[] {
  const runs = new CellRuns(w)
  runs.addBare(lengthsBehind(cell))
  /** The nodes that are still to write, and the lengths behind the content of one. */
  const pending: (Node | number[])[] = [cell]
  const before = new Map<Node, Node | undefined>()
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (Array.isArray(node)) {
      runs.addBare(node)
      continue
    }
    runs.add(node, before.get(node))
    const behind = node === cell ? [] : lengthsBehind(node)
    if (behind.length > 0) pending.push(behind)
    const children = childNodes(node)
    children.forEach((child, at) => before.set(child, children[at - 1]))
    pushReversed(pending, children)
  }
  return runs.written()
}

/** The lines the recorded fragments of a cell are written on, or null; passed in, as the table writer reaches this file. */
type FragmentLines = (cell: TableCellNode, count: number) => number[] | null

/** The runs of a row by the line they are written on; without a record that fits, a cell breaks only behind a hard break (C2-L-035). */
function rowRuns(w: Writer, row: TableRowNode, linesOf: FragmentLines): Map<number, Run[]> {
  const lines = new Map<number, Run[]>()
  for (const [place, cell] of row.children.entries()) {
    const fragments = cellFragments(w, cell)
    const recorded = linesOf(cell, fragments.length)
    let line = 0
    for (const [at, { runs, broken }] of fragments.entries()) {
      line = recorded === null ? line + Number(broken) : recorded[at] ?? line
      for (const run of runs) run.cell = place
      const found = lines.get(line)
      if (found === undefined) lines.set(line, runs)
      else pushAll(found, runs)
    }
  }
  return lines
}

/**
 * A backtick of a text in a run that another one would close: `crossing` where the line, read from its start, pairs it with
 * one of another cell or the row attribute, `cells` where a run of a text or a code span closes it, `row` where one of the
 * row attribute does, and `held` where that one does only once the pair that holds the backtick in its cell is escaped.
 */
export type PairedBacktick = readonly [node: TextNode, at: number, by: 'crossing' | 'cells' | 'row' | 'held']

/** For each length the places of the `runs` that close it, the last one first. */
function closersOf(runs: readonly Run[]): Map<number, number[]> {
  const closers = new Map<number, number[]>()
  for (const [at, { closes }] of [...runs.entries()].reverse()) {
    for (const size of new Set(closes)) {
      const places = closers.get(size)
      if (places === undefined) closers.set(size, [at])
      else places.push(at)
    }
  }
  return closers
}

/** The runs in texts that open a pair across a cell pipe, as the line of `runs` reads from its start, and those in a pair of one cell. */
function crossingRuns(runs: readonly Run[]): { crossing: PairedBacktick[], held: ReadonlySet<Run> } {
  const crossing: PairedBacktick[] = []
  const held = new Set<Run>()
  const closers = closersOf(runs)
  let closed = -1
  for (const [at, run] of runs.entries()) {
    const { node, offsets, opens, cell } = run
    if (at <= closed) held.add(run)
    const places = closers.get(opens.at(-1) ?? 0) ?? []
    while ((places.at(-1) ?? Infinity) <= at) places.pop()
    const close = places.at(-1)
    if (at <= closed || close === undefined) continue
    if (runs[close]?.cell === cell) closed = close
    else if (node !== null) for (const offset of offsets) crossing.push([node, offset, 'crossing'])
  }
  return { crossing, held }
}

/**
 * The backticks of `row` that stand in a run which a later run of its line would close, in its cell, a later one or
 * the row attribute: a code span holds the pipe between them (C2-B-169). Every backtick of such a run is escaped, so it
 * closes only one.
 */
export function pairedBackticks(w: Writer, row: TableRowNode, linesOf: FragmentLines): PairedBacktick[] {
  // The row attribute stands behind the first line, and its runs close as those of a later cell do.
  const behind = runLengths(braceBlock(row))
  return [...rowRuns(w, row, linesOf)].flatMap(([line, written]) => {
    const attribute = (line === 0 ? behind : []).map((size): Run => ({ node: null, offsets: [], closes: [size], opens: [], cell: -1 }))
    const { crossing, held } = crossingRuns([...written, ...attribute])
    const runs = written.filter(({ bare }) => bare !== true)
    const closers = new Set<number>()
    const allClosers = new Set(line === 0 ? behind : [])
    const paired = runs.reverse().flatMap((run) => {
      const { node, offsets, closes, opens } = run
      const inCells = node !== null && opens.some((size) => closers.has(size))
      const inRow = node !== null && opens.some((size) => allClosers.has(size))
      for (const size of inCells ? [1] : closes) closers.add(size)
      for (const size of inRow ? [1] : closes) allClosers.add(size)
      const by = inCells ? 'cells' : held.has(run) ? 'held' : 'row'
      return inRow || inCells ? offsets.map((at): PairedBacktick => [node, at, by]) : []
    })
    return [...crossing, ...paired]
  })
}

/**
 * The backticks of the texts of `row` behind a reference whose key holds a single backtick, in runs of a length of their
 * own. The key takes no backslash, and each backtick that has one closes it, while a bare run closes only one of its length.
 */
export function runsBehindKeys(row: TableRowNode): [TextNode, number][] {
  const runs: { node: TextNode, start: number, size: number }[] = []
  const pending: Node[] = [row]
  let isBehind = false
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if ((node.type === 'link' || node.type === 'image') && node.key !== undefined) {
      isBehind ||= runLengths(node.key).includes(1)
      continue
    }
    if (isBehind && node.type === 'text') {
      for (const { 0: found, index } of node.value.matchAll(/`{2,}/g)) runs.push({ node, start: index, size: found.length })
    }
    pushReversed(pending, childNodes(node))
  }
  const counts = new Map<number, number>()
  for (const { size } of runs) counts.set(size, (counts.get(size) ?? 0) + 1)
  return runs.filter(({ size }) => counts.get(size) === 1)
    .flatMap(({ node, start, size }) => Array.from({ length: size }, (_, at): [TextNode, number] => [node, start + at]))
}

/** Whether a row below `root` holds such a run. */
export function holdsRunsBehindKeys(root: Node): boolean {
  const pending = [root]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'table_row' && runsBehindKeys(node).length > 0) return true
    forEachSlot(node, (children) => { pushAll(pending, children) })
  }
  return false
}
