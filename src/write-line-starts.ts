// C2-W-117: the spaces and tabs that start a line of text have no spelling. They are taken out of the tree while the
// writer runs, so the comparison with the parse finds every escape behind them (C2-W-088).
import { isBreak, type Node, type TextNode } from './ast.ts'
import { hasAuthoredTextFields } from './write-check-lost.ts'

const SPACE = 0x20
const TAB = 0x09

/** A text whose line starts with blanks, or a soft break of a cell, which is a blank there, by its place. */
interface LineStart {
  readonly list: Node[]
  readonly at: number
  readonly node: TextNode | Extract<Node, { type: 'soft_break' }>
  /** What the line keeps of it. */
  readonly kept: string
  /** The blanks that the source keeps in front of the next node. */
  readonly blanks: string
}

/** The blanks that are still written in front of a node, although no parse reads them. */
export type LineBlanks = Map<Node, string>

/** Whether `node` is a text whose fields but the value need no report of their own. */
function isPlainText(node: Node): node is TextNode {
  return node.type === 'text' && !hasAuthoredTextFields(node)
}

function startsBlank(value: string): boolean {
  const first = value.charCodeAt(0)
  return first === SPACE || first === TAB
}

/** Whether `nodes` are texts that start with no blank and hard breaks, of which a cell loses nothing. */
export function isPlainLines(nodes: readonly Node[]): boolean {
  for (const node of nodes) {
    if (node.type !== 'hard_break' && (node.type !== 'text' || startsBlank(node.value))) return false
  }
  return true
}

/** Reads the starts of the lines of a paragraph or of a cell. */
class LineReader {
  readonly found: LineStart[] = []
  /** How many of `found` have content behind them. */
  private before = 0
  private readonly inCell: boolean
  private starts: boolean

  constructor(inCell: boolean, starts: boolean) {
    this.inCell = inCell
    this.starts = starts
  }

  read(list: Node[]): void {
    list.forEach((node, at) => {
      if (node.type === 'small_caps') this.read(node.children)
      else if (this.starts && isPlainText(node)) this.readText(list, at, node)
      else if (this.starts && this.inCell && node.type === 'soft_break') this.found.push({ list, at, node, kept: '', blanks: ' ' })
      else {
        this.before = this.found.length
        this.starts = this.inCell ? node.type === 'hard_break' : isBreak(node)
      }
    })
  }

  private readText(list: Node[], at: number, node: TextNode): void {
    const kept = startsBlank(node.value) ? node.value.replace(/^[ \t]+/u, '') : node.value
    const blanks = this.inCell ? '' : node.value.slice(0, node.value.length - kept.length)
    if (kept.length < node.value.length) this.found.push({ list, at, node, kept, blanks })
    if (kept === '') return
    this.before = this.found.length
    this.starts = false
  }

  /** A soft break with nothing behind it stays, since no node could carry its space. */
  result(): LineStart[] {
    return this.found.filter(({ node }, at) => node.type === 'text' || at < this.before)
  }
}

/**
 * What starts a line of `nodes` with blanks: at the start, and behind a break. A cell of texts and soft breaks
 * is left out, since a cell of text alone may stand in a delimited table, which keeps the blanks.
 */
export function lineStarts(nodes: Node[], inCell: boolean): LineStart[] {
  const reader = new LineReader(inCell, !inCell || nodes.some((node) => node.type !== 'text' && node.type !== 'soft_break'))
  reader.read(nodes)
  return reader.result()
}

/**
 * Leaves of each node in `starts` what its line keeps, and puts the blanks into `blanks` where the source keeps them.
 * Returns the functions that restore the lists.
 */
export function dropLineStarts(starts: readonly LineStart[], blanks: LineBlanks,
  copy: (node: Node, as: Node) => Node): (() => void)[] {
  const lists = new Map<Node[], Map<number, LineStart>>()
  for (const start of starts) {
    const places = lists.get(start.list) ?? new Map<number, LineStart>()
    lists.set(start.list, places.set(start.at, start))
  }
  return [...lists].map(([list, places]) => {
    const original = [...list]
    let kept = 0
    let blank = ''
    original.forEach((node, at) => {
      const start = places.get(at)
      blank += start?.blanks ?? ''
      if (start?.kept === '') return
      // The blanks stand at a copy, since a tree can hold one node at two places.
      const written = start?.node.type === 'text'
        ? copy(start.node, { ...start.node, value: start.kept })
        : blank === '' ? node : copy(node, { ...node })
      if (blank !== '') blanks.set(written, blank)
      blank = ''
      list[kept++] = written
    })
    list.length = kept
    return () => {
      list.length = original.length
      original.forEach((node, at) => { list[at] = node })
    }
  })
}
