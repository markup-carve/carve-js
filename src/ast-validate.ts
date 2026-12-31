// The reader side of contract 3.0 (C2-A-167 to C2-A-171): a tree that the tree document refuses
// fails with a typed error that names what was wrong and the path of the node. This module holds the walk over the
// nodes; the node table, the value checks, the data checks, the cross-field invariants and the reference checks are
// in the ast-validate-*.ts modules.
import { AST_VERSION, type DocumentNode, type HeadingNode, INLINE_PARENTS, isRecord, pointerKey } from './ast.ts'
import { utf8Length } from './positions.ts'
import { INCLUDE_DEPTH } from './include-tables.ts'
import { MAX_DEPTH } from './state.ts'
import { DEPTH_CAP } from './inline-tables.ts'
import { type ExtensionDefinition, type ExtensionSlot } from './extensions/types.ts'
import {
  checkAttrs, checkHeaderIds, checkInvalid, checkMarker, checkOptions, checkPosition, checkScalar, checkStages, checkStrings, checkTask,
  checkVersion, declaredNames, fail, type Fields, requireArray, requireString, sourcePositions, type TreeFacts, validSlotName, type Value,
  type Walk,
} from './ast-validate-values.ts'
import {
  allows, BLOCKS, BLOCKS_CORE, type Content, INLINE_SLOTS, INLINES, INLINES_CORE, MAX_TREE_DEPTH, OPTIONAL_CONTENT, type Rule, ruleFields,
  RULES,
} from './ast-validate-schema.ts'
import {
  checkData, checkExtensions, checkNodeBounds, checkObject, checkPayload, checkResources, checkSource, MAX_FALLBACK_DEPTH,
} from './ast-validate-data.ts'
import {
  addReference, type AnnotationRangeSidecar, checkAnnotations, checkCellReferences, checkIdentityDuplicates, checkRangeOffsets,
  checkReferences, checkSnippet,
} from './ast-validate-references.ts'
import { checkDependencies, readerDefinition } from './ast-validate-invariants.ts'
export { CarveTreeError, type TreeErrorReason } from './tree-error.ts'
export { type Content, MAX_TREE_DEPTH, NODE_TABLE, type Rule } from './ast-validate-schema.ts'
export { isClaimableName } from './ast-validate-invariants.ts'
export { type AnnotationRangeSidecar } from './ast-validate-references.ts'

function checkBibliography(value: Value, path: string, walk: Walk): void {
  if (!isRecord(value)) fail(path, 'bibliography is not an object')
  for (const [name, item] of Object.entries(value)) {
    const at = `${path}/${name}`
    if (name === 'title' || name === 'containerTitle') checkList(item, at, 'inlines', walk)
    else if (name === 'authors') checkStrings(item, at)
    else if (name === 'issued' || name === 'doi' || name === 'url') requireString(item, at)
    else fail(at, 'not a field of bibliography')
  }
}

function checkMetadataFields(value: Value, path: string, walk: Walk, depth: number): void {
  if (!isRecord(value)) fail(path, 'metadata fields is not a map')
  for (const [name, item] of Object.entries(value)) {
    const at = `${path}/${pointerKey(name)}`
    if (name === '') fail(at, 'empty metadata field name')
    if (++walk.tree.metadataFields > 256) fail(at, 'more than 256 named metadata fields', 'reader-check')
    checkMetadataValue(item, at, walk, depth)
  }
}

function checkMetadataValue(value: Value, path: string, walk: Walk, depth: number): void {
  if (depth > 64) fail(path, 'metadata values are nested deeper than 64 levels', 'too-deep')
  if (!isRecord(value)) fail(path, 'not a metadata value')
  for (const name of Object.keys(value)) if (name !== 'kind' && name !== 'value') fail(`${path}/${name}`, 'unknown metadata value field')
  if (value['kind'] === undefined || value['value'] === undefined) fail(path, 'metadata value needs kind and value')
  checkMetadataPayload(value['kind'], value['value'], path, walk, depth)
}

