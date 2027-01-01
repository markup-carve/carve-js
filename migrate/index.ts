// C2-A-176 to C2-A-180, C2-A-229, C2-A-230: stored 1.x, retired draft and contract 2 trees are upgraded outside the reader.
import { AST_VERSION, type DocumentNode, type Envelope, type ExtensionDeclaration } from '../src/ast.ts'
import { parseWithLayout } from '../src/api.ts'
import { CarveTreeError, validateTree } from '../src/ast-validate.ts'
import { cloneShared } from '../src/clone.ts'
import { type Diagnostic } from '../src/diagnostics.ts'
import { type SourceLayout } from '../src/layout.ts'
import { type NestedWriter, writeNested } from '../src/nested-writer.ts'
import { fieldRules, renamedType, ruleExists } from './rules.ts'
import { coalesceText, fact, list, loss, makeLayout, nodeList, object, record, string, type Fields,
  type MigrationState } from './shared.ts'
import { shape } from './shapes.ts'
import { envelopeDeclarations, extension, oldDeclarations, outputVocabulary, rootDeclarations } from './extensions.ts'
import { byteOffsetPositions } from './positions.ts'
import { moveIdentity } from './identity.ts'
import { type ExtensionDefinition } from '../src/extensions/types.ts'

export interface MigrateOptions {
  source?: string
}

export interface MigrationResult {
  tree: DocumentNode
  envelope?: Envelope
  layout: SourceLayout
  diagnostics: Diagnostic[]
}

function envelopeExtensions(value: unknown): ExtensionDeclaration[] | undefined {
  if (!Array.isArray(value)) return undefined
  const result: ExtensionDeclaration[] = []
  for (const entry of value) {
    if (!object(entry) || typeof entry['name'] !== 'string' || typeof entry['version'] !== 'string' ||
      typeof entry['required'] !== 'boolean' || !Array.isArray(entry['slots']) ||
      !entry['slots'].every((slot) => typeof slot === 'string')) return undefined
    result.push({ name: entry['name'], version: entry['version'], required: entry['required'], slots: entry['slots'] })
  }
  return result
}

function outputEnvelope(input: Fields, document: DocumentNode): Envelope {
  const vocabulary = outputVocabulary(input['vocabulary'])
  const extensions = document.extensions ?? envelopeExtensions(input['extensions'])
  return { astVersion: document.astVersion, document,
    ...(vocabulary === undefined ? {} : { vocabulary }),
    ...(extensions === undefined ? {} : { extensions }) }
}

const SLOTS = ['children', 'items', 'rows', 'cells', 'old', 'new', 'prefix', 'suffix', 'inline', 'title', 'shortCaption',
  'base', 'annotation', 'pairs', 'content', 'locatorValue']

/** Yields each old node to be migrated, since a chain of includes is deeper than the call stack (C2-A-171). */
type Migration<Result = Fields[]> = Generator<{ old: Fields, path: string }, Result, Fields[]>

function* migrateList(values: unknown, path: string): Migration {
  const result: Fields[] = []
  for (const [index, old] of list(values).entries()) {
    if (object(old)) result.push(...yield { old, path: `${path}/${index}` })
  }
  return result
}

function* migrateSlots(node: Fields, old: Fields, path: string): Migration<void> {
  for (const name of SLOTS) {
    if (!Array.isArray(old[name])) continue
    // T-019: a 0.1 ruby pair is a record without a type.
    const entries: unknown[] = old[name]
    const values = name === 'pairs' ? entries.map((pair) => object(pair) && pair['type'] === undefined ?
      { ...pair, type: 'ruby_pair' } : pair) : entries
    node[name] = yield* migrateList(values, `${path}/${name}`)
  }
  if (Array.isArray(old['blocks'])) node['blocks'] = yield* migrateList(old['blocks'], `${path}/blocks`)
  if (object(old['caption'])) {
    const [migrated] = yield { old: old['caption'], path: `${path}/caption` }
    if (migrated !== undefined) node['caption'] = migrated
  } else if (Array.isArray(old['caption'])) node['caption'] = yield* migrateList(old['caption'], `${path}/caption`)
  if (object(old['target']) && old['type'] === 'figure') {
    node['target'] = (yield { old: old['target'], path: `${path}/target` })[0]
  }
  if (object(old['locator'])) {
    const locator = { ...old['locator'] }
    if (Array.isArray(locator['children'])) locator['children'] = yield* migrateList(locator['children'], `${path}/locator/children`)
    node['locator'] = locator
  }
}

