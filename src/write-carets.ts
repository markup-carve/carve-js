// C2-W-146, C2-W-092: a caret and a space that start a line of paragraph or line block text stay text that
// `unattached-caption` reports, so the caret takes a backslash. The plan places it in its line rule
// (write-plan-lines.ts); the repair reads no difference there and takes it from this walk.
import { pairChildren } from './write-pairs.ts'
import { CAPTION_MARK, CARET_ALONE, CARET_LINE } from './write-tables.ts'
import { childNodes, forEachSlot, type Node, type TextNode } from './ast.ts'


/** The caret escapes of the paragraphs and terms in `group`, by text node. */
export function caretLineEscapes(group: readonly Node[]): Map<TextNode, number[]> {
  const found = new Map<TextNode, number[]>()
  const stack: [Node, boolean][] = group.map((node) => [node, false])
  for (let entry = stack.pop(); entry !== undefined; entry = stack.pop()) {
    const [node, inCaption] = entry
    // A term's first line starts behind its marker; its later lines read like paragraph text (C2-B-069).
    if (node.type === 'paragraph') scanLines(childNodes(node), !inCaption, found, inCaption)
    else if (node.type === 'definition_term' || node.type === 'heading') scanLines(childNodes(node), false, found)
    else if (node.type === 'line') testLineStart(pairChildren(childNodes(node)), 0, found)
    forEachSlot(node, (nodes) => { for (const child of nodes) stack.push([child, inCaption || node.type === 'caption']) })
  }
  return found
}

function scanLines(children: readonly Node[], lineStart: boolean, found: Map<TextNode, number[]>, inCaption = false): void {
  const nodes = pairChildren(children)
  let start = lineStart
  for (let at = 0; at < nodes.length; at++) {
    const node = nodes[at]!
    if (node.type === 'soft_break' || node.type === 'hard_break') {
      start = true
      continue
    }
    if (node.type === 'text') {
      if (start) testLineStart(nodes, at, found, inCaption)
      if (node.value !== '') start = false
      continue
    }
    // Any other node writes a mark or a body first; a break inside it starts a line of the same paragraph.
    if (!keyedLabel(node)) scanLines(childNodes(node), false, found, inCaption)
    start = false
  }
}

function keyedLabel(node: Node): boolean {
  return (node.type === 'link' || node.type === 'image') && (node.refForm === 'collapsed' || node.refForm === 'shortcut')
}

function testLineStart(nodes: readonly Node[], at: number, found: Map<TextNode, number[]>, inCaption = false): void {
  const node = nodes[at]
  if (node?.type !== 'text' || !node.value.startsWith(CAPTION_MARK)) return
  // C2-A-161 compares adjacent text as one run. The escape still belongs to the first node.
  let value = node.value
  let next = at + 1
  for (let part = nodes[next]; part?.type === 'text'; part = nodes[++next]) {
    value += part.value
  }
  if (CARET_LINE.test(value) || (CARET_ALONE.test(value) && contentBehind(nodes, next, inCaption))) found.set(node, [0])
}

/** Only outside captions does the hard-break backslash count for lint. Line comments are stripped. */
function contentBehind(nodes: readonly Node[], from: number, inCaption: boolean): boolean {
  const next = nodes[from]
  return next !== undefined && next.type !== 'soft_break'
    && !(inCaption && next.type === 'hard_break')
    && !(next.type === 'comment' && next.form === 'line')
}
