// The public tree of contract 3.0 (spec/0.2/ast.md). `Node` (ast-nodes.ts) has one interface per
// node type, told apart by `type`.
import { type Block, type BlockExtensionNode, type CaptionNode, type CodeBlockNode, type DocumentNode, type Inline,
  type InlineExtensionNode, type Node, type NodeOfType } from './ast-nodes.ts'
import { NODE_SLOTS } from './ast-tables.ts'
import { type ByteRange } from './byte-range.ts'

export type * from './ast-nodes.ts'
export { cloneTree } from './clone.ts'
export { FIELD_VALUES, isFieldValue } from './ast-nodes.ts'

export const AST_VERSION = '3.0'

/** A tree observed without granting permission to mutate its nested records. */
export type ReadonlyNode<T> = T extends object ? { readonly [K in keyof T]: ReadonlyNode<T[K]> } : T
export type ReadonlyDocumentNode = ReadonlyNode<DocumentNode>

/** C2-A-140, C2-A-141: lines and columns from 1, columns in code points, offsets in UTF-8 bytes, ends exclusive. */
export interface Position extends ByteRange {
  startLine: number
  endLine: number
  startColumn: number
  endColumn: number
  file?: string
}

/** C2-A-223: provenance of one admitted snippet copy in a render view only. */
export interface SnippetOrigin {
  kind: 'snippet'
  name: string
  use: Position | null
  parent?: SnippetOrigin
}

/** C2-A-032: the id, the classes and the pairs of keys, each in written order. */
export interface Attrs {
  id?: string
  classes?: string[]
  keyValues?: [string, string][]
}

/** C2-A-054 to C2-A-061: finite fields share the AST schema's generated domains. */
export type { Marker, Task } from './ast-nested-types.ts'

/** C2-A-121: the structured fields of a bibliography entry. */
export interface BibliographyMetadata {
  title?: Inline[]
  containerTitle?: Inline[]
  authors?: string[]
  issued?: string
  doi?: string
  url?: string
}

/** C2-A-030: the typed metadata of a node. */
export interface Metadata {
  title?: Inline[]
  subtitle?: Inline[]
  authors?: string[]
  date?: string
  bibliography?: BibliographyMetadata
  headers?: { placement: 'default' | 'first' | 'even', children: Block[] }[]
  footers?: { placement: 'default' | 'first' | 'even', children: Block[] }[]
  abstract?: Block[]
  keywords?: string[]
  fields?: Record<string, MetadataValue>
}

/** C2-A-212: a closed, recursively typed root metadata value. */
export type MetadataValue =
  | { kind: 'string', value: string }
  | { kind: 'boolean', value: boolean }
  | { kind: 'number', value: number }
  | { kind: 'inlines', value: Inline[] }
  | { kind: 'blocks', value: Block[] }
  | { kind: 'list', value: MetadataValue[] }
  | { kind: 'map', value: Record<string, MetadataValue> }

/** C2-A-120: a citation locator and its inline text. */
export interface CitationLocator {
  label?: string
  children: Inline[]
}

/** C2-A-181: decoded include options. */
export interface IncludeOptions {
  lines?: string
  region?: string
  rows?: string
  cols?: string | string[]
  shift?: number | 'auto'
  code?: string | true
}

export interface ExtensionDeclaration {
  name: string
  required: boolean
  version: string
  slots: string[]
}

export interface Resource {
  id: string
  mediaType: string
  digest: string
  href?: string
  size?: number
}

/** C2-A-012: the envelope a tree travels in at a storage or process boundary. */
export interface Envelope {
  astVersion: string
  document: DocumentNode
  vocabulary?: Record<string, unknown>
  extensions?: ExtensionDeclaration[]
}

export const DEFINITION_TYPES: readonly string[] = [
  'footnote', 'link_reference_definition', 'abbreviation_def', 'snippet_definition', 'citation_definition',
]

