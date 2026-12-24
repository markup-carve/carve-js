// C2-X-022: a fallback holds core content only, so a snippet copy in one holds the core form of each extension.
import { type BlockExtensionNode, captionedFence, cloneExpanded, type DocumentNode, forEachSlot, type Inline, type InlineExtensionNode,
  isQualifiedExtension, type Node, type SnippetDefinitionNode } from './ast.ts'
import { setStandIn } from './diagnostics.ts'
import { extensionSpan } from './extensions/core-fallback.ts'
import type { SourceScope } from './source-scope.ts'
import type { ReadInline } from './written-content.ts'

export type ExtensionNode = BlockExtensionNode | InlineExtensionNode

export function isExtension(node: Node): node is ExtensionNode {
  return node.type === 'inline_extension' || node.type === 'block_extension'
}

type CommonFields = Pick<ExtensionNode, 'attrs' | 'lang' | 'dir'>

function commonFields({ attrs, lang, dir }: ExtensionNode): CommonFields {
  return { ...(attrs === undefined ? {} : { attrs }), ...(lang === undefined ? {} : { lang }), ...(dir === undefined ? {} : { dir }) }
}

/** Whether an element with `fields` would carry nothing. A copy drops the id (C2-N-092). */
function isBare({ attrs, lang, dir }: CommonFields): boolean {
  return attrs?.classes === undefined && attrs?.keyValues === undefined && lang === undefined && dir === undefined
}

/** What the source of an extension in `document` is read with. */
export function sourceScope(document: DocumentNode): SourceScope {
  const linkKeys = new Set<string>()
  const abbreviations = new Map<string, string>()
  for (const node of document.children) {
    if (node.type === 'link_reference_definition') linkKeys.add(node.key)
    // C2-B-085: the first definition of a term wins.
    else if (node.type === 'abbreviation_def' && !abbreviations.has(node.key)) abbreviations.set(node.key, node.expansion)
  }
  return { linkKeys, abbreviations }
}

/** What a copy for a fallback reads the source of an extension with. */
export interface CoreReader { scope: SourceScope, read: ReadInline }

/** The extensions whose fallback is a label, so only the source record holds what was written. */
const LABELED = new Set(['carve.wiki', 'carve.cite'])

/** The content that a claimed inline extension was written with (C2-N-091). A finding in it is located at `node`. */
function writtenContent(node: InlineExtensionNode, { scope, read }: CoreReader): readonly Inline[] {
  // An index marker has an empty fallback and keeps the text of its source in its slot (C2-H-143).
  if (node.name === 'carve.indexTerm') return (node.slots?.['term'] ?? []) as Inline[]
  const { source, fallback = [] } = node
  if (source === undefined || !LABELED.has(node.name)) return fallback
  const written = read(`:${source.name}[${source.body}]`, scope)
  if (written.length !== 1 || written[0]?.type !== 'inline_extension') return fallback
  const locate = (nodes: readonly Node[]): void => {
    for (const inside of nodes) {
      setStandIn(inside, node)
      forEachSlot(inside, locate)
    }
  }
  locate(written[0].children)
  return written[0].children
}

/**
 * The element that stands for an extension node in a fallback, or undefined where its own fallback stands there bare.
 * A claimed inline source form gives the span it gives when written there itself; the attributes of any other
 * registered extension go on an element around its fallback (C2-X-035).
 */
export function coreWrapper(node: ExtensionNode, reader: CoreReader): Node | undefined {
  const fields = commonFields(node)
  if (node.type === 'block_extension') {
    if (isBare(fields)) return undefined
    // C2-X-082: the figure of a claimed fence takes the attributes of the node.
    const fence = captionedFence(node)
    return fence === undefined ? { type: 'div', children: node.fallback, ...fields } : { ...fence, ...fields }
  }
  if (!isQualifiedExtension(node)) return extensionSpan(node)
  const { source, fallback = [] } = node
  if (source?.form === 'inline') {
    const children = [...writtenContent(node, reader)]
    if (children.length > 0 || source.body === '') {
      return extensionSpan({ type: 'inline_extension', name: source.name, children, ...fields })
    }
  }
  return isBare(fields) ? undefined : { type: 'span', children: fallback, ...fields }
}

/** The names whose copy holds an extension node, through the uses in it too. */
export function extensionSnippets(definitions: Iterable<SnippetDefinitionNode>): ReadonlySet<string> {
  const found = new Set<string>()
  const usedBy = new Map<string, string[]>()
  for (const definition of definitions) {
    const pending: Node[] = [...definition.children]
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      if (isExtension(node)) found.add(definition.name)
      if (node.type === 'snippet_use') usedBy.set(node.name, [...usedBy.get(node.name) ?? [], definition.name])
      forEachSlot(node, (nodes) => { for (const child of nodes) pending.push(child) })
    }
  }
  // A set visits the names added while it is walked.
  for (const name of found) for (const user of usedBy.get(name) ?? []) found.add(user)
  return found
}

/**
 * A transform may share lists between a slot and the fallback of its node. The two get different copies of a snippet in
 * `names`, so the fallback gets its own lists down to each use of one.
 */
export function detachFallback(node: ExtensionNode, names: ReadonlySet<string>): void {
  const paths = new Set<Node>()
  const holdsUse = (nodes: readonly Node[]): boolean => {
    let found = false
    for (const child of nodes) {
      if (child.type === 'snippet_use') found ||= names.has(child.name)
      forEachSlot(child, (below) => {
        if (!holdsUse(below)) return
        paths.add(child)
        found = true
      })
    }
    return found
  }
  if (node.fallback !== undefined && holdsUse(node.fallback)) {
    Reflect.set(node, 'fallback', cloneExpanded<Node>([...node.fallback], paths))
  }
}
