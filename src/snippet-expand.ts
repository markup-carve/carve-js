// C2-N-090 to C2-N-096: the snippet registry and the one expansion pass over the render view, after includes
// and before resolution and document transforms. The authored tree keeps its uses: the pass runs on the render's own tree.
import { pushReversed } from './arrays.ts'
import { AST_RESULTS } from './ast-tables.ts'
import {
  type Attrs, captionOf, cloneExpanded, cloneTree, type DocumentNode, forEachSlot, type IncludeNode,
  isRecord, type Node, type SnippetDefinitionNode, type SnippetOrigin, type SnippetUseNode, walkLists,
} from './ast.ts'
import { DEPTH_CAP } from './inline-tables.ts'
import { derivedTextBudget } from './derived-text.ts'
import { harnessLimits } from './harness-limits.ts'
import { addFinding, type Findings, keepAuthoredList, setStandIn, standIn } from './diagnostics.ts'
import type { DiagnosticCode } from './diagnostic-codes.ts'
import { utf8Length } from './positions.ts'
import {
  AUTHORED_DEFINITIONS, carryNodeMarks, COPY_SCOPE, DEEP_VIEWS, MARKED_VIEWS, SNIPPET_BUDGETS, type SnippetBudget, SNIPPET_CARRIERS,
  SNIPPET_MARKS, SNIPPET_WRAPPERS, type SnippetCarrier, TRANSFORM_DEFINITIONS,
} from './snippet-marks.ts'
import { type CoreReader, coreWrapper, detachFallback, extensionSnippets, isExtension } from './snippet-core.ts'
import { snippetUseSpelling } from './snippets.ts'
import { FileScopes } from './source-scope.ts'
import type { ReadInline } from './written-content.ts'

/** C2-N-093: `snippet_depth` and `snippet_nodes` of data/limits.json. */
export const SNIPPET_DEPTH = 16
export const SNIPPET_NODES = 100_000

/** One winning definition, and the expanded include whose file holds it, or null for the top-level document. */
export interface SnippetEntry {
  definition: SnippetDefinitionNode
  include: IncludeNode | null
}

export { COPY_SCOPE, SNIPPET_BUDGETS, SNIPPET_CARRIERS, SNIPPET_MARKS } from './snippet-marks.ts'

/**
 * C2-N-090: the registry of the expanded tree, in document order; each later definition of a name is passed to `duplicate`.
 * `around` takes each include with the one around it.
 */
export function snippetRegistry(document: DocumentNode, duplicate?: (node: SnippetDefinitionNode) => void,
  around?: Map<IncludeNode, IncludeNode | null>): Map<string, SnippetEntry> {
  const registry = new Map<string, SnippetEntry>()
  const pending: { node: Node, include: IncludeNode | null }[] = [{ node: document, include: null }]
  for (let entry = pending.pop(); entry !== undefined; entry = pending.pop()) {
    const { node, include } = entry
    if (node.type === 'snippet_definition') {
      if (TRANSFORM_DEFINITIONS.has(node)) continue
      if (registry.has(node.name)) duplicate?.(node)
      else registry.set(node.name, { definition: node, include })
      continue
    }
    if (node.type === 'include') around?.set(node, include)
    const below = registryChildren(node, document.extensions)
    const file = node.type === 'include' ? node : include
    pushReversed(pending, below.map((child) => ({ node: child, include: file })))
  }
  return registry
}

/** An include may stand in a container. Its definitions count where it stands. */
function registryChildren(node: Node, extensions: DocumentNode['extensions']): readonly Node[] {
  const below: Node[] = []
  const enter = (nodes: readonly Node[]): void => {
    for (const child of nodes) if (!HOLDS_NO_INCLUDE.has(child.type)) below.push(child)
  }
  if (node.type === 'include' || node.type === 'document') enter(node.children ?? [])
  else forEachSlot(node, enter, undefined, extensions)
  return below
}

