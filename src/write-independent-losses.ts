// C2-W-117, C2-W-124: the losses that stand beside a code span no source holds, named where they are.
import { nodeAtPointer } from './annotation-text.ts'
import { treeKey } from './ast-json.ts'
import { type DocumentNode, forEachSlot, type Node } from './ast.ts'
import type { Diagnostic } from './diagnostics.ts'
import { INLINE_KIND_NAMES } from './inline-kinds.ts'
import { parseWritten } from './write-readback.ts'
import type { ReadbackWriter } from './write-state.ts'

/** The key of `node` with a CR LF, U+0000 and an unpaired surrogate as they read back (C2-B-010, C2-B-218). */
function readKey(node: Node): string {
  return treeKey(node).replace(/\\(?:r\\n|u0000|ud[0-9a-f]{3}|.)/g, (escape) =>
    escape === '\\r\\n' ? '\\n' : /^\\u(?:0000|d)/.test(escape) ? '\uFFFD' : escape)
}

/** A block of blocks is not compared, since each level would read the ones below it. */
const COMPARED: ReadonlySet<string> = new Set(['table', 'paragraph', 'heading', 'text', ...INLINE_KIND_NAMES])

/** Adds `by` to the count of each key of `counts` for every node of one of `types` below `root` with it. */
function countNodes(root: Node, types: ReadonlySet<string>, key: (node: Node) => string, by: number,
  counts: Map<string, number>): void {
  const pending: Node[] = [root]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (types.has(node.type)) {
      const at = key(node)
      const count = counts.get(at)
      if (count !== undefined) counts.set(at, count + by)
    }
    forEachSlot(node, (children) => { for (const child of children) pending.push(child) })
  }
}

/** Those of `nodes` that the source gives as often as `document` holds them. */
function survivingNodes(document: DocumentNode, read: () => Node, nodes: readonly Node[],
  key: (node: Node) => string): ReadonlySet<Node> {
  if (nodes.length === 0) return new Set()
  const keys = new Map(nodes.map((node) => [node, key(node)]))
  const missing = new Map([...keys.values()].map((at) => [at, 0]))
  const types = new Set(nodes.map(({ type }) => type))
  countNodes(document, types, key, 1, missing)
  countNodes(read(), types, key, -1, missing)
  return new Set(nodes.filter((node) => (missing.get(keys.get(node) ?? '') ?? 1) <= 0))
}

/** The node that `path` names or whose field it names, unless it is a block of blocks. */
function comparedNode(document: DocumentNode, path: string): Node | undefined {
  for (let at = path; at !== ''; at = at.slice(0, at.lastIndexOf('/'))) {
    const node = nodeAtPointer(document, at)
    if (node !== null) return COMPARED.has(node.type) ? node : undefined
  }
  return undefined
}

/** The paths that a path of `entries` stands below. */
function pathsAbove(entries: readonly Diagnostic[]): Set<string> {
  const above = new Set<string>()
  for (const { path = '' } of entries) {
    for (let end = path.lastIndexOf('/'); end >= 0; end = end === 0 ? -1 : path.lastIndexOf('/', end - 1)) {
      if (above.size === above.add(path.slice(0, end)).size) break
    }
  }
  return above
}

/** Whether one of `wrappers` stands above `path`. */
function standsBelow(path: string, wrappers: ReadonlySet<string>): boolean {
  for (let end = path.lastIndexOf('/'); end > 0; end = path.lastIndexOf('/', end - 1)) {
    if (wrappers.has(path.slice(0, end))) return true
  }
  return wrappers.has('')
}

function structuralPaths(entries: readonly Diagnostic[]): Set<string> {
  return new Set(entries.flatMap(({ code, path }) => code === 'structure-unspellable' && path !== undefined ? [path] : []))
}

/**
 * The entries of `kept`, which name the interrupted code spans, with those of `control`, the losses of the tree without
 * these spans, that `kept` does not cover and the source does not hold after all. A table that reads back whole is no
 * loss itself; only its changed cells are, which `control` names.
 */
export function withIndependentLosses(document: DocumentNode, w: ReadbackWriter, source: string,
  kept: readonly Diagnostic[], control: readonly Diagnostic[]): Diagnostic[] {
  let parsed: Node | undefined
  const read = () => parsed ??= parseWritten(w, source)
  const lostAlone = structuralPaths(control)
  const tables = new Map<string, Node>()
  for (const path of structuralPaths(kept)) {
    const table = lostAlone.has(path) ? undefined : nodeAtPointer(document, path)
    if (table?.type === 'table') tables.set(path, table)
  }
  const whole = survivingNodes(document, read, [...tables.values()], readKey)
  const entries = kept.filter(({ code, path = '' }) => {
    const table = code === 'structure-unspellable' ? tables.get(path) : undefined
    return table === undefined || !whole.has(table)
  })
  const known = new Set(entries.map(({ path }) => path))
  const wrappers = structuralPaths(entries)
  const above = pathsAbove(entries)
  const added = control.filter(({ path = '' }) => !known.has(path) && !above.has(path) && !standsBelow(path, wrappers))
  const nodes = added.map(({ path = '' }) => comparedNode(document, path))
  const held = survivingNodes(document, read, nodes.filter((node) => node !== undefined), treeKey)
  return [...entries, ...added.filter((_, at) => {
    const node = nodes[at]
    return node === undefined || !held.has(node)
  })]
}