function checkMetadataPayload(kind: Value, item: Value, path: string, walk: Walk, depth: number): void {
  const at = `${path}/value`
  if (typeof kind !== 'string') fail(`${path}/kind`, 'unknown metadata value kind')
  switch (kind) {
    case 'string': requireString(item, at); break
    case 'boolean': if (typeof item !== 'boolean') fail(at, 'not a boolean'); break
    case 'number': if (typeof item !== 'number' || !Number.isFinite(item)) fail(at, 'not a finite number'); break
    case 'inlines': checkList(item, at, 'inlines', walk); break
    case 'blocks': checkList(item, at, 'blocks', walk); break
    case 'list': requireArray(item, at).forEach((entry, index) => checkMetadataValue(entry, `${at}/${index}`, walk, depth + 1)); break
    case 'map': checkMetadataFields(item, at, walk, depth + 1); break
    default: fail(`${path}/kind`, 'unknown metadata value kind')
  }
}

function checkHeaderFooter(value: Value, path: string, walk: Walk): void {
  requireArray(value, path).forEach((entry, index) => {
    const place = `${path}/${index}`
    if (!isRecord(entry)) fail(place, 'not a header or footer')
    for (const key of Object.keys(entry)) if (key !== 'placement' && key !== 'children') fail(`${place}/${key}`, 'unknown field')
    const placement = entry['placement']
    if (placement !== 'default' && placement !== 'first' && placement !== 'even') fail(`${place}/placement`, 'invalid placement')
    checkList(entry['children'], `${place}/children`, 'blocks', walk)
  })
}

function checkRootMetadataField(name: string, item: Value, path: string, walk: Walk): void {
  if (name === 'abstract') checkList(item, path, 'blocks', walk)
  else if (name === 'keywords') checkStrings(item, path)
  else if (name === 'fields') checkMetadataFields(item, path, walk, 1)
  else if (name === 'headers' || name === 'footers') checkHeaderFooter(item, path, walk)
  else fail(path, 'not a field of metadata')
}

/** C2-A-030, C2-A-121: metadata has only its typed fields and node-bearing slots. */
function checkMetadata(value: Value, path: string, walk: Walk): void {
  if (!isRecord(value)) fail(path, 'metadata is not an object')
  for (const [name, item] of Object.entries(value)) {
    const at = `${path}/${name}`
    if (name === 'title' || name === 'subtitle') checkList(item, at, 'inlines', walk)
    else if (name === 'authors') checkStrings(item, at)
    else if (name === 'date') requireString(item, at)
    else if (name === 'bibliography') checkBibliography(item, at, walk)
    else if (path === '/metadata') checkRootMetadataField(name, item, at, walk)
    else fail(at, 'not a field of metadata')
  }
}

function checkLocator(value: Value, path: string, walk: Walk): void {
  if (!isRecord(value)) fail(path, 'locator is not an object')
  for (const name of Object.keys(value)) if (name !== 'label' && name !== 'children') fail(`${path}/${name}`, 'not a field of locator')
  if (value['label'] !== undefined) requireString(value['label'], `${path}/label`)
  checkList(value['children'], `${path}/children`, 'inlines', walk)
}

// C2-B-190, C2-I-118: the containers a block pass opens one each, and the inline nodes that each take an inline level.
const BLOCK_LEVELS: ReadonlySet<string> = new Set([
  'block_quote', 'list', 'list_item', 'definition_list', 'div', 'admonition', 'directive', 'footnote',
  'definition_description', 'figure_group',
  'block_extension',
])
const CONTENT_HOLDERS: ReadonlySet<string> = new Set([
  'paragraph', 'heading', 'definition_term', 'cell_paragraph', 'line', 'citation_definition', 'snippet_definition',
  'leaf_extension',
])
const INLINE_LEVELS: ReadonlySet<string> = new Set(
  INLINE_PARENTS.filter((type) => !CONTENT_HOLDERS.has(type)),
)

/** C2-A-171: the open blocks and inline levels at a node of type `type` below `blocks` and `inlines`. */
export function nodeLevels(type: string, blocks: number, inlines: number): [number, number] {
  if (BLOCK_LEVELS.has(type)) return [blocks + 1, 0]
  if (CONTENT_HOLDERS.has(type)) return [blocks, 0]
  return INLINE_LEVELS.has(type) ? [blocks, inlines + 1] : [blocks, inlines]
}

