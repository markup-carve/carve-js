// C2-W-094: a bracket in text forms a construct only with what stands behind its pair, so some are left to the read-back.
import { childNodes, type Node } from './ast.ts'

const NODE = '\0'

/** The text of a leaf with one character for each other node, and the places of the nodes that a bracket can pair into. */
interface Flat {
  readonly text: string
  readonly holders: ReadonlySet<number>
}

/** Whether a text below `node` holds a closing bracket. */
function holdsCloser(node: Node): boolean {
  return node.type === 'text' ? node.value.includes(']') : childNodes(node).some(holdsCloser)
}

function flatOf(leaf: Node): Flat {
  const holders = new Set<number>()
  let text = ''
  for (const node of childNodes(leaf)) {
    if (node.type === 'text') text += node.value
    else if (node.type === 'soft_break') text += '\n'
    else {
      if (holdsCloser(node)) holders.add(text.length)
      text += NODE
    }
  }
  return { text, holders }
}

/** Where the scan from the end of a leaf stands: the unpaired closers, the last one found, and the next nodes behind. */
interface Scan {
  readonly open: number[]
  first: number
  node: number
  holder: number
}

const isTail = (char: string | undefined): boolean => char === '(' || char === '[' || char === '{' || char === NODE

/** Whether the opener at `at` waits for the read-back, by its pair. A footnote label ends at the first closer (C2-I-076). */
function isUndecided(text: string, at: number, scan: Scan): boolean {
  const caret = text[at + 1] === '^'
  const close = caret ? scan.first : scan.open.pop() ?? Infinity
  if (close === Infinity) return (caret ? scan.node : scan.holder) !== Infinity
  return caret || text[at - 1] === '^' || scan.node < close || isTail(text[close + 1])
}

/** Whether the text of the paragraph or heading `leaf` holds an opening bracket that only the read-back decides. */
export function holdsUndecidedBracket(leaf: Node): boolean {
  const { text, holders } = flatOf(leaf)
  const scan: Scan = { open: [], first: Infinity, node: Infinity, holder: Infinity }
  for (let at = text.length - 1; at >= 0; at--) {
    const char = text[at]
    if (char === NODE) {
      scan.node = at
      if (holders.has(at)) scan.holder = at
    } else if (char === ']') {
      scan.open.push(at)
      scan.first = at
    } else if (char === '[' && isUndecided(text, at, scan)) return true
  }
  return false
}
