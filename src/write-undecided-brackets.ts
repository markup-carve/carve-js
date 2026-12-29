// C2-W-094: a bracket in text forms a construct only with what stands behind its pair, so some are left to the read-back.
import { childNodes, type Node } from './ast.ts'

const NODE = '\0'

/** The text of a leaf with one character for each other node, and the places of the nodes that a bracket can pair into. */
interface Flat {
  readonly text: string
  readonly holders: ReadonlySet<number>
  /** Whether a sign in front of a node can form a construct with it, or a node such as a strong one holds a bare opener. */
  readonly isWaiting: boolean
}

const holds = (node: Node, char: string): boolean =>
  node.type === 'text' ? node.value.includes(char) : childNodes(node).some((child) => holds(child, char))

// The writer gives every bracket in these its backslash (C2-W-094).
const BRACKETED: ReadonlySet<string> = new Set(['link', 'image', 'span', 'inline_footnote', 'inline_extension'])
const isBracketed = (node: Node): boolean => BRACKETED.has(node.type) || node.type === 'footnote_ref'
const VERBATIM: ReadonlySet<string> = new Set(['code', 'math', 'raw_inline'])
// C2-W-090: `!` and `^` in front of a node that starts with a bracket or a backtick can form a construct with it.
const GLUES: ReadonlySet<string> = new Set(['link', 'span', 'code'])

function flatOf(leaf: Node): Flat {
  const holders = new Set<number>()
  let text = ''
  let isWaiting = false
  for (const node of childNodes(leaf)) {
    if (node.type === 'text') text += node.value
    else if (node.type === 'soft_break') text += '\n'
    else {
      isWaiting ||= (GLUES.has(node.type) && /[!^]$/u.test(text.slice(-1))) || (!BRACKETED.has(node.type) && holds(node, '['))
      if (holds(node, ']')) holders.add(text.length)
      text += NODE
    }
  }
  return { text, holders, isWaiting }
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
  const { text, holders, isWaiting } = flatOf(leaf)
  if (isWaiting) return true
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

/** The numbers of openers and closers in `text` that pair with none of it. */
function unpaired(text: string): [openers: number, closers: number] {
  let openers = 0
  let closers = 0
  for (const char of text) {
    if (char === '[') openers++
    else if (char === ']' && openers > 0) openers--
    else if (char === ']') closers++
  }
  return [openers, closers]
}

/** The number of backticks in the texts of `node`, where a verbatim node counts as `verbatim`. */
function backticks(node: Node, verbatim: number): number {
  if (node.type === 'text') return node.value.split('`').length - 1
  return VERBATIM.has(node.type) ? verbatim : childNodes(node).reduce((sum, child) => sum + backticks(child, verbatim), 0)
}

/** Whether a backtick in the text of one of the `leaves` can take one of a pair, so that a code span opens across two of them. */
function ticksAcross(leaves: readonly Node[]): boolean {
  const counts = leaves.map((leaf) => backticks(leaf, 2)).filter((count) => count > 0)
  return counts.length > 1 && counts.reduce((sum, count) => sum + count, 0) > 2 && leaves.some((leaf) => backticks(leaf, 0) > 0)
}

/**
 * Whether a bracket waits for the read-back where the `leaves` read as lines of one paragraph: by its own leaf, or by an opener and
 * a closer, also that of a link, that can pair across two of them and take what stands between. So can backticks.
 */
export function pairsAcross(leaves: readonly Node[]): boolean {
  const flats = leaves.map(flatOf)
  const counts = flats.map(({ text }) => unpaired(text))
  const closes = counts.some(([, closers]) => closers > 0) || leaves.some((leaf) => childNodes(leaf).some(isBracketed))
  return flats.some(({ isWaiting }) => isWaiting) || ticksAcross(leaves) || (closes && counts.some(([openers]) => openers > 0))
}
