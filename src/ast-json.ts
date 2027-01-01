// The JSON form of a tree (C2-A-012, C2-A-165) and tree equality (C2-A-161, C2-A-162).
import { type NestedWriter, writeNested } from './nested-writer.ts'
import { type DocumentNode, type Envelope, expandedNode, type ExtensionDeclaration, forEachSlot, type IncludeNode, isRecord, type Node,
  pointerKey, type ReadonlyDocumentNode, type ReadonlyNode } from './ast.ts'
import { AST_RESULTS } from './ast-tables.ts'
import { type AnnotationRangeSidecar, CarveTreeError, validateEnvelope, validateTree, validateTreeWithAnnotations } from './ast-validate.ts'
import { type ExtensionDefinition } from './extensions/types.ts'
import { utf8Length } from './positions.ts'
import { treeErrorDetail } from './tree-error.ts'
import { pushAll } from './arrays.ts'
import { type GridCell, MarkedTableGrid, type SpelledCounts } from './table-grid.ts'

export const JSON_SOURCE_LENGTH = Symbol('jsonSourceLength')

/** Finds the path of a view-only origin only on the exceptional encoding path. */
function originPath(root: Node, target: Node): string {
  const pending: { node: Node, path: string }[] = [{ node: root, path: '' }]
  for (let entry = pending.pop(); entry !== undefined; entry = pending.pop()) {
    if (entry.node === target) return `${entry.path}/origin`
    forEachSlot(entry.node, (nodes, step, single) => {
      nodes.forEach((node, index) => pending.push({ node, path: `${entry.path}/${step}${single ? '' : `/${index}`}` }))
    }, undefined, root.type === 'document' ? root.extensions : [])
  }
  return '/origin'
}

/** A render view is not an interchange tree, even when the caller passes it directly to the encoder. */
function rejectViewOrigins(root: Node): void {
  const pending: Node[] = [root]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.origin !== undefined) {
      throw new CarveTreeError(originPath(root, node), 'reader-check', 'render-view origin is not an interchange field')
    }
    forEachSlot(node, (nodes) => { pushAll(pending, nodes) }, undefined, root.type === 'document' ? root.extensions : [])
  }
}

/** The bare tree as JSON, every field included (C2-A-165). */
export function encodeTree(document: ReadonlyNode<Node>): string {
  return canonicalJson(document, document as Node)
}

/** C2-T-054: internal CLI encoding for a transient render view. */
export function encodeRenderView(document: DocumentNode): string {
  return canonicalJson(document)
}

/** One open array or object of a JSON text: `keys` is null for an array, and `size` counts what it holds. */
interface JsonFrame { value: Fields, keys: readonly string[] | null, size: number, at: number }

/** An object or an array, whose items are fields by their index. */
function isNested(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null
}

type KeysOf = (record: Fields) => readonly string[]

function openJson(value: Fields, keysOf: KeysOf): JsonFrame {
  if (Array.isArray(value)) return { value, keys: null, size: value.length, at: 0 }
  const keys = keysOf(value)
  return { value, keys, size: keys.length, at: 0 }
}

function refuseCycle(open: readonly JsonFrame[]): void {
  if (new Set(open.map((frame) => frame.value)).size < open.length) {
    throw new CarveTreeError('', 'invalid-value', 'a value of the tree holds itself')
  }
}

/** What stands before the item of `frame` whose place is `at`. */
function itemPrefix({ keys }: JsonFrame, at: number): string {
  const comma = at > 0 ? ',' : ''
  return keys === null ? comma : `${comma}${JSON.stringify(keys[at])}:`
}

/** JSON on a stack of its own, since a chain of includes is deeper than the call stack. `keysOf` lists what an object writes. */
function writeJson(root: Fields, keysOf: KeysOf): string {
  const open = [openJson(root, keysOf)]
  // Looked for each time the depth doubles, which stays linear.
  let cycleCheck = 1024
  let json = Array.isArray(root) ? '[' : '{'
  for (let frame = open[0]; frame !== undefined; frame = open[open.length - 1]) {
    const at = frame.at++
    if (at === frame.size) {
      json += frame.keys === null ? ']' : '}'
      open.pop()
      continue
    }
    const item = frame.value[frame.keys?.[at] ?? at]
    json += itemPrefix(frame, at)
    if (!isNested(item)) {
      // JSON has no undefined; an array keeps its place.
      json += JSON.stringify(item ?? null)
      continue
    }
    json += Array.isArray(item) ? '[' : '{'
    if (open.push(openJson(item, keysOf)) < cycleCheck) continue
    refuseCycle(open)
    cycleCheck *= 2
  }
  return json
}

