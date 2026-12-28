// C2-W-002, C2-W-117: a line block beside a loss that every spelling has, as a paragraph without its lost parts. Its texts
// take in that paragraph the escapes that they need in the group, where the loss stops their repair.
import { childNodes, isBreak, type Node, type TextNode, withContent, writtenInlines } from './ast.ts'
import { isLostWhole, type Writer } from './write-state.ts'

/** A text of the tree, with the place in it where a text of the lone paragraph starts. */
export interface TextOrigin {
  readonly text: TextNode
  readonly shift: number
}

export interface LoneLeaf {
  readonly leaf: Node
  /** Where each text comes from that is not a text of the tree itself. */
  readonly origins: ReadonlyMap<Node, TextOrigin>
}

const LINE_FEED = '\n'

/** `nodes` with one break for each run of them, as more end the line block. */
function singleBreaks(nodes: readonly Node[]): Node[] {
  return nodes.filter((node, at) => node.type !== 'soft_break' || nodes[at - 1]?.type !== 'soft_break')
}

/** Whether the source of a node without content goes on in the next line. */
function holdsLineFeed(node: Node): boolean {
  if (node.type === 'citation_group') return node.raw.includes(LINE_FEED)
  if (node.type === 'inline_extension') return node.source?.body.includes(LINE_FEED) === true
  return 'value' in node && typeof node.value === 'string' && node.value.includes(LINE_FEED)
}

/** Collects the content of a line block that a source holds. */
class HeldContent {
  readonly origins = new Map<Node, TextOrigin>()
  private readonly w: Writer
  /** Whether a line comment takes what follows, up to the end of its line in the source (C2-I-024). */
  private inComment = false
  /** Whether a comment took the first mark of a code span. The other one can pair again, also around a later comment. */
  private isUnpaired = false

  constructor(w: Writer) {
    this.w = w
  }

  /** `nodes` without their lost parts. A wrapper that is lost, or that loses a mark to a line comment, gives its content. */
  heldNodes(nodes: readonly Node[]): Node[] {
    return nodes.flatMap((node): Node[] => {
      if (node.type === 'text') return this.heldText(node)
      const own = writtenInlines(node)
      if (own.length === 0) return this.heldAtom(node)
      const isOpened = !this.inComment
      const content = this.heldNodes(own)
      if (!isOpened || this.inComment) return content
      // The parts of a ruby can join, as code spans do, which is a loss again.
      if (node.type === 'ruby') return isLostWhole(this.w, node) ? [] : [node]
      return isLostWhole(this.w, node) ? content : [withContent(node, singleBreaks(content))]
    })
  }

  /** A text with `value`, which starts at `shift` in `node`. */
  part(node: TextNode, value: string, shift: number): TextNode {
    if (value === node.value) return node
    const origin = this.origins.get(node) ?? { text: node, shift: 0 }
    const text: TextNode = { type: 'text', value }
    this.origins.set(text, { text: origin.text, shift: origin.shift + shift })
    return text
  }

  private heldText(node: TextNode): Node[] {
    const start = this.inComment ? node.value.indexOf(LINE_FEED) + 1 : 0
    if (this.inComment && start === 0) return []
    const breaks = this.endComment()
    const value = node.value.slice(start)
    return value === '' ? breaks : [...breaks, this.part(node, value, start)]
  }

  private heldAtom(node: Node): Node[] {
    if (this.inComment) {
      if (isBreak(node)) return this.endComment()
      if (!holdsLineFeed(node)) return []
      this.isUnpaired = true
      return this.endComment()
    }
    this.inComment = !this.isUnpaired && node.type === 'comment' && node.form === 'line'
    return isLostWhole(this.w, node) ? [] : [node]
  }

  /** The break that ends the line of the comment, where one is open. */
  private endComment(): Node[] {
    const isEnd = this.inComment
    this.inComment = false
    return isEnd ? [{ type: 'soft_break' }] : []
  }
}

/** `nodes` with a blank for each line end in a text, and without the blanks at the end of a line. */
function withoutLineEnds(held: HeldContent, nodes: readonly Node[]): Node[] {
  const kept: Node[] = []
  for (const node of [...nodes].reverse()) {
    if (node.type !== 'text') {
      kept.push(node)
      continue
    }
    const value = node.value.replace(/[\r\n]/gu, ' ')
    const isLast = kept.length === 0 || isBreak(kept.at(-1))
    const part = held.part(node, isLast ? value.replace(/[ \t]+$/u, '') : value, 0)
    if (part.value !== '') kept.push(part)
  }
  return kept.reverse()
}

/** `nodes` without the blanks at the start of a line. */
function withoutLineStarts(held: HeldContent, nodes: readonly Node[]): Node[] {
  const kept: Node[] = []
  for (const node of nodes) {
    const isFirst = kept.length === 0 || isBreak(kept.at(-1))
    const part = node.type === 'text' && isFirst ? node.value.replace(/^[ \t]+/u, '') : null
    if (node.type !== 'text' || part === null) kept.push(node)
    else if (part !== '') kept.push(held.part(node, part, node.value.length - part.length))
  }
  return kept
}

/**
 * `leaf` without its lost parts, the comment lines in front of it, and what its texts lose at the edges of a line in every
 * spelling, which would end the repair here too.
 */
export function leafAlone(w: Writer, leaf: Node): LoneLeaf {
  const held = new HeldContent(w)
  const children = singleBreaks(withoutLineStarts(held, withoutLineEnds(held, held.heldNodes(childNodes(leaf)))))
  let first = 0
  while (children[first]?.type === 'soft_break' ||
    (children[first]?.type === 'comment' && children[first + 1]?.type === 'soft_break')) first++
  const last = children.at(-1)?.type === 'soft_break' ? children.length - 1 : children.length
  return { leaf: withContent({ type: 'paragraph', children: [] }, children.slice(first, last)), origins: held.origins }
}
