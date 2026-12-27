// The JSON form of a tree (C2-A-012, C2-A-165) and tree equality (C2-A-161, C2-A-162).
import { type NestedWriter, writeNested } from './nested-writer.ts'
import { type DocumentNode, type Envelope, type ExtensionDeclaration, forEachSlot, isRecord, type Node,
  pointerKey, type ReadonlyDocumentNode, type ReadonlyNode } from './ast.ts'
import { AST_RESULTS } from './ast-tables.ts'
import { type AnnotationRangeSidecar, CarveTreeError, validateEnvelope, validateTree, validateTreeWithAnnotations } from './ast-validate.ts'
import { type ExtensionDefinition } from './extensions/types.ts'
import { utf8Length } from './positions.ts'
import { treeErrorDetail } from './tree-error.ts'
import { pushAll } from './arrays.ts'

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

/** C2-A-217: RFC 8785 orders object keys by UTF-16 code units at every depth. */
function canonicalJson(value: unknown, originRoot?: Node): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item, originRoot)).join(',')}]`
  const record = value as Record<string, unknown>
  if (originRoot !== undefined && record.origin !== undefined && typeof record.type === 'string' && AST_RESULTS.has(record.type)) {
    throw new CarveTreeError(originPath(originRoot, value as Node), 'reader-check', 'render-view origin is not an interchange field')
  }
  const keys = Object.keys(record).filter((key) => record[key] !== undefined).sort()
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key], originRoot)}`).join(',')}}`
}

/** C2-A-012, C2-A-013: the tree inside its envelope, for a storage or process boundary. */
export function encodeEnvelope(document: ReadonlyDocumentNode): string {
  rejectViewOrigins(document as DocumentNode)
  const envelope: Envelope = { astVersion: document.astVersion, document: document as DocumentNode }
  if (document.extensions !== undefined) envelope.extensions = document.extensions.map((entry) => ({
    ...entry, slots: [...entry.slots],
  }))
  return JSON.stringify(envelope)
}

/** C2-A-044: every U+0000 of an ingested string becomes U+FFFD. */
function cleanString(_key: string, value: unknown): unknown {
  return typeof value === 'string' && value.includes('\u0000') ? value.replaceAll('\u0000', '�') : value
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
    value = JSON.parse(json, cleanString)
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

/** The fields of a node or of a value in it. */
type Fields = Record<string, unknown>

/** The `when` of each result field, by node type; the first entry of a field decides, as in AST_RESULTS. */
const RESULT_WHEN: ReadonlyMap<string, ReadonlyMap<string, string | undefined>> = new Map([...AST_RESULTS].map(([type, fields]) => {
  const byField = new Map<string, string | undefined>()
  for (const entry of fields) if (!byField.has(entry.field)) byField.set(entry.field, entry.when)
  return [type, byField]
}))

/** The result fields of the type of `node`, or null where it has no typed entry. */
function resultsOf(node: Fields): ReadonlyMap<string, string | undefined> | null {
  const type = node['type']
  return typeof type === 'string' ? RESULT_WHEN.get(type) ?? null : null
}

/** Whether equality compares the field `name`, whose value is defined. `spanMarks`: the node stands in a table with span marks. */
function comparedField(node: Fields, results: ReadonlyMap<string, string | undefined> | null, name: string,
  spanMarks: boolean): boolean {
  if (results === null) return true
  if (name === 'pos' || name === 'segments' || name === 'srcByteLength') return false
  const when = results.get(name)
  if (when === undefined && !results.has(name)) return true
  if (when === 'reference use') return node['key'] === undefined
  if (when === 'derived from authored span mark') return !spanMarks
  return false
}

const TEXT_RUN = new Set(['type', 'value', 'pos', 'segments'])

/** Two texts whose other fields agree; only such runs join, so a field that differs is compared. */
function joinableTexts(last: unknown, next: unknown): last is { type: 'text', value?: string } {
  if (!isRecord(last) || !isRecord(next) || last['type'] !== 'text' || next['type'] !== 'text') return false
  const fields = (node: Fields): string[] =>
    Object.keys(node).filter((name) => !TEXT_RUN.has(name) && node[name] !== undefined)
  const own = fields(last)
  const other = fields(next)
  return own.length === other.length && own.every((name) =>
    Object.hasOwn(next, name) && sameValues(last[name], next[name]))
}

/** C2-A-040: adjacent text nodes compare as one. */
function coalesced(list: unknown[]): unknown[] {
  const out: unknown[] = []
  for (const item of list) {
    const last = out[out.length - 1]
    if (joinableTexts(last, item)) {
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

/** C2-A-093: whether a cell of the rows of `table` carries span marks, read from the `span` field of each cell. */
function hasSpanMarks(table: Fields): boolean {
  return listOf(table, 'children').some((group) => listOf(group, 'children').some((row) => listOf(row, 'children').some(
    (cell) => isRecord(cell) && cell['type'] === 'table_cell' && cell['span'] !== undefined,
  )))
}

/** Item by item, skipping the holes of a sparse `a` as `every` did. */
function equalItems(a: unknown[], b: unknown[], spanMarks: boolean, comparison: Comparison): boolean {
  for (let index = 0; index < a.length; index++) if (index in a && !equalValues(a[index], b[index], spanMarks, comparison)) return false
  return true
}

function equalLists(a: unknown[], b: unknown[], spanMarks: boolean, comparison: Comparison): boolean {
  // Parsed trees normally contain no adjacent text. Avoid two arrays per comparison in that case.
  if (a.length === b.length) {
    let adjacent = false
    for (let index = 1; index < a.length; index++) {
      if ((a[index - 1] as { type?: unknown } | null)?.type === 'text' &&
          (a[index] as { type?: unknown } | null)?.type === 'text' ||
          (b[index - 1] as { type?: unknown } | null)?.type === 'text' &&
          (b[index] as { type?: unknown } | null)?.type === 'text') { adjacent = true; break }
    }
    if (!adjacent) return equalItems(a, b, spanMarks, comparison)
  }
  const left = coalesced(a)
  const right = coalesced(b)
  return left.length === right.length && left.every((item, index) => equalValues(item, right[index], spanMarks, comparison))
}

function equalObjects(a: Fields, b: Fields, spanMarks: boolean, comparison: Comparison): boolean {
  if (comparison >= COMPARISON_END) {
    deferred.push({ a, b, spanMarks })
    return true
  }
  const inner = a['type'] === 'table' ? hasSpanMarks(a) || hasSpanMarks(b) : spanMarks
  const left = resultsOf(a)
  const right = resultsOf(b)
  return (comparison & OWN_KEYS_SAFE) !== 0 && plainRecord(a) && plainRecord(b)
    ? equalPlainFields(a, b, left, right, inner, comparison + ONE_RECORD) : equalFields(a, b, left, right, inner, comparison + ONE_RECORD)
}

type Results = ReadonlyMap<string, string | undefined> | null

/** `equalFields` without an array of keys per record: `for in` walks the own keys of a plain record and no others. */
function equalPlainFields(a: Fields, b: Fields, left: Results, right: Results, inner: boolean,
  comparison: Comparison): boolean {
  let count = 0
  for (const name in a) {
    const value = a[name]
    if (value === undefined || !comparedField(a, left, name, inner)) continue
    count++
    if (!Object.hasOwn(b, name)) return false
    const other = b[name]
    if (other === undefined || !comparedField(b, right, name, inner) || !equalValues(value, other, inner, comparison)) return false
  }
  for (const name in b) if (b[name] !== undefined && comparedField(b, right, name, inner)) count--
  return count === 0
}

function equalFields(a: Fields, b: Fields, left: Results, right: Results, inner: boolean,
  comparison: Comparison): boolean {
  let count = 0
  for (const name of Object.keys(a)) {
    const value = a[name]
    if (value === undefined || !comparedField(a, left, name, inner)) continue
    count++
    if (!Object.hasOwn(b, name)) return false
    const other = b[name]
    if (other === undefined || !comparedField(b, right, name, inner) || !equalValues(value, other, inner, comparison)) return false
  }
  for (const name of Object.keys(b)) if (b[name] !== undefined && comparedField(b, right, name, inner)) count--
  return count === 0
}

/**
 * The records open around the current one, times `ONE_RECORD`, plus whether the comparison may walk plain records with
 * `for in`: `Object.prototype` had no enumerable key when it started, so `for in` over a record with that prototype or
 * none gives the keys `Object.keys` gives.
 */
type Comparison = number
const OWN_KEYS_SAFE = 1
const ONE_RECORD = 2
/** Copies of snippets nest deeper than the stack is sure to hold, so a comparison opens at most 200 records inside one another. */
const COMPARISON_END = 200 * ONE_RECORD

interface DeferredPair { a: Fields, b: Fields, spanMarks: boolean }

/** The pairs below `COMPARISON_END` of the comparison under way, taken as equal at their place and compared at its end. */
let deferred: DeferredPair[] = []

function prototypeKeysFree(): boolean {
  for (const _name in Object.prototype) return false
  return true
}

/** A record whose prototype is `Object.prototype` or none, as JSON and object literals give. */
function plainRecord(value: Fields): boolean {
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function equalValues(a: unknown, b: unknown, spanMarks: boolean, comparison: Comparison): boolean {
  if (Array.isArray(a)) return Array.isArray(b) && equalLists(a, b, spanMarks, comparison)
  if (!isRecord(a) || !isRecord(b)) return a === b
  return equalObjects(a, b, spanMarks, comparison)
}

function sameValues(a: unknown, b: unknown): boolean {
  const start = prototypeKeysFree() ? OWN_KEYS_SAFE : 0
  const outer = deferred
  deferred = []
  let same = equalValues(a, b, false, start)
  for (let pair = deferred.pop(); same && pair !== undefined; pair = deferred.pop()) {
    same = equalObjects(pair.a, pair.b, pair.spanMarks, start)
  }
  deferred = outer
  return same
}

/** C2-A-161: whether two trees are the same document. */
export function treesEqual(a: ReadonlyNode<Node>, b: ReadonlyNode<Node>): boolean {
  return sameValues(a, b)
}

/** A string two trees share whenever `treesEqual` holds for them: it reads the fields that comparison reads. */
export function treeKey(node: ReadonlyNode<Node>): string {
  const parts: string[] = []
  const pending: (string | KeyPart)[] = [{ value: node, spanMarks: false }]
  for (let part = pending.pop(); part !== undefined; part = pending.pop()) {
    if (typeof part === 'string') parts.push(part)
    else if (Array.isArray(part.value)) pushListKey(pending, part.value, part.spanMarks)
    else if (isRecord(part.value)) pushRecordKey(pending, part.value, part.spanMarks)
  }
  return parts.join('')
}

/** A list or record whose key is still to be written; a string beside it is written as it stands. */
interface KeyPart { value: object, spanMarks: boolean }

/** Pushes the key of `value` behind `label`. */
function pushKey(pending: (string | KeyPart)[], label: string, value: unknown, spanMarks: boolean): void {
  if (typeof value === 'object' && value !== null) pending.push({ value, spanMarks }, label)
  else pending.push(label + (JSON.stringify(value) ?? 'u'))
}

function pushListKey(pending: (string | KeyPart)[], list: unknown[], spanMarks: boolean): void {
  const items = coalesced(list)
  pending.push(']')
  for (let at = items.length - 1; at > 0; at--) pushKey(pending, ',', items[at], spanMarks)
  if (items.length > 0) pushKey(pending, '[', items[0], spanMarks)
  else pending.push('[')
}

function pushRecordKey(pending: (string | KeyPart)[], value: Fields, spanMarks: boolean): void {
  const inner = value['type'] === 'table' ? hasSpanMarks(value) : spanMarks
  const results = resultsOf(value)
  const names = Object.keys(value)
    .filter((name) => value[name] !== undefined && comparedField(value, results, name, inner)).sort()
  pending.push('}')
  for (let at = names.length - 1; at >= 0; at--) {
    const name = names[at]!
    pushKey(pending, `${at > 0 ? ',' : ''}${JSON.stringify(name)}:`, value[name], inner)
  }
  pending.push('{')
}

/**
 * Keys as `treeKey` gives them, but short: each list and record is numbered by its content and read once, so a caller
 * that keys a tree and then the trees inside it does not read them again. The trees must not change meanwhile.
 */
export class TreeKeys {
  private readonly numbers = new Map<string, string>()
  private readonly known = [new WeakMap<object, string>(), new WeakMap<object, string>()] as const

  key(node: ReadonlyNode<Node>): string {
    return writeNested<KeyPart>({ value: node, spanMarks: false }, (slot) => this.write(slot))
  }

  private* write({ value, spanMarks }: KeyPart): NestedWriter<KeyPart> {
    const known = this.known[spanMarks ? 1 : 0]
    const before = known.get(value)
    if (before !== undefined) return before
    const parts: (string | KeyPart)[] = []
    if (Array.isArray(value)) pushListKey(parts, value, spanMarks)
    else if (isRecord(value)) pushRecordKey(parts, value, spanMarks)
    let content = ''
    for (let part = parts.pop(); part !== undefined; part = parts.pop()) content += typeof part === 'string' ? part : yield part
    let number = this.numbers.get(content)
    if (number === undefined) this.numbers.set(content, number = `#${this.numbers.size}`)
    known.set(value, number)
    return number
  }
}
