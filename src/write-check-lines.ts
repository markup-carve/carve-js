// The lines of an inline list and of its parse, for a comparison that asks for the parse on the lines of one tree node.
// Each question costs a logarithm of the list, so a paragraph with a trial per node stays linear (carve-js#6491).
import { isBreak, type Node } from './ast.ts'
import type { Check } from './write-check-state.ts'

/**
 * Line ends written before each node of one inline list, counted forward once. A node's count depends on its content
 * and the write flags only: an escape adds a backslash and a form changes delimiters, neither writes a line end.
 */
class WrittenLines {
  readonly check: Check
  readonly flags: number
  private readonly nodes: readonly Node[]
  private readonly breaks: (node: Node) => number
  private readonly before: number[] = [0]

  constructor(check: Check, nodes: readonly Node[], breaks: (node: Node) => number) {
    this.check = check
    this.flags = check.flags
    this.nodes = nodes
    this.breaks = breaks
  }

  /** The line ends written before node `i`. */
  at(i: number): number {
    for (let k = this.before.length - 1; k < i; k++) this.before.push(this.before[k]! + this.breaks(this.nodes[k]!))
    return this.before[i]!
  }
}

/** Whether a parsed node is plain text for row one: text, or a break where the row reads across breaks. */
function isPlain(node: Node, acrossBreaks: boolean): boolean {
  return node.type === 'text' || acrossBreaks && isBreak(node)
}

/**
 * The nodes of one parsed list by line. Sibling positions never go back, so a line range is one stretch of the list,
 * and counts of the nodes before each index answer for any stretch at once.
 */
class ParsedLines {
  private readonly nodes: readonly Node[]
  /** Per index: nodes before it that are neither text nor a break, and those that are not text, or null if unordered. */
  private readonly counts: { constructs: number[], nonText: number[] } | null

  constructor(nodes: readonly Node[]) {
    this.nodes = nodes
    const constructs = [0]
    const nonText = [0]
    for (const [k, node] of nodes.entries()) {
      const pos = node.pos
      const prior = k === 0 ? undefined : nodes[k - 1]!.pos
      if (pos === undefined || prior !== undefined && (pos.startLine < prior.startLine || pos.endLine < prior.endLine)) {
        this.counts = null
        return
      }
      constructs.push(constructs[k]! + Number(!isPlain(node, true)))
      nonText.push(nonText[k]! + Number(!isPlain(node, false)))
    }
    this.counts = { constructs, nonText }
  }

  /** Whether every node with a line in `start..end` is plain; a node without a position counts as on every line. */
  plainOn(start: number, end: number, acrossBreaks: boolean): boolean {
    if (this.counts === null) {
      return this.nodes.every((node) => node.pos !== undefined && (node.pos.startLine > end || node.pos.endLine < start) ||
        isPlain(node, acrossBreaks))
    }
    const from = this.firstWhere((node) => node.pos!.endLine >= start)
    const to = Math.max(from, this.firstWhere((node) => node.pos!.startLine > end))
    const counted = acrossBreaks ? this.counts.constructs : this.counts.nonText
    return counted[to] === counted[from]
  }

  /** The first index whose node meets `test`, for a test that holds on a suffix of the list. */
  private firstWhere(test: (node: Node) => boolean): number {
    let low = 0
    let high = this.nodes.length
    while (low < high) {
      const middle = (low + high) >>> 1
      if (test(this.nodes[middle]!)) high = middle
      else low = middle + 1
    }
    return low
  }
}

const writtenLines = new WeakMap<readonly Node[], WrittenLines>()
const parsedLines = new WeakMap<readonly Node[], ParsedLines>()

/**
 * Whether the parse on the lines the tree node `es[i]` spans holds only text (and breaks, `acrossBreaks`). The brace
 * row one looks for stands on the node's first line, as a break ends the text before it, so a construct on another
 * line takes no part. `breaks` counts the line ends a node of `es` writes (`nodeBreaks`, passed in to keep this module
 * out of the writer's import cycle).
 */
export function plainOnLines(c: Check, es: readonly Node[], i: number, acrossBreaks: boolean,
  breaks: (node: Node) => number): boolean {
  let parsed = parsedLines.get(c.parsed)
  if (parsed === undefined) {
    parsed = new ParsedLines(c.parsed)
    parsedLines.set(c.parsed, parsed)
  }
  const first = c.parsed[0]?.pos?.startLine
  if (first === undefined) return parsed.plainOn(-Infinity, Infinity, acrossBreaks)
  let written = writtenLines.get(es)
  if (written?.check !== c || written.flags !== c.flags) {
    written = new WrittenLines(c, es, breaks)
    writtenLines.set(es, written)
  }
  return parsed.plainOn(first + written.at(i), first + written.at(i + 1), acrossBreaks)
}
