// Structural readback checks used before a text-field loss can end a repair round.
import { forEachSlot, type Node } from './ast.ts'

/** The first supplied node whose type or child slot changed, disregarding fields on surviving nodes. */
export function firstStructureMismatch(expected: readonly Node[], actual: readonly Node[], owner: Node | null = null): Node | null {
  for (let at = 0; at < Math.min(expected.length, actual.length); at++) {
    const node = expected[at]!
    const read = actual[at]!
    if (read.type !== node.type) return node
    const slots = new Map<string, readonly Node[]>()
    forEachSlot(read, (children, path) => { slots.set(path, children) })
    let mismatch: Node | null = null
    forEachSlot(node, (children, path) => {
      if (mismatch === null) mismatch = firstStructureMismatch(children, slots.get(path) ?? [], node)
      slots.delete(path)
    })
    if (mismatch !== null) return mismatch
    if (slots.size > 0) return node
  }
  if (expected.length > actual.length) return expected[actual.length] ?? owner
  if (actual.length > expected.length) return expected.at(-1) ?? owner
  return null
}

/** Whether every node still occupies the same slot. */
export function sameStructure(expected: readonly Node[], actual: readonly Node[]): boolean {
  return firstStructureMismatch(expected, actual) === null
}

/** A field-only report cannot describe a readback that changed the node structure. */
export function fieldOnlyStructureLoss(expected: readonly Node[], actual: readonly Node[],
  losses: readonly [Node, string | null][]): Node | null {
  return losses.length > 0 && losses.every(([, field]) => field !== null)
    ? firstStructureMismatch(expected, actual) : null
}
