// Pick a verified subset of the source layout when normalization cannot join every row.
import { childNodes, type Node, type TableCellNode, type TableNode, type TableRowNode, type TextNode } from './ast.ts'
import type { Writer, WriterFacts } from './write-state.ts'

/** C2-L-013: a row with disjoint cell content needs its fragment grid even for newly formed cells.
 * A contiguous cell formed below an otherwise empty continuation keeps its existing single-piece spelling. */
export function hasSplitCells(w: Writer, row: TableRowNode, facts: ReadonlyMap<Node, WriterFacts> | null = w.facts): boolean {
  if (!w.authoredLeaves.size || !w.authored) return false
  const start = facts?.get(row)?.startOffset
  if (start === undefined) return false
  const newline = w.authored.indexOf(10, start)
  const end = newline < 0 ? w.authored.length : newline
  return row.children.some(cell => {
    const entry = facts?.get(cell)
    if (!entry?.wraps?.length || entry.startOffset === undefined) return false
    return entry.startOffset < end || entry.wraps.length > 1
  })
}

/** C2-W-127: a failed join retains the row's physical layout, including fragments in covered rows.
 * Other rows still use the normalized join and its escape choices. */
export class RecoveredRows {
  private readonly facts: ReadonlyMap<Node, WriterFacts>
  private readonly points: Writer['wrapPoints']
  private readonly starts: Writer['wrapStarts']
  private readonly escapes: Writer['escapes']
  private readonly startsBelow = new Set<Node>()
  private readonly selected = new Map<Node, WriterFacts>()
  private readonly wrapPoints = new Map<TextNode, number[]>()
  private readonly wrapStarts = new Set<Node>()

  constructor(w: Writer, facts: ReadonlyMap<Node, WriterFacts>) {
    this.facts = facts
    this.points = w.wrapPoints
    this.starts = w.wrapStarts
    this.escapes = w.escapes
    for (const [leaf, spelling] of w.trialSpellings ?? []) {
      if (leaf.type === 'cell_paragraph' && spelling.startsWith('\n')) this.startsBelow.add(leaf)
    }
  }

  select(w: Writer, nodes: readonly Node[], matching: ReadonlyMap<Node, Node>): boolean {
    for (const node of nodes) if (node.type === 'table') this.table(w, node, matching)
    if (!this.selected.size) return false
    w.facts = this.selected
    w.wrapPoints = this.wrapPoints
    w.wrapStarts = this.wrapStarts
    return true
  }

  private table(w: Writer, table: TableNode, matching: ReadonlyMap<Node, Node>): void {
    const rows = table.children.flatMap(group => group.type === 'comment' ? [] :
      group.children.filter(row => row.type === 'table_row'))
    const required = new Set(rows.filter(row => row.children.some(cell =>
      this.facts.has(cell) && cell.children.some(leaf => !matching.has(leaf)))))
    if (!required.size) return
    for (const [at, row] of rows.entries()) {
      if (!required.has(row) && !this.firstFragment(row)) continue
      for (const cell of row.children) this.keepCell(w, cell, rows, at)
    }
  }

  private keepCell(w: Writer, cell: TableCellNode, rows: readonly TableRowNode[], at: number): void {
    const facts = this.facts.get(cell)
    if (!facts?.wraps) return
    this.selected.set(cell, facts)
    for (const wrap of facts.wraps) this.destination(rows[at + (wrap.row ?? 0)])
    this.keepSpelling(w, cell)
  }

  /** C2-L-020: only keep a start wrap if the selected spelling still starts below
   * the main line. A lone hard break, for example, has already moved onto that line. */
  private firstFragment(row: TableRowNode): boolean {
    // The ordinary writer joins a start below a row span. Preserve only a
    // same-row start, so an ordinary pass cannot move its content again.
    return row.children.some(cell => !this.facts.get(cell)?.wraps?.some(wrap => wrap.row) &&
      cell.children.some(leaf => this.startsBelow.has(leaf)))
  }

  private destination(row: TableRowNode | undefined): void {
    if (!row) return
    const facts = this.facts.get(row)
    if (facts) this.selected.set(row, facts)
  }