/** The nodes no include stands inside, which the registry does not enter. */
const HOLDS_NO_INCLUDE: ReadonlySet<string> = new Set([
  'paragraph', 'heading', 'code_block', 'comment', 'raw_block', 'thematic_break', 'line_block', 'snippet_use',
  'cell_paragraph', 'link_reference_definition', 'abbreviation_def', 'citation_definition', 'frontmatter',
])

/** Whether `document` holds a snippet use anywhere, definitions included. */
export function holdsSnippetUse(document: DocumentNode, definitions = false): boolean {
  const pending: Node[] = [document]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'snippet_use' || (definitions && node.type === 'snippet_definition')) return true
    forEachSlot(node, (nodes) => { for (const child of nodes) pending.push(child) }, undefined, document.extensions)
  }
  return false
}

const NODE_COST = 32
/** The inline nodes that render as exactly one element whose attributes the renderer writes. */
const ONE_ELEMENT: ReadonlySet<string> = new Set([
  'emphasis', 'strong', 'underline', 'strike', 'highlight', 'superscript', 'subscript', 'insert', 'delete', 'span', 'code',
  'autolink',
])
const DROPPED = new Set(['pos', 'segments'])

/**
 * Whether `node` renders as one element that can take the carriers: a link only where no note mark moves out behind
 * it, a use inside it read through its definition. A link that renders no `<a>` gets the carrier span from the renderer.
 */
function rendersAsOne(node: Node, registry: Map<string, SnippetEntry>, extensions: DocumentNode['extensions']): boolean {
  if (ONE_ELEMENT.has(node.type)) return true
  if (node.type !== 'link') return false
  const seen = new Set<string>()
  const pending: Node[] = [node]
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (next.type === 'footnote_ref' || next.type === 'inline_footnote') return false
    if (next.type === 'snippet_use') {
      const name = next.name
      const entry = registry.get(name)
      if (entry !== undefined && !seen.has(name)) {
        seen.add(name)
        for (const child of entry.definition.children) pending.push(child)
      }
      continue
    }
    forEachSlot(next, (nodes) => { for (const child of nodes) pending.push(child) }, undefined, extensions)
  }
  return true
}

const OPAQUE = new Set(['data', 'metadata', 'props', 'payload'])

/** The resolution fields of each node type (C2-A-158, AST_RESULTS), which a copy drops. */
function droppedField(node: Node, field: string): boolean {
  if (DROPPED.has(field)) return true
  const entry = AST_RESULTS.get(node.type)?.find((result) => result.field === field)
  if (entry === undefined) return false
  if (entry.when === 'reference use') return (node as { key?: string }).key !== undefined
  if (entry.when === 'derived from authored span mark') return (node as { span?: string }).span !== undefined
  return true
}

/** The bytes of every string and, inside opaque values, every key (C2-N-094). */
function opaqueBytes(value: unknown, keys: boolean): number {
  if (typeof value === 'string') return utf8Length(value)
  if (Array.isArray(value)) return value.reduce<number>((sum, item) => sum + opaqueBytes(item, keys), 0)
  if (value === null || typeof value !== 'object') return 0
  let sum = 0
  for (const [key, item] of Object.entries(value)) sum += (keys ? utf8Length(key) : 0) + opaqueBytes(item, keys)
  return sum
}

interface Copy {
  nodes: Node[]
  count: number
  bytes: number
}

function copyAttrs(copy: Copy, { classes, keyValues }: Attrs): Attrs | undefined {
  if (classes === undefined && keyValues === undefined) return undefined
  const attrs: Attrs = {}
  if (classes !== undefined) {
    attrs.classes = classes.slice()
    copy.bytes += opaqueBytes(classes, false)
  }
  if (keyValues !== undefined) attrs.keyValues = keyValues.map(([key, value]) => {
    copy.bytes += utf8Length(key) + utf8Length(value)
    return [key, value]
  })
  return attrs
}

