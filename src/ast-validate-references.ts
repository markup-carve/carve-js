// The identities and references of the tree document: resource references, cell header ids, snippet names, the
// annotation range sidecar and duplicate identities.
import { type DocumentNode, type ExtensionDeclaration, forEachSlot, isRecord, type Node, pointerKey } from './ast.ts'
import { annotationText, isCharacterBoundary, nodeAtPointer } from './annotation-text.ts'
import { utf8Length } from './positions.ts'
import { fail, type Fields, requireString, type TreeFacts, validName, type Value, type Walk } from './ast-validate-values.ts'
import { checkObject } from './ast-validate-data.ts'

/** C2-A-131: a resource id that a node names, checked against the manifest when the walk is done. */
export function addReference(id: Value, path: string, walk: Walk): void {
  walk.tree.references.push([requireString(id, path), path])
}

/** C2-A-220: a definition holds no id. C2-A-221: the mode of a use matches its slot. */
/** C2-B-236: an ASCII letter, digit or `_`, then ASCII letters, digits, `_` and `-`. */
const SNIPPET_NAME = /^[A-Za-z0-9_][A-Za-z0-9_-]*$/u

export function checkSnippet(value: Fields, type: string, path: string, allowed: readonly string[], walk: Walk): void {
  // C2-A-220, C2-A-221: the name is a snippet name, as the schema's pattern states.
  if (typeof value['name'] === 'string' && !SNIPPET_NAME.test(value['name'])) fail(`${path}/name`, 'not a snippet name')
  if (type === 'snippet_definition') {
    const attrs = value['attrs']
    if (isRecord(attrs) && attrs['id'] !== undefined) fail(`${path}/attrs/id`, 'a snippet definition holds no id', 'reader-check')
    // C2-A-220: the value is never empty.
    if (Array.isArray(value['children']) && value['children'].length === 0) fail(`${path}/children`, 'a snippet definition with no value',
      'reader-check')
    return
  }
  walk.tree.snippetUses = true
  const mode = allowed.includes('text') ? 'inline' : 'block'
  const slot = mode === 'inline' ? 'inline nodes' : 'blocks'
  if (value['mode'] !== mode) fail(`${path}/mode`, `a snippet use in a list of ${slot} has the mode ${String(value['mode'])}`,
    'reader-check')
}

export function checkCellReferences(value: Fields, path: string, walk: Walk): void {
  const attrs = value['attrs']
  if (value['header'] === true && isRecord(attrs) && typeof attrs['id'] === 'string') walk.tree.headerIds.add(attrs['id'])
  if (Array.isArray(value['headerIds'])) {
    value['headerIds'].forEach((id, index) => walk.tree.headerReferences.push([id as string, `${path}/headerIds/${index}`]))
  }
}

/** C2-A-131: every id a node names is that of an entry of the manifest. */
export function checkReferences(document: Fields, tree: TreeFacts): void {
  const ids = new Set(((document['resources'] ?? []) as Fields[]).map((entry) => entry['id'] as string))
  for (const [id, path] of tree.references) if (!ids.has(id)) fail(path, `no resource has the id ${JSON.stringify(id)}`, 'reader-check')
  for (const [id, path] of tree.headerReferences) {
    if (!tree.headerIds.has(id)) fail(path, `no header cell has the id ${JSON.stringify(id)}`, 'reader-check')
  }
}

/** C2-A-203, C2-A-214: ranges for an unchanged tree, addressed by node pointer and UTF-8 byte offset of annotation text. */
export interface AnnotationRangeSidecar {
  ranges: { id: string, start: { path: string, offset: number }, end: { path: string, offset: number },
    data?: Record<string, unknown> }[]
}

function checkRangeData(value: Value, path: string, tree: TreeFacts): void {
  checkObject(value, path)
  if (!isRecord(value)) return
  for (const name of Object.keys(value)) {
    if (!validName(name, true)) fail(`${path}/${pointerKey(name)}`, 'not a qualified data name', 'invalid-annotations')
    if (!tree.declarations.has(name)) fail(`${path}/${pointerKey(name)}`, 'an undeclared data name', 'invalid-annotations')
    if (name === 'carve.range' && tree.declarations.get(name)?.version === '1' && !validRangeValue(value[name])) {
      fail(`${path}/carve.range`, 'invalid carve.range version 1 value', 'invalid-annotations')
    }
  }
}

function fieldsAre(value: Value, required: readonly string[], allowed: readonly string[]): value is Fields {
  return isRecord(value) && required.every((key) => Object.hasOwn(value, key)) &&
    Object.keys(value).every((key) => allowed.includes(key))
}

function nonemptyRangeText(value: Value): boolean { return typeof value === 'string' && value.length > 0 }

function validRangeValue(value: Value): boolean {
  if (!isRecord(value)) return false
  if (value['kind'] === 'comment') return validCommentRange(value)
  if (value['kind'] === 'revision') return validRevisionRange(value)
  return value['kind'] === 'bookmark' && fieldsAre(value, ['kind', 'name'], ['kind', 'name']) && nonemptyRangeText(value['name'])
}

