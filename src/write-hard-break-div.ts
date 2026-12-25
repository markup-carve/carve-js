// The two forms of a div with the class `hardbreaks`: the hard-break opener and the class form (C2-L-034, C2-W-081).
import { type DivNode, forEachSlot, type Node } from './ast.ts'
import { isUnclaimedDivName } from './extensions/claims.ts'
import { DIV_KINDS, HARD_BREAKS_CLASS } from './tree-tables.ts'
import { isName } from './write-attributes.ts'
import type { Writer } from './write-state.ts'

/** C2-W-039: the name of a plain div is its first class, where that class can be a name with no other meaning. */
export function divName(w: Pick<Writer, 'extensions'>, node: DivNode): string | null {
  const first = node.attrs?.classes?.[0]
  if (first === undefined || !isName(first) || DIV_KINDS.has(first) || isUnclaimedDivName(node, first)) return null
  return w.extensions.some((extension) => extension.matcher?.form === 'div' && extension.matcher.name === first) ? null : first
}

/**
 * C2-W-081: the opener of a hard-break block stands for the class, which it adds last (C2-A-068). It makes every line end
 * a hard break, so with no fact a div with a soft break has the class form. It has no place for a name, so a div that its
 * other classes name keeps the name on its opener (C2-X-008).
 */
export function usesHardBreakOpener(w: Pick<Writer, 'facts' | 'extensions' | 'softBreakDivs'>, node: DivNode): boolean {
  const classes = node.attrs?.classes
  if (classes?.at(-1) !== HARD_BREAKS_CLASS || node.title !== undefined || node.groupLabel !== undefined) return false
  return w.facts?.get(node)?.hardBreakOpener ??
    ((classes.length === 1 || divName(w, node) === null || commentEndsLine(node.children)) && !holdsSoftBreak(w, node))
}

/** A line comment would take the backslash of the class form, so a hard break behind one needs the opener (C2-W-079). */
function commentEndsLine(nodes: readonly Node[]): boolean {
  let found = false
  for (let at = 1; at < nodes.length && !found; at++) {
    const before = nodes[at - 1]
    found = nodes[at]?.type === 'hard_break' && before?.type === 'comment' && before.form === 'line'
  }
  for (const node of nodes) {
    if (found) break
    forEachSlot(node, (children) => { if (!found && commentEndsLine(children)) found = true })
  }
  return found
}

export function isHardBreakDiv(node: Node): node is DivNode {
  return node.type === 'div' && node.attrs?.classes?.includes(HARD_BREAKS_CLASS) === true
}

/** Whether the content of `div` holds a soft break. Each hard-break div is read once, so a nest of them stays linear. */
function holdsSoftBreak(w: Pick<Writer, 'softBreakDivs'>, div: DivNode): boolean {
  const known = w.softBreakDivs.get(div)
  if (known !== undefined) return known
  const holds = (nodes: readonly Node[]): boolean => nodes.some((node) => {
    if (node.type === 'soft_break') return true
    if (isHardBreakDiv(node)) return holdsSoftBreak(w, node)
    let found = false
    forEachSlot(node, (children, slot) => { found ||= !slot.startsWith('title') && holds(children) })
    return found
  })
  const found = holds(div.children)
  w.softBreakDivs.set(div, found)
  return found
}