function copyData(copy: Copy, value: Record<string, unknown>): Record<string, unknown> | undefined {
  const data = { ...value }
  const annotation = data['carve.annotation'] as Record<string, unknown> | undefined
  if (annotation !== undefined) {
    const { ids: _ids, ...rest } = annotation
    if (Object.keys(rest).length === 0) delete data['carve.annotation']
    else data['carve.annotation'] = rest
  }
  if (Object.keys(data).length === 0) return undefined
  copy.bytes += opaqueBytes(data, true)
  return structuredClone(data)
}

/**
 * C2-N-094: metadata is opaque, its keys counted, except that a node it holds, as a title, is a node of the copy
 * (C2-N-092): copied as one, without its position, and counted.
 */
function copyMetadata(copy: Copy, value: unknown, clone: Cloner): unknown {
  if (isNode(value)) return clone.node(value)
  if (holdsNodes(value)) return clone.list(value)
  if (Array.isArray(value)) return value.map((item) => copyMetadata(copy, item, clone))
  if (typeof value === 'string') copy.bytes += utf8Length(value)
  if (value === null || typeof value !== 'object') return value
  const out: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    copy.bytes += utf8Length(key)
    out[key] = copyMetadata(copy, item, clone)
  }
  return out
}

/** Copies one node, or a list whose copy can hold more or fewer nodes than it. */
interface Cloner {
  node: (node: Node) => Node
  list: (nodes: readonly Node[]) => Node[]
}

function holdsNodes(value: unknown): value is Node[] {
  return Array.isArray(value) && value.every(isNode)
}

function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && 'type' in value
}

/** The copy of one field of a node, or undefined where the copy leaves the field out. */
function copyField(copy: Copy, field: string, value: unknown, clone: Cloner): unknown {
  if (field === 'data') return copyData(copy, value as Record<string, unknown>)
  if (field === 'metadata') return copyMetadata(copy, value, clone)
  // The slots of an extension node hold nodes of the copy; the names of the slots are no string of the tree.
  if (field === 'slots') {
    const slots = value as Record<string, Node[]>
    return Object.fromEntries(Object.entries(slots).map(([name, nodes]) => [name, clone.list(nodes)]))
  }
  if (field === 'locator' && isRecord(value) && holdsNodes(value['children'])) {
    copy.bytes += opaqueBytes(value['label'], false)
    return { ...value, children: clone.list(value['children']) }
  }
  if (!OPAQUE.has(field)) {
    if (holdsNodes(value)) return clone.list(value)
    if (isNode(value)) return clone.node(value)
  }
  copy.bytes += opaqueBytes(value, OPAQUE.has(field))
  return value !== null && typeof value === 'object' ? structuredClone(value) : value
}

/**
 * C2-N-092: a copy of `nodes` with no positions, no authored ids, no annotation ids and no resolution fields, with
 * its node count and the bytes of its strings (C2-N-094). `authored` maps each copied use to the use it came from; a
 * `placed` copy stands for the nodes it came from (C2-A-173). A copy with a `core` reader goes into a fallback
 * (C2-X-022).
 */
function copyNodes(nodes: readonly Node[], authored: Map<Node, Node>, placed: boolean, core: CoreReader | null = null): Copy {
  const copy: Copy = { nodes: [], count: 0, bytes: 0 }
  const cloneNode = (node: Node, source = node): Node => {
    copy.count++
    const out: Record<string, unknown> = {}
    for (const [field, value] of Object.entries(node)) {
      if (droppedField(node, field) || value === undefined) continue
      const copied = field === 'attrs' && node.attrs !== undefined ? copyAttrs(copy, node.attrs) : copyField(copy, field, value, clone)
      if (copied !== undefined) out[field] = copied
    }
    const copied = out as unknown as Node
    if (node.type === 'snippet_use') authored.set(copied, authored.get(node) ?? standIn(node))
    if (placed) setStandIn(copied, standIn(source))
    return copied
  }
  const coreNodes = (reader: CoreReader) => (node: Node): Node | Node[] => {
    if (!isExtension(node)) return cloneNode(node)
    const wrapper = coreWrapper(node, reader)
    return wrapper === undefined ? cloneList(node.fallback ?? []) : cloneNode(wrapper, node)
  }
  const cloneList = (list: readonly Node[]): Node[] => core !== null ? list.flatMap(coreNodes(core)) : list.map((node) => cloneNode(node))
  const clone: Cloner = { node: cloneNode, list: cloneList }
  copy.nodes = cloneList(nodes)
  return copy
}