/** How many contents snippet copies may nest in the tree of `walk` (C2-N-093), 1 without them. */
function contentsOf(walk: Walk): number {
  return walk.tree.copies?.contents ?? 1
}

/** C2-A-171: whether the levels are deeper than the parser makes, for `contents` contents nested in one another. */
export function beyondParserLevels([blocks, inlines]: readonly [number, number], contents = 1): boolean {
  return blocks > MAX_DEPTH || inlines > DEPTH_CAP * contents
}

/** C2-A-171: refuses a node deeper than the parser makes, by the levels of each kind, counted within its file. */
function levels(walk: Walk, type: string, path: string): Walk {
  const [blocks, inlines] = nodeLevels(type, walk.blocks ?? 0, walk.inlines ?? 0)
  if (beyondParserLevels([blocks, inlines], contentsOf(walk))) {
    fail(path, 'the tree is nested deeper than a parser can produce', 'too-deep')
  }
  return { depth: walk.depth, fallbacks: walk.fallbacks, qualified: walk.qualified, coreFallback: walk.coreFallback,
    tree: walk.tree, parent: walk.parent, blocks, inlines, files: walk.files ?? 0 }
}

type FieldCheck = (value: Value, path: string, walk: Walk, node: Fields) => void

function nodeList(content: Content): FieldCheck {
  return (value, path, walk) => checkList(value, path, content, walk)
}

function checkTitle(value: Value, path: string, walk: Walk): void {
  checkList(value, path, 'inlines', walk)
}

function checkSlots(value: Value, path: string, walk: Walk, node: Fields): void {
  if (!isRecord(value)) fail(path, 'slots is not an object', 'invalid-extension')
  const name = String(node['name'])
  const definition = readerDefinition(walk, node)
  const declaration = walk.tree.declarations.get(name)
  for (const slotName of Object.keys(value)) if (validSlotName(slotName) && declaration !== undefined &&
    !declaration.slots.includes(slotName)) {
    fail(`${path}/${pointerKey(slotName)}`, 'slot absent from extension declaration', 'invalid-extension')
  }
  for (const [slotName, slot] of Object.entries(value)) checkSlot(slotName, slot, path, walk, node, definition)
}

function checkSlot(name: string, slot: Value, path: string, walk: Walk, node: Fields,
  definition: ExtensionDefinition | undefined): void {
  const at = `${path}/${pointerKey(name)}`
  if (!validSlotName(name)) fail(at, 'not a lowercase slot name', 'invalid-extension')
  const rule = definition !== undefined && Object.hasOwn(definition.slots, name) ? definition.slots[name] : undefined
  if (definition !== undefined && rule === undefined) fail(at, 'unknown extension slot', 'invalid-extension')
  const content = rule === undefined ? unknownSlotContent(node) : slotContent(rule)
  checkList(slot, at, content, walk, { name: String(node['name']), slot: name })
  if (rule?.minItems !== undefined && Array.isArray(slot) && slot.length < rule.minItems) fail(at, 'too few slot items',
    'invalid-extension')
  if (rule?.name !== undefined && Array.isArray(slot)) {
    const wrong = slot.findIndex((item) => !isRecord(item) || item['name'] !== rule.name)
    if (wrong >= 0) fail(`${at}/${wrong}`, 'wrong extension in slot', 'invalid-extension')
  }
}

function unknownSlotContent(node: Fields): Content {
  if (String(node['name']).includes('.')) return [...BLOCKS, ...INLINES]
  return node['type'] === 'block_extension' ? 'blocks' : 'inlines'
}

function slotContent(rule: ExtensionSlot): Content {
  if (rule.kind === 'block') return 'blocks'
  if (rule.kind === 'inline') return 'inlines'
  return [rule.kind]
}