  private keepSpelling(w: Writer, cell: Node): void {
    const pending = [...childNodes(cell)]
    for (let node = pending.pop(); node; node = pending.pop()) {
      if (this.starts?.has(node)) this.wrapStarts.add(node)
      if (node.type === 'text') this.keepText(w, node)
      else for (const child of childNodes(node)) pending.push(child)
    }
  }

  private keepText(w: Writer, node: TextNode): void {
    const offsets = this.points?.get(node)
    if (offsets) this.wrapPoints.set(node, offsets)
    const escapes = this.escapes.get(node)
    if (escapes) w.escapes.set(node, escapes)
    else w.escapes.delete(node)
  }
}

/** C2-L-021: each join stands for a space of a text node. Backslashes change widths
 * but preserve space order. Count spaces in verbatim inline syntax from its byte range. */
export class AuthoredWraps {
  private readonly bytes: Uint8Array
  private readonly selected = new Set<number>()
  private spaces = 0

  constructor(bytes: Uint8Array) {
    this.bytes = bytes
  }

  apply(w: Writer, leaf: Node, host: Node, spelling: string): string {
    if (leaf.type !== 'cell_paragraph' || host.type !== 'cell_paragraph' || !w.wrapPoints) return spelling
    // C2-A-040: source text may be coalesced. Only the syntax nodes pair one to one.
    const syntax = host.children.filter(node => node.type !== 'text')
    let cursor = 0
    for (const [at, node] of leaf.children.entries()) {
      if (this.joinBefore(w, node, leaf.children[at - 1])) this.selected.add(this.spaces)
      if (node.type === 'text') this.text(node, w.wrapPoints.get(node))
      else if (!this.syntax(syntax[cursor++])) return spelling
    }
    if (cursor !== syntax.length) return spelling
    if (!this.selected.size && !this.startsFragment(w, leaf.children[0])) return spelling
    if (this.spaces !== spelling.match(/[ \n]/g)?.length) return spelling
    let index = 0
    return spelling.replace(/[ \n]/g, () => this.selected.has(++index) ? '\n' : ' ')
  }

  private joinBefore(w: Writer, node: Node, previous: Node | undefined): boolean {
    return previous?.type === 'text' && previous.value.endsWith(' ') && this.startsFragment(w, node)
  }

  private startsFragment(w: Writer, first: Node | undefined): boolean {
    if (!first) return false
    return first.type === 'text' ? w.wrapPoints?.get(first)?.[0] === 0 : w.wrapStarts?.has(first) === true
  }

  private text(node: TextNode, points: readonly number[] | undefined): void {
    // The initial empty fragment has no space. It is placed by authoredParts.
    let index = points?.[0] === 0 ? 1 : 0
    for (let at = 0; at < node.value.length; at++) {
      if (node.value[at] === ' ') this.spaces++
      if (points?.[index] === at + 1) {
        this.selected.add(this.spaces)
        index++
      }
    }
  }

  private syntax(node: Node | undefined): boolean {
    if (!node?.pos || node.pos.endOffset > this.bytes.length) return false
    for (let at = node.pos.startOffset; at < node.pos.endOffset; at++) if (this.bytes[at] === 32) this.spaces++
    return true
  }
}

/** Only unchanged siblings can still carry provisional escapes from joining a row span. */
export function coveredSiblings(w: Writer, group: readonly Node[]): Node[] {
  const covered: Node[] = []
  for (const node of group) {
    if (node.type !== 'table_cell' || !w.facts?.get(node)?.wraps?.some(wrap => wrap.row)) continue
    for (const leaf of node.children) if (!w.authoredLeaves.has(leaf)) covered.push(leaf)
  }
  return covered
}

/** Only cells that regained a physical break can lose provisional escapes from joining their lines. */
export function wrappedParagraphs(w: Writer): Node[] {
  const leaves: Node[] = []
  for (const [node, facts] of w.facts ?? []) {
    if (node.type === 'table_cell' && facts.wraps?.length) leaves.push(...node.children)
  }
  return leaves
}

/** A recovered grid with no authored leaves still emits its inline content normally. */
export function rowLint(w: Writer, lint: () => void): () => void {
  return () => {
    const trials = w.trialSpellings
    w.trialSpellings = null
    try {
      lint()
    } finally {
      w.trialSpellings = trials
    }
  }
}
