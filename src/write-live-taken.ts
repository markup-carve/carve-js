// C2-I-024: a written line comment takes what stands behind it on its line. The parse of the source tells what that is
// (write-live-text.ts).
import { type Node, walkLists } from './ast.ts'
import { CONTEXT, INLINE_TYPES, lettersOf, type Place, shownOf } from './write-live-constructs.ts'

/** How many comments of the source are compared with one of the tree, so that the cost stays linear. */
const LOOKAHEAD = 8

const HARD_BREAK = '\\ '

/** A line comment of the source, with the last letters in front of it. */
interface Written {
  value: string
  before: string
}

/** The line comments of the source that reads as `read`, in order. */
function writtenComments(read: Node): Written[] {
  const found: Written[] = []
  let before = ''
  walkLists(read, (nodes, at) => {
    const node = nodes[at]
    if (node?.type === 'comment' && node.form === 'line') found.push({ value: node.value, before })
    else if (node !== undefined) before = (before + lettersOf(shownOf(node)).slice(-CONTEXT)).slice(-CONTEXT)
    return true
  })
  return found
}

/**
 * The letters behind those of the comment itself, `own`, in the comment `source`, apart where a row joins over a hard
 * break (C2-W-059). Undefined where it is another comment.
 */
function lettersBehind(own: string, source: string): string[] | undefined {
  if (!lettersOf(source).startsWith(own)) return undefined
  const parts = source.split(HARD_BREAK).map(lettersOf)
  let left = own.length
  let at = 0
  for (; at < parts.length - 1 && left > (parts[at] ?? '').length; at++) left -= (parts[at] ?? '').length
  return [(parts[at] ?? '').slice(left), ...parts.slice(at + 1)]
}

/** Tells what the line comments of a tree took in its source. It reads the nodes in document order. */
export class TakenLines {
  /** The comments of the source, and the place behind the last one that the tree has passed. */
  private readonly comments: readonly Written[]
  private next = 0
  /** The places of the comments by the letters in front of them, the first one last. */
  private readonly places = new Map<string, number[]>()
  private slot: Place['slot']
  /** Whether a line of a line block holds the node. C2-B-135: the percent signs are text there. */
  private isInLine = false
  /** The letters that the open comment took, or undefined where none is open. */
  private open: readonly string[] | undefined
  /** The part of them that the next node stands in, and how many of its letters the nodes before took up. */
  private part = 0
  private passed = 0

  /** Without a `read`, the tree is the parse of a source, where a comment holds what it took. */
  constructor(read?: Node) {
    this.comments = read === undefined ? [] : writtenComments(read)
    for (let at = this.comments.length - 1; at >= 0; at--) {
      const before = this.comments[at]?.before ?? ''
      const places = this.places.get(before) ?? []
      this.places.set(before, places)
      places.push(at)
    }
  }

  /**
   * How many characters of the node at `place`, which stands behind the letters `before`, a comment took. A node without a
   * text is taken as a whole or not at all.
   */
  read(place: Place, before: string): number {
    if (this.comments.length === 0) return 0
    const { node, inCell } = place
    this.passLineEnd(place)
    if (this.open === undefined) {
      if (node.type === 'comment' && node.form === 'line' && !this.isInLine) this.enter(lettersOf(node.value), before)
      return 0
    }
    if (!INLINE_TYPES.has(node.type)) return 0
    const shown = node.type === 'comment' ? node.value : shownOf(node)
    // A line feed of a cell is written as a space.
    const end = inCell ? -1 : shown.indexOf('\n')
    const isTaken = this.pass(lettersOf(end < 0 ? shown : shown.slice(0, end)))
    if (end >= 0) this.open = undefined
    if (!isTaken || (end >= 0 && node.type !== 'text')) return 0
    return end < 0 ? Infinity : end
  }

  /**
   * Opens the comment with the letters `own` behind the letters `before`, unless the source does not hold it. Another loss
   * can change the letters in front. Then its own letters tell, but the source comment can still be that of a later one.
   */
  private enter(own: string, before: string): void {
    this.part = 0
    this.passed = 0
    const places = this.places.get(before) ?? []
    while ((places.at(-1) ?? this.next) < this.next) places.pop()
    const same = this.find(own, places.slice(-LOOKAHEAD).reverse())
    if (same !== undefined) this.next = same + 1
    else if (own !== '') this.find(own, Array.from({ length: LOOKAHEAD }, (_, at) => this.next + at))
  }

  /** Opens the first of the comments `places` that starts with the letters `own`, and gives its place. */
  private find(own: string, places: readonly number[]): number | undefined {
    return places.find((at) => {
      const written = this.comments[at]
      this.open = written === undefined ? undefined : lettersBehind(own, written.value)
      return this.open !== undefined
    })
  }

  /** Passes `letters` in what the comment took. Where it does not hold them, its line has ended. */
  private pass(letters: string): boolean {
    const at = this.open?.[this.part]?.indexOf(letters, this.passed) ?? -1
    if (at < 0) this.open = undefined
    else this.passed = at + letters.length
    return at >= 0
  }

  private passLineEnd({ node, slot, inCell, isInline }: Place): void {
    const isNewSlot = slot !== undefined && slot !== this.slot
    this.slot = slot ?? this.slot
    if (isNewSlot || !INLINE_TYPES.has(node.type)) this.isInLine = node.type === 'line'
    if (isNewSlot || (!INLINE_TYPES.has(node.type) && !isInline)) this.open = undefined
    if (node.type === 'hard_break') this.passHardBreak(inCell)
    // A soft break of a cell is written as a space.
    if (node.type === 'soft_break' && !inCell) this.open = undefined
  }

  private passHardBreak(inCell: boolean): void {
    this.part++
    this.passed = 0
    if (!inCell || this.open?.[this.part] === undefined) this.open = undefined
  }
}
