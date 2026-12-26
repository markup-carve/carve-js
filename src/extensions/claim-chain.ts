import { forEachSlot, type Node } from '../ast.ts'
import { treeKey, treesEqual } from '../ast-json.ts'
import type { ExtensionClaim } from './types.ts'

/** C2-X-031: a reader refuses more nested qualified extensions than this. */
const MAX_BUILT = 32

/** The core node behind each extension node of a claim pass. */
export type Claimed = ReadonlyMap<object, Node>

/** A claim whose result the pass is reading, and the claim whose result holds its node. */
export interface ClaimLink {
  readonly node: Node
  readonly input: ExtensionClaim
  readonly outer: ClaimLink | null
  /** The claims since the last one of a source node, whose nodes transforms built; at most this many until `settled`. */
  built: number
  settled: boolean
}

/** Thrown to the claim of the source node whose result is claimed again without end. */
export class EndlessClaim extends Error {
  readonly link: ClaimLink

  constructor(link: ClaimLink) {
    super('its result is claimed again without end')
    this.link = link
  }
}

/** The claimable nodes of the source below an outermost claim. */
interface Sources { nodes: ReadonlySet<Node>, keys: Set<string> | null }
const SOURCES = new WeakMap<ClaimLink, Sources>()

/** The link of a claim made inside the result of `outer`. Throws `EndlessClaim` for a chain that never ends. */
export function linkClaim(node: Node, input: ExtensionClaim, outer: ClaimLink | null, claimed: Claimed): ClaimLink {
  if (outer === null) return { node, input, outer, built: 0, settled: true }
  const link: ClaimLink = { node, input, outer, built: outer.built + 1, settled: false }
  if (link.built < MAX_BUILT) return link
  settle(link, claimed)
  if (link.built < MAX_BUILT) return link
  throw new EndlessClaim(lastSource(link))
}

/** Throws `EndlessClaim` where a transform built `node`, whose claim is known to fail, in the results of `chain`. */
export function refuseBuilt(node: Node, chain: ClaimLink | null, claimed: Claimed): void {
  if (chain === null) return
  settle(chain, claimed)
  if (!isSource(node, outermost(chain), claimed)) throw new EndlessClaim(lastSource(chain))
}

function lastSource(link: ClaimLink): ClaimLink {
  let source = link
  while (source.built > 0 && source.outer !== null) source = source.outer
  return source
}

function outermost(link: ClaimLink): ClaimLink {
  let root = link
  while (root.outer !== null) root = root.outer
  return root
}

/** Counts the built nodes from `link` outwards. */
function settle(link: ClaimLink, claimed: Claimed): void {
  const path: ClaimLink[] = []
  let at = link
  for (; !at.settled && at.outer !== null; at = at.outer) path.push(at)
  let { built } = at
  const root = outermost(at)
  for (let next = path.pop(); next !== undefined; next = path.pop()) {
    built = isSource(next.node, root, claimed) ? 0 : built + 1
    next.built = built
    next.settled = true
  }
}

/**
 * Whether `node` is a node of the source below the outermost claim `root`, or a copy of one. There are finitely many,
 * and none is claimed inside its own result, so claims of them end.
 */
function isSource(node: Node, root: ClaimLink, claimed: Claimed): boolean {
  let sources = SOURCES.get(root)
  if (sources === undefined) {
    sources = { nodes: claimableBelow(root.node, claimed), keys: null }
    SOURCES.set(root, sources)
  }
  if (sources.nodes.has(node)) return true
  sources.keys ??= new Set([...sources.nodes].flatMap((source) => {
    const key = treeKey(unclaimed(source, claimed))
    return [key, inFile(source, key)]
  }))
  return sources.keys.has(inFile(node, treeKey(unclaimed(node, claimed))))
}

/** As in `sameClaim`, a node with a position stands for those of its file only. */
function inFile({ pos }: Node, key: string): string {
  return pos === undefined ? key : `${JSON.stringify(pos.file ?? null)}${key}`
}

const CLAIMABLE: ReadonlySet<Node['type']> = new Set(['inline_extension', 'leaf_extension', 'div', 'code_block'])

function claimableBelow(root: Node, claimed: Claimed): ReadonlySet<Node> {
  const found = new Set<Node>()
  const pending = [root]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    forEachSlot(node, (nodes) => {
      for (const child of nodes) {
        const core = claimed.get(child) ?? child
        if (CLAIMABLE.has(core.type)) found.add(core)
        pending.push(core)
      }
    })
  }
  return found
}

/** Whether `node` is one that a claim around it was given: C2-X-029 gives it the same result without end. */
export function isClaimedAround(node: Node, chain: ClaimLink | null): boolean {
  for (let link = chain; link !== null; link = link.outer) if (link.node === node) return true
  return false
}

/** Whether `input` is a copy of a claim around it. */
export function repeatsClaim(input: ExtensionClaim, chain: ClaimLink | null, claimed: Claimed): boolean {
  for (let link = chain; link !== null; link = link.outer) if (sameClaim(link.input, input, claimed)) return true
  return false
}

/** Whether two claims have the same record (C2-X-024) and equal nodes (C2-A-161), not from two files. */
export function sameClaim(a: ExtensionClaim, b: ExtensionClaim, claimed: Claimed): boolean {
  return a.form === b.form && a.name === b.name && a.source.body === b.source.body &&
    a.source.title === b.source.title && a.source.groupLabel === b.source.groupLabel &&
    (a.node.pos === undefined || b.node.pos === undefined || a.node.pos.file === b.node.pos.file) &&
    (a.node === b.node || treesEqual(unclaimed(a.node, claimed), unclaimed(b.node, claimed)))
}

/** A copy of `node` as it was before the pass replaced nodes below it. */
function unclaimed(node: Node, claimed: Claimed): Node {
  const copy = { ...(claimed.get(node) ?? node) }
  copyBelow(copy, claimed)
  return copy
}

function copyBelow(copy: object, claimed: Claimed): void {
  for (const key of Object.keys(copy)) {
    const value: unknown = Reflect.get(copy, key)
    if (typeof value !== 'object' || value === null) continue
    const inner: object = Array.isArray(value) ? value.slice() : { ...(claimed.get(value) ?? value) }
    copyBelow(inner, claimed)
    Reflect.set(copy, key, inner)
  }
}
