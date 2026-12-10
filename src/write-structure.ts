// Structural readback checks used before a text-field loss can end a repair round.
import { childNodes, forEachSlot, type Node } from './ast.ts'
import { braceBlock } from './write-attributes.ts'
import type { Check } from './write-check-state.ts'

/** The first supplied node whose type or child slot changed, disregarding fields on surviving nodes. */
export function firstStructureMismatch(expected: readonly Node[], actual: readonly Node[], owner: Node | null = null): Node | null {
  for (let at = 0; at < Math.min(expected.length, actual.length); at++) {
    const node = expected[at]
    const read = actual[at]
    if (node === undefined || read === undefined) return node ?? owner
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

/** Cache the shape check across the inline comparisons in one writer round. */
export function intactStructure(check: Check): boolean {
  if (check.group === null) return false
  if (check.structureMatches === null) check.structureMatches = sameStructure(check.group, check.readback ?? [])
  return check.structureMatches
}

/** Promote an absorbed text attribute to a structural loss only if its readback changed a node. */
export function attributedTextStructureLoss(expected: readonly Node[], actual: readonly Node[],
  losses: readonly [Node, string | null][]): Node | null {
  const absorbed = losses.some(([node, field]) => node.type === 'text' &&
    (field === 'dir' || (field === 'value' && braceBlock(node) !== '')))
  return absorbed ? firstStructureMismatch(expected, actual) : null
}

/** Nodes beneath a changed structure, gathered once for all its candidate field losses. */
export function nodeSubtree(root: Node): ReadonlySet<Node> {
  const found = new Set<Node>()
  const pending = [root]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (found.has(node)) continue
    found.add(node)
    for (const child of childNodes(node)) pending.push(child)
  }
  return found
}
