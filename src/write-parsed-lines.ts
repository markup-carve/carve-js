// Line index of one parsed inline list, so each C2-W-125 trial reads the parse of its lines without a scan (C2-W-010).
import { isBreak, type Node } from './ast.ts'

export class ParsedLines {
  private readonly starts: number[] = []
  private readonly ends: number[] = []
  /** Prefix counts over the positioned nodes: those before index k that are not text, and not text or a break. */
  private readonly constructs: number[] = [0]
  private readonly nonBreaks: number[] = [0]
  /** Nodes without a position belong to every range. */
  private unplacedConstructs = 0
  private unplacedNonBreaks = 0
  /** Start and end lines grow with the list, so a range is found by binary search. */
  private readonly ordered: boolean
  readonly nodes: readonly Node[]

  constructor(nodes: readonly Node[]) {
    this.nodes = nodes
    let ordered = true
    for (const node of nodes) {
      const construct = node.type === 'text' ? 0 : 1
      const nonBreak = construct === 1 && !isBreak(node) ? 1 : 0
      if (node.pos === undefined) {
        this.unplacedConstructs += construct
        this.unplacedNonBreaks += nonBreak
        continue
      }
      const at = this.starts.length
      if (at > 0 && (node.pos.startLine < this.starts[at - 1]! || node.pos.endLine < this.ends[at - 1]!)) ordered = false
      this.starts.push(node.pos.startLine)
      this.ends.push(node.pos.endLine)
      this.constructs.push(this.constructs[at]! + construct)
      this.nonBreaks.push(this.nonBreaks[at]! + nonBreak)
    }
    this.ordered = ordered
  }

  /** Whether the nodes on lines `start` to `end` are all text, or text and breaks. */
  onlyText(start: number, end: number, breaks: boolean): boolean {
    if (!this.ordered) {
      return this.nodes.every((node) => node.pos !== undefined && (node.pos.startLine > end || node.pos.endLine < start) ||
        node.type === 'text' || breaks && isBreak(node))
    }
    if ((breaks ? this.unplacedNonBreaks : this.unplacedConstructs) > 0) return false
    const from = firstAtLeast(this.ends, start)
    const to = firstAtLeast(this.starts, end + 1)
    const counts = breaks ? this.nonBreaks : this.constructs
    return to <= from || counts[to]! - counts[from]! === 0
  }
}

/** The first index of ascending `values` holding at least `bound`. */
function firstAtLeast(values: readonly number[], bound: number): number {
  let low = 0
  let high = values.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (values[middle]! < bound) low = middle + 1
    else high = middle
  }
  return low
}
