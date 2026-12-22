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

/** The paths of the blocks that hold the node at `path`, innermost first, the document last. */
export function ancestorPaths(path: string): string[] {
  const out: string[] = []
  for (let split = blockParentOffset(path); split >= 0; split = blockParentOffset(path)) {
    path = path.slice(0, split)
    out.push(path)
  }
  if (out.at(-1) !== '') out.push('')
  return out
}

export function ancestorTypes(path: string, types: ReadonlyMap<string, Node['type']>): Node['type'][] {
  const out: Node['type'][] = []
  for (let split = blockParentOffset(path); split >= 0; split = blockParentOffset(path)) {
    path = path.slice(0, split)
    const type = types.get(path)
    if (type !== undefined) out.push(type)
  }
  return out
}
