import type { Node } from '../src/ast.ts'

/** A block can be held by the children, a named slot or the fallback of its parent. */
export function blockParentOffset(path: string): number {
  const child = path.lastIndexOf('/children/')
  if (child >= 0 && path.indexOf('/', child + 10) < 0) {
    return child >= 6 && path.startsWith('/slots/', child - 6) ? child - 6 : child
  }
  const index = path.lastIndexOf('/')
  const step = path.lastIndexOf('/', index - 1)
  if (step >= 6 && path.startsWith('/slots/', step - 6)) return step - 6
  return Math.max(child, path.lastIndexOf('/fallback/'))
}

// Blocks of one parent share its chain, so a run reads each path once. The chains go with the node types of their run.
const chains = new WeakMap<ReadonlyMap<string, Node['type']>, Map<string, readonly string[]>>()

/** The paths that `blockParentOffset` steps through from `path`, innermost first. */
function parentChain(path: string, types: ReadonlyMap<string, Node['type']>): readonly string[] {
  let known = chains.get(types)
  if (known === undefined) chains.set(types, known = new Map<string, readonly string[]>())
  const split = blockParentOffset(path)
  if (split < 0) return []
  const parent = path.slice(0, split)
  let chain = known.get(parent)
  if (chain === undefined) known.set(parent, chain = [parent, ...parentChain(parent, types)])
  return chain
}

/** The paths of the blocks that hold the node at `path`, innermost first, the document last. */
export function ancestorPaths(path: string, types: ReadonlyMap<string, Node['type']>): string[] {
  const chain = parentChain(path, types)
  return chain.at(-1) === '' ? [...chain] : [...chain, '']
}

export function ancestorTypes(path: string, types: ReadonlyMap<string, Node['type']>): Node['type'][] {
  const out: Node['type'][] = []
  for (const parent of parentChain(path, types)) {
    const type = types.get(parent)
    if (type !== undefined) out.push(type)
  }
  return out
}
