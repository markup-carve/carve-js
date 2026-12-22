// C2-H-069: the comments of a paragraph and the line breaks that go with them.
import { type Inline, isBreak, type Node } from './ast.ts'

/** A space or tab only text, which a comment-only line may hold beside its comments. */
function isBlank(value: string): boolean {
  for (let p = 0; p < value.length; p++) {
    const code = value.charCodeAt(p)
    if (code !== 0x20 && code !== 0x09) return false
  }
  return true
}

/**
 * Whether the line that starts beside `from` and runs in the direction `step` holds only comments and spaces, with
 * at least one comment. `atEnd` asks in addition that the line ends the content and not at a break. In the
 * children of an inline node (`nested`) the line runs on past the list, where it holds the markup of the node.
 */
function isCommentOnlyLine(nodes: readonly Inline[], from: number, step: number, atEnd: boolean, nested: boolean): boolean {
  let comment = false
  let at = from
  for (; at >= 0 && at < nodes.length; at += step) {
    const node = nodes[at]!
    if (node.type === 'comment') comment = true
    else if (isBreak(node)) return comment && !atEnd
    else if (node.type !== 'text' || !isBlank(node.value)) return false
  }
  return comment && !nested
}

/**
 * C2-H-069: a comment-only line takes one line break around it with it: the one behind it, or the one before it
 * when the content ends with the comment. Each line is read at most twice, from the break on either side.
 */
export function isSkippedBreak(nodes: readonly Inline[], at: number, nested: boolean): boolean {
  return isCommentOnlyLine(nodes, at - 1, -1, false, nested) || isCommentOnlyLine(nodes, at + 1, 1, true, nested)
}

/**
 * C2-H-019: one comment or more, and only breaks that stand between two of them or that a comment line takes
 * (C2-H-069); breaks alone are no comment.
 */
export function onlyComments(nodes: readonly Node[]): boolean {
  let first = -1
  let last = -1
  for (let at = 0; at < nodes.length; at++) {
    const child = nodes[at]!
    if (child.type === 'comment') {
      if (first < 0) first = at
      last = at
    } else if (child.type !== 'soft_break' && child.type !== 'hard_break') return false
  }
  if (first < 0) return false
  for (let at = 0; at < nodes.length; at++) {
    if ((at < first || at > last) && !isSkippedBreak(nodes as readonly Inline[], at, false)) return false
  }
  return true
}
