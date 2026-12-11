// Structural readback checks used before a text-field loss can end a repair round.
import { childNodes, forEachSlot, type Node } from './ast.ts'
import { braceBlock } from './write-attributes.ts'
import type { Check } from './write-check-state.ts'

export interface StructureMismatch {
  node: Node
  inserted: boolean
}

/** The first supplied node whose type or child slot changed, disregarding fields on surviving nodes. */
export function firstStructureMismatch(expected: readonly Node[], actual: readonly Node[],
  owner: Node | null = null): StructureMismatch | null {
  for (let at = 0; at < Math.min(expected.length, actual.length); at++) {
    const node = expected[at]
    const read = actual[at]
    if (node === undefined) return owner === null ? null : { node: owner, inserted: true }
    if (read === undefined || read.type !== node.type) return { node, inserted: false }
    const mismatch = firstSlotMismatch(node, read)
    if (mismatch !== null) return mismatch
  }
  return firstLengthMismatch(expected, actual, owner)
}

/** Missing expected nodes and inserted readback nodes have different field-loss effects. */
function firstLengthMismatch(expected: readonly Node[], actual: readonly Node[], owner: Node | null): StructureMismatch | null {
  if (expected.length > actual.length) {
    const node = expected[actual.length] ?? owner
    return node === null ? null : { node, inserted: false }
  }
  if (actual.length > expected.length) {
    const node = owner ?? expected.at(-1)
    return node === undefined ? null : { node, inserted: true }
  }
  return null
}

/** Compare each named child slot after two nodes have the same kind. */
function firstSlotMismatch(node: Node, read: Node): StructureMismatch | null {
  const slots = new Map<string, readonly Node[]>()
  forEachSlot(read, (children, path) => { slots.set(path, children) })
  let mismatch: StructureMismatch | null = null
  forEachSlot(node, (children, path) => {
    if (mismatch === null) mismatch = firstStructureMismatch(children, slots.get(path) ?? [], node)
    slots.delete(path)
  })
  return mismatch ?? (slots.size > 0 ? { node, inserted: true } : null)
}

/** Whether every node still occupies the same slot. */
export function sameStructure(expected: readonly Node[], actual: readonly Node[]): boolean {
  return expected.length === actual.length && firstStructureMismatch(expected, actual) === null
}

/** Cache the shape check across the inline comparisons in one writer round. */
export function intactStructure(check: Check): boolean {
  if (check.group === null) return false
  if (check.structureMatches === null) check.structureMatches = sameStructure(check.group, check.readback ?? [])
  return check.structureMatches
}

/** Promote an absorbed text attribute to a structural loss only if its readback changed a node. */
export function attributedTextStructureLoss(expected: readonly Node[], actual: readonly Node[],
  losses: readonly [Node, string | null][]): StructureMismatch | null {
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