function mechanical(node: Fields, type: string): void {
  for (const rule of fieldRules(type)) {
    if (!ruleExists(rule.id)) throw new Error(`missing tree upgrade rule ${rule.id}`)
    if (node[rule.from] === undefined) continue
    if (rule.to !== undefined && node[rule.to] === undefined) node[rule.to] = node[rule.from]
    delete node[rule.from]
  }
}

function* substitution(old: Fields, path: string, state: MigrationState): Migration {
  const previous = Array.isArray(old['old']) ? yield* migrateList(old['old'], `${path}/old`) :
    [{ type: 'text', value: string(old['old']) ?? '' }]
  const next = Array.isArray(old['new']) ? yield* migrateList(old['new'], `${path}/new`) :
    [{ type: 'text', value: string(old['new']) ?? '' }]
  // T-001: the split leaves no single node for the attributes, so their loss is reported.
  if (object(old['attrs']) && Object.keys(old['attrs']).length > 0) loss(state, `${path}/attrs`, 'a substitution splits into delete and insert; its attributes are dropped')
  const fields = old['pos'] === undefined ? {} : { pos: old['pos'] }
  return [{ type: 'delete', children: previous, ...fields }, { type: 'insert', children: next, ...fields }]
}

function before(node: Fields, old: Fields, state: MigrationState): void {
  const type = string(node['type']) ?? ''
  if (type === 'block_quote') { fact(state, node, 'fenced', old['fenced']); delete node['fenced'] }
  if (type === 'line_block') delete node['lines']
  if (type === 'table_row') fact(state, node, 'continuationLines', old['continuationLines'])
  if (type === 'document') {
    node['astVersion'] = AST_VERSION
    if (Array.isArray(node['stages'])) node['stages'] = node['stages'].filter((entry) => entry !== 'blockImagePromotion')
  }
}

function arrangeDefinitions(node: Fields): void {
  if (node['type'] !== 'document') return
  const children = nodeList(node['children'])
  if (children.every((child) => object(child['pos']))) {
    children.sort((left, right) => Number(object(left['pos']) ? left['pos']['startOffset'] : 0) -
      Number(object(right['pos']) ? right['pos']['startOffset'] : 0))
    node['children'] = children
  }
}

function promoteImages(node: Fields): void {
  const type = string(node['type'])
  if (type === undefined || !['document', 'block_quote', 'div', 'admonition', 'directive', 'section', 'figure',
    'figure_group', 'list_item', 'definition_description', 'caption'].includes(type)) return
  node['children'] = nodeList(node['children']).map((child) => child['type'] === 'image' ?
    { type: 'paragraph', role: 'image', children: [child],
      ...(child['pos'] === undefined ? {} : { pos: child['pos'] }) } : child)
}

function* migrateNode(old: Fields, path: string, state: MigrationState): NestedWriter<{ old: Fields, path: string }, Fields[]> {
  const oldType = string(old['type'])
  if (oldType === undefined) { loss(state, path, 'a node has no type'); return [] }
  if (oldType === 'critic_substitution' || oldType === 'substitution') return yield* substitution(old, path, state)
  if (oldType === 'cell_wrap') return [{ type: 'text', value: ' ', ...(old['pos'] === undefined ? {} : { pos: old['pos'] }) }]
  const node: Fields = { ...old, type: renamedType(oldType) }
  yield* migrateSlots(node, old, path)
  if (oldType === 'escaped_text') node['type'] = 'text'
  mechanical(node, oldType)
  before(node, old, state)
  shape(node, old, state, path)
  coalesceText(node)
  promoteImages(node)
  arrangeDefinitions(node)
  if (node['type'] === 'block_extension' || node['type'] === 'inline_extension') {
    return extension(node, yield* extensionFallback(node, old, path), path, state)
  }
  return node['type'] === 'figure' ? unwrapFigure(node) : [node]
}