/** C2-N-094: what a copy of `node` costs. */
export function copyCost(node: Node): number {
  const { count, bytes } = copyNodes([node], new Map(), false)
  return NODE_COST * count + bytes
}

/** The settings the pass reads. */
export interface ExpandSettings {
  roundtrip: boolean
  source: string | number | undefined
  origins?: boolean
  read: ReadInline
}

interface Pass {
  deep: boolean
  registry: Map<string, SnippetEntry>
  stack: SnippetDefinitionNode[]
  depth: number
  limit: number
  total: number
  budget: SnippetBudget
  admitted: number
  findings: Findings
  authored: Map<Node, Node>
  captionSources?: Map<readonly Node[], Node[]>
  settings: ExpandSettings
  /** The `N` of the innermost expanded use the walk is in, or 0. */
  current: number
  /** The admitted copy that holds the current use, when the caller requests provenance. */
  origin: SnippetOrigin | undefined
  /** The nodes whose content a copy went into, which resolution must walk. */
  touched: Set<Node>
  /** The nodes from the document down to the list the walk is in: a copy in a link still sits in the leaf above it. */
  pending: Work[]
  ancestors: Node[]
  extensions: DocumentNode['extensions']
  /** The snippets whose copy holds an extension node, and the nodes whose fallback has its own lists for them. */
  extended: ReadonlySet<string>
  scopes: FileScopes
  /** The size of each copy that a budget refused. No budget grows, so the next use needs no copy to be refused. */
  refused: Map<SnippetDefinitionNode, Partial<Record<`${'core ' | ''}${SnippetUseNode['mode']}`, CopySize>>>
  detached: Set<Node>
}

const MESSAGES: Record<string, (name: string) => string> = {
  'snippet-unresolved': (name) => `No snippet definition carries the name ${name}; the use is written as its source text`,
  'snippet-cycle': (name) => `The snippet ${name} uses itself; the use is written as its source text`,
  'snippet-depth': (name) => `The snippet ${name} is nested deeper than the snippet depth limit; the use is written as its source text`,
  'snippet-node-budget': (name) =>
    `The copy of the snippet ${name} would pass the snippet node limit of the render; the use is written as its source text`,
}

/** Puts `nodes` in place of the use at `list[at]`. A wrapper or spelled use stands for the authored use (C2-A-173). */
function replaceUse(pass: Pass, list: Node[], at: number, use: SnippetUseNode, nodes: Node[], copied = false): void {
  if (pass.settings.origins !== true) {
    keepAuthoredList(list)
    if (!copied) for (const node of nodes) setStandIn(node, pass.authored.get(use) ?? use)
  }
  list.splice(at, 1, ...nodes)
}

/** Writes the use at `list[at]` as its source text and reports `code` at the authored use. */
function refuse(pass: Pass, list: Node[], at: number, use: SnippetUseNode, code: DiagnosticCode, message: string): void {
  const out = spelled(use)
  replaceUse(pass, list, at, use, [out])
  addFinding(pass.findings, out, { code, severity: 'warning', channel: 'render-loss', message })
}

/** C2-N-093: the use written as its source spelling; an authored use keeps its position for its finding. */
function spelled(use: SnippetUseNode): Node {
  const text: Node = { type: 'text', value: snippetUseSpelling(use.name) } as Node
  if (use.pos !== undefined) text.pos = use.pos
  if (use.mode === 'inline') {
    if (use.origin !== undefined) text.origin = use.origin
    return text
  }
  const paragraph = { type: 'paragraph', children: [text] } as unknown as Node
  if (use.pos !== undefined) paragraph.pos = use.pos
  if (use.origin !== undefined) paragraph.origin = use.origin
  return paragraph
}