/** A node whose children are inline nodes. */
export type InlineParent = Extract<Node, { children: Inline[] }>

/** The node types with inline content in `children`: those of `InlineParent`. */
export const INLINE_PARENTS: readonly InlineParent['type'][] = [
  'paragraph', 'heading', 'definition_term', 'cell_paragraph', 'line', 'citation_definition', 'snippet_definition',
  'emphasis', 'strong', 'underline', 'strike', 'highlight', 'superscript', 'subscript', 'insert', 'delete', 'span', 'link',
  'inline_footnote', 'inline_extension', 'leaf_extension', 'small_caps',
]

const INLINE_PARENT_TYPES: ReadonlySet<string> = new Set(INLINE_PARENTS)

/** A node whose children are blocks. */
export type BlockParent = Extract<Node, { children: Block[] }>

const BLOCK_PARENTS: readonly BlockParent['type'][] = [
  'admonition', 'block_extension', 'block_quote', 'caption', 'definition_description', 'directive', 'div',
  'figure_group', 'footnote', 'list_item', 'section',
]

const BLOCK_PARENT_TYPES: ReadonlySet<string> = new Set(BLOCK_PARENTS)

/**
 * The slots any node may hold, as a walk over every node type reads them (C2-A-024, C2-A-025). Every
 * node is one, so a walk reads them as plain fields, which costs less than an `in` test per node.
 */
export interface NodeSlots {
  readonly type: string
  readonly children?: readonly Node[]
  readonly title?: Inline[]
  readonly caption?: CaptionNode
}

const NO_NODES: readonly Node[] = []

/** C2-N-075: the blocks of `nodes` with each expanded include read as its children, recursively. */
export function expandedBlocks(nodes: readonly Node[]): readonly Node[] {
  return nodes.some((node) => node.type === 'include' && node.children !== undefined) ? nodes.flatMap(expandedNode) : nodes
}

export function expandedNode(node: Node): readonly Node[] {
  return node.type === 'include' && node.children !== undefined ? expandedBlocks(node.children) : [node]
}

/** The children of `node`, or none: for a node of a type the reader has not narrowed. */
export function childNodes(node: NodeSlots): readonly Node[] {
  return node.children ?? NO_NODES
}

/** `node` with `children` in place of its own, or `node` itself where they are the same nodes. */
export function withContent(node: Node, children: Node[]): Node {
  const own = childNodes(node)
  return children.length === own.length && children.every((child, at) => child === own[at]) ? node : { ...node, children } as Node
}

/** C2-A-175: the inline content of `node` in written order; a ruby gives each base, then its annotation. */
export function writtenInlines(node: Node): readonly Node[] {
  if (node.type !== 'ruby') return childNodes(node)
  return node.pairs.flatMap((pair): Node[] => [...pair.base, ...pair.annotation])
}

/** C2-A-024: the inline title of `node`, where it has one. */
export function titleOf(node: NodeSlots): Inline[] | undefined {
  return node.title
}

/** The title of `node`, where it is written as inline content: the title of a code block is text (C2-B-120). */
export function inlineTitleOf(node: NodeSlots): Inline[] | undefined {
  return node.type === 'code_block' ? undefined : node.title
}

/** The caption of `node`, where it has one (C2-A-024). */
export function captionOf(node: NodeSlots): CaptionNode | undefined {
  return node.caption
}

export type CaptionedFence = CodeBlockNode & { caption: CaptionNode }

/** C2-X-082: the captioned code block that the extension node `node` stands for, where its fallback is one. */
export function captionedFence(node: Node): CaptionedFence | undefined {
  if (node.type !== 'block_extension' || node.fallback.length !== 1) return undefined
  const fence = node.fallback[0]!
  if (fence.type !== 'code_block' || fence.caption === undefined) return undefined
  // Without a source record, content of its own means that the node stands for more than the code block.
  const claimed = node.source === undefined ? node.children.length === 0 && node.slots === undefined : node.source.form === 'fence'
  return claimed ? fence as CaptionedFence : undefined
}

