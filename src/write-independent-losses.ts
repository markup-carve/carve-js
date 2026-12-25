// C2-W-117, C2-W-124: the losses that stand beside a code span no source holds, named where they are.
import { nodeAtPointer } from './annotation-text.ts'
import { type DocumentNode, forEachSlot, type Node } from './ast.ts'
import type { Diagnostic } from './diagnostics.ts'
import { parseWritten } from './write-readback.ts'
import type { ReadbackWriter } from './write-state.ts'
import { tableKey } from './write-text-losses.ts'

/** The number of tables below `root` by what they read back as. */
function countTables(root: Node): Map<string, number> {
  const counts = new Map<string, number>()
  const pending: Node[] = [root]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'table') {
      const key = tableKey(node)
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    forEachSlot(node, (children) => { for (const child of children) pending.push(child) })
  }
  return counts
}

/** Whether a table stands in the source with all its cells, as they read back. */
function survivingTables(document: DocumentNode, w: ReadbackWriter, source: string): (path: string) => boolean {
  let counts: { written: Map<string, number>; read: Map<string, number> } | undefined
  return (path) => {
    const table = nodeAtPointer(document, path)
    if (table?.type !== 'table') return false
    counts ??= { written: countTables(document), read: countTables(parseWritten(w, source)) }
    const key = tableKey(table)
    return (counts.read.get(key) ?? 0) >= (counts.written.get(key) ?? 0)
  }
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
 * these spans, that `kept` does not cover. A table that reads back whole is no loss itself; only its changed cells
 * are, which `control` names.
 */
export function withIndependentLosses(document: DocumentNode, w: ReadbackWriter, source: string,
  kept: readonly Diagnostic[], control: readonly Diagnostic[]): Diagnostic[] {
  const lostAlone = structuralPaths(control)
  const survives = survivingTables(document, w, source)
  const entries = kept.filter(({ code, path = '' }) =>
    code !== 'structure-unspellable' || lostAlone.has(path) || !survives(path))
  if (control.length === 0) return entries
  const known = new Set(entries.map(({ path }) => path))
  const wrappers = structuralPaths(entries)
  const above = pathsAbove(entries)
  return [...entries, ...control.filter(({ path = '' }) =>
    !known.has(path) && !above.has(path) && !standsBelow(path, wrappers))]
}
