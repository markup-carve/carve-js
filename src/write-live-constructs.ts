// What a node of a tree gives a meaning by itself, and where a write names losses (write-live-text.ts).
import { NODE_TABLE } from './ast-validate.ts'
import { pushAll } from './arrays.ts'
import { foldLabel } from './ast-attributes.ts'
import { childNodes, type DocumentNode, forEachSlot, type Node, SOURCE_ORDER } from './ast.ts'
import type { SlotRange } from './write-live-order.ts'
import { COMMENT_OPEN, LINE_COMMENT } from './write-tables.ts'

export const INLINE_TYPES: ReadonlySet<string> = new Set(NODE_TABLE.INLINES)

/** Types that give no construct of their own: text, breaks, the parts of a construct, and what the parse derives. */
const PLAIN: ReadonlySet<string> = new Set([
  'document', 'paragraph', 'text', 'soft_break', 'hard_break', 'non_breaking_space', 'smart_punctuation', 'comment', 'abbreviation',
  'cell_paragraph', 'line', 'list', 'definition_list', 'table_head', 'table_body', 'table_foot', 'table_row',
  'table_cell', 'table_column', 'caption', 'caption_number', 'citation', 'ruby_pair', 'section', 'small_caps', 'ruby',
])

/** Types that act on the page or take content over: they weigh more than an element that only shows text. */
const ACTIVE: ReadonlySet<string> = new Set([
  'raw_block', 'include', 'directive', 'snippet_use', 'snippet_definition', 'frontmatter', 'link_reference_definition',
  'admonition', 'div', 'footnote', 'abbreviation_def',
])

/** The fields that name an active node. The first one it has counts, whatever the order of its fields. */
const NAMES = ['name', 'path', 'kind', 'key', 'href']

export type Part = 'attribute' | 'raw' | 'code' | 'target' | 'comment' | 'node'

/** One thing the parse gave a meaning: an attribute, a raw value, a target, or a node of a type. */
export interface Construct {
  key: string
  part: Part
  active: boolean
  node: Node
  /** The nearest range around the node: its own, or that of a node above it (C2-A-158). */
  range: Node['pos']
  place: Place
  /** The first letters at and behind the node, which tell equal constructs apart. */
  context: string
  /** The last letters up to where the attributes of the node stand. They lead to the same place in the tree. */
  trail: string
}

/** A node on the walk. */
export interface Place {
  node: Node
  range: Node['pos']
  above: Place | undefined
  isCopied: boolean
  /** Whether a cell holds the node, and a break below it can split it over two lines of the row (C2-W-098). */
  inCell: boolean
  isSplit: boolean
  /** The text of the run of texts that the node starts. */
  run: string
  /** The slot that the node stands in, unless it is one of the children. */
  slot?: SlotRange | undefined
  /** Whether the write names a loss of the node or of one above it. */
  isReported: boolean
  /** Whether a cell or a caption holds the node. The writer spells the slots of a block in it as its text. */
  isInline: boolean
  /** Whether the node is an empty code or math span that no other one joins. What stands behind it is text. */
  isBlank: boolean
  /** Whether the node stands in the source of a citation or an extension, which holds its letters. */
  isInSource: boolean
}

/** Where a write names losses: whole nodes, and fields of a node by their path in it. */
export class Reported {
  private readonly nodes = new Set<Node>()
  private readonly fields = new Map<Node, Set<string>>()

  /** Whether the write names only some of its losses. Then any slot can be lost. */
  readonly hasMore: boolean

  constructor(hasMore = false) {
    this.hasMore = hasMore
  }

  /** Adds a loss of `node`, or of its field at `step`. */
  add(node: Node, step?: string): void {
    if (step === undefined) {
      // A loss of the whole document tells nothing about one slot.
      if (node.type !== 'document') this.nodes.add(node)
      return
    }
    const fields = this.fields.get(node) ?? new Set()
    this.fields.set(node, fields.add(step))
  }

  has(node: Node): boolean {
    return this.nodes.has(node)
  }

  /** Whether the field at `path` of `node`, or one that holds it, has a loss. */
  hasField(node: Node, path: string): boolean {
    const fields = this.fields.get(node)
    return fields !== undefined && path.split('/').some((_, at, steps) => fields.has(steps.slice(0, at + 1).join('/')))
  }
}

/** The attributes of `node`, one key each. */
export function attributeKeys({ attrs, lang }: Pick<Node, 'attrs' | 'lang'>): string[] {
  // A CR at the end of a name is no name of its own.
  const keys = (attrs?.classes ?? []).flatMap((name) => name.split(/\s+/u).filter((part) => part !== '').map((part) => `.${part}`))
  // C2-W-050: a line feed is written as a space.
  if (attrs?.id !== undefined) keys.push(`#${attrs.id.replaceAll('\n', ' ')}`)
  for (const [key, value] of attrs?.keyValues ?? []) keys.push(verbatimKey(`${key}=`, value))
  if (lang !== undefined) keys.push(`:${lang}`)
  return keys
}

/** A verbatim value without what a line end or a blank line changes in it. */
export function unspaced(value: string): string {
  return value.replaceAll(/\s+/gu, '')
}

export function verbatimKey(kind: string, value: string): string {
  return `${kind} ${unspaced(value)}`
}

/** The key of a target. A reference that is not resolved has none, an image without a source an empty one. */
export function targetKey(node: Node): string | undefined {
  if (node.type === 'image') return node.src === undefined && node.key !== undefined ? undefined : verbatimKey('image', node.src ?? '')
  if (node.type !== 'link' && node.type !== 'autolink' && node.type !== 'link_reference_definition') return undefined
  return node.href === undefined ? undefined : verbatimKey('target', node.href)
}