/** C2-A-217: RFC 8785 orders object keys by UTF-16 code units at every depth. */
function canonicalKeys(record: Fields, originRoot: Node | undefined): string[] {
  if (originRoot !== undefined && record.origin !== undefined && typeof record.type === 'string' && AST_RESULTS.has(record.type)) {
    const path = originPath(originRoot, record as unknown as Node)
    throw new CarveTreeError(path, 'reader-check', 'render-view origin is not an interchange field')
  }
  return definedKeys(record).sort()
}

function definedKeys(record: Fields): string[] {
  return Object.keys(record).filter((key) => record[key] !== undefined)
}

/** The depth from which `canonicalJson` leaves the call stack. Below it, recursion is the faster way. */
const DEEP_JSON = 256

function canonicalJson(value: unknown, originRoot?: Node, depth = 0): string {
  if (!isNested(value)) return JSON.stringify(value)
  if (depth === DEEP_JSON) return writeJson(value, (record) => canonicalKeys(record, originRoot))
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item, originRoot, depth + 1)).join(',')}]`
  return `{${canonicalKeys(value, originRoot).map((key) =>
    `${JSON.stringify(key)}:${canonicalJson(value[key], originRoot, depth + 1)}`).join(',')}}`
}

/** C2-A-012, C2-A-013: the tree inside its envelope, for a storage or process boundary. */
export function encodeEnvelope(document: ReadonlyDocumentNode): string {
  rejectViewOrigins(document as DocumentNode)
  const envelope: Envelope = { astVersion: document.astVersion, document: document as DocumentNode }
  if (document.extensions !== undefined) envelope.extensions = document.extensions.map((entry) => ({
    ...entry, slots: [...entry.slots],
  }))
  return encodeJson(envelope)
}

/** `JSON.stringify` of an envelope of any depth. */
export function encodeJson(envelope: Envelope): string {
  try {
    return JSON.stringify(envelope)
  } catch (error) {
    if (!(error instanceof RangeError)) throw error
    // The built-in writer recurses. A field without a value is left out, as it does.
    return writeJson({ ...envelope }, definedKeys)
  }
}

/** `JSON.parse` without a function for each value, which recurses. C2-A-044: every U+0000 of an ingested string becomes U+FFFD. */
function parseJson(json: string): unknown {
  const holder: Fields = { root: JSON.parse(json) }
  // JSON text spells U+0000 only as this escape.
  if (!json.includes('\\u0000')) return holder['root']
  const open = [holder]
  for (let value = open.pop(); value !== undefined; value = open.pop()) {
    for (const key of Object.keys(value)) {
      const item = value[key]
      if (typeof item === 'string') {
        if (item.includes('\u0000')) value[key] = item.replaceAll('\u0000', '\ufffd')
      } else if (isNested(item)) open.push(item)
    }
  }
  return holder['root']
}

/** The offset of the quote that closes the string opened at `quote`. */
function stringEnd(json: string, quote: number): number {
  let close = json.indexOf('"', quote + 1)
  for (;;) {
    let slashes = 0
    while (json.charCodeAt(close - 1 - slashes) === 92) slashes++
    if (slashes % 2 === 0) return close
    close = json.indexOf('"', close + 1)
  }
}

/** A number spelling as sign, significant digits without leading or trailing zeros, and exponent; zero is `0`. */
function decimalValue(text: string): string {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(text)
  if (match === null) return text
  const fraction = match[3] ?? ''
  const digits = `${match[2] ?? ''}${fraction}`.replace(/^0+/, '')
  if (digits === '') return '0'
  const significant = digits.replace(/0+$/, '')
  return `${match[1] ?? ''}${significant}e${BigInt(match[4] ?? 0) - BigInt(fraction.length) + BigInt(digits.length - significant.length)}`
}

/** Whether the number spelled `text` is a binary64 value as it stands (C2-A-219). */
function keepsValue(text: string): boolean {
  const number = Number(text)
  return Number.isFinite(number) && decimalValue(text) === decimalValue(String(number))
}

/** The end of the number that starts at `start`, negative when it is an integer of at most 15 digits, which keeps its value. */
function numberEnd(json: string, start: number, end: number): number {
  let stop = start + 1
  let plain = true
  for (; stop < end; stop++) {
    const code = json.charCodeAt(stop)
    if (code >= 48 && code <= 57) continue
    if (code !== 46 && code !== 69 && code !== 101 && code !== 43 && code !== 45) break
    plain = false
  }
  return plain && stop - start <= 15 ? -stop : stop
}

/** The offset of the first number of `json` from `from` to `end`, which hold no string, that does not keep its value, or -1. */
function inexactBetween(json: string, from: number, end: number): number {
  for (let index = from; index < end; index++) {
    const code = json.charCodeAt(index)
    if (code !== 45 && (code < 48 || code > 57)) continue
    const stop = numberEnd(json, index, end)
    if (stop > 0 && !keepsValue(json.slice(index, stop))) return index
    index = Math.abs(stop)
  }
  return -1
}

/**
 * C2-A-219: the offset of the first number of the JSON text whose spelling does not denote its binary64 value, or -1.
 * The text is valid JSON, so outside strings a digit or a minus sign can only start a number.
 */
function inexactNumber(json: string): number {
  let from = 0
  for (;;) {
    const quote = json.indexOf('"', from)
    const found = inexactBetween(json, from, quote === -1 ? json.length : quote)
    if (found !== -1 || quote === -1) return found
    from = stringEnd(json, quote) + 1
  }
}

/** The RFC 6901 pointer to the value that starts at `offset` of the JSON text. */
function pointerAt(json: string, offset: number): string {
  const path: (string | number)[] = []
  const arrays: boolean[] = []
  let key = false
  for (let index = 0; index < offset; index++) {
    const char = json[index]
    const last = path.length - 1
    if (char === '"') {
      const end = stringEnd(json, index)
      if (key) path[last] = JSON.parse(json.slice(index, end + 1)) as string
      index = end
    } else if (char === '{' || char === '[') {
      arrays.push(char === '[')
      path.push(char === '[' ? 0 : '')
      key = char === '{'
    } else if (char === '}' || char === ']') {
      arrays.pop()
      path.pop()
      key = false
    } else if (char === ',' && arrays[arrays.length - 1] === true) path[last] = (path[last] as number) + 1
    else if (char === ',' || char === ':') key = char === ','
  }
  return path.map((part) => `/${pointerKey(String(part))}`).join('')
}

/** C2-A-012: `value` as an envelope, which has a document and no type, or null for a bare tree. */
function envelopeOf(value: unknown): Record<string, unknown> | null {
  return isRecord(value) && value['type'] === undefined && value['document'] !== undefined ? value : null
}

/** C2-A-013: the envelope declarations the root lacks are appended to its `extensions`, so the tree stands alone. */
function liftDeclarations(document: DocumentNode, declarations: unknown): void {
  if (!Array.isArray(declarations) || declarations.length === 0) return
  const own = document.extensions ?? []
  const names = new Set(own.map((entry) => entry.name))
  const missing = (declarations as ExtensionDeclaration[]).filter((entry) => !names.has(entry.name))
  if (missing.length > 0) document.extensions = [...own, ...missing]
}

/**
 * Reads a bare tree or an envelope from JSON. C2-A-167, C2-A-170: a text that is no JSON, or no
 * tree of contract 3.0, is refused here with a `CarveTreeError`, not with the error of the JSON library.
 */
export function decodeTree(json: string, source?: string, extensions: readonly ExtensionDefinition[] = [],
  annotations?: AnnotationRangeSidecar): DocumentNode {
  let value: unknown
  try {
    value = parseJson(json)
  } catch {
    throw new CarveTreeError('', 'json-syntax', 'not JSON')
  }
  const inexact = inexactNumber(json)
  if (inexact !== -1) throw new CarveTreeError(pointerAt(json, inexact), 'json-number', 'number does not keep its value as binary64')
  const envelope = envelopeOf(value)
  if (envelope !== null) validateEnvelope(envelope, extensions)
  const document = envelope === null ? value : envelope['document']
  // A path inside the envelope starts at its document.
  try {
    validateTree(document, envelope ?? undefined, source, extensions)
  } catch (error) {
    if (envelope !== null && error instanceof CarveTreeError) {
      throw new CarveTreeError(`/document${error.path}`, error.reason, treeErrorDetail(error))
    }
    throw error
  }
  if (annotations !== undefined) validateTreeWithAnnotations(document, annotations, envelope ?? undefined, source, extensions)
  if (envelope !== null) liftDeclarations(document, envelope['extensions'])
  Object.defineProperty(document, JSON_SOURCE_LENGTH, { value: utf8Length(json) })
  return document
}

/** The `when` of each result field, by node type; the first entry of a field decides, as in AST_RESULTS. */
const RESULT_WHEN: ReadonlyMap<string, ReadonlyMap<string, string | undefined>> = new Map([...AST_RESULTS].map(([type, fields]) => {
  const byField = new Map<string, string | undefined>()
  for (const entry of fields) if (!byField.has(entry.field)) byField.set(entry.field, entry.when)
  return [type, byField]
}))

type Fields = Record<string, unknown>

/** The result fields of the type of `node`, or null where it has no typed entry. */
function resultsOf(node: Fields): ReadonlyMap<string, string | undefined> | null {
  const type = node['type']
  return typeof type === 'string' ? RESULT_WHEN.get(type) ?? null : null
}

/** Whether equality compares the field `name`, whose value is defined. A table is compared `withoutSpelledCounts`. */
function comparedField(node: Fields, results: ReadonlyMap<string, string | undefined> | null, name: string): boolean {
  if (results === null) return true
  if (name === 'pos' || name === 'segments' || name === 'srcByteLength') return false
  const when = results.get(name)
  if (when === undefined && !results.has(name)) return true
  if (when === 'reference use') return node['key'] === undefined
  return when === 'derived from authored span mark'
}

const TEXT_RUN = new Set(['type', 'value', 'pos', 'segments'])

/** Two texts whose other fields agree; only such runs join, so a field that differs is compared. */
function joinableTexts(last: unknown, next: unknown, context: ComparisonContext): last is { type: 'text', value?: string } {
  if (!isRecord(last) || !isRecord(next) || last['type'] !== 'text' || next['type'] !== 'text') return false
  const fields = (node: Fields): string[] =>
    Object.keys(node).filter((name) => !TEXT_RUN.has(name) && node[name] !== undefined)
  const own = fields(last)
  const other = fields(next)
  return own.length === other.length && own.every((name) =>
    Object.hasOwn(next, name) && equalValues(last[name], next[name], context))
}

/** C2-A-040: adjacent text nodes compare as one. */
function coalesced(list: unknown[], context: ComparisonContext): unknown[] {
  const out: unknown[] = []
  for (const item of list) {
    const last = out[out.length - 1]
    if (joinableTexts(last, item, context)) {
      out[out.length - 1] = { ...last, value: (last.value ?? '') + ((item as { value?: string }).value ?? '') }
    }
    else out.push(item)
  }
  return out
}

/** The node list of `node` in its slot `name`, or none. */
function listOf(node: unknown, name: string): unknown[] {
  const list = isRecord(node) ? node[name] : undefined
  return Array.isArray(list) ? list : []
}

/** Equality reads own fields only. */
function ownField(node: Fields, name: string): unknown {
  return Object.hasOwn(node, name) ? node[name] : undefined
}

/** C2-A-093: whether a cell of the rows of `table` carries span marks, read from the `span` field of each cell. */
function hasSpanMarks(table: Fields): boolean {
  return listOf(table, 'children').some((group) => listOf(group, 'children').some((row) => listOf(row, 'children').some(
    (cell) => isRecord(cell) && cell['type'] === 'table_cell' && ownField(cell, 'span') !== undefined,
  )))
}

/** The entries of a group that a copy of its own fields keeps with their type. */
function groupEntries(group: unknown): unknown[] {
  return isRecord(group) && Object.hasOwn(group, 'type') && Object.hasOwn(group, 'children') ? listOf(group, 'children') : []
}

function isRow(row: unknown): row is Fields {
  return isRecord(row) && ownField(row, 'type') === 'table_row' && Array.isArray(ownField(row, 'children'))
}

/** Whether two lists have the same length, the same holes and the `same` item in each place. */
function sameItems<Item>(a: readonly Item[], b: readonly Item[],
  same: (left: Item | undefined, right: Item | undefined) => boolean): boolean {
  if (a.length !== b.length) return false
  for (let index = 0; index < a.length; index++) if (index in a !== index in b || !same(a[index], b[index])) return false
  return true
}

function sameCellSpans(a: unknown, b: unknown): boolean {
  if (!isRecord(a) || !isRecord(b)) return !isRecord(a) && !isRecord(b)
  return ownField(a, 'span') === ownField(b, 'span') && ownField(a, 'colspan') === ownField(b, 'colspan') &&
    ownField(a, 'rowspan') === ownField(b, 'rowspan')
}

/** Whether the cells of two tables agree in marks and counts place by place: then the marks spell the same counts in both. */
function sameSpans(a: Fields, b: Fields): boolean {
  return sameItems(listOf(a, 'children'), listOf(b, 'children'), (group, otherGroup) =>
    sameItems(listOf(group, 'children'), listOf(otherGroup, 'children'), (row, otherRow) =>
      sameItems(listOf(row, 'children'), listOf(otherRow, 'children'), sameCellSpans)))
}

/** What the grid reads of a cell; anything else holds a slot without a count. */
function gridCell(cell: unknown): GridCell {
  if (!isRecord(cell) || ownField(cell, 'type') !== 'table_cell') return {}
  const span = ownField(cell, 'span')
  return {
    ...((span === 'colspan' || span === 'rowspan') && { span }),
    colspan: gridCount(ownField(cell, 'colspan')), rowspan: gridCount(ownField(cell, 'rowspan')),
  }
}

/** A value that is no number stays apart from a missing count. */
function gridCount(value: unknown): number | undefined {
  return value === undefined || typeof value === 'number' ? value : NaN
}

/**
 * C2-A-162: a table without the counts its span marks give, and without a count of 1, which needs no mark; any other
 * record as it is. A cell stands for each of its places, as a supplied tree may use one twice. The table may be any
 * value a caller compares, so its lists can have holes.
 */
function withoutSpelledCounts(table: Fields): Fields {
  if (ownField(table, 'type') !== 'table' || !Object.hasOwn(table, 'children') || !hasSpanMarks(table)) return table
  const groups = listOf(table, 'children')
  const spelled = new MarkedTableGrid(Array.from(groups, (group) => ({
    head: false,
    rows: groupEntries(group).filter(isRow).map((row) => ({ children: Array.from(listOf(row, 'children'), gridCell) })),
  }))).spelledCounts()
  let at = 0
  const bareRow = <Row>(row: Row): Row | Fields => {
    if (!isRow(row)) return row
    const counts = spelled[at++]
    return { ...row, children: listOf(row, 'children').map((cell, index) => bareCell(cell, counts?.get(index))) }
  }
  return { ...table, children: groups.map((group) => {
    const children = groupEntries(group)
    return isRecord(group) && children.length > 0 ? { ...group, children: children.map(bareRow) } : group
  }) }
}

function bareCell<Cell>(cell: Cell, spelled: SpelledCounts | undefined): Cell | Fields {
  if (!isRecord(cell) || ownField(cell, 'type') !== 'table_cell') return cell
  const colspan = spelled?.colspan === true || cell['colspan'] === 1
  const rowspan = spelled?.rowspan === true || cell['rowspan'] === 1
  if (!colspan && !rowspan) return cell
  return { ...cell, ...(colspan && { colspan: undefined }), ...(rowspan && { rowspan: undefined }) }
}

/** Item by item, skipping the holes of a sparse `a` as `every` did. */
function equalItems(a: unknown[], b: unknown[], context: ComparisonContext): boolean {
  for (let index = 0; index < a.length; index++) if (index in a && !equalValues(a[index], b[index], context)) return false
  return true
}

function isExpandedInclude(value: unknown): value is IncludeNode {
  return isRecord(value) && value['type'] === 'include' && value['children'] !== undefined
}

/** C2-N-075: the items of a list with the blocks of each expanded include in its place. */
function withIncluded(items: unknown[]): unknown[] {
  return items.some(isExpandedInclude)
    ? items.flatMap((item): readonly unknown[] => isExpandedInclude(item) ? expandedNode(item) : [item]) : items
}

function equalLists(a: unknown[], b: unknown[], context: ComparisonContext): boolean {
  // Parsed trees normally contain no adjacent text. Avoid two arrays per comparison in that case.
  if (a.length === b.length) {
    let adjacent = false
    for (let index = 1; index < a.length; index++) {
      if ((a[index - 1] as { type?: unknown } | null)?.type === 'text' &&
          (a[index] as { type?: unknown } | null)?.type === 'text' ||
          (b[index - 1] as { type?: unknown } | null)?.type === 'text' &&
          (b[index] as { type?: unknown } | null)?.type === 'text') { adjacent = true; break }
    }
    if (!adjacent) return equalItems(a, b, context)
  }
  const left = coalesced(a, context)
  const right = coalesced(b, context)
  return left.length === right.length && left.every((item, index) => equalValues(item, right[index], context))
}

function equalObjects(a: Fields, b: Fields, context: ComparisonContext): boolean {
  if (context >= DEEP_COMPARISON) {
    const same = (keys: TreeKeys): boolean => keys.key(a) === keys.key(b)
    return same(new TreeKeys()) && ((context & INCLUDED_BLOCKS) === 0 || same(new TreeKeys(undefined, true)))
  }
  if (a['type'] !== 'table' || b['type'] !== 'table' || sameSpans(a, b)) return equalRecords(a, b, context)
  return equalRecords(withoutSpelledCounts(a), withoutSpelledCounts(b), context)
}

function equalRecords(a: Fields, b: Fields, context: ComparisonContext): boolean {
  if ((context & INCLUDED_BLOCKS) !== 0 && a['type'] === 'include' && b['type'] === 'include' &&
    !equalValues(a['children'], b['children'], context)) return false
  const left = resultsOf(a)
  const right = resultsOf(b)
  return (context & OWN_KEYS_SAFE) !== 0 && plainRecord(a) && plainRecord(b)
    ? equalPlainFields(a, b, left, right, context + ONE_RECORD) : equalFields(a, b, left, right, context + ONE_RECORD)
}

type Results = ReadonlyMap<string, string | undefined> | null

/** `equalFields` without an array of keys per record: `for in` walks the own keys of a plain record and no others. */
function equalPlainFields(a: Fields, b: Fields, left: Results, right: Results,
  context: ComparisonContext): boolean {
  let count = 0
  for (const name in a) {
    const value = a[name]
    if (value === undefined || !comparedField(a, left, name)) continue
    count++
    if (!Object.hasOwn(b, name)) return false
    const other = b[name]
    if (other === undefined || !comparedField(b, right, name) || !equalValues(value, other, context)) return false
  }
  for (const name in b) if (b[name] !== undefined && comparedField(b, right, name)) count--
  return count === 0
}

function equalFields(a: Fields, b: Fields, left: Results, right: Results,
  context: ComparisonContext): boolean {
  let count = 0
  for (const name of Object.keys(a)) {
    const value = a[name]
    if (value === undefined || !comparedField(a, left, name)) continue
    count++
    if (!Object.hasOwn(b, name)) return false
    const other = b[name]
    if (other === undefined || !comparedField(b, right, name) || !equalValues(value, other, context)) return false
  }
  for (const name of Object.keys(b)) if (b[name] !== undefined && comparedField(b, right, name)) count--
  return count === 0
}

/**
 * The records open around the current one, times `ONE_RECORD`, plus whether the comparison may walk plain records with
 * `for in`: `Object.prototype` had no enumerable key when it started, so `for in` over a record with that prototype or
 * none gives the keys `Object.keys` gives. `INCLUDED_BLOCKS` compares the blocks of an include too.
 */
type ComparisonContext = number
const OWN_KEYS_UNSAFE = 0
const OWN_KEYS_SAFE = 1
const INCLUDED_BLOCKS = 2
const ONE_RECORD = 4
/** Copies of snippets nest deeper than the stack is sure to hold: below 200 records a comparison goes on by `TreeKeys`. */
const DEEP_COMPARISON = 200 * ONE_RECORD

function prototypeKeysFree(): boolean {
  for (const _name in Object.prototype) return false
  return true
}

/** A record whose prototype is `Object.prototype` or none, as JSON and object literals give. */
function plainRecord(value: Fields): boolean {
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function equalValues(a: unknown, b: unknown, context: ComparisonContext): boolean {
  if (Array.isArray(a)) return Array.isArray(b) && equalLists(a, b, context)
  if (!isRecord(a) || !isRecord(b)) return a === b
  return equalObjects(a, b, context)
}

/** C2-A-161: whether two trees are the same document. */
export function treesEqual(a: ReadonlyNode<Node>, b: ReadonlyNode<Node>): boolean {
  return equalValues(a, b, prototypeKeysFree() ? OWN_KEYS_SAFE : OWN_KEYS_UNSAFE)
}

/** C2-H-219: whether two trees are the same document and their includes hold the same blocks. */
export function includedTreesEqual(a: ReadonlyNode<Node>, b: ReadonlyNode<Node>): boolean {
  return equalValues(a, b, INCLUDED_BLOCKS | (prototypeKeysFree() ? OWN_KEYS_SAFE : OWN_KEYS_UNSAFE))
}

/** A string two trees share whenever `treesEqual` holds for them: it reads the fields that comparison reads. */
export function treeKey(node: ReadonlyNode<Node>): string {
  return keyOf(node, OWN_KEYS_UNSAFE)
}

/** `treeKey` of a list of nodes. */
export function treeListKey(nodes: readonly ReadonlyNode<Node>[]): string {
  return keyOf(nodes, OWN_KEYS_UNSAFE)
}

function keyOf(given: unknown, context: ComparisonContext): string {
  const value = isRecord(given) ? withoutSpelledCounts(given) : given
  if (Array.isArray(value)) return `[${coalesced(value, context).map((item) => keyOf(item, context)).join(',')}]`
  if (!isRecord(value)) return JSON.stringify(value) ?? 'u'
  const results = resultsOf(value)
  const names = Object.keys(value)
    .filter((name) => value[name] !== undefined && comparedField(value, results, name)).sort()
  return `{${names.map((name) => `${JSON.stringify(name)}:${keyOf(value[name], context)}`).join(',')}}`
}

const isObject = <T>(value: T): value is T & object => typeof value === 'object' && value !== null

/**
 * Short keys: two nodes of validated trees share one exactly when `treesEqual` holds for them. Each list and record is
 * numbered by its content and read once, so keying a tree and then the trees inside it stays linear, and a deep one
 * costs no stack. The trees must not change meanwhile.
 */
export class TreeKeys {
  private readonly numbers: Map<string, string>
  /** An empty key: the value is open, so reading it again would never end. */
  private readonly known = new WeakMap<object, string>()

  private readonly included: boolean

  /**
   * Keys that share `numbers` compare across instances, for trees that change between the calls. With `included` two
   * nodes share a key when `treesEqual` holds for them with the blocks of each expanded include read in its place.
   */
  constructor(numbers = new Map<string, string>(), included = false) {
    this.numbers = numbers
    this.included = included
  }

  key(node: object): string {
    return writeNested<object>(node, (value) => this.write(value))
  }

  private* write(value: object): NestedWriter<object> {
    const before = this.known.get(value)
    if (before === '') throw new RangeError('a tree holds itself')
    if (before !== undefined) return before
    this.known.set(value, '')
    let content = ''
    if (Array.isArray(value)) content = yield* this.list(this.included ? withIncluded(value) : value)
    else if (isRecord(value)) content = yield* this.record(withoutSpelledCounts(value))
    let number = this.numbers.get(content)
    if (number === undefined) this.numbers.set(content, number = `#${this.numbers.size}`)
    this.known.set(value, number)
    return number
  }

  private* list(list: Parameters<typeof coalesced>[0]): NestedWriter<object> {
    let content = '['
    for (const value of coalesced(list, OWN_KEYS_UNSAFE)) content += `${isObject(value) ? yield value : JSON.stringify(value)},`
    return content
  }

  private* record(record: Fields): NestedWriter<object> {
    const results = resultsOf(record)
    let content = '{'
    for (const name of Object.keys(record).sort()) {
      const value = record[name]
      if (value === undefined || !comparedField(record, results, name)) continue
      content += `${JSON.stringify(name)}:${isObject(value) ? yield value : JSON.stringify(value)},`
    }
    return content
  }
}
