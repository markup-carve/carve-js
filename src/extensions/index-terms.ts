// Index: invisible `:index[term]` markers, collected into a sorted list by a `::: index` directive.
import { type Block, cloneTree, type DirectiveNode, type DocumentNode, forEachSlot, type Inline, type InlineExtensionNode,
  type ImageNode, type LinkNode, type LinkReferenceDefinitionNode, type ListNode, type Node, type XrefNode } from '../ast.ts'
import { plainText, writtenText } from '../ast-text.ts'
import { isAuthoredAttributeOmitted } from '../carrier-names.ts'
import { escapeAttribute, escapeText, keyValue } from '../html-attributes.ts'
import { mergedLang } from '../html-inline.ts'
import { DEFAULT_LABELS } from '../option-tables.ts'
import { slugify } from '../slug.ts'
import { type ExtensionBundle, claimDirective, declare, directiveDefinition, dropIds, freshId, slotRenderer,
  viewIds, walkView } from './apparatus.ts'
import { coreFallback } from './core-fallback.ts'
import { element, type OutputNode } from './output.ts'
import { type ExtensionDefinition, type ExtensionRenderer } from './types.ts'

const MARKER = 'carve.indexTerm'
const INDEX = 'carve.index'
// As 0.1: K index directives each repeat the whole list, so the output of one render is capped.
const BUDGET_BYTES = 1_000_000
const BUDGET_FACTOR = 8

export interface IndexOptions {
  /** The leading words of a back-link's accessible name; the default is the `indexBackref` label, `Back to`. */
  backrefLabel?: string
}

export const indexTermExtension: ExtensionDefinition = {
  name: MARKER, version: '1', matcher: { form: 'inline', name: 'index' }, props: { id: 'string' },
  slots: { term: { kind: 'inline', optional: true } }, children: 'none',
  transform: (claim) => {
    if (claim.form !== 'inline') return null
    // The marker is invisible: it gives no text (C2-H-143), so its fallback is empty.
    const node: InlineExtensionNode = { type: 'inline_extension', name: MARKER, version: '1', children: [], fallback: [] }
    if (claim.children.length > 0) node.slots = { term: claim.children }
    return node
  },
}

export const indexExtension: ExtensionDefinition = directiveDefinition(INDEX)

/** `attributeBytes`: what the attributes of the display add to each index that shows it. */
interface Entry { display: Inline[], attributeBytes: number | null, ids: string[] }

/** Ascending code point order, independent of the locale, so every implementation sorts alike. */
function byCodePoint(a: string, b: string): number {
  const left = [...a]
  const right = [...b]
  for (let at = 0; at < Math.min(left.length, right.length); at++) {
    const difference = (left[at]?.codePointAt(0) ?? 0) - (right[at]?.codePointAt(0) ?? 0)
    if (difference !== 0) return difference
  }
  return left.length - right.length
}

function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length
}

type Definition = LinkReferenceDefinitionNode
/** The first link definition of each key. */
type Definitions = ReadonlyMap<string, Definition>

/** The attributes an element writes from the fields of its node, which replace an authored pair (C2-H-010). */
function structuralPairs(node: Node, definition: Definition | undefined): Map<string, string> {
  const pairs = new Map<string, string>()
  const add = (name: string, value: string | undefined): void => { if (value !== undefined) pairs.set(name, value) }
  // C2-H-082: a denied destination is written empty.
  const addUrl = (name: string, value: string | undefined): void => { if (value !== undefined) add(name, keyValue(name, value)) }
  // C2-I-029: the shorthand `{:xx}` is a field of the node and is written as `lang`.
  add('lang', mergedLang(node, definition))
  add('dir', node.dir)
  if (node.type === 'link' || node.type === 'autolink' || node.type === 'xref') addUrl('href', node.href)
  if (node.type === 'image') addUrl('src', node.src)
  if ((node.type === 'link' && node.href !== undefined) || (node.type === 'image' && node.src !== undefined)) add('title', node.tooltip)
  return pairs
}