const FIELD_CHECKS = new Map<string, FieldCheck>([
  ['id', (value, path, walk) => {
    if (typeof value !== 'string' || value.length === 0) fail(path, 'not a nonempty string')
    walk.tree.nodeIds = true
  }],
  ['pos', checkPosition],
  ['segments', (value, path, walk) => requireArray(value, path).forEach((range, index) => checkPosition(range, `${path}/${index}`, walk))],
  ['data', checkData],
  ['metadata', checkMetadata],
  ['props', checkObject],
  ['source', checkSource],
  ['marker', checkMarker],
  ['task', checkTask],
  ['options', checkOptions],
  ['invalid', checkInvalid],
  ['locator', checkLocator],
  ['longDescription', nodeList('blocks')],
  ['headerIds', checkHeaderIds],
  ['title', checkTitle],
  ['caption', (value, path, walk, node) => {
    // C2-A-082: a paragraph takes a caption only as a block image or a math block.
    if (node['type'] === 'paragraph' && node['role'] !== 'image' && node['role'] !== 'math') {
      fail(path, 'a caption needs a paragraph whose role is image or math', 'reader-check')
    }
    checkNode(value, path, ['caption'], walk)
  }],
  ['fallback', (value, path, walk, node) => {
    const qualified = typeof node['name'] === 'string' && node['name'].includes('.')
    const inner: Walk = { ...walk, coreFallback: walk.coreFallback || qualified }
    const block = node['type'] === 'block_extension'
    const allowed = qualified ? block ? BLOCKS_CORE : INLINES_CORE : block ? BLOCKS : INLINES
    checkList(value, path, allowed, inner)
  }],
  ['columns', nodeList(['table_column'])],
  ['pairs', nodeList(['ruby_pair'])],
  ['slots', checkSlots],
  ['stages', checkStages],
  ['resources', checkResources],
  ['extensions', checkExtensions],
  ['payload', checkPayload],
  ['resourceIds', (value, path, walk) => requireArray(value, path).forEach((id, index) => addReference(id, `${path}/${index}`, walk))],
])
for (const name of INLINE_SLOTS) FIELD_CHECKS.set(name, nodeList('inlines'))

function allowedTypes(content: Content): readonly string[] {
  if (content === 'blocks') return BLOCKS
  return content === 'inlines' ? INLINES : content === 'none' ? [] : content
}

function checkList(value: Value, path: string, content: Content, walk: Walk, parent?: Walk['parent']): void {
  const allowed = allowedTypes(content)
  // One shape for every walk keeps the checks monomorphic; an absent field reads as undefined either way.
  const inner: Walk = { depth: walk.depth + 1, fallbacks: walk.fallbacks, qualified: walk.qualified,
    coreFallback: walk.coreFallback, tree: walk.tree, parent, blocks: walk.blocks ?? 0, inlines: walk.inlines ?? 0,
    files: walk.files ?? 0 }
  const children = requireArray(value, path)
  // A view with nested copies is deeper than the call stack. A list behind one that was put off waits too, for the order.
  if (walk.tree.pending.length > 0 || (walk.tree.copies !== undefined && inner.depth % DEPTH_CAP === 0)) {
    putOffRest(children, path, allowed, inner, 0)
    return
  }
  checkChildren(children, path, allowed, inner)
}

/** Apart from the loop of `checkChildren`, which would allocate its index for a closure. */
function putOffRest(children: readonly Value[], path: string, allowed: readonly string[], inner: Walk, from: number): void {
  inner.tree.pending.push(() => { checkChildren(children, path, allowed, inner, from) })
}

/** The dependencies read the children, so they wait for the check of those that were put off. */
function putOffDependencies(value: Fields, type: string, path: string, current: Walk): void {
  current.tree.pending.push(() => { checkDependencies(value, type, path, current) })
}

function checkChildren(children: readonly Value[], path: string, allowed: readonly string[], inner: Walk, from = 0): void {
  const { pending } = inner.tree
  for (let index = from; index < children.length; index++) {
    const child = children[index]
    if (child === undefined && !(index in children)) continue
    checkNode(child, `${path}/${index}`, allowed, inner)
    if (pending.length > 0 && index + 1 < children.length) {
      putOffRest(children, path, allowed, inner, index + 1)
      return
    }
  }
}