/** The caption that stands below `node` in the source: its own, or that of the fence it claimed. */
export function writtenCaption(node: Node): CaptionNode | undefined {
  return captionOf(node) ?? captionedFence(node)?.caption
}

/** A code block, or the extension node that claimed one, without its caption. */
export function withoutCaption<T extends Node>(node: T): T {
  const fence = captionedFence(node)
  const copy = { ...node }
  if (fence !== undefined) Object.assign(copy, { fallback: [withoutCaption(fence)] })
  else if ('caption' in copy) delete copy.caption
  return copy
}

/** RFC 6901: `~` and `/` in a key are written as `~0` and `~1` (C2-L-010). */
export function pointerKey(key: string): string {
  return key.replaceAll('~', '~0').replaceAll('/', '~1')
}

/** RFC 6901: a reference token with `~1` and `~0` read back as `/` and `~`, in that order. */
export function pointerToken(token: string): string {
  return token.includes('~') ? token.replaceAll('~1', '/').replaceAll('~0', '~') : token
}

/** Visits one slot of a node: its nodes, and its step in a pointer. A single node, the caption, comes as a list of one. */
export type SlotVisitor = (nodes: readonly Node[], step: string, single: boolean) => void

/** The order of a walk: that of C2-A-025, or that of the source, in which a title stands before the children. */
export const SPEC_ORDER = 0
export const SOURCE_ORDER = 1

// C2-A-025: metadata slots are the suffix of every generated row; this table is derived from
// NODE_SLOTS, so a new nonmetadata child slot automatically enters the walk.
const CORE_SLOTS = slotRows((path) => !path.startsWith('metadata.'))
const ALL_SLOTS = slotRows(() => true)

/** The slots of a node type. A path with `isField` is the name of one field. */
interface SlotRow { slots: readonly { path: string, isField: boolean }[], childrenOnly: boolean, titled: boolean }

/** The types without a slot have no row. */
function slotRows(holds: (path: string) => boolean): ReadonlyMap<string, SlotRow> {
  const rows = new Map<string, SlotRow>()
  for (const [type, all] of NODE_SLOTS) {
    const paths = all.filter(holds)
    if (paths.length === 0) continue
    const slots = paths.map((path) => ({ path, isField: !path.includes('.') }))
    rows.set(type, { slots, childrenOnly: paths.length === 1 && paths[0] === 'children', titled: paths.includes('title') })
  }
  return rows
}

function slotRow(node: Node): SlotRow | undefined {
  return (node.metadata === undefined ? CORE_SLOTS : ALL_SLOTS).get(node.type)
}

export const NO_SLOTS = 0
export const CHILDREN_ONLY = 1
export const MIXED_SLOTS = 2

/** C2-A-025: the generated row's shape, including metadata slots when metadata is present. */
export function slotShape(node: Node): 0 | 1 | 2 {
  const row = slotRow(node)
  if (row === undefined) return NO_SLOTS
  return row.childrenOnly ? CHILDREN_ONLY : MIXED_SLOTS
}

/**
 * C2-A-024, C2-A-025: visits exactly the slots of the generated node table. In source order a title
 * precedes children. Opaque data and props are not slots.
 */
export function forEachSlot(node: Node, visit: SlotVisitor, order = SPEC_ORDER,
  declarations: readonly ExtensionDeclaration[] = []): void {
  // Most nodes are texts, whose only slots are those of the metadata.
  if (node.type === 'text' && node.metadata === undefined) return
  const row = slotRow(node)
  if (row === undefined) return
  if (row.childrenOnly) {
    visit(childNodes(node), 'children', false)
    return
  }
  const fields = node as unknown as Readonly<Record<string, unknown>>
  const titleFirst = order === SOURCE_ORDER && row.titled
  if (titleFirst) visitValue(fields['title'], 'title', visit)
  for (const { path, isField } of row.slots) {
    if (!isField) visitSlot(node, path, visit, declarations)
    else if (fields[path] !== undefined && !(titleFirst && path === 'title')) visitValue(fields[path], path, visit)
  }
}

