// The rewrites of a supplied tree that `writerEqual` compares a readback with, kept for one write.
import { forEachSlot, isRecord, type Node } from './ast.ts'
import type { SourceScope } from './source-scope.ts'
import { copySlotTree } from './write-slot-copy.ts'

function withoutStandardData(node: Node): Node {
  const copy = copySlotTree(node)
  const visit = (item: Node): void => {
    if (isRecord(item.data)) {
      const kept = Object.entries(item.data).filter(([key]) =>
        key !== 'carve.source' && key !== 'carve.style' && key !== 'carve.annotation')
      if (kept.length === 0) delete item.data
      else item.data = Object.fromEntries(kept)
    }
    forEachSlot(item, (children) => { for (const child of children) visit(child) })
  }
  visit(copy)
  return copy
}

// `writerEqual` asks this of the same blocks once per readback. Kept for one write, as the trim before it changes the tree.
let rewritesKnown = new WeakMap<Node, boolean>()
let plainKnown = new WeakMap<Node, Node>()
let coresKnown = new WeakMap<Node, CoreReading>()

/** The core form of a tree in the scope it was made for. */
interface CoreReading extends SourceScope { cores: Node | undefined }

export function resetRewriteCache(): void {
  rewritesKnown = new WeakMap()
  plainKnown = new WeakMap()
  coresKnown = new WeakMap()
}

/** `node` without the data the writer disregards. The copy is kept for one write, so nothing may edit it. */
export function knownPlain(node: Node): Node {
  let plain = plainKnown.get(node)
  if (plain === undefined) plainKnown.set(node, plain = withoutStandardData(node))
  return plain
}

/** What `make` gives for `tree`: `withCoreSources`, passed in to stay out of its import cycle. */
export function knownCores(tree: Node, { abbreviations, linkKeys }: SourceScope,
  make: (tree: Node, scope: SourceScope) => Node | undefined): Node | undefined {
  let known = coresKnown.get(tree)
  if (known?.abbreviations !== abbreviations || known.linkKeys !== linkKeys) {
    known = { abbreviations, linkKeys, cores: make(tree, { abbreviations, linkKeys }) }
    coresKnown.set(tree, known)
  }
  return known.cores
}

/** Whether `knownPlain` or `knownCores` can change `tree`: a data record or an extension in it. */
export function holdsRewrites(tree: Node): boolean {
  let known = rewritesKnown.get(tree)
  if (known === undefined) rewritesKnown.set(tree, known = scanRewrites(tree))
  return known
}

function scanRewrites(tree: Node): boolean {
  const pending: object[] = [tree]
  for (let value = pending.pop(); value !== undefined; value = pending.pop()) {
    if (!Array.isArray(value)) {
      const record = value as Record<string, unknown>
      if (record['type'] === 'inline_extension' || record['type'] === 'block_extension' || isRecord(record['data'])) return true
    }
    for (const item of Object.values(value) as unknown[]) if (typeof item === 'object' && item !== null) pending.push(item)
  }
  return false
}