/** C2-A-028, C2-A-167: nodes are closed. C2-A-139: a field that is absent is left out; it is never null. */
function checkField(node: Fields, type: string, rule: Rule, name: string, path: string, walk: Walk): void {
  const value = node[name]
  const at = `${path}/${name}`
  if (!ruleFields(rule, type).has(name)) fail(at, `not a field of ${type}`, 'unknown-field')
  if (value === null || value === undefined) fail(at, 'a field without a value')
  if (name === 'attrs') checkAttrs(value, at, type === 'span')
  else if (!checkScalar(type, name, value, at)) FIELD_CHECKS.get(name)?.(value, at, walk, node)
  // C2-A-131: an image names a resource by its id; the string check above holds for it.
  if (name === 'resourceId') addReference(value, at, walk)
}

function checkFields(node: Fields, type: string, rule: Rule, path: string, walk: Walk): void {
  const [content, required] = rule
  for (const name of required) if (node[name] === undefined) fail(`${path}/${name}`, 'a required field is missing')
  for (const name of Object.keys(node)) if (name !== 'type' && name !== 'children') checkField(node, type, rule, name, path, walk)
  if (content !== 'none') checkList(node['children'], `${path}/children`, content, walk)
  else if (node['children'] !== undefined) checkOptionalChildren(node, type, path, walk)
}

/** C2-N-017, C2-A-049, C2-A-171: the children of an expanded include are counted from level 0 again, in their own file. */
function checkOptionalChildren(node: Fields, type: string, path: string, walk: Walk): void {
  const content = OPTIONAL_CONTENT.get(type)
  if (content === undefined) fail(`${path}/children`, `${type} holds no children`)
  if (node['file'] === undefined) fail(`${path}/file`, 'an expanded include names its file')
  const files = (walk.files ?? 0) + 1
  if (files > INCLUDE_DEPTH) fail(path, `more than ${INCLUDE_DEPTH} included files are nested`, 'too-deep')
  // Each file may be as deep as the limits allow, so a chain of includes is deeper than the call stack.
  walk.tree.pending.push(() => {
    checkList(node['children'], `${path}/children`, content, { ...walk, depth: -1, blocks: 0, inlines: 0, files })
  })
}

function checkQualifiedDepth(current: Walk, value: Fields, type: string, path: string): void {
  if ((type !== 'block_extension' && type !== 'inline_extension') ||
    typeof value['name'] !== 'string' || !value['name'].includes('.')) return
  current.qualified = (current.qualified ?? 0) + 1
  if (current.qualified > 32 * contentsOf(current)) {
    fail(path, 'qualified extensions are nested deeper than 32 nodes', 'too-deep')
  }
}

/** C2-X-030: an unqualified inline extension is its own fallback, so its children are the nesting path. */
function checkFallbackDepth(current: Walk, value: Fields, type: string, path: string): void {
  if (type !== 'inline_extension' || typeof value['name'] !== 'string' || value['name'].includes('.')) return
  if (++current.fallbacks > MAX_FALLBACK_DEPTH * contentsOf(current)) {
    fail(path, 'fallbacks are nested deeper than 32 unqualified inline extension nodes', 'invalid-extension')
  }
}

function checkNode(value: Value, path: string, allowed: readonly string[], walk: Walk): void {
  if (walk.depth > MAX_TREE_DEPTH + DEPTH_CAP * (contentsOf(walk) - 1)) {
    fail(path, 'the tree is nested deeper than a parser can produce', 'too-deep')
  }
  if (!isRecord(value)) fail(path, 'not a node', 'invalid-value')
  const type = value['type']
  if (typeof type !== 'string') fail(path, 'a node without a type', 'invalid-value')
  const rule = RULES.get(type)
  // C2-A-018, C2-A-050: no other core type, the three retired ones included.
  if (rule === undefined) fail(path, `unknown node type ${type}`, 'unknown-node-type')
  // C2-A-051, C2-A-052: a type that exists only in its container is refused anywhere else.
  if (!allows(allowed, type)) fail(path, `${type} does not stand here`, 'misplaced-node')
  if (walk.coreFallback && (type === 'inline_extension' || type === 'block_extension')) {
    fail(path, 'qualified fallback contains an extension node', 'invalid-extension')
  }
  const current: Walk = levels(walk, type, path)
  checkQualifiedDepth(current, value, type, path)
  checkFallbackDepth(current, value, type, path)
  checkFields(value, type, rule, path, current)
  if (walk.tree.pending.length > 0) putOffDependencies(value, type, path, current)
  else checkDependencies(value, type, path, current)
  TYPE_CHECKS.get(type)?.(value, type, path, allowed, walk)
  checkNodeBounds(value, path, walk)
}