interface ListFrame { parent: Node, lists: Node[][], list: number, at: number }

/**
 * Calls `visit` for every node below `root` in document order; it may replace the node in its list and says whether the
 * walk goes into it. A render view with snippet copies is deeper than the call stack (C2-N-093), so no call nests.
 */
export function walkLists(root: Node, visit: (nodes: Node[], at: number, parent: Node) => boolean,
  declarations: readonly ExtensionDeclaration[] = [], fallbacks = false): void {
  const enter = (parent: Node): ListFrame => {
    const lists: Node[][] = []
    forEachSlot(parent, (nodes, step) => { if (fallbacks || step !== 'fallback') lists.push(nodes as Node[]) }, SPEC_ORDER, declarations)
    return { parent, lists, list: 0, at: 0 }
  }
  const frames = [enter(root)]
  for (let frame = frames.at(-1); frame !== undefined; frame = frames.at(-1)) {
    const nodes = frame.lists[frame.list]
    if (nodes === undefined) {
      frames.pop()
    } else if (frame.at >= nodes.length) {
      frame.list++
      frame.at = 0
    } else {
      const at = frame.at++
      const node = nodes[at]
      if (node !== undefined && visit(nodes, at, frame.parent)) frames.push(enter(node))
    }
  }
}

/** C2-X-032: a node of a registered name, which carries a fallback. */
export function isQualifiedExtension(node: Node): node is BlockExtensionNode | InlineExtensionNode {
  return node.type === 'block_extension' || (node.type === 'inline_extension' && node.name.includes('.'))
}

/** Whether `node` or a node in its slots carries a host id (C2-A-224). */
export function holdsNodeId(node: Node, declarations: readonly ExtensionDeclaration[] = []): boolean {
  if (node.id !== undefined) return true
  let found = false
  forEachSlot(node, (children) => { found ||= children.some((child) => holdsNodeId(child, declarations)) }, SPEC_ORDER, declarations)
  return found
}

function ownField(value: unknown, name: string): unknown {
  return isRecord(value) ? value[name] : undefined
}

function slotValue(node: Node, path: string): unknown {
  let value: unknown = node
  for (const name of path.split('.')) value = ownField(value, name)
  return value
}

function isNode(value: unknown): value is Node {
  return isRecord(value) && typeof value['type'] === 'string' && NODE_SLOTS.has(value['type'])
}

function visitSlot(node: Node, path: string, visit: SlotVisitor,
  declarations: readonly ExtensionDeclaration[]): void {
  if (path === 'slots.*' && (node.type === 'block_extension' || node.type === 'inline_extension')) {
    visitExtensionSlots(node, visit, declarations)
    return
  }
  if (path === 'metadata.fields.*') {
    visitMetadataFields(node.metadata?.fields, visit)
    return
  }
  if (path.includes('.*.')) { visitNestedWildcard(node, path, visit); return }
  if (path.endsWith('.*')) { visitWildcard(node, path, visit); return }
  visitValue(slotValue(node, path), path.replaceAll('.', '/'), visit)
}

function visitExtensionSlots(node: BlockExtensionNode | InlineExtensionNode,
  visit: SlotVisitor, declarations: readonly ExtensionDeclaration[]): void {
  const slots = node.slots
  if (slots === undefined) return
  const declaration = declarations.find((entry) => entry.name === node.name)
  for (const name of declaration?.slots ?? Object.keys(slots)) {
    visitValue(slots[name], `slots/${pointerKey(name)}`, visit)
  }
}

