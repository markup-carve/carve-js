import { pushAll, pushReversed } from './arrays.ts'
import { childNodes, type Node, type TableCellNode, type TableRowNode, type TextNode } from './ast.ts'
import { braceBlock } from './write-attributes.ts'
import { codeSpan } from './write-code-span.ts'
import type { Writer } from './write-state.ts'

/** A run of backticks as written: the lengths it offers as a closer, and as an opener. */
interface Run { node: TextNode | null, offsets: number[], closes: number[], opens: number[] }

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
  const pending: Node[] = [cell]
  const before = new Map<Node, Node | undefined>()
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    runs.add(node, before.get(node))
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
  for (const cell of row.children) {
    const fragments = cellFragments(w, cell)
    const recorded = linesOf(cell, fragments.length)
    let line = 0
    for (const [at, { runs, broken }] of fragments.entries()) {
      line = recorded === null ? line + Number(broken) : recorded[at] ?? line
      const found = lines.get(line)
      if (found === undefined) lines.set(line, runs)
      else pushAll(found, runs)
    }
  }
  return lines
}

/** A backtick of a text in a run that another one would close; `inCells` where that one stands in a cell, not in the row attribute. */
export type PairedBacktick = readonly [node: TextNode, at: number, inCells: boolean]

/**
 * The backticks of `row` that stand in a run which a later run of its line would close, in its cell, a later one or
 * the row attribute: a code span holds the pipe between them (C2-B-169). Every backtick of such a run is escaped, so it
 * closes only one.
 */
export function pairedBackticks(w: Writer, row: TableRowNode, linesOf: FragmentLines): PairedBacktick[] {
  // The row attribute stands behind the first line, and its runs close as those of a later cell do.
  const behind = Array.from(braceBlock(row).matchAll(/`+/g), ([found]) => found.length)
  return [...rowRuns(w, row, linesOf)].flatMap(([line, runs]) => {
    const closers = new Set<number>()
    const allClosers = new Set(line === 0 ? behind : [])
    return runs.reverse().flatMap(({ node, offsets, closes, opens }) => {
      const inCells = node !== null && opens.some((size) => closers.has(size))
      const paired = node !== null && opens.some((size) => allClosers.has(size))
      for (const size of inCells ? [1] : closes) closers.add(size)
      for (const size of paired ? [1] : closes) allClosers.add(size)
      return paired || inCells ? offsets.map((at): PairedBacktick => [node, at, inCells]) : []
    })
  })
}
