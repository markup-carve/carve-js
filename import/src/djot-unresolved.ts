// carve-js#5909: djot.js renders a reference without a definition as a bare `<a>` or `<img>`, which loses the text the
// 0.1 importer kept; the C2-H-114 reference carriers give it back as a Carve reference with no definition.
import type { HTMLRenderer, Image, Link } from '@djot/djot'
import { foldLabel } from '../../src/ast-attributes.ts'

// `suffix` is set when the key is blank: Carve reads `[x][ ]` as text, so the brackets stay text around the label.
interface Reference { key: string, collapsed: boolean, suffix?: string }
interface DjotNode {
  tag?: string, text?: string, reference?: string, children?: unknown, caption?: unknown
  attributes?: Record<string, string>
  pos?: { start: { offset: number }, end: { offset: number } }
}
interface Tags {
  renderTag: (tag: string, node: unknown, extra: Record<string, string>) => string
  inTags: (tag: string, node: unknown, newlines: number, extra: Record<string, string>) => string
}

function defined(root: object): (key: string) => boolean {
  const references = (Reflect.get(root, 'references') ?? {}) as Record<string, unknown>
  const auto = (Reflect.get(root, 'autoReferences') ?? {}) as Record<string, unknown>
  return key => Object.hasOwn(references, key) || Object.hasOwn(auto, key)
}

function* references(root: object): Generator<DjotNode> {
  const footnotes: unknown = Reflect.get(root, 'footnotes')
  const notes = footnotes !== null && typeof footnotes === 'object' ? Object.values(footnotes as Record<string, unknown>) : []
  const pending: unknown[] = [root, ...notes]
  while (pending.length > 0) {
    const node = pending.pop() as DjotNode | null | undefined
    if (node === null || typeof node !== 'object') continue
    if ((node.tag === 'link' || node.tag === 'image') && typeof node.reference === 'string') yield node
    if (Array.isArray(node.children)) for (let index = node.children.length - 1; index >= 0; index--) pending.push(node.children[index])
    if (node.caption !== undefined) pending.push(node.caption)
  }
}

/** The alt text djot.js gives an image: its plain text, a line break as a newline. */
function plainText(node: DjotNode): string {
  if (typeof node.text === 'string') return node.text
  if (node.tag === 'soft_break' || node.tag === 'hard_break') return '\n'
  return Array.isArray(node.children) ? (node.children as DjotNode[]).map(plainText).join('') : ''
}

/** The alt text the 0.1 importer wrote: the plain text without note references. */
function altText(node: DjotNode): string {
  if (node.tag === 'footnote_reference') return ''
  if (typeof node.text === 'string') return node.text
  if (node.tag === 'soft_break' || node.tag === 'hard_break') return '\n'
  return Array.isArray(node.children) ? (node.children as DjotNode[]).map(altText).join('') : ''
}

/** Keep an authored Djot `alt` distinct from the label that becomes HTML's `alt`. */
export function imageForHtml<T extends DjotNode>(node: T, carrier: string): T {
  if (node.attributes?.alt === undefined) return node
  const attributes = Object.fromEntries(Object.entries(node.attributes).map(([key, value]) =>
    [key === 'alt' ? carrier : key, value]))
  return { ...node, attributes }
}

/** Whether the written form of `node` is unknown without source: `[x][]` and `[x][x]` parse alike. */
function ambiguous(node: DjotNode): boolean {
  return node.reference === '' || node.reference === foldLabel(plainText(node))
}

/** Whether an unresolved reference needs source positions to be spelled as written. */
export function needsSourcePositions(root: object): boolean {
  const known = defined(root)
  for (const node of references(root)) if (!known(node.reference!) && ambiguous(node)) return true
  return false
}

/** The written key and form of a reference, from source positions when the tree has them. */
function spelling(node: DjotNode, input: string): Reference | undefined {
  if (node.pos === undefined) return ambiguous(node) ? undefined : { key: node.reference!, collapsed: false }
  const { start, end } = node.pos
  const collapsed = input[end.offset - 1] === '['
  // Carve keys a collapsed link by its label as written and a collapsed image by its alt text.
  const label = node.tag === 'image' ? plainText(node) : input.slice(start.offset + 1, end.offset - 2)
  const key = collapsed ? foldLabel(label) : node.reference!
  if (key !== '') return { key, collapsed }
  // Carve reads `[x][ ]` as text, but attributes after it as a span.
  if (key.trim() !== '' || input[end.offset + 1] === '{') return undefined
  return { key, collapsed, suffix: input.slice(input.lastIndexOf('[', end.offset) - 1, end.offset + 1) }
}

/** The key and form of every unresolved reference that Carve can spell. */
export function unresolvedReferences(root: object, input: string): WeakMap<object, Reference> {
  const known = defined(root)
  const found = new WeakMap<object, Reference>()
  for (const node of references(root)) {
    if (known(node.reference!)) continue
    const reference = spelling(node, input)
    if (reference !== undefined && (reference.suffix !== undefined || foldLabel(reference.key) === reference.key)) {
      found.set(node, reference)
    }
  }
  return found
}

/** The carrier markup of an unresolved reference, or undefined to render `node` as djot.js does. */
function unresolvedReferenceHtml(
  node: object, renderer: HTMLRenderer, found: WeakMap<object, Reference>, altCarrier: string,
): string | undefined {
  const reference = found.get(node)
  if (reference === undefined) return undefined
  const tags = renderer as unknown as Tags
  if (reference.suffix !== undefined) {
    const label = (node as DjotNode).tag === 'image'
      ? `![${renderer.escape(altText(node as DjotNode))}`
      : `[${renderer.renderChildren(node as Parameters<HTMLRenderer['renderChildren']>[0])}`
    return `${label}${renderer.escape(reference.suffix)}`
  }
  const extra: Record<string, string> = { 'data-carve-ref': reference.key }
  if (reference.collapsed) extra['data-carve-ref-collapsed'] = ''
  return (node as DjotNode).tag === 'image'
    ? tags.renderTag('img', imageForHtml(node as DjotNode, altCarrier), { alt: altText(node as DjotNode), ...extra })
    : tags.inTags('a', node, 0, extra)
}

/** Renderer overrides that write the unresolved references in `found` as carriers. */
export function unresolvedReferenceOverrides(found: WeakMap<object, Reference> | undefined, altCarrier: string): {
  link?: (node: Link, renderer: HTMLRenderer) => string, image?: (node: Image, renderer: HTMLRenderer) => string
} {
  if (found === undefined) return {}
  const render = (node: Link | Image, renderer: HTMLRenderer): string =>
    unresolvedReferenceHtml(node, renderer, found, altCarrier) ?? renderer.renderAstNodeDefault(node)
  return { link: render, image: render }
}
