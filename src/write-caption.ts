// Caption line writing and losses for supplied caption content.
import { NUMBER_MARK } from './write-tables.ts'
import { childNodes, type CaptionNode, type Node } from './ast.ts'
import { escapeBacktickKind } from './write-backtick-kind.ts'
import { writeContent } from './write-inline.ts'
import { AFTER_MARK, AS_CONTENT, planLeaf, unplanned } from './write-plan.ts'
import { emitLines, lose, type Writer } from './write-state.ts'

/** C2-W-053: `^`, one space and the content, directly below the block. */
export function writeCaption(w: Writer, node: CaptionNode | undefined, prefix: string, flags: number): void {
  if (node === undefined) return
  if (node.children.length === 0) {
    lose(w, node, null)
    return
  }
  if (node.short !== undefined) lose(w, node, 'short')
  const block = node.children[0]!
  const children = childNodes(block)
  let first = 0
  while (children[first]?.type === 'soft_break') {
    lose(w, children[first]!, null)
    first++
  }
  if (first === children.length) {
    lose(w, node, null)
    return
  }
  const contentNodes = children.slice(first)
  if (first > 0 && w.plan !== null) {
    const place = w.plan.places.get(children)
    if (place !== undefined) w.plan.places.set(contentNodes, place)
  }
  if (holdsMarkBeforeNumber(contentNodes)) unplanned(w, 'caption number')
  escapeBacktickKind(w, contentNodes)
  const content = w.authoredLeaves.get(block) ??
    planLeaf(w, contentNodes, flags, writeContent(w, contentNodes, flags), AS_CONTENT, AFTER_MARK)
  w.trialSpellings?.set(block, content)
  const part = w.captionParts.get(block)
  if (part !== undefined) part.part = content
  w.lead = `${w.lead ?? prefix}^ `
  emitLines(w, prefix, '  ', content)
}

/** C2-B-207: a `#` of top-level text before the number mark, which the reader would take as the mark. */
function holdsMarkBeforeNumber(nodes: readonly Node[]): boolean {
  for (const node of nodes) {
    if (node.type === 'caption_number') return false
    if (node.type === 'text' && node.value.includes(NUMBER_MARK)) return true
  }
  return false
}