type TypeCheck = (value: Fields, type: string, path: string, allowed: readonly string[], walk: Walk) => void

/** The checks one node type adds beyond its row. */
const TYPE_CHECKS: ReadonlyMap<string, TypeCheck> = new Map([
  ['table_cell', (value, _type, path, _allowed, walk) => { checkCellReferences(value, path, walk) }],
  ['snippet_use', checkSnippet],
  ['snippet_definition', checkSnippet],
  ['heading', (value, _type, _path, _allowed, walk) => { walk.tree.headings?.push(value) }],
])

const ENVELOPE_FIELDS = ['astVersion', 'document', 'vocabulary', 'extensions']

/**
 * C2-A-012 to C2-A-019: refuses an envelope whose own fields a reader may not accept: a version it does not
 * read, an unknown required extension, or a field the envelope does not have. The tree inside is checked apart.
 */
export function validateEnvelope(envelope: Readonly<Record<string, unknown>>, extensions: readonly ExtensionDefinition[] = []): void {
  for (const name of Object.keys(envelope)) {
    if (!ENVELOPE_FIELDS.includes(name)) fail(`/${name}`, 'not a field of the envelope', 'invalid-envelope')
  }
  if (envelope['astVersion'] === undefined) fail('/astVersion', 'a required field is missing', 'invalid-envelope')
  checkVersion(envelope['astVersion'], '/astVersion')
  const document = envelope['document']
  if (isRecord(document) && document['astVersion'] !== envelope['astVersion']) {
    fail('/document/astVersion', 'the document and envelope versions differ', 'invalid-envelope')
  }
  if (envelope['vocabulary'] !== undefined) checkObject(envelope['vocabulary'], '/vocabulary')
  if (envelope['extensions'] !== undefined) {
    const tree: TreeFacts = { pending: [],
      resourceReferences: 0, metadataFields: 0, annotationIds: new Map(), references: [], declarations: new Map(),
      registry: new Map(extensions.map((entry) => [entry.name, entry])), headerIds: new Set(),
      headerReferences: [], sourcePositions: undefined }
    checkExtensions(envelope['extensions'], '/extensions', { depth: 0, fallbacks: 0, tree })
  }
}

function combinedDeclarations(document: Fields, envelope?: Readonly<Record<string, unknown>>):
  [string, { version: string, required: boolean, slots: readonly string[] }][] {
  const root = declaredNames(document['extensions'])
  const outside = declaredNames(envelope?.['extensions'])
  for (const [name, outer] of outside) {
    const inner = root.find(([candidate]) => candidate === name)?.[1]
    if (inner !== undefined && (inner.version !== outer.version || inner.required !== outer.required ||
      inner.slots.length !== outer.slots.length || inner.slots.some((slot, index) => slot !== outer.slots[index]))) {
      fail('/extensions', `the root and envelope declarations of ${name} differ`, 'invalid-extension')
    }
  }
  return [...root, ...outside]
}

/** The checks that a deep tree put off, in document order. What a check puts off itself stands before the rest. */
function checkPending({ pending }: TreeFacts): void {
  const waiting: (() => void)[] = []
  do {
    for (let check = pending.pop(); check !== undefined; check = pending.pop()) waiting.push(check)
    waiting.pop()?.()
  } while (waiting.length > 0 || pending.length > 0)
}

function checkRoot(document: Fields, tree: TreeFacts, contents: number): void {
  if (contents > 1) tree.copies = { contents }
  checkFields(document, 'document', RULES.get('document')!, '', { depth: 0, fallbacks: 0, tree })
  checkPending(tree)
}