/** The names of `node` that an authored pair does not write, and whose bytes are counted elsewhere: as text or as derived text. */
function countedElsewhere(node: Node, name: string): boolean {
  return (node.type === 'image' && name === 'alt' && node.alt !== undefined) || (node.type === 'abbreviation' && name === 'title')
}

/** The definition of a resolved reference, whose attributes the element takes too (C2-I-085). */
function definitionOf(node: Node, definitions: Definitions): Definition | undefined {
  if (node.type !== 'link' && node.type !== 'image') return undefined
  const resolved = node.type === 'link' ? node.href : node.src
  return node.key === undefined || resolved === undefined ? undefined : definitions.get(node.key)
}

function isUnresolved(node: Node): node is LinkNode | ImageNode | XrefNode {
  return ((node.type === 'link' || node.type === 'xref') && node.href === undefined) || (node.type === 'image' && node.src === undefined)
}

/** C2-H-085, C2-H-086: an unresolved reference writes its attribute block as text, and its key unless it is collapsed. */
function literalBytes(node: LinkNode | ImageNode | XrefNode): number {
  let bytes = (node.lang?.length ?? 0) + 4
  for (const name of node.attrs?.classes ?? []) bytes += utf8Length(escapeText(name)) + 2
  for (const [key, value] of node.attrs?.keyValues ?? []) bytes += utf8Length(key) + utf8Length(escapeText(value)) + 4
  return node.type === 'xref' || node.refForm === 'full' ? bytes + utf8Length(escapeText(node.key ?? '')) : bytes
}

function writtenBytes(node: Node, definitions: Definitions): number {
  if (isUnresolved(node)) return literalBytes(node)
  const definition = definitionOf(node, definitions)
  const attrs = [node.attrs, definition?.attrs].filter((own) => own !== undefined)
  let bytes = 0
  const add = (name: string, value: string): void => { bytes += utf8Length(name) + utf8Length(escapeAttribute(value)) + 4 }
  for (const name of new Set(attrs.flatMap(({ classes = [] }) => classes))) bytes += utf8Length(escapeAttribute(name)) + 1
  const written = structuralPairs(node, definition)
  for (const [name, value] of written) add(name, value)
  // A copy of the term drops its own id, never that of the definition.
  if (definition?.attrs?.id !== undefined) add('id', definition.attrs.id)
  for (const [key, value] of attrs.flatMap(({ keyValues = [] }) => keyValues)) {
    const name = key.toLowerCase()
    if (isAuthoredAttributeOmitted(key) || written.has(name) || countedElsewhere(node, name)) continue
    written.set(name, value)
    add(key, keyValue(name, value))
  }
  return bytes
}

function attributeBytes(display: readonly Inline[], definitions: Definitions): number {
  let bytes = 0
  const pending: { node: Node, inLink: boolean }[] = display.map((node) => ({ node, inLink: false }))
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { node, inLink } = next
    const anchor = (node.type === 'link' || node.type === 'autolink' || node.type === 'xref') && node.href !== undefined
    // C2-H-081: a link inside link text writes no element. An unresolved reference is written there too.
    if (!anchor || !inLink) bytes += writtenBytes(node, definitions)
    const below = inLink || (node.type === 'link' && node.href !== undefined)
    forEachSlot(node, (children) => { for (const child of children) pending.push({ node: child, inLink: below }) })
  }
  return bytes
}

function backref(id: string, label: string, m: number, total: number): Inline {
  const children: Inline[] = [{ type: 'text', value: '↩' }]
  if (total > 1) children.push({ type: 'superscript', children: [{ type: 'text', value: String(m) }] })
  return { type: 'link', href: `#${id}`, children,
    attrs: { classes: ['index-backref'], keyValues: [['aria-label', total === 1 ? label : `${label} ${m}`]] } }
}