function codePointOrder(a: string, b: string): number {
  const left = [...a]
  const right = [...b]
  for (let at = 0; at < Math.min(left.length, right.length); at++) {
    const first = left[at]?.codePointAt(0) ?? 0
    const second = right[at]?.codePointAt(0) ?? 0
    if (first !== second) return first - second
  }
  return left.length - right.length
}

function visitMetadataFields(fields: Record<string, MetadataValue> | undefined, visit: SlotVisitor): void {
  if (fields === undefined) return
  for (const name of Object.keys(fields).sort(codePointOrder)) {
    const value = fields[name]
    if (value !== undefined) visitMetadataValue(value, `metadata/fields/${pointerKey(name)}`, visit)
  }
}

function visitMetadataValue(value: MetadataValue, path: string, visit: SlotVisitor): void {
  if (value.kind === 'inlines' || value.kind === 'blocks') visit(value.value, `${path}/value`, false)
  else if (value.kind === 'list') value.value.forEach((item, index) => visitMetadataValue(item, `${path}/value/${index}`, visit))
  else if (value.kind === 'map') visitMetadataFieldsAt(value.value, `${path}/value`, visit)
}

function visitMetadataFieldsAt(fields: Record<string, MetadataValue>, path: string, visit: SlotVisitor): void {
  for (const name of Object.keys(fields).sort(codePointOrder)) {
    const value = fields[name]
    if (value !== undefined) visitMetadataValue(value, `${path}/${pointerKey(name)}`, visit)
  }
}

function visitNestedWildcard(node: Node, path: string, visit: SlotVisitor): void {
  const [before, after] = path.split('.*.')
  if (before === undefined || after === undefined) return
  const entries = slotValue(node, before)
  if (!Array.isArray(entries)) return
  entries.forEach((entry, index) => visitValue(ownField(entry, after), `${before.replaceAll('.', '/')}/${index}/${after}`, visit))
}

function visitWildcard(node: Node, path: string, visit: SlotVisitor): void {
  const stem = path.slice(0, -2)
  const slots = slotValue(node, stem)
  if (!isRecord(slots)) return
  for (const [name, value] of Object.entries(slots)) visitValue(value, `${stem}/${pointerKey(name)}`, visit)
}

function visitValue(value: unknown, step: string, visit: SlotVisitor): void {
  if (Array.isArray(value)) {
    if (isNodeList(value)) visit(value, step, false)
  } else if (isNode(value)) visit([value], step, true)
}

function isNodeList(value: readonly unknown[]): value is Node[] {
  return value.length === 0 || isNode(value[0])
}

/** Whether `node` is of type `type`. */
export function isNodeOfType<T extends keyof NodeOfType>(node: Node, type: T): node is NodeOfType[T] {
  return node.type === type
}

/** Whether the children of `node` are inline nodes. */
export function isInlineParent(node: Node): node is InlineParent {
  return INLINE_PARENT_TYPES.has(node.type)
}

/** Whether the children of `node` are blocks. */
export function isBlockParent(node: Node): node is BlockParent {
  return BLOCK_PARENT_TYPES.has(node.type)
}

/** A soft or a hard line break. */
export function isBreak(node: Node | undefined): boolean {
  return node !== undefined && (node.type === 'soft_break' || node.type === 'hard_break')
}

/** A JSON object: not null and not a list. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

type ExpandedField = string | number | boolean | null | undefined | ExpandedRecord | ExpandedField[]
interface ExpandedRecord { [key: string]: ExpandedField }

/** The view has only ordinary tree data. Every occurrence has its own copy, including repeated transform output. */
export function cloneExpanded(root: DocumentNode): DocumentNode
export function cloneExpanded<T extends Node>(root: T[], paths?: ReadonlySet<Node>): T[]
export function cloneExpanded(root: DocumentNode | Node[], paths?: ReadonlySet<Node>): DocumentNode | Node[] {
  const result = Array.isArray(root) ? root.slice() : { ...root }
  const pending: (DocumentNode | Node[] | ExpandedRecord | ExpandedField[])[] = [result]
  for (let copy = pending.pop(); copy !== undefined; copy = pending.pop()) {
    for (const key of Object.keys(copy)) {
      const field = Array.isArray(copy) ? copy[Number(key)] : ownField(copy, key)
      if (typeof field !== 'object' || field === null || outsidePaths(field, paths)) continue
      if (!isExpandedContainer(field)) {
        Object.defineProperty(copy, key, { value: structuredClone(field) })
        continue
      }
      const child = copyContainer(field)
      keepSourceNode(field, child, paths)
      // An opaque payload can have an own __proto__ key.
      Object.defineProperty(copy, key, { value: child, writable: true, enumerable: true, configurable: true })
      pending.push(child)
    }
  }
  return result
}