/** Refuses `document` unless it is a tree of contract 3.0. `contents` above 1 admits a view with snippet copies nested that deep. */
export function validateTree(
  document: unknown, envelope?: Readonly<Record<string, unknown>>, source?: string,
  extensions: readonly ExtensionDefinition[] = [],
  annotations?: AnnotationRangeSidecar,
  summary?: TreeSummary,
  contents = 1,
): asserts document is DocumentNode {
  // C2-A-168.
  if (!isRecord(document)) fail('', 'not a tree', 'not-a-tree')
  if (document['type'] !== 'document') fail('/type', 'the root is not a document', 'not-a-tree')
  if (document['children'] === undefined) fail('/children', 'the root has no children', 'not-a-tree')
  if (document['astVersion'] === undefined) fail('/astVersion', 'not a string', 'not-a-tree')
  checkVersion(document['astVersion'], '/astVersion')
  const declarations = combinedDeclarations(document, envelope)
  const tree: TreeFacts = { pending: [],
      resourceReferences: 0, metadataFields: 0, annotationIds: new Map(), references: [], snippetUses: false,
    declarations: new Map(declarations),
    registry: new Map(extensions.map((entry) => [entry.name, entry])),
    headerIds: new Set(), headerReferences: [], sourcePositions: source === undefined ? undefined : sourcePositions(source) }
  if (summary !== undefined) tree.headings = []
  if (source !== undefined && document['srcByteLength'] !== undefined && document['srcByteLength'] !== utf8Length(source)) {
    fail('/srcByteLength', 'the byte count disagrees with the source', 'reader-check')
  }
  checkRoot(document, tree, contents)
  if (tree.nodeIds === true) {
    checkIdentityDuplicates(document as unknown as DocumentNode,
      [...tree.declarations].map(([name, entry]) => ({ name, version: entry.version,
        required: entry.required, slots: [...entry.slots] })))
  }
  // C2-A-052: definitions and frontmatter are children of the document and of nothing else.
  checkNodeBounds(document, '', { depth: 0, fallbacks: 0, tree })
  checkReferences(document, tree)
  if (annotations !== undefined) checkAnnotations(annotations, tree)
  if (summary === undefined) return
  summary.snippetUses = tree.snippetUses === true
  summary.headings = tree.headings as unknown as HeadingNode[]
}

/** What `validateTree` reports of a valid tree: whether it holds snippet uses, and its headings in walk order. */
export interface TreeSummary {
  snippetUses: boolean
  headings?: HeadingNode[]
}

/**
 * `validateTree` of many documents that each hold their `children` under the same root `declarations` and nothing
 * else: the declarations are checked once, and the facts of the walk are built once per registry.
 */
export function fragmentValidator(declarations: NonNullable<DocumentNode['extensions']>):
  (children: DocumentNode['children'], extensions: readonly ExtensionDefinition[]) => void {
  const full = (children: DocumentNode['children'], extensions: readonly ExtensionDefinition[]): void => {
    validateTree({ type: 'document', astVersion: AST_VERSION, extensions: declarations, children }, undefined, undefined, extensions)
  }
  try {
    full([], [])
  } catch {
    return full
  }
  const declared = new Map(declaredNames(declarations))
  const registries = new WeakMap<readonly ExtensionDefinition[], ReadonlyMap<string, ExtensionDefinition>>()
  const content = RULES.get('document')![0]
  return (children, extensions) => {
    let registry = registries.get(extensions)
    if (registry === undefined) {
      registry = new Map(extensions.map((entry) => [entry.name, entry]))
      registries.set(extensions, registry)
    }
    const tree: TreeFacts = { pending: [],
      resourceReferences: 0, metadataFields: 0, annotationIds: new Map(), references: [],
      declarations: declared, registry, headerIds: new Set(), headerReferences: [], sourcePositions: undefined }
    const walk: Walk = { depth: 0, fallbacks: 0, tree }
    checkList(children, '/children', content, walk)
    checkPending(tree)
    checkReferences({ type: 'document', children }, tree)
  }
}

/** C2-A-203: validates a tree together with its annotation-range sidecar. */
export function validateTreeWithAnnotations(document: unknown, annotations: AnnotationRangeSidecar,
  envelope?: Readonly<Record<string, unknown>>, source?: string,
  extensions: readonly ExtensionDefinition[] = []): asserts document is DocumentNode {
  validateTree(document, envelope, source, extensions, annotations)
  checkRangeOffsets(document, annotations, envelope)
}