/** One line of the index: the term and a back-link per use, drawn from the budget until it runs out. */
function indexLine(entry: Entry, backrefLabel: string, budget: { left: number }): Inline[] {
  const label = `${backrefLabel} ${writtenText(entry.display)}`
  const line: Inline[] = [...cloneTree(entry.display), { type: 'text', value: ' ' }]
  for (const [at, id] of entry.ids.entries()) {
    budget.left -= utf8Length(id) + utf8Length(label) + 80
    if (budget.left < 0) break
    if (at > 0) line.push({ type: 'text', value: ' ' })
    // The back-link is named by what it visibly says, the term and its number among several.
    line.push(backref(id, label, at + 1, entry.ids.length))
  }
  return line
}

function indexList(entries: Map<string, Entry>, definitions: Definitions, backrefLabel: string, budget: { left: number }): ListNode | null {
  const items: ListNode['children'] = []
  for (const slug of [...entries.keys()].sort(byCodePoint)) {
    const entry = entries.get(slug)
    if (entry === undefined) continue
    // Measured only for an entry the budget still reaches: many entries may share one long definition.
    entry.attributeBytes ??= attributeBytes(entry.display, definitions)
    budget.left -= utf8Length(plainText(entry.display)) + entry.attributeBytes + 10
    if (budget.left < 0) break
    items.push({ type: 'list_item', children: [{ type: 'paragraph', children: indexLine(entry, backrefLabel, budget) }] })
    if (budget.left < 0) break
  }
  if (items.length === 0) return null
  return { type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight', attrs: { classes: ['index'] }, children: items }
}

function indexTransform(view: DocumentNode, backrefLabel: string): DocumentNode {
  const taken = viewIds(view)
  const entries = new Map<string, Entry>()
  const definitions = new Map<string, Definition>()
  walkView(view, (node) => {
    // A marker in a note is not counted: the note may render elsewhere or not at all.
    if (node.type === 'footnote' || node.type === 'inline_footnote') return false
    if (node.type === 'link_reference_definition' && !definitions.has(node.key)) definitions.set(node.key, node)
    if (node.type !== 'inline_extension' || node.name !== MARKER) return undefined
    const term = (node.slots?.['term'] ?? []) as Inline[]
    const slug = slugify(plainText(term), 'lower')
    let entry = entries.get(slug)
    if (entry === undefined) {
      const display = dropIds(coreFallback(cloneTree(term), true))
      entry = { display, attributeBytes: null, ids: [] }
      entries.set(slug, entry)
    }
    const id = freshId(`idx-${slug}-${entry.ids.length + 1}`, taken)
    entry.ids.push(id)
    node.props = { id }
    return false
  })
  if (entries.size === 0) return view
  const budget = { left: Math.max(BUDGET_BYTES, BUDGET_FACTOR * (view.srcByteLength ?? 0)) }
  let claimed = false
  walkView(view, (node) => {
    if (node.type !== 'directive' || node.kind !== 'index') return undefined
    const list = indexList(entries, definitions, backrefLabel, budget)
    if (list === null) return false
    claimed = true
    const body: DirectiveNode = cloneTree(node)
    body.children.push(list as Block)
    return claimDirective(INDEX, node, [body])
  })
  if (claimed) declare(view, [indexExtension])
  return view
}

function renderMarker(node: Node): OutputNode {
  const id = node.type === 'inline_extension' ? node.props?.['id'] : undefined
  // A marker the transform did not count, as in a note, has no id, so the index never points at it.
  return element('span', typeof id === 'string' ? [['id', id], ['class', 'index-term']] : [['class', 'index-term']])
}

export const indexTermRenderer: ExtensionRenderer = { version: '1', render: renderMarker, buildTime: renderMarker }
export const indexRenderer: ExtensionRenderer = slotRenderer('body')

/** The provisional standard index extension. */
export function index(options: IndexOptions = {}): ExtensionBundle {
  const backrefLabel = options.backrefLabel ?? DEFAULT_LABELS['indexBackref'] ?? 'Back to'
  return {
    extensions: [indexTermExtension, { ...indexExtension,
      documentTransform: { transform: (view: DocumentNode) => indexTransform(view, backrefLabel) } }],
    renderers: { [MARKER]: indexTermRenderer, [INDEX]: indexRenderer },
  }
}