function* extensionFallback(node: Fields, old: Fields, path: string): Migration {
  const fallback = old['fallback']
  if (node['type'] === 'inline_extension' && !Array.isArray(fallback)) return cloneShared(nodeList(node['children']))
  return Array.isArray(fallback) ? yield* migrateList(fallback, `${path}/fallback`) :
    object(fallback) ? yield { old: fallback, path: `${path}/fallback` } : []
}

/** Whether `node` can carry a caption in its own slot (C2-A-082). */
function captionable(node: Fields | undefined): node is Fields {
  const type = node?.['type']
  return type === 'code_block' || type === 'block_quote' || (type === 'paragraph' && (node?.['role'] === 'image' || node?.['role'] === 'math'))
}

/**
 * T-051, T-052 (C2-A-082, C2-A-178): a figure of one captionable block and comments after it becomes that block, with
 * the caption and the attributes of the figure; behind a code block the comments stay siblings, elsewhere the block
 * holds them. Any other figure becomes a figure group. `kind` is dropped.
 */
function unwrapFigure(figure: Fields): Fields[] {
  const children = nodeList(figure['children'])
  const [first, ...rest] = children
  delete figure['kind']
  if (!captionable(first) || !rest.every((child) => child['type'] === 'comment')) return [{ ...figure, type: 'figure_group' }]
  const block: Fields = { ...first }
  for (const field of ['caption', 'attrs', 'lang', 'dir', 'pos']) if (figure[field] !== undefined) block[field] = figure[field]
  if (block['type'] === 'code_block') return [block, ...rest]
  // C2-B-138: the comment line is a line of the open paragraph, the last one of a quote, or else a child of the quote.
  const inner = nodeList(block['children'])
  const last = inner[inner.length - 1]
  const leaf = block['type'] === 'paragraph' ? block : last?.['type'] === 'paragraph' ? { ...last } : null
  if (leaf === null) block['children'] = [...inner, ...rest]
  else {
    leaf['children'] = [...nodeList(leaf['children']), ...rest.flatMap((comment) => [{ type: 'soft_break' }, comment])]
    if (leaf !== block) block['children'] = [...inner.slice(0, -1), leaf]
  }
  return [block]
}

/** Whether `value` is a version of the contract this engine writes (C2-A-019). */
function current(value: string | undefined): boolean {
  return value !== undefined && /^3\.(0|[1-9]\d*)$/.test(value)
}

function version(value: Fields, envelope: Fields | undefined): void {
  const versionValue = string(value['astVersion']) ?? string(envelope?.['astVersion'])
  if (versionValue !== undefined && !['0.2', '1.0', '1.1', '1.2', '2.0'].includes(versionValue) && !current(versionValue)) {
    throw new Error(`unsupported AST version ${versionValue}`)
  }
}

/** A required declaration names an extension this tool cannot know; the migration still emits the tree. */
function stubs(state: MigrationState): ExtensionDefinition[] {
  return [...state.declared.values()].filter((entry) => entry.required)
    .map((entry) => ({ name: entry.name, version: entry.version, props: {}, slots: {} }))
}

function migrationInput(json: unknown): unknown {
  if (typeof json !== 'string') return json
  try {
    return JSON.parse(json)
  } catch (error) {
    if (error instanceof SyntaxError) throw new CarveTreeError('', 'json-syntax', error.message)
    throw error
  }
}