/** The code of a use that is not expanded, or null where it passes all four tests (C2-N-093, C2-N-094). */
function refusal(pass: Pass, entry: SnippetEntry | undefined): 'snippet-unresolved' | 'snippet-cycle' | 'snippet-depth' | null {
  if (entry === undefined) return 'snippet-unresolved'
  if (pass.stack.includes(entry.definition)) return 'snippet-cycle'
  if (pass.stack.length + 1 > pass.depth) return 'snippet-depth'
  return null
}

interface CopySize { count: number, bytes: number }

interface Shape extends CopySize {
  fields: WrapperFields | undefined
  /** The one copy node that carries the carriers itself, or null. */
  single: Node | null
  wraps: boolean
}

type WrapperFields = Pick<SnippetDefinitionNode, 'attrs' | 'lang' | 'dir'>

/** C2-H-214: what the wrapper of a copy takes from its definition, or undefined where that has nothing to give. */
function wrapperFields({ attrs, lang, dir }: SnippetDefinitionNode): WrapperFields | undefined {
  if (attrs === undefined && lang === undefined && dir === undefined) return undefined
  const fields: WrapperFields = {}
  if (attrs !== undefined) fields.attrs = structuredClone(attrs)
  if (lang !== undefined) fields.lang = lang
  if (dir !== undefined) fields.dir = dir
  return fields
}

/** How the copy of `definition` stands at `use`: on its own, or in a wrapper, with its count and bytes (C2-N-094). */
function shapeOf(pass: Pass, use: SnippetUseNode, definition: SnippetDefinitionNode, copy: Copy): Shape {
  const fields = wrapperFields(definition)
  // C2-H-215: under roundtrip a copy that renders as one element carries the carriers itself; any other gets a span.
  const single = use.mode === 'inline' && fields === undefined && pass.settings.roundtrip && copy.nodes.length === 1 &&
    rendersAsOne(copy.nodes[0]!, pass.registry, pass.extensions) ? copy.nodes[0]! : null
  const wraps = use.mode === 'block' || fields !== undefined || (pass.settings.roundtrip && single === null)
  const bytes = copy.bytes + (wraps ? wrapperBytes(use, fields) : 0)
  return { fields, single, wraps, count: copy.count + (wraps ? 1 : 0), bytes }
}

function wrapperBytes(use: SnippetUseNode, fields: WrapperFields | undefined): number {
  let bytes = utf8Length(use.mode === 'block' ? 'paragraph' : 'span') + opaqueBytes(fields?.attrs?.classes, false) +
    utf8Length(fields?.lang ?? '') + utf8Length(fields?.dir ?? '')
  for (const pair of fields?.attrs?.keyValues ?? []) bytes += utf8Length(pair[0]) + utf8Length(pair[1])
  return bytes
}

/** Whether the node and text budgets admit the copy; where not, the use is refused in place (C2-N-094, C2-H-201). */
function admits(pass: Pass, list: Node[], at: number, use: SnippetUseNode, shape: CopySize): boolean {
  if (pass.total + shape.count > pass.limit) {
    refuse(pass, list, at, use, 'snippet-node-budget', MESSAGES['snippet-node-budget']!(use.name))
    return false
  }
  const cost = NODE_COST * shape.count + shape.bytes
  if (cost <= pass.budget.left) {
    pass.total += shape.count
    pass.budget.left -= cost
    return true
  }
  if (pass.budget.reported) {
    replaceUse(pass, list, at, use, [spelled(use)])
  } else {
    pass.budget.reported = true
    refuse(pass, list, at, use, 'derived-text-budget',
      `Wrote a snippet use as its source text: the derived text of this render reached its budget of ${pass.budget.budget} bytes`)
  }
  return false
}

