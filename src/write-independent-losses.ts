// C2-W-117, C2-W-124: the losses that stand beside a code span no source holds, named where they are.
import { nodeAtPointer } from './annotation-text.ts'
import { treeKey } from './ast-json.ts'
import { type DocumentNode, forEachSlot, nodeAt, type Node } from './ast.ts'
import type { Diagnostic } from './diagnostics.ts'
import { INLINE_KIND_NAMES } from './inline-kinds.ts'
import { parseWritten } from './write-readback.ts'
import { joinBlankLines } from './write-code-span.ts'
import type { ReadbackWriter } from './write-state.ts'
import { isWrittenSlot } from './write-source-places.ts'
import { type BlockReadback, lineFeeds, readBlocks } from './write-taken-blocks.ts'
import { append } from './append.ts'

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

/** The write of the tree with a word in the place of each interrupted span. */
export interface Control {
  source: string
  losses: readonly Diagnostic[]
  /** The spans, by path, each with the number of lines it adds to the source. */
  spans: ReadonlyMap<string, number>
}

/** Puts a word in the place of each of the `spans` in `tree`. Gives their paths, each with the line feeds it held. */
export function replaceSpans(tree: DocumentNode, spans: readonly Diagnostic[]): Map<string, number> {
  const replaced = new Map<string, number>()
  for (const { path = '' } of spans) {
    const leaf = nodeAt(tree, path)
    if (leaf === null || !('value' in leaf) || typeof leaf.value !== 'string') continue
    replaced.set(path, lineFeeds(leaf.type === 'code' ? joinBlankLines(leaf.value) : leaf.value))
    leaf.value = 'x'
  }
  return replaced
}

function lostNode(node: Node, path: string): Diagnostic {
  return { code: 'structure-unspellable', severity: 'warning', channel: 'render-loss',
    message: `Carve source cannot spell a ${node.type} node here`, path }
}

/** The losses of the values in `node`, which is lost, that hold a line feed. */
function lineFeedLosses(node: Node, path: string): Diagnostic[] {
  if (node.type === 'text' && node.value.includes('\n')) {
    return [{ code: 'field-unspellable', severity: 'warning', channel: 'render-loss',
      message: 'Carve source cannot spell the value field of a text node here', path: `${path}/value` }]
  }
  const losses: Diagnostic[] = []
  forEachSlot(node, (children, step, isSingle) => {
    if (!isWrittenSlot(node, step)) return
    children.forEach((child, at) => append(losses, lineFeedLosses(child, isSingle ? `${path}/${step}` : `${path}/${step}/${at}`)))
  })
  return losses
}

/**
 * `kept` with the highest nodes that a span takes in. Below such a node the texts with a line feed and the fields that
 * `control` loses, but for the value of a text, are named too, and a block that reads back has the losses it has in `control`.
 */
function withTakenBlocks(document: DocumentNode, kept: readonly Diagnostic[], control: readonly Diagnostic[],
  { held, above, taken, broken }: BlockReadback): Diagnostic[] {
  const lostAlone = new Set(control.map(({ path }) => path))
  const lost = new Set(taken.keys())
  const entries = kept.filter(({ code, path = '' }) => {
    if (code !== 'structure-unspellable' && code !== 'field-unspellable') return true
    if (lost.has(path) || standsBelow(path, lost)) return false
    return lostAlone.has(path) || broken.has(path.slice(0, -'/value'.length)) ||
      !(held.has(path) || above.has(path) || standsBelow(path, held))
  })
  const named = structuralPaths(entries)
  const fields = new Map<string | undefined, Diagnostic>()
  for (const [path, node] of taken) {
    if (standsBelow(path, named)) continue
    entries.push(lostNode(node, path))
    for (const loss of lineFeedLosses(node, path)) fields.set(loss.path, loss)
  }
  for (const loss of control) {
    const { code, path = '' } = loss
    const isText = path.endsWith('/value') && nodeAt(document, path.slice(0, -'/value'.length))?.type === 'text'
    if (code === 'field-unspellable' && !isText && standsBelow(path, lost)) fields.set(path, loss)
  }
  return [...entries, ...fields.values()]
}

/**
 * The entries of `kept`, which name the interrupted code spans, with the blocks that these spans take in and with the
 * losses of `control` that `kept` does not cover and the source does not hold after all. The write named the paths `named`.
 */
export function withIndependentLosses(document: DocumentNode, w: ReadbackWriter, source: string,
  kept: readonly Diagnostic[], control: Control, named: ReadonlySet<string | undefined>): Diagnostic[] {
  const lostAlone = structuralPaths(control.losses)
  const tree = parseWritten(w, source)
  const blocks = readBlocks(document, { source, tree }, { source: control.source, tree: parseWritten(w, control.source) },
    control.spans, lostAlone, named)
  const entries = withTakenBlocks(document, kept, control.losses, blocks)
  const known = new Set(entries.map(({ path }) => path))
  const wrappers = structuralPaths(entries)
  const above = pathsAbove(entries)
  const added = control.losses.filter(({ path = '' }) => !known.has(path) && !above.has(path) && !standsBelow(path, wrappers))
  const nodes = added.map(({ path = '' }) => comparedNode(document, path))
  const held = survivingNodes(document, () => tree, nodes.filter((node) => node !== undefined), treeKey)
  return [...entries, ...added.filter((_, at) => {
    const node = nodes[at]
    return node === undefined || !held.has(node)
  })]
}
