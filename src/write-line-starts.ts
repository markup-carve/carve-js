// C2-W-117: the spaces and tabs that start a line of text have no spelling. They are taken out of the tree while the
// writer runs, so the comparison with the parse finds every escape behind them (C2-W-088).
import { isBreak, type Node, type TextNode } from './ast.ts'

const SPACE = 0x20
const TAB = 0x09

/** A text whose line starts with blanks, by its place. */
interface LineStart {
  readonly list: Node[]
  readonly at: number
  readonly text: TextNode
  /** What the line keeps of it. */
  readonly kept: string
}

/** The blanks that are still written in front of a node, although no parse reads them. */
export type LineBlanks = Map<Node, string>

/** Whether `node` is a text whose fields but the value need no report of their own. */
function isPlainText(node: Node): node is TextNode {
  return node.type === 'text' && node.attrs === undefined && node.data === undefined && node.lang === undefined &&
    node.dir === undefined && node.metadata === undefined
}

function startsBlank(value: string): boolean {
  const first = value.charCodeAt(0)
  return first === SPACE || first === TAB
}

/**
 * Adds the texts of `list` that start a line with blanks. `starts` says whether a line starts before the list, and the
 * result whether one starts behind it.
 */
function readList(list: Node[], starts: boolean, inCell: boolean, found: LineStart[]): boolean {
  for (let at = 0; at < list.length; at++) {
    const node = list[at]!
    if (node.type === 'small_caps') starts = readList(node.children, starts, inCell, found)
    else if (starts && isPlainText(node)) {
      const kept = startsBlank(node.value) ? node.value.replace(/^[ \t]+/u, '') : node.value
      if (kept.length < node.value.length) found.push({ list, at, text: node, kept })
      starts = kept === ''
    } else starts = inCell ? node.type === 'hard_break' : isBreak(node)
  }
  return starts
}

/**
 * The texts of `nodes` that start a line with blanks: at the start, and behind a break. A cell of texts and soft breaks
 * is left out, since a cell of text alone may stand in a delimited table, which keeps the blanks.
 */
export function lineStarts(nodes: Node[], inCell: boolean): LineStart[] {
  const found: LineStart[] = []
  readList(nodes, !inCell || nodes.some((node) => node.type !== 'text' && node.type !== 'soft_break'), inCell, found)
  return found
}

/**
 * Leaves of each text in `starts` what its line keeps, and puts the blanks into `blanks` where the source keeps them.
 * Returns the functions that restore the lists.
 */
export function dropLineStarts(starts: readonly LineStart[], blanks: LineBlanks | null,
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
      if (start !== undefined && blanks !== null) blank += start.text.value.slice(0, start.text.value.length - start.kept.length)
      if (start?.kept === '') return
      // The blanks stand at a copy, since a tree can hold one node at two places.
      const written = start !== undefined
        ? copy(start.text, { ...start.text, value: start.kept })
        : blank === '' ? node : copy(node, { ...node })
      if (blank !== '') blanks?.set(written, blank)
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