/** The nodes that stand in place of `use`, the carriers set on the node that holds them. */
function placedNodes(pass: Pass, use: SnippetUseNode, entry: SnippetEntry, copy: Copy, shape: Shape, n: number): Node[] {
  const carrier: SnippetCarrier = { n, mode: use.mode, name: use.name, include: entry.include !== null,
    carrierOnly: use.mode === 'inline' && shape.fields === undefined }
  if (!shape.wraps) {
    if (shape.single !== null) SNIPPET_CARRIERS.set(shape.single, carrier)
    return copy.nodes
  }
  const wrapper = { type: use.mode === 'block' ? 'paragraph' : 'span', children: copy.nodes } as unknown as Node
  // C2-H-214: the paragraph of a block use is the use's own element and carries its line; the copy has no position.
  if (use.mode === 'block' && use.pos !== undefined) wrapper.pos = use.pos
  Object.assign(wrapper, shape.fields)
  if (pass.settings.roundtrip) SNIPPET_CARRIERS.set(wrapper, carrier)
  if (use.mode === 'inline' && shape.fields !== undefined && shape.fields.attrs === undefined) SNIPPET_WRAPPERS.add(wrapper)
  return [wrapper]
}

/** Adds C2-A-223 provenance after the budget has admitted the copy. */
function markCopyOrigins(pass: Pass, use: SnippetUseNode, placed: Node[]): SnippetOrigin | undefined {
  const outer = pass.origin
  const origin: SnippetOrigin = { kind: 'snippet', name: use.name, use: (pass.authored.get(use) ?? use).pos ?? null }
  if (outer !== undefined) origin.parent = outer
  for (const node of placed) node.origin = origin
  pass.origin = origin
  return outer
}

/** A slot cursor counts unvisited siblings from the end, so an inline splice never invalidates it. */
interface Cursor {
  list: Node[]
  remaining: number
  trailing: number
  /** Whether the list stands in the fallback of an extension, which holds core content only (C2-X-022). */
  core: boolean
}

type Work = Cursor | (() => void)

function expandUse(pass: Pass, { list, core }: Cursor, at: number, use: SnippetUseNode): void {
  const entry = pass.registry.get(use.name)
  const code = refusal(pass, entry)
  if (code !== null) {
    refuse(pass, list, at, use, code, MESSAGES[code]!(use.name))
    return
  }
  const accepted = entry!
  const definition = accepted.definition
  const kind = `${core ? 'core ' : ''}${use.mode}` as const
  const known = pass.refused.get(definition)?.[kind]
  if (known !== undefined && !admits(pass, list, at, use, known)) return
  const copy = copyNodes(definition.children, pass.authored, pass.settings.origins !== true,
    core && pass.extended.has(use.name) ? { scope: pass.scopes.of(accepted.include), read: pass.settings.read } : null)
  const shape = shapeOf(pass, use, definition, copy)
  if (!admits(pass, list, at, use, shape)) {
    pass.refused.set(definition, { ...pass.refused.get(definition), [kind]: shape })
    return
  }
  const n = ++pass.admitted
  const placed = placedNodes(pass, use, accepted, copy, shape, n)
  const outerOrigin = pass.settings.origins === true ? markCopyOrigins(pass, use, placed) : undefined
  for (const node of placed) COPY_SCOPE.set(node, accepted.include)
  // An already touched ancestor has had its own ancestors marked too.
  for (let i = pass.ancestors.length - 1; i >= 0; i--) {
    const ancestor = pass.ancestors[i]!
    if (pass.touched.has(ancestor)) break
    pass.touched.add(ancestor)
  }
  for (const node of placed) pass.touched.add(node)
  replaceUse(pass, list, at, use, placed, !shape.wraps)
  pass.stack.push(definition)
  const outer = pass.current
  pass.current = n
  pass.pending.push(() => {
    pass.current = outer
    pass.origin = outerOrigin
    pass.stack.pop()
  })
  // Visit the actual replacement in its slot, including any wrapper. Nested uses can splice it again.
  pass.pending.push({ list, remaining: placed.length, trailing: list.length - at - placed.length, core })
}

