// The writer edits some slots in place while it runs. A slot it cannot change there is copied first.
import type { Node } from './ast.ts'
import { holdsLineBreak } from './write-split-lines.ts'
import { needsCoalescing } from './write-trim.ts'

/** Coalescing writes and truncates the slot in place, so one it cannot change is copied first (C2-A-161). */
export function isFixedSlot(children: readonly Node[]): boolean {
  if (!Object.isExtensible(children)) return true
  if (children.length > 1 && hasFixedLength(children)) return true
  return needsCoalescing(children) && hasFixedElement(children)
}

/** `spellLineEnds` does the same to a slot with a no-break space, which may end a line at one of two uses only. */
export function needsLineEndCopy(children: readonly Node[], seen: Set<readonly Node[]>): boolean {
  if (!children.some((child) => child.type === 'non_breaking_space')) return false
  if (seen.has(children) || hasFixedElement(children)) return true
  seen.add(children)
  return hasFixedLength(children)
}

/** `splitLineBlocks` replaces the lines of a line block in place. */
export function isFixedLineBlock(node: Node): boolean {
  if (node.type !== 'line_block' || !holdsLineBreak(node.children)) return false
  return hasFixedElement(node.children) || hasFixedLength(node.children)
}

function hasFixedElement(children: readonly Node[]): boolean {
  return children.some((_, at) => {
    const element = Object.getOwnPropertyDescriptor(children, at)
    return element?.writable !== true || element.configurable !== true
  })
}

function hasFixedLength(children: readonly Node[]): boolean {
  return Object.getOwnPropertyDescriptor(children, 'length')?.writable === false
}
