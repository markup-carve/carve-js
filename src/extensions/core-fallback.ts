// C2-X-022: the core content a transform puts in a fallback. Each extension node becomes the core nodes that render as it
// does without a renderer (C2-X-035). Free of the core, so an extension entry can import it.
import { pushReversed } from '../arrays.ts'
import { cloneScoped, COPY_SCOPE } from '../snippet-marks.ts'
import { type Block, type BlockExtensionNode, captionedFence, type DivNode,
  forEachSlot, type Inline, type InlineExtensionNode, type Node, type SpanNode } from '../ast.ts'

type Extension = BlockExtensionNode | InlineExtensionNode

// C2-H-075, C2-X-066: the keys a span can write as an element.
const SEMANTIC_KEYS: ReadonlySet<string> = new Set(['abbr', 'time', 'samp', 'var', 'kbd', 'cite', 'dfn', 'q'])

function isExtension(node: Node): node is Extension {
  return node.type === 'inline_extension' || node.type === 'block_extension'
}

function holdsExtension(nodes: readonly Node[]): boolean {
  const pending: Node[] = []
  let found = false
  const enter = (children: readonly Node[]): void => {
    for (const child of children) {
      found ||= isExtension(child)
      if (child.type !== 'text' || child.metadata !== undefined) pending.push(child)
    }
  }
  enter(nodes)
  for (let node = pending.pop(); node !== undefined && !found; node = pending.pop()) forEachSlot(node, enter)
  return found
}

/** C2-A-124: the span the renderer writes for an unqualified inline extension (C2-H-076). */
export function extensionSpan(node: InlineExtensionNode): SpanNode {
  const { id, keyValues, classes = [] } = node.attrs ?? {}
  const span: SpanNode = { type: 'span', attrs: { ...(id === undefined ? {} : { id }), classes: [`ext-${node.name}`, ...classes],
    ...(keyValues === undefined ? {} : { keyValues }) }, children: node.children }
  if (node.pos !== undefined) span.pos = node.pos
  if (node.lang !== undefined) span.lang = node.lang
  if (node.dir !== undefined) span.dir = node.dir
  return span
}

/** `to` with the attribute block of `node`; a part `node` leaves out stays as `to` has it. */
function withBlockOf<T extends Block | Inline>(to: T, { attrs, lang, dir, pos }: Extension): T {
  return { ...to, ...(attrs === undefined ? {} : { attrs }), ...(lang === undefined ? {} : { lang }),
    ...(dir === undefined ? {} : { dir }), ...(pos === undefined ? {} : { pos }) }
}

/**
 * A span reads a semantic key such as `abbr` as an element, an extension as an attribute. The key is case-sensitive and
 * an HTML attribute name is not, so the uppercase key stays an attribute.
 */
function plainKeys(span: SpanNode): SpanNode {
  const keyValues = span.attrs?.keyValues
  if (keyValues?.some(([key]) => SEMANTIC_KEYS.has(key)) !== true) return span
  return { ...span, attrs: { ...span.attrs,
    keyValues: keyValues.map(([key, value]) => [SEMANTIC_KEYS.has(key) ? key.toUpperCase() : key, value]) } }
}

/** C2-X-035: an attribute the renderer drops counts, as does an empty `lang`. */
function carriesAttributes({ attrs, lang, dir }: Extension): boolean {
  return attrs?.id !== undefined || (attrs?.classes?.length ?? 0) > 0 || (attrs?.keyValues?.length ?? 0) > 0 ||
    lang !== undefined || dir !== undefined
}

function coreInline(node: InlineExtensionNode): readonly Node[] {
  if (!node.name.includes('.')) return [plainKeys(extensionSpan(node))]
  const children = node.fallback ?? node.children
  return carriesAttributes(node) ? [plainKeys(withBlockOf<SpanNode>({ type: 'span', children }, node))] : children
}

/** C2-N-092: the core nodes in place of `node` resolve in the file it was copied from. */
function scopedCore(node: InlineExtensionNode): readonly Node[] {
  const core = coreInline(node)
  const scope = COPY_SCOPE.get(node)
  if (scope !== undefined) for (const child of core) if (!COPY_SCOPE.has(child)) COPY_SCOPE.set(child, scope)
  return core
}

function coreBlock(node: BlockExtensionNode): readonly Node[] {
  // C2-X-082: the figure of a claimed fence takes the attributes of the node.
  const fence = captionedFence(node)
  if (fence !== undefined) return [withBlockOf(fence, node)]
  return carriesAttributes(node) ? [withBlockOf<DivNode>({ type: 'div', children: node.fallback }, node)] : node.fallback
}

function isUnseen(node: Node): boolean {
  return node.type === 'comment' || node.type === 'soft_break' || node.type === 'hard_break'
}

function coreList(nodes: readonly Node[]): Node[] {
  const out: Node[] = []
  const pending: Node[] = []
  pushReversed(pending, nodes)
  let inline = false
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'inline_extension') {
      inline = true
      pushReversed(pending, scopedCore(node))
    } else if (node.type === 'block_extension') pushReversed(pending, coreBlock(node))
    else out.push(node)
  }
  // A paragraph that held an extension is written with its attributes, and one without visible children is not.
  if (inline && out.every(isUnseen)) out.push({ type: 'text', value: '' })
  return out
}

/**
 * A copy of `nodes` with each extension node in its core form. A copy is made only where one is found, and never when the
 * caller passes its own copy as `owned`.
 */
export function coreFallback<T extends Node>(nodes: readonly T[], owned = false): T[] {
  if (!holdsExtension(nodes)) return [...nodes]
  const copy: Node[] = owned ? [...nodes] : cloneScoped(nodes)
  const pending = [copy]
  for (let list = pending.pop(); list !== undefined; list = pending.pop()) {
    if (list.some(isExtension)) {
      const core = coreList(list)
      list.length = 0
      for (const node of core) list.push(node)
    }
    for (const node of list) forEachSlot(node, (children) => { pending.push(children as Node[]) })
  }
  return copy as T[]
}