/** The walks below have no stack to overflow, so an object that holds itself is refused first. One that stands twice is fine. */
function refuseCycle(root: object): void {
  const open = new Set<object>()
  const done = new Set<object>()
  const pending: object[] = [root]
  for (let value = pending.at(-1); value !== undefined; value = pending.at(-1)) {
    if (open.has(value) || done.has(value)) {
      pending.pop()
      open.delete(value)
      done.add(value)
      continue
    }
    open.add(value)
    const fields: Fields[string][] = Object.values(value)
    for (const field of fields) {
      if (typeof field !== 'object' || field === null || done.has(field)) continue
      if (open.has(field)) throw new CarveTreeError('', 'not-a-tree', 'a value of the tree holds itself')
      pending.push(field)
    }
  }
}

export function migrateTree(json: unknown, options: MigrateOptions = {}): MigrationResult {
  const input = migrationInput(json)
  const envelope = object(input) && input['type'] === undefined ? input : undefined
  const value = envelope === undefined ? input : envelope['document']
  const given = record(value)
  if (given === undefined || given['type'] !== 'document') throw new Error('migration input is not a document')
  version(given, envelope)
  const state: MigrationState = { source: options.source, draft: given['astVersion'] === '2.0' || given['astVersion'] === '0.2',
    diagnostics: [], facts: new Map(), declared: new Map(), used: new Map() }
  const layout = (document: unknown): SourceLayout => options.source === undefined ? makeLayout(state, document) :
    parseWithLayout(options.source).layout
  // C2-A-230: a tree of this contract comes back as it is, with an empty record.
  if (current(string(given['astVersion']))) {
    validateTree(value, envelope)
    return { tree: value, ...(envelope === undefined ? {} : { envelope: outputEnvelope(envelope, value) }),
      layout: layout(value), diagnostics: [] }
  }
  refuseCycle(given)
  const [old, outer] = given['astVersion'] === '2.0' ? contract2(given, envelope, state) : [given, envelope]
  if (given['astVersion'] === '2.0') {
    try {
      old['astVersion'] = AST_VERSION
      validateTree(old)
      return { tree: old, ...(outer === undefined ? {} : { envelope: outputEnvelope(outer, old) }),
        layout: layout(old), diagnostics: state.diagnostics }
    } catch { /* C2-A-177: an earlier draft also claimed 2.0. */ }
  }
  const document = migrateDocument(old, outer, state)
  return { tree: document, ...(envelope === undefined ? {} : { envelope: migratedEnvelope(envelope, document, state) }),
    layout: layout(document), diagnostics: state.diagnostics }
}

/** C2-A-229 on a copy: the identity values move before the draft shapes, so a loss names its input path. */
function contract2(document: Fields, envelope: Fields | undefined, state: MigrationState): [Fields, Fields | undefined] {
  const copy = cloneShared(document)
  const outer = envelope === undefined ? undefined : { ...envelope, document: copy,
    ...(Array.isArray(envelope['extensions']) ? { extensions: cloneShared(envelope['extensions']) } : {}) }
  moveIdentity(copy, outer, state)
  return [copy, outer]
}

function migratedEnvelope(input: Fields, document: DocumentNode, state: MigrationState): Envelope {
  const vocabulary = outputVocabulary(input['vocabulary'])
  const extensions = envelopeDeclarations(state) ?? document.extensions
  return { astVersion: AST_VERSION, document, ...(vocabulary === undefined ? {} : { vocabulary }),
    ...(extensions === undefined ? {} : { extensions }) }
}

function migrateDocument(old: Fields, envelope: Fields | undefined, state: MigrationState): DocumentNode {
  oldDeclarations(envelope, state)
  const [document] = writeNested({ old, path: envelope === undefined ? '' : '/document' }, (place) => migrateNode(place.old, place.path, state))
  if (document === undefined) throw new Error('migration input is not a document')
  const declarations = rootDeclarations(state)
  if (declarations !== undefined && document['extensions'] === undefined) document['extensions'] = declarations
  if (!state.draft) byteOffsetPositions(document, state, envelope === undefined ? '' : '/document')
  const extensions = envelopeDeclarations(state)
  validateTree(document, envelope === undefined ? undefined : { astVersion: AST_VERSION, document,
    ...(extensions === undefined ? {} : { extensions }) }, undefined, stubs(state))
  return document
}