function validCommentRange(value: Fields): boolean {
  if (!fieldsAre(value, ['kind', 'thread'], ['kind', 'thread']) ||
    !Array.isArray(value['thread']) || value['thread'].length === 0) return false
  return value['thread'].every((item: Value) => fieldsAre(item, ['id', 'text'], ['id', 'text', 'author', 'createdAt']) &&
    nonemptyRangeText(item['id']) && nonemptyRangeText(item['text']) &&
    (item['author'] === undefined || nonemptyRangeText(item['author'])) &&
    (item['createdAt'] === undefined || nonemptyRangeText(item['createdAt'])))
}

function validRevisionRange(value: Fields): boolean {
  if (!fieldsAre(value, ['kind', 'operation', 'before', 'after'],
    ['kind', 'operation', 'before', 'after', 'author', 'createdAt'])) return false
  return (value['operation'] === 'insert' || value['operation'] === 'delete' || value['operation'] === 'replace') &&
    typeof value['before'] === 'string' && typeof value['after'] === 'string' &&
    (value['author'] === undefined || nonemptyRangeText(value['author'])) &&
    (value['createdAt'] === undefined || nonemptyRangeText(value['createdAt']))
}

export function checkAnnotations(sidecar: AnnotationRangeSidecar, tree: TreeFacts): void {
  if (!isRecord(sidecar) || Object.keys(sidecar).some((key) => key !== 'ranges') || !Array.isArray(sidecar.ranges)) {
    fail('', 'not an annotation-range sidecar with ranges', 'invalid-annotations')
  }
  sidecar.ranges.forEach((range, index) => {
    if (!isRecord(range) || Object.keys(range).some((key) => !['id', 'start', 'end', 'data'].includes(key)) ||
      typeof range.id !== 'string' || range.id.length === 0) fail(`/ranges/${index}`, 'invalid annotation range', 'invalid-annotations')
    for (const side of ['start', 'end'] as const) {
      const endpoint = range[side]
      if (!isRecord(endpoint) || Object.keys(endpoint).some((key) => !['path', 'offset'].includes(key)) ||
        typeof endpoint.path !== 'string' || !/^(?:|\/(?:[^~/]|~[01])*)*$/.test(endpoint.path) ||
        !Number.isInteger(endpoint.offset) || endpoint.offset < 0) fail(`/ranges/${index}/${side}`, 'invalid annotation endpoint',
          'invalid-annotations')
    }
    // C2-A-214: range data follows the node data rules of C2-A-029.
    if (range.data !== undefined) checkRangeData(range.data, `/ranges/${index}/data`, tree)
  })
  const ranges = new Map<string, AnnotationRangeSidecar['ranges'][number]>()
  sidecar.ranges.forEach((range, index) => {
    if (ranges.has(range.id)) fail(`/ranges/${index}/id`, 'duplicate annotation range id', 'invalid-annotations')
    ranges.set(range.id, range)
  })
  for (const [id, path] of tree.annotationIds) {
    const range = ranges.get(id)
    if (range === undefined) fail(`${path}/data/carve.annotation`, `annotation ${JSON.stringify(id)} has no range`, 'invalid-annotations')
    const attached = [range.start.path, range.end.path].some((endpoint) => endpoint === path || endpoint.startsWith(`${path}/`))
    if (!attached) fail(`${path}/data/carve.annotation`, `annotation ${JSON.stringify(id)} has no endpoint on this node or its descendants`,
      'invalid-annotations')
  }
}

/** C2-A-225: node slots, rather than JSON member insertion order, determine the second id. */
export function checkIdentityDuplicates(document: DocumentNode, declarations: readonly ExtensionDeclaration[]): void {
  const seen = new Set<string>()
  const visit = (node: Node, path: string): void => {
    if (node.id !== undefined) {
      if (seen.has(node.id)) fail(`${path}/id`, 'duplicate node id', 'reader-check')
      seen.add(node.id)
    }
    forEachSlot(node, (children, step, single) => {
      children.forEach((child, index) => visit(child, `${path}/${step}${single ? '' : `/${index}`}`))
    }, undefined, declarations)
  }
  visit(document, '')
}

/** C2-A-207, C2-A-214: each endpoint names a node and a byte offset of its annotation text between two characters. */
export function checkRangeOffsets(document: DocumentNode, sidecar: AnnotationRangeSidecar,
  envelope?: Readonly<Record<string, unknown>>): void {
  const outer = Array.isArray(envelope?.['extensions']) ? envelope['extensions'] as ExtensionDeclaration[] : []
  const declarations = [...(document.extensions ?? []), ...outer]
  sidecar.ranges.forEach((range, index) => {
    for (const side of ['start', 'end'] as const) {
      const endpoint = range[side]
      const at = `/ranges/${index}/${side}`
      const node = nodeAtPointer(document, endpoint.path)
      if (node === null) fail(`${at}/path`, 'names no node of the tree', 'invalid-annotations')
      const text = annotationText(node, declarations)
      const offset = endpoint.offset
      const past = !Number.isInteger(offset) || offset < 0 || offset > utf8Length(text)
      if (past) fail(`${at}/offset`, 'is past the annotation text of its node', 'invalid-annotations')
      if (!isCharacterBoundary(text, offset)) fail(`${at}/offset`, 'falls inside the bytes of one character', 'invalid-annotations')
    }
  })
}