/** A transform may remove the child. Keep the matched fallback use expanded without charging it twice. */
function mirrorCaptionUse(pass: Pass, list: Node[], at: number, use: SnippetUseNode, length: number): void {
  const source = pass.captionSources?.get(list)
  const original = pass.authored.get(use)
  if (source === undefined || original === undefined || source[at] !== original) return
  const placed = list.slice(at, at + length)
  const fallback = pass.deep ? cloneExpanded(placed) : cloneTree(placed)
  carryNodeMarks(placed, fallback)
  // Refused uses retain the authored range. An admitted copy carries its definition scope instead.
  if (length === 1 && fallback[0]?.type === 'text' && !COPY_SCOPE.has(fallback[0]) && original.pos !== undefined) {
    fallback[0].pos = original.pos
  }
  keepAuthoredList(source)
  source.splice(at, 1, ...fallback)
}

/** C2-N-073: a caption copy has no positions. Locate its uses in the authored caption. */
function matchCaptionUses(pass: Pass, source: Node, copy: Node): void {
  if (source.type !== copy.type) return
  if (source.type === 'snippet_use' && copy.type === 'snippet_use' && source.name === copy.name) {
    pass.authored.set(copy, source)
    return
  }
  const slots = new Map<string, readonly Node[]>()
  forEachSlot(source, (nodes, step) => { slots.set(step, nodes) }, undefined, pass.extensions)
  forEachSlot(copy, (nodes, step) => {
    const originals = slots.get(step)
    if (originals === undefined) return
    if (nodes.some((child) => child.type === 'snippet_use')) {
      pass.captionSources ??= new Map()
      pass.captionSources.set(nodes, originals as Node[])
    }
    nodes.forEach((child, index) => {
      const original = originals[index]
      if (original !== undefined) matchCaptionUses(pass, original, child)
    })
  }, undefined, pass.extensions)
}

/** C2-X-022: no copy shares lists, so only a node the view held before the pass needs this. */
function detach(pass: Pass, node: Node | undefined): void {
  if (node === undefined || pass.extended.size === 0 || pass.current !== 0 || !isExtension(node) || pass.detached.has(node)) return
  pass.detached.add(node)
  detachFallback(node, pass.extended)
}

function enterNode(pass: Pass, node: Node, core: boolean): void {
  detach(pass, node)
  // A link's note moves out of a use only where the link stands outside that copy (C2-H-215).
  if (pass.current !== 0 && (node.type === 'footnote_ref' || node.type === 'inline_footnote' || node.type === 'link')) {
    SNIPPET_MARKS.set(node, pass.current)
  }
  // C2-N-074: only the child caption consumes the expansion budget.
  const mirrored = node.type === 'include' && node.caption !== undefined && node.children !== undefined
  if (mirrored) {
    const child = node.children?.[0]
    detach(pass, child)
    const copy = child === undefined ? undefined : captionOf(child)
    if (copy !== undefined && node.caption !== undefined) matchCaptionUses(pass, node.caption, copy)
  }
  const slots: Cursor[] = []
  forEachSlot(node, (nodes, step) => {
    if (mirrored && step === 'caption') return
    if (nodes.length > 0) slots.push({ list: nodes as Node[], remaining: nodes.length, trailing: 0,
      core: core || step === 'fallback' })
  }, undefined, pass.extensions)
  if (slots.length === 0) return
  pass.ancestors.push(node)
  if (pass.ancestors.length > DEPTH_CAP) pass.deep = true
  pass.pending.push(() => { pass.ancestors.pop() })
  pushReversed(pass.pending, slots)
}

