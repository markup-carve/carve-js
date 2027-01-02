// An extension node keeps a copy of its claimed body as its fallback, whose includes the expansion does not meet.
import { type BlockExtensionNode, cloneTree, forEachSlot, type IncludeNode, type Node } from './ast.ts'
import { coreFallback } from './extensions/core-fallback.ts'
import { append } from './append.ts'

/** The block extensions below `nodes`, one before those inside it. A fallback holds none (C2-X-022). */
function blockExtensions(nodes: readonly Node[]): BlockExtensionNode[] {
  const found: BlockExtensionNode[] = []
  const pending: Node[] = [...nodes]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'text') continue
    if (node.type === 'block_extension') found.push(node)
    forEachSlot(node, (children, step) => {
      if (step !== 'fallback') for (const child of children) pending.push(child)
    })
  }
  return found
}

/** The includes in the children and slots of `extension`, or in its fallback, without those of an included file. */
function includesOf(extension: BlockExtensionNode, inFallback: boolean): IncludeNode[] {
  const found: IncludeNode[] = []
  const pending: Node[] = []
  const enter = (node: Node, fallback: boolean): void => {
    const below: Node[] = []
    forEachSlot(node, (children, step) => { if ((step === 'fallback') === fallback) append(below, children) })
    for (const child of below.reverse()) pending.push(child)
  }
  enter(extension, inFallback)
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'include') found.push(node)
    else if (node.type !== 'text') enter(node, false)
  }
  return found
}

/** The includes filled below: their files are read once already, so their duplicate definitions are not reported. */
export const FALLBACK_COPIES = new WeakSet<IncludeNode>()

function markCopies(copy: IncludeNode): void {
  const pending: Node[] = [copy]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'include') FALLBACK_COPIES.add(node)
    if (node.type !== 'text') forEachSlot(node, (children) => { for (const child of children) pending.push(child) })
  }
}

/** Gives the includes in the fallback of each extension node the content of the same includes in its other view. */
export function expandFallbacks(nodes: readonly Node[]): void {
  // An included file can hold extension nodes, whose fallbacks the copy of the file reads.
  for (const extension of blockExtensions(nodes).reverse()) {
    const copies = includesOf(extension, true)
    if (copies.length === 0) continue
    const expanded = includesOf(extension, false)
    if (copies.length !== expanded.length || copies.some((copy, at) => copy.path !== expanded[at]?.path)) continue
    copies.forEach((copy, at) => {
      const source = expanded[at]
      if (source === undefined || source === copy) return
      const { children, file } = source
      if (file !== undefined) copy.file = file
      if (children !== undefined) copy.children = coreFallback(cloneTree(children), true)
      markCopies(copy)
    })
  }
}
