// C2-X-036: which copy of an extension the renderers wrote, and where, told by the nodes they returned.
import { pushAll } from './arrays.ts'
import { type BlockExtensionNode, forEachSlot, type InlineExtensionNode, isQualifiedExtension, type Node } from './ast.ts'
import { setStandIn, standIn } from './diagnostics.ts'
import { rendererOrigin } from './resolve-extension.ts'

export type Extension = BlockExtensionNode | InlineExtensionNode

/** One list of an extension node on the way down to a node. */
export interface ExtensionView {
  above: ExtensionView | null
  extension: Extension
  /** `children`, `fallback` or `slots/` and a name. */
  step: string
  /** Where the walk met the extension. */
  start: number
}

/** The place of a node in an output: its place in the walk, behind that of each returned node around it. */
export type OutputPlace = readonly number[]

/** What the renderers of the extension nodes returned, kept by the render. */
export class RenderedExtensions {
  /** Each extension node that a renderer wrote, with the node it read and what it returned. */
  private readonly rendered = new Map<Node, { read: Extension, returned: readonly Node[] }>()
  private readonly returned: Node[] = []
  /** The nodes the output holds, each with the index of the returned node it stands in. */
  private output: ReadonlyMap<Node, number> | undefined

  /** Starts the call of a renderer; the result ends it, with the node the renderer read or null for a failure. */
  call(extension: Node): (read: Extension | null) => void {
    const before = this.returned.length
    return (read) => {
      if (read === null) {
        this.returned.length = before
        return
      }
      const written = { read, returned: this.returned.slice(before) }
      this.rendered.set(extension, written).set(rendererOrigin(extension), written)
    }
  }

  hand(nodes: readonly Node[]): void {
    pushAll(this.returned, nodes)
  }

  /** Where the output holds a node of `left`, which stands in the list of `view` at the place `at`, or null. */
  locate(view: ExtensionView | null, left: { owner: Node, nodes: readonly Node[] }, at: number): OutputPlace | null {
    const path = [at]
    // Where nothing stands in the list, the node around it does.
    let inside = left.nodes.length > 0 ? left.nodes : [left.owner]
    for (let around = view; around !== null; around = around.above) {
      const { extension, step, start } = around
      const written = this.rendered.has(extension) || this.rendered.has(rendererOrigin(extension))
      const index = inside[0] === extension ? undefined : this.indexOf(inside)
      if (index === undefined && (written || step !== 'fallback')) return null
      if (written && index !== undefined) path.unshift(index)
      // Without a renderer of its own, the one of a node above took the content, or the host wrote the fallback.
      if (!written && index !== undefined) continue
      path.unshift(start)
      inside = [extension]
    }
    return path
  }

  private indexOf(nodes: readonly Node[]): number | undefined {
    this.output ??= this.readOutput()
    for (const node of nodes) {
      const index = this.output.get(standIn(node))
      if (index !== undefined) return index
    }
    return undefined
  }

  private readOutput(): Map<Node, number> {
    for (const written of new Set(this.rendered.values())) nameCopies(written.read, written.returned)
    const output = new Map<Node, number>()
    this.returned.forEach((node, index) => {
      for (const inside of subtrees([node], false)) if (!output.has(standIn(inside))) output.set(standIn(inside), index)
    })
    return output
  }
}

/** A renderer may return copies of the nodes it read; each one stands for the next equal node. */
function nameCopies(read: Extension, returned: readonly Node[]): void {
  const own = [...subtrees([read], true)]
  const known = new Set(own.map(standIn))
  const copies = returned.filter((node) => !known.has(standIn(node)))
  if (copies.length === 0) return
  const equal = new Map<string, Node[]>()
  // The last one comes first, so each is taken from the end.
  for (const node of copies.reverse()) {
    const key = JSON.stringify(node)
    const nodes = equal.get(key)
    if (nodes === undefined) equal.set(key, [node])
    else nodes.push(node)
  }
  for (const node of own) {
    const copy = equal.get(JSON.stringify(node))?.pop()
    if (copy !== undefined) nameCopy(node, copy)
  }
}

function nameCopy(node: Node, copy: Node): void {
  const originals = subtrees([node], true)
  for (const inside of subtrees([copy], true)) {
    const original = originals.next().value
    if (original !== undefined && !Object.isFrozen(inside)) setStandIn(inside, standIn(original))
  }
}

/** The nodes of `list` and those inside them, on request without the content of an extension, which its own renderer selects. */
function* subtrees(list: readonly Node[], extensions: boolean): Generator<Node, undefined> {
  const pending: Node[] = [...list]
  for (const node of pending) {
    yield node
    if (extensions || !isQualifiedExtension(node)) forEachSlot(node, (nodes) => { pushAll(pending, nodes) })
  }
  return undefined
}