/** C2-N-091: finish each admitted copy before resuming the surrounding slot. */
function walkView(pass: Pass, document: DocumentNode): void {
  enterNode(pass, document, false)
  for (let work = pass.pending.pop(); work !== undefined; work = pass.pending.pop()) {
    if (typeof work === 'function') { work(); continue }
    const { list, remaining, trailing } = work
    if (remaining === 0) continue
    const at = list.length - trailing - remaining
    const node = list[at]!
    if (--work.remaining > 0) pass.pending.push(work)
    if (node.type === 'snippet_use') {
      if (pass.captionSources?.has(list)) {
        const after = list.length - at - 1
        pass.pending.push(() => mirrorCaptionUse(pass, list, at, node, list.length - at - after))
      }
      expandUse(pass, work, at, node)
    } else if (node.type !== 'snippet_definition') enterNode(pass, node, work.core)
  }
}

/**
 * C2-N-091: expands the snippet uses of `document` in place, which must be the render's own tree. The findings go
 * to `findings`; the budget left goes on in the renderer (C2-H-201).
 */
export function expandSnippets(document: DocumentNode, findings: Findings, settings: ExpandSettings,
  budgetOf: DocumentNode = document): Set<Node> {
  const around = new Map<IncludeNode, IncludeNode | null>()
  const registry = snippetRegistry(document, undefined, around)
  const budget = derivedTextBudget(budgetOf, settings.source)
  const pass: Pass = {
    registry, deep: false, stack: [],
    depth: harnessLimits()?.snippetDepth ?? SNIPPET_DEPTH, limit: harnessLimits()?.snippetNodes ?? SNIPPET_NODES,
    total: 0, budget: { budget, left: budget, reported: false }, admitted: 0, findings, authored: new Map(), settings, current: 0,
    extensions: document.extensions, touched: new Set(), ancestors: [], pending: [], origin: undefined,
    extended: extensionSnippets([...registry.values()].map((entry) => entry.definition)),
    scopes: new FileScopes(document, around),
    refused: new Map(),
    detached: new Set(),
  }
  walkView(pass, document)
  if (pass.deep) DEEP_VIEWS.add(document)
  SNIPPET_BUDGETS.set(document, pass.budget)
  return pass.touched
}

/**
 * C2-N-095: marks the definitions of the view the transforms receive, so a definition a transform adds is told apart.
 * `snippets` is false for a parsed tree that holds no snippet node.
 */
export function markDefinitions(document: DocumentNode, snippets = true): void {
  MARKED_VIEWS.add(document)
  if (!snippets) return
  const registry = snippetRegistry(document, (node) => AUTHORED_DEFINITIONS.add(node))
  for (const entry of registry.values()) AUTHORED_DEFINITIONS.add(entry.definition)
}

/**
 * C2-N-095: in a view a document transform returned, a snippet use is written as its source text and a snippet
 * definition the transform added enters no registry; each reports `snippet-unexpanded-transform`. A definition the
 * transform received and kept, edited or not, is no finding.
 */
export function refuseTransformSnippets(view: DocumentNode, findings: Findings): void {
  const message = 'A document transform inserted a snippet node, which is not expanded'
  walkLists({ type: 'document', astVersion: view.astVersion, children: view.children }, (list, at, parent) => {
    const node = list[at]!
    if (node.type === 'snippet_use') {
      const out = spelled(node)
      list[at] = out
      addFinding(findings, out, { code: 'snippet-unexpanded-transform', severity: 'warning', channel: 'render-loss', message })
      return false
    }
    if (node.type !== 'snippet_definition') return true
    const top = list === view.children || parent.type === 'include'
    if (!top || !AUTHORED_DEFINITIONS.has(node)) {
      TRANSFORM_DEFINITIONS.add(node)
      addFinding(findings, node, { code: 'snippet-unexpanded-transform', severity: 'warning', channel: 'render-loss', message })
    }
    return false
  }, view.extensions, true)
}

/** Whether `document` holds a snippet use or a snippet definition. */
export function holdsSnippetNode(document: DocumentNode): boolean {
  return holdsSnippetUse(document, true)
}