// A selective copy of a shared fallback belongs to the same parse and retains its source facts.
const SOURCE_NODES = new WeakMap<Node, Node>()
let holdsSourceNodes = false

export function sourceNode(node: Node): Node {
  return holdsSourceNodes ? SOURCE_NODES.get(node) ?? node : node
}

function keepSourceNode(field: ExpandedRecord | ExpandedField[], child: ExpandedRecord | ExpandedField[],
  paths?: ReadonlySet<Node>): void {
  if (paths === undefined || !isNode(field) || !isNode(child)) return
  SOURCE_NODES.set(child, sourceNode(field))
  holdsSourceNodes = true
}

function outsidePaths(field: object, paths: ReadonlySet<Node> | undefined): boolean {
  return paths !== undefined && isNode(field) && !paths.has(field)
}

function copyContainer(field: ExpandedRecord | ExpandedField[]): ExpandedRecord | ExpandedField[] {
  // Symbol-keyed diagnostic stand-ins belong to the previous view, as in cloneTree.
  return Array.isArray(field) ? field.slice() : Object.fromEntries(Object.entries(field))
}

/** Only arrays and plain records occur below the validated roots. */
function isExpandedContainer(field: object): field is ExpandedRecord | ExpandedField[] {
  return Array.isArray(field) || Object.getPrototypeOf(field) === Object.prototype || Object.getPrototypeOf(field) === null
}

/**
 * Whether two trees of plain values are the same: equal primitives, and objects with the same keys in the same order.
 * A value of any other kind counts as different.
 */
export function sameTree(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  const array = Array.isArray(a)
  if (array !== Array.isArray(b)) return false
  const prototype = array ? Array.prototype : Object.prototype
  if (Object.getPrototypeOf(a) !== prototype || Object.getPrototypeOf(b) !== prototype) return false
  return array ? sameArray(a as unknown[], b as unknown[]) : sameObject(a as Record<string, unknown>, b as Record<string, unknown>)
}

function sameArray(a: readonly unknown[], b: readonly unknown[]): boolean {
  if (a.length !== b.length) return false
  for (let at = 0; at < a.length; at++) {
    if (!(at in a) || !(at in b) || !sameTree(a[at], b[at])) return false
  }
  return true
}

function sameObject(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const keys = Object.keys(a)
  const other = Object.keys(b)
  if (keys.length !== other.length) return false
  for (let at = 0; at < keys.length; at++) {
    const key = keys[at]!
    if (key !== other[at] || !sameTree(a[key], b[key])) return false
  }
  return true
}

/** For an internal reader whose types are mutable but which does not modify the tree it is given. */
export function treeForReader(document: ReadonlyDocumentNode): DocumentNode {
  return document as DocumentNode
}

/** The node at the RFC 6901 pointer `path`, or null (C2-L-010). Each token is decoded: `~1` is `/`, `~0` is `~`. */
export function nodeAt(document: { readonly children: readonly Node[] }, path: string): Node | null {
  let at: unknown = document
  for (const part of path.split('/').slice(1)) {
    if (typeof at !== 'object' || at === null) return null
    at = Reflect.get(at, pointerToken(part))
  }
  return isNode(at) ? at : null
}