export const COMMENT_CLOSE = '%}'

/** The key of a comment, whose value ends at the first closer. */
export function commentKey(value: string): string {
  return verbatimKey('comment', value.split(COMMENT_CLOSE, 1).join(''))
}

/** The key of a line comment without a value. */
const BARE_LINE_COMMENT = 'line comment'

/** Whether `construct` can be the line comment that the writer adds to an empty body. It stands alone there. */
export function isFiller({ key, place: { above } }: Construct): boolean {
  return key === BARE_LINE_COMMENT && above !== undefined && above.node.type !== 'document' && childNodes(above.node).length === 1
}

/** Whether `text` holds what opens a comment. */
export function holdsCommentOpener(text: string): boolean {
  return text.includes(COMMENT_OPEN) || text.includes(LINE_COMMENT)
}

export function isCommentPart({ part }: Construct): boolean {
  return part === 'comment'
}

/** What tells an active node from another one of its type. */
function nameOf(node: Node): string {
  const fields = new Map<string, unknown>(Object.entries(node))
  for (const name of NAMES) {
    const value = fields.get(name)
    if (typeof value === 'string') return value.toLowerCase()
  }
  return ''
}

/** What `node` alone gives, without its place. */
export function meaningsOf(node: Node): Pick<Construct, 'key' | 'part' | 'active'>[] {
  const found: Pick<Construct, 'key' | 'part' | 'active'>[] =
    attributeKeys(node).map((key) => ({ key, part: 'attribute', active: true }))
  const target = targetKey(node)
  if (target !== undefined) found.push({ key: target, part: 'target', active: true })
  if (node.type === 'raw_inline' || node.type === 'raw_block') {
    found.push({ key: verbatimKey(`raw ${node.format}`, node.value), part: 'raw', active: true })
  }
  if (node.type === 'comment') {
    // It takes its letters off the page.
    const key = node.form === 'line' && node.value === '' ? BARE_LINE_COMMENT : commentKey(node.value)
    found.push({ key, part: 'comment', active: true })
  } else if (node.type === 'code') found.push({ key: verbatimKey('code', node.value), part: 'code', active: false })
  else if (node.type !== 'raw_inline' && !PLAIN.has(node.type)) {
    const active = ACTIVE.has(node.type) || node.type.endsWith('_extension')
    found.push({ key: active ? verbatimKey(node.type, nameOf(node)) : node.type, part: 'node', active })
  }
  return found
}

/** The constructs of `node` alone. */
export function constructsOf(place: Place): Construct[] {
  const { node, range } = place
  return meaningsOf(node).map(({ key, part, active }) => ({ key, part, active, node, range, place, context: '', trail: '' }))
}

/** How many letters tell two equal constructs apart. */
export const CONTEXT = 8

/** What stands for text in `value`: its letters and digits. */
export function lettersOf(value: string): string {
  return value.replaceAll(/[^\p{L}\p{N}]+/gu, '')
}

/** What `node` shows by itself. */
export function shownOf(node: Node): string {
  if (node.type === 'citation_group') return node.raw
  if (node.type === 'image') return node.alt ?? ''
  if (node.type === 'mention') return node.target
  if (node.type === 'tag' || node.type === 'symbol') return node.name
  return 'value' in node && node.type !== 'comment' ? String(node.value) : ''
}

/** Whether `construct` is the target of a reference, which its definition gives. */
export function isReferenceTarget({ part, node }: Construct): boolean {
  return part === 'target' && (node.type === 'link' || node.type === 'image') && node.key !== undefined
}

/** The key of a link or an image that refers to a definition. */
export function referenceKey({ part, node }: Construct): string | undefined {
  return part === 'node' && (node.type === 'link' || node.type === 'image') ? node.key : undefined
}

/** What a node points at, by its type: the key of a reference, else the target that it spells itself. */
export function pointerOf(construct: Construct): string | undefined {
  const { key, part, node } = construct
  const reference = referenceKey(construct)
  if (reference !== undefined) return verbatimKey(`${node.type} to`, reference.toLowerCase())
  return part === 'target' && !isReferenceTarget(construct) ? `${node.type} ${key}` : undefined
}

/** The keys that `document` defines. A source that is read apart from it needs them for its shortcut references. */
export function linkKeysOf(document: DocumentNode): ReadonlySet<string> {
  return new Set(document.children.flatMap((node) => node.type === 'link_reference_definition' ? [foldLabel(node.key)] : []))
}

/** What `node` points at, by its type: the case of a key counts, as it does in the parser. */
export function pointerKey(node: Node): string | undefined {
  if (node.type === 'autolink') return `autolink ${node.href}`
  if (node.type === 'footnote_ref' || node.type === 'link_reference_definition') return `${node.type} ${foldLabel(node.key)}`
  if (node.type !== 'link' && node.type !== 'image') return undefined
  if (node.key !== undefined) return `${node.type} to ${foldLabel(node.key)}`
  return `${node.type} ${(node.type === 'link' ? node.href : node.src) ?? ''}`
}

/** How often the nodes of `root` point at each thing. */
export function pointerCounts(root: DocumentNode): Map<string, number> {
  const counts = new Map<string, number>()
  const pending: Node[] = [root]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const key = pointerKey(node)
    if (key !== undefined) counts.set(key, (counts.get(key) ?? 0) + 1)
    forEachSlot(node, (children) => { pushAll(pending, children) }, SOURCE_ORDER, root.extensions)
  }
  return counts
}
