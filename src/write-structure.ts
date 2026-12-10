// Structural readback checks used before a text-field loss can end a repair round.
import { forEachSlot, type Node } from './ast.ts'

/** Whether every node still occupies the same slot, disregarding fields on surviving nodes. */
export function sameStructure(expected: readonly Node[], actual: readonly Node[]): boolean {
  if (expected.length !== actual.length) return false
  return expected.every((node, at) => {
    const read = actual[at]
    if (read?.type !== node.type) return false
    const slots = new Map<string, readonly Node[]>()
    forEachSlot(read, (children, path) => { slots.set(path, children) })
    let equal = true
    forEachSlot(node, (children, path) => {
      equal &&= sameStructure(children, slots.get(path) ?? [])
      slots.delete(path)
    })
    return equal && slots.size === 0
  })
}

/** A field-only report cannot describe a readback that changed the node structure. */
export function fieldLossHidesStructure(expected: readonly Node[], actual: readonly Node[],
  losses: readonly [Node, string | null][]): boolean {
  return losses.length > 0 && losses.every(([, field]) => field !== null) && !sameStructure(expected, actual)
}
