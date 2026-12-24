// Shared parts of the reference apparatus extensions (glossary, index, citations): a matcher node, a document
// transform that resolves it against the whole view, and a renderer that writes the core content the transform built.
import { type Block, type BlockExtensionNode, cloneTree, type DirectiveNode, type DocumentNode,
  forEachSlot, type InlineExtensionNode, type Node, walkLists } from '../ast.ts'
import { coreFallback } from './core-fallback.ts'
import { type ContentOutput, type OutputAttribute, type OutputNode } from './output.ts'
import { type ExtensionDefinition, type ExtensionRenderer, type ExtensionRenderHost } from './types.ts'
import { restyled } from './restyled.ts'

export { type ExtensionBundle } from './standard/bundle.ts'

/**
 * Visits every node of the view below `node` in document order, skipping the fallback of an extension node. A visit that
 * returns a node replaces the visited one in its list; `false` skips its subtree.
 */
export function walkView(view: DocumentNode, visit: (node: Node, parent: Node) => Node | false | undefined): void {
  walkLists(view, (nodes, at, parent) => {
    const result = visit(nodes[at]!, parent)
    if (result === undefined) return true
    if (result !== false) nodes[at] = result
    return false
  }, view.extensions)
}

/** Every authored id of the view, for generated ids that must not take one (C2-X-055). */
export function viewIds(view: DocumentNode): Set<string> {
  const ids = new Set<string>()
  walkView(view, (node) => {
    if (node.attrs?.id !== undefined) ids.add(node.attrs.id)
    if (node.type === 'heading' && node.generatedId !== undefined) ids.add(node.generatedId)
    return undefined
  })
  return ids
}

/** Removes the authored ids below `nodes`, an own copy of content that keeps them where it was written. */
export function dropIds<T extends Node>(nodes: T[]): T[] {
  const pending: Node[] = [...nodes]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.attrs?.id !== undefined) {
      delete node.attrs.id
      if (Object.keys(node.attrs).length === 0) delete node.attrs
    }
    forEachSlot(node, (children) => { for (const child of children) pending.push(child) })
  }
  return nodes
}

/** `base`, or `base-2`, `base-3` and so on: the first that `taken` does not hold. Takes it. */
export function freshId(base: string, taken: Set<string>): string {
  let id = base
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`
  taken.add(id)
  return id
}

/** C2-X-054: an inserted node needs its declaration on the root. */
export function declare(view: DocumentNode, definitions: readonly ExtensionDefinition[]): void {
  const declared = view.extensions ?? []
  for (const definition of definitions) {
    if (declared.some((entry) => entry.name === definition.name)) continue
    declared.push({ name: definition.name, version: definition.version, required: false, slots: Object.keys(definition.slots) })
  }
  declared.sort((a, b) => a.name.localeCompare(b.name))
  view.extensions = declared
}

/** A block node that claims a directive: its body is the rewritten directive, its fallback the authored one. */
export function claimDirective(name: string, authored: DirectiveNode, body: Block[]): BlockExtensionNode {
  const node: BlockExtensionNode = { type: 'block_extension', name, version: '1', children: [],
    slots: { body }, fallback: coreFallback(cloneTree([authored]), true) }
  if (authored.pos !== undefined) node.pos = authored.pos
  return node
}

/** The schema of a directive claim. */
export function directiveDefinition(name: string): ExtensionDefinition {
  return { name, version: '1', props: {}, slots: { body: { kind: 'block' } }, children: 'none' }
}

/** The attributes of an inline node with `base` as its first class and without the keys `drop` names. */
export function inlineAttributes(node: InlineExtensionNode, host: ExtensionRenderHost, base: string,
  drop: (key: string) => boolean): OutputAttribute[] {
  const attrs = node.attrs ?? {}
  const keyValues = attrs.keyValues?.filter(([key]) => !drop(key))
  const copy = restyled(node, { ...attrs, classes: [base, ...attrs.classes ?? []] })
  if (keyValues === undefined || keyValues.length === 0) delete copy.attrs?.keyValues
  else if (copy.attrs !== undefined) copy.attrs.keyValues = keyValues
  return host.attributes(copy)
}

/** One renderer for both channels: the transform built core content, so static output is the same (C2-X-052). */
export function slotRenderer(slot: string, wrap?: (node: BlockExtensionNode | InlineExtensionNode, host: ExtensionRenderHost,
  content: ContentOutput) => OutputNode): ExtensionRenderer {
  const write = (node: BlockExtensionNode | InlineExtensionNode, host: ExtensionRenderHost): OutputNode => {
    const nodes = node.slots?.[slot] ?? []
    const content = node.type === 'block_extension' ? host.blocks(nodes) : host.inlines(nodes)
    return wrap === undefined ? content : wrap(node, host, content)
  }
  return { version: '1', render: write, buildTime: write }
}

/** The key-value of an attribute, the last one written. */
export function attribute(node: Node, key: string): string | undefined {
  const pairs = node.attrs?.keyValues
  if (pairs === undefined) return undefined
  for (let at = pairs.length - 1; at >= 0; at--) if (pairs[at]?.[0] === key) return pairs[at]?.[1]
  return undefined
}
