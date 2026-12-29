// C2-W-117: the comparison of a group stops at a name that did not form, so what differs behind it has no report. The final
// parse shows which names of the leaf block it does not hold, and which quotes it reads as another kind.
import { childNodes, type Node } from './ast.ts'
import { loseUnread, type RepairWriter } from './write-state.ts'
import { leafBlocks } from './write-text-nodes.ts'

function nameKey(node: Node): string | null {
  if (node.type === 'mention') return `@${node.target}`
  return node.type === 'tag' ? `#${node.name}` : null
}

/** The nodes below `leaf` in source order. */
function inlinesOf(leaf: Node): Node[] {
  const nodes: Node[] = []
  const pending = [...childNodes(leaf)].reverse()
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    nodes.push(node)
    for (const child of [...childNodes(node)].reverse()) pending.push(child)
  }
  return nodes
}

/** Whether a mention or a tag stands in the leaf blocks of `group`. */
export function holdsNames(group: readonly Node[]): boolean {
  return leafBlocks(group).some((leaf) => inlinesOf(leaf).some((node) => nameKey(node) !== null))
}

function countKeys(nodes: readonly Node[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const node of nodes) {
    const key = nameKey(node)
    if (key !== null) counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return counts
}

/** Reports the mentions and tags of `own` that `read` gives too seldom, as far as they have no report yet. */
function reportNames(w: RepairWriter, own: readonly Node[], read: readonly Node[]): void {
  const open = own.filter((node) => !w.lost.has(node))
  const [left, held] = [countKeys(open), countKeys(read)]
  for (const node of open) {
    const key = nameKey(node)
    const count = key === null ? 0 : left.get(key) ?? 0
    if (key === null || count <= (held.get(key) ?? 0)) continue
    left.set(key, count - 1)
    loseUnread(w, node, null)
  }
}

const signsOf = (nodes: readonly Node[]) => nodes.filter((node) => node.type === 'smart_punctuation')

/** Reports the smart punctuation of `own` that `read` gives as another kind, where it gives as much of it. */
function reportKinds(w: RepairWriter, own: readonly Node[], read: readonly Node[]): void {
  const given = signsOf(read)
  const signs = signsOf(own)
  if (signs.length !== given.length) return
  signs.forEach((node, at) => {
    if (node.kind !== given[at]?.kind && !w.lost.has(node)) loseUnread(w, node, 'kind')
  })
}

/** Reports what the leaf blocks of `group` lost behind the first difference, `parsed` being the parse of the written lines. */
export function reportBehindNames(w: RepairWriter, group: readonly Node[], parsed: readonly Node[]): void {
  const own = leafBlocks(group)
  const read = leafBlocks(parsed)
  if (own.length !== read.length) return
  own.forEach((leaf, at) => {
    const parse = read[at]
    if (parse === undefined || leaf.type !== parse.type) return
    const nodes = inlinesOf(leaf)
    if (!nodes.some((node) => nameKey(node) !== null)) return
    const given = inlinesOf(parse)
    reportNames(w, nodes, given)
    reportKinds(w, nodes, given)
  })
}
