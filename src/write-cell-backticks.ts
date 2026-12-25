import { pushReversed } from './arrays.ts'
import { childNodes, type Node, type TextNode } from './ast.ts'
import { codeSpan } from './write-code-span.ts'
import type { Writer } from './write-state.ts'

/** A run of backticks as written: the lengths it offers as a closer, and as an opener. */
interface Run { node: TextNode | null, offsets: number[], closes: number[], opens: number[] }

type Wraps = Pick<Writer, 'escapes' | 'wrapPoints' | 'wrapStarts'>

/** A backslash is content inside a code span, so a closer counts its escaped backtick and an opener does not. */
function textRun(node: TextNode, start: number, length: number, escaped: ReadonlySet<number>): Run {
  const offsets = Array.from({ length }, (_, at) => start + at)
  const starts = offsets.filter((at) => at === start || escaped.has(at))
  const closes = starts.map((at, nth) => (starts[nth + 1] ?? start + length) - at)
  const opens = closes.map((size, nth) => escaped.has(starts[nth] ?? start) ? size - 1 : size)
  return { node, offsets, closes, opens }
}

/** The runs of a text on each line of its cell; a wrap starts the next one (C2-L-021). */
function textLines(w: Wraps, node: TextNode): Run[][] {
  const escaped = new Set(w.escapes.get(node))
  const points = w.wrapPoints?.get(node) ?? []
  const lines: Run[][] = [[]]
  for (const { 0: run, index } of node.value.matchAll(/`+/g)) {
    while ((points[lines.length - 1] ?? Infinity) <= index) lines.push([])
    lines.at(-1)?.push(textRun(node, index, run.length, escaped))
  }
  while (lines.length <= points.length) lines.push([])
  return lines
}

function nodeLines(w: Wraps, node: Node, glued: readonly number[]): Run[][] {
  if (node.type === 'text') return textLines(w, node)
  if (node.type !== 'code' && node.type !== 'math' && node.type !== 'literal_inline' && node.type !== 'raw_inline') return [[]]
  const closes = Array.from(codeSpan(node.value).matchAll(/`+/g), ([run]) => run.length)
  return [[{ node: null, offsets: [], closes: [...closes, ...glued.map((size) => size + (closes[0] ?? 0))], opens: [] }]]
}

/** The backticks behind the last backslash of a text, now and with its last run escaped: they join the delimiter behind it. */
function gluedLengths(w: Wraps, node: Node, before: Node | undefined): number[] {
  // A `$` or `!` stands before the delimiter of math and of a literal.
  if (before?.type !== 'text' || (node.type !== 'code' && node.type !== 'raw_inline')) return []
  const run = /`+$/.exec(before.value)
  if (run === null) return []
  return [1, textRun(before, run.index, run[0].length, new Set(w.escapes.get(before))).closes.at(-1) ?? 1]
}

/** The runs of a cell on each of its lines. */
function cellRuns(w: Wraps, cell: Node): Run[][] {
  const lines: Run[][] = [[]]
  const pending: Node[] = [cell]
  const before = new Map<Node, Node | undefined>()
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'hard_break' || w.wrapStarts?.has(node) === true) lines.push([])
    const [same = [], ...next] = nodeLines(w, node, gluedLengths(w, node, before.get(node)))
    lines.at(-1)?.push(...same)
    lines.push(...next)
    const children = childNodes(node)
    children.forEach((child, at) => before.set(child, children[at - 1]))
    pushReversed(pending, children)
  }
  return lines
}

/**
 * The backticks of `row` that stand in a run which a later run of its line would close, in its cell or a later one: a
 * code span holds the pipe between them (C2-B-169). Every backtick of such a run is escaped, so it closes only one.
 */
export function pairedBackticks(w: Wraps, row: Node): [TextNode, number][] {
  const lines: Run[][] = []
  for (const cell of childNodes(row)) {
    cellRuns(w, cell).forEach((runs, at) => { (lines[at] ??= []).push(...runs) })
  }
  return lines.flatMap((runs) => {
    const closers = new Set<number>()
    return runs.reverse().flatMap(({ node, offsets, closes, opens }) => {
      const paired = node !== null && opens.some((size) => closers.has(size))
      for (const size of paired ? [1] : closes) closers.add(size)
      return paired ? offsets.map((at): [TextNode, number] => [node, at]) : []
    })
  })
}
