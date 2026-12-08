// The reader side of the source-layout record (C2-L-007 to C2-L-012, C2-L-020, C2-L-027): a record
// that the document refuses fails with a typed error that names the field and what was wrong.
import { type ExtensionDeclaration, isRecord, pointerToken, type ReadonlyDocumentNode } from './ast.ts'
import { CarveError } from './error.ts'
import { LAYOUT_VERSION, type SourceLayout } from './layout.ts'
import { utf8Length } from './positions.ts'
import { INCLUDE_OPTIONS } from './render-tables.ts'

/** Why a reader refuses a source-layout record (C2-L-058, C2-T-080); the message carries the detail. */
export type LayoutErrorReason = 'entry-order' | 'invalid-encoding' | 'invalid-range' | 'invalid-record' | 'invalid-wraps'
  | 'tree-mismatch' | 'unpaired-raw' | 'unsupported-version'

/** A record that a reader refuses. `path` is an RFC 6901 pointer to the field inside the record. */
export class CarveLayoutError extends CarveError {
  override readonly name = 'CarveLayoutError'
  readonly path: string
  readonly reason: LayoutErrorReason

  constructor(path: string, reason: LayoutErrorReason, detail: string) {
    super(`${path === '' ? '/' : path}: ${detail}`)
    this.path = path
    this.reason = reason
  }
}

type Fields = Record<string, unknown>
type Check = (value: unknown, path: string) => void

const ROOT_FIELDS = ['version', 'encoding', 'source', 'lineEndings', 'bom', 'nodes']
const LINE_ENDINGS = ['none', 'lf', 'crlf', 'cr', 'mixed']
const ENCODINGS = ['utf-8', 'base64']
const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const WRAP_FIELDS = ['line', 'path', 'offset', 'row', 'col']
// C2-L-058: with a tree, C2-L-027 is judged only on the nodes of its row in C2-L-009.
const RAW_TYPES = new Set(['code_block', 'div', 'admonition', 'directive', 'line_block', 'raw_block', 'frontmatter'])

/** Whether the node of `entry` has `openerRaw` and `closerRaw`: one of RAW_TYPES, a fenced quote or a block comment. */
function hasRawRuns(node: Fields, entry: Fields): boolean {
  if (node['type'] === 'block_quote') return entry['fenced'] === true
  if (node['type'] === 'comment') return node['form'] === 'block'
  return typeof node['type'] === 'string' && RAW_TYPES.has(node['type'])
}

function fail(path: string, detail: string, reason: LayoutErrorReason = 'invalid-record'): never {
  throw new CarveLayoutError(path, reason, detail)
}

const checkBoolean: Check = (value, path) => {
  if (typeof value !== 'boolean') fail(path, 'is not a boolean')
}

const checkString: Check = (value, path) => {
  if (typeof value !== 'string') fail(path, 'is not a string')
}

function checkCount(value: unknown, path: string, minimum = 0): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < minimum) fail(path, `is not an integer of at least ${minimum}`)
  return value
}

function oneOf(values: readonly string[]): Check {
  return (value, path) => {
    if (typeof value !== 'string' || !values.includes(value)) fail(path, `is not one of ${values.join(', ')}`)
  }
}

/** C2-L-010: the empty string, or parts that each start with a slash, in which a tilde stands before 0 or 1. */
const checkPointer: Check = (value, path) => {
  if (typeof value !== 'string') fail(path, 'is not a string')
  if (value !== '' && !value.startsWith('/')) fail(path, 'is not a JSON Pointer')
  for (let at = value.indexOf('~'); at >= 0; at = value.indexOf('~', at + 1)) {
    if (value[at + 1] !== '0' && value[at + 1] !== '1') fail(path, 'is not a JSON Pointer')
  }
}

/** C2-L-020: each wrap has `line`, `path` and `offset`, and an optional `row` and `col`. */
const checkWraps: Check = (value, path) => {
  if (!Array.isArray(value)) fail(path, 'is not a list')
  value.forEach((wrap: unknown, index) => {
    const at = `${path}/${index}`
    if (!isRecord(wrap)) fail(at, 'is not an object')
    for (const key of Object.keys(wrap)) if (!WRAP_FIELDS.includes(key)) fail(`${at}/${key}`, 'is not a field of a wrap')
    checkCount(wrap['line'], `${at}/line`, 1)
    checkPointer(wrap['path'], `${at}/path`)
    checkCount(wrap['offset'], `${at}/offset`)
    if (wrap['row'] !== undefined) checkCount(wrap['row'], `${at}/row`)
    if (wrap['col'] !== undefined) checkCount(wrap['col'], `${at}/col`)
  })
}

/**
 * C2-L-020, C2-L-048: the wraps of the entry at `index`, already checked by the schema, are sorted by `line`, `row`, `col`,
 * and none starts past `span`, the byte length of its cell. `length` is the byte length of the source.
 */
function checkWrapOrder(wraps: readonly unknown[], index: number, span: number, length: number): void {
  let line = 0
  let row = 0
  let col = 0
  wraps.forEach((wrap, wrapIndex) => {
    const at = `/nodes/${index}/wraps/${wrapIndex}`
    if (!isRecord(wrap)) return
    const own = checkCount(wrap['line'], `${at}/line`, 1)
    const ownRow = wrap['row'] === undefined ? 0 : checkCount(wrap['row'], `${at}/row`)
    const ownCol = wrap['col'] === undefined ? 0 : checkCount(wrap['col'], `${at}/col`)
    if (own < line) fail(`${at}/line`, 'is not sorted by line', 'invalid-wraps')
    if (own === line && ownRow < row) fail(`${at}/row`, 'is not sorted by row', 'invalid-wraps')
    if (own === line && ownRow === row && ownCol < col) fail(`${at}/col`, 'is not sorted by col', 'invalid-wraps')
    // Migration without source has a synthetic empty span while the wrap still indexes a text value.
    if (length > 0 && checkCount(wrap['offset'], `${at}/offset`) > span) {
      fail(`${at}/offset`, 'is past the source span of its cell', 'invalid-range')
    }
    line = own
    row = ownRow
    col = ownCol
  })
}

const checkOptionSpelling: Check = (value, path) => {
  if (!isRecord(value)) fail(path, 'is not an object')
  for (const [name, written] of Object.entries(value)) {
    if (!INCLUDE_OPTIONS.has(name)) fail(`${path}/${name}`, 'is not an include option')
    checkString(written, `${path}/${name}`)
  }
}

/** C2-L-009: the facts an entry may have, each with the check of its value. */
const FACTS = new Map<string, Check>([
  ['bare', checkBoolean],
  ['fenced', checkBoolean],
  ['hardBreakOpener', checkBoolean],
  ['wraps', checkWraps],
  ['continuationLines', (value, path) => void checkCount(value, path)],
  ['rawRef', checkString],
  ['optionSpelling', checkOptionSpelling],
  ['sourceFormat', oneOf(['pipe', 'csv', 'tsv'])],
  ['headerRows', (value, path) => void checkCount(value, path)],
  ['markerRaw', checkString],
  ['markerColumn', (value, path) => void checkCount(value, path)],
  ['contentColumn', (value, path) => void checkCount(value, path)],
  ['continuationStyle', oneOf(['lazy', 'indent', 'marker_line', 'none'])],
  ['blankLinesBefore', (value, path) => void checkCount(value, path)],
  ['blankLinesAfter', (value, path) => void checkCount(value, path)],
  ['openerRaw', checkString],
  ['closerRaw', checkString],
  ['metadataSeparatorRaw', checkString],
  ['attachment', oneOf(['preceding', 'none'])],
])

/** C2-L-027: the two runs come as a pair, and the opener is never empty. */
function checkFence(entry: Fields, path: string): void {
  const opener = entry['openerRaw']
  if ((opener === undefined) !== (entry['closerRaw'] === undefined)) fail(path, 'openerRaw and closerRaw come as a pair', 'unpaired-raw')
  if (opener === '') fail(`${path}/openerRaw`, 'is empty', 'unpaired-raw')
}

/** Checks one entry and returns its path. `length` is the byte length of the source (C2-L-012). */
function checkEntry(entry: unknown, path: string, length: number): string {
  if (!isRecord(entry)) fail(path, 'is not an object')
  checkPointer(entry['path'], `${path}/path`)
  const start = checkCount(entry['startByte'], `${path}/startByte`)
  const end = checkCount(entry['endByte'], `${path}/endByte`)
  if (start > end) fail(`${path}/startByte`, 'is behind endByte', 'invalid-range')
  if (end > length) fail(`${path}/endByte`, 'is past the end of the source', 'invalid-range')
  for (const key of Object.keys(entry)) {
    if (key === 'path' || key === 'startByte' || key === 'endByte') continue
    const check = FACTS.get(key)
    if (check === undefined) fail(`${path}/${key}`, 'is not a field of a node entry')
    check(entry[key], `${path}/${key}`)
  }
  return entry['path'] as string
}

function checkRoot(record: Fields): void {
  for (const key of ROOT_FIELDS) if (record[key] === undefined) fail(`/${key}`, 'is missing')
  for (const key of Object.keys(record)) if (!ROOT_FIELDS.includes(key)) fail(`/${key}`, 'is not a field of the record')
  // C2-L-008.
  if (record['version'] !== LAYOUT_VERSION) {
    fail('/version', `version ${String(record['version'])} is not implemented`, 'unsupported-version')
  }
  oneOf(ENCODINGS)(record['encoding'], '/encoding')
  checkString(record['source'], '/source')
  oneOf(LINE_ENDINGS)(record['lineEndings'], '/lineEndings')
  checkBoolean(record['bom'], '/bom')
  if (!Array.isArray(record['nodes'])) fail('/nodes', 'is not a list')
}

// The slots of a node in the order in which the source holds them.
const SLOT_ORDER = ['title', 'children', 'caption', 'columns']

function compareSegments(a: string, b: string): number {
  const numberA = Number(a)
  const numberB = Number(b)
  if (Number.isInteger(numberA) && Number.isInteger(numberB)) return numberA - numberB
  const slot = SLOT_ORDER.indexOf(a) - SLOT_ORDER.indexOf(b)
  if (slot !== 0) return slot
  return a < b ? -1 : a > b ? 1 : 0
}

/** The six bits of the base64 digit at `at` of `text`, or -1 for padding. */
function digit(text: string, at: number, padding: boolean): number {
  const value = BASE64.indexOf(text[at] ?? '')
  if (value >= 0 || (padding && text[at] === '=')) return value
  return fail('/source', `is not base64: ${JSON.stringify(text[at])} at ${at}`, 'invalid-encoding')
}

/** C2-L-056: the bytes of a base64 source in the alphabet of RFC 4648, section 4, with padding. */
function base64Bytes(text: string): Uint8Array {
  if (text.length % 4 !== 0) fail('/source', 'is not base64: its length is not a multiple of 4', 'invalid-encoding')
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0
  const bytes = new Uint8Array(text.length / 4 * 3 - padding)
  for (let at = 0; at < text.length; at += 4) {
    const last = at + 4 === text.length
    const bits = digit(text, at, false) << 18 | digit(text, at + 1, false) << 12
      | Math.max(0, digit(text, at + 2, last && padding === 2)) << 6 | Math.max(0, digit(text, at + 3, last && padding > 0))
    const out = at / 4 * 3
    bytes[out] = bits >> 16
    if (out + 1 < bytes.length) bytes[out + 1] = bits >> 8 & 0xff
    if (out + 2 < bytes.length) bytes[out + 2] = bits & 0xff
  }
  return bytes
}

/** C2-L-012, C2-L-056: the byte length of the input: its UTF-8 bytes, or the bytes of a base64 source. */
function inputLength(record: Fields): number {
  const source = record['source'] as string
  if (record['encoding'] === 'utf-8') return utf8Length(source)
  const bytes = base64Bytes(source)
  let wellFormed = true
  try {
    STRICT_UTF8.decode(bytes)
  } catch {
    wellFormed = false
  }
  if (wellFormed) fail('/encoding', 'is base64 for bytes that are well-formed UTF-8', 'invalid-encoding')
  return bytes.length
}

/** C2-L-011 with C2-X-020: the order of two pointers, where the named slots of an extension node follow its declaration. */
class SlotOrder {
  readonly #tree: ReadonlyDocumentNode | undefined
  /** The last path read and its segments, which the next call compares against. */
  #lastPath = ''
  #last: readonly string[] = []
  /** The unordered slots already left, by the pointer of the slot. */
  readonly #left = new Set<string>()

  constructor(tree: ReadonlyDocumentNode | undefined) {
    this.#tree = tree
  }

  /**
   * Whether `path` does not stand behind `previous`. Two named slots of one node that the tree does not order pass,
   * unless `path` goes back into a slot already left.
   */
  notAfter(path: string, previous: string): boolean {
    const left = path.split('/')
    const right = this.#lastPath === previous ? this.#last : previous.split('/')
    this.#lastPath = path
    this.#last = left
    if (path === previous) return true
    const length = Math.min(left.length, right.length)
    for (let at = 0; at < length; at++) {
      const a = left[at] ?? ''
      const b = right[at] ?? ''
      if (a === b) continue
      // The keys below `slots` are the names an extension declares, not fields, so `title` there has no rank.
      if (at > 1 && left[at - 1] === 'slots') {
        const order = this.#declared(left.slice(1, at - 1), a, b)
        return order === null ? this.#reenters(left.slice(0, at + 1).join('/'), right.slice(0, at + 1).join('/')) : order <= 0
      }
      const order = compareSegments(a, b)
      if (order !== 0) return order < 0
    }
    return left.length <= right.length
  }

  /** Without an order for two slots, each slot's entries stand together: a slot once left is not entered again. */
  #reenters(entering: string, leaving: string): boolean {
    this.#left.add(leaving)
    return this.#left.has(entering)
  }

  /** The declaration order of the slots `a` and `b` of the extension node at `segments`, or null where it is unknown. */
  #declared(segments: readonly string[], a: string, b: string): number | null {
    let node: unknown = this.#tree
    for (const segment of segments) {
      node = Array.isArray(node) ? node[Number(segment)] : isRecord(node) ? node[unescape(segment)] : undefined
    }
    const name = isRecord(node) ? node['name'] : undefined
    const declarations = this.#tree?.extensions
    const declaration = Array.isArray(declarations)
      ? (declarations as readonly ExtensionDeclaration[]).find((entry) => isRecord(entry) && entry.name === name) : undefined
    const slots = declaration?.slots
    if (!Array.isArray(slots)) return null
    const first = slots.indexOf(unescape(a))
    const second = slots.indexOf(unescape(b))
    return first < 0 || second < 0 ? null : first - second
  }
}

/** The node an entry path names in `tree`, or null where it names none (C2-L-058). */
class EntryTypes {
  readonly #tree: ReadonlyDocumentNode
  /** The nodes of the entry paths already read: entries come in document order, so a parent is usually among them. */
  readonly #known = new Map<string, Fields>()

  constructor(tree: ReadonlyDocumentNode) {
    this.#tree = tree
  }

  nodeAt(path: string): Fields | null {
    const slot = path.lastIndexOf('/', path.lastIndexOf('/') - 1)
    const parent = slot < 0 ? undefined : this.#known.get(path.slice(0, slot))
    let node: unknown = path === '' ? this.#tree : parent ?? this.#tree
    for (const part of path.slice(parent === undefined ? 0 : slot).split('/').slice(1)) {
      if (!isRecord(node) && !Array.isArray(node)) return null
      const token = pointerToken(part)
      node = Object.hasOwn(node, token) ? Reflect.get(node, token) : undefined
    }
    if (!isRecord(node) || typeof node['type'] !== 'string') return null
    this.#known.set(path, node)
    return node
  }
}

function unescape(segment: string): string {
  return segment.replaceAll('~1', '/').replaceAll('~0', '~')
}

/**
 * Returns `value` as a record, or throws a `CarveLayoutError` for a record the document refuses. `tree`, the tree the
 * record belongs to, orders the named slots of an extension node (C2-X-020), and C2-L-020 and C2-L-027 are judged only on
 * an entry whose node in it has a type that defines the fact (C2-L-058); without it, every entry is judged.
 */
export function validateLayout(value: unknown, tree?: ReadonlyDocumentNode): SourceLayout {
  if (!isRecord(value)) fail('', 'the record is not an object')
  checkRoot(value)
  const order = new SlotOrder(tree)
  const types = tree === undefined ? null : new EntryTypes(tree)
  const length = inputLength(value)
  let previous: string | null = null
  ;(value['nodes'] as unknown[]).forEach((entry, index) => {
    const path = checkEntry(entry, `/nodes/${index}`, length)
    if (!isRecord(entry)) return
    // Without a tree every entry is judged; with one, C2-L-020 only on a cell and C2-L-027 only where hasRawRuns holds.
    const node = types === null ? undefined : types.nodeAt(path)
    const wraps = entry['wraps']
    if (Array.isArray(wraps) && (node === undefined || node?.['type'] === 'table_cell')) {
      checkWrapOrder(wraps, index, checkCount(entry['endByte'], '') - checkCount(entry['startByte'], ''), length)
    }
    if (node === undefined || (node !== null && hasRawRuns(node, entry))) checkFence(entry, `/nodes/${index}`)
    // C2-L-011: in document order, each path once.
    if (previous !== null && order.notAfter(path, previous)) {
      fail(`/nodes/${index}/path`, path === previous ? 'is a duplicate path' : 'is not in document order', 'entry-order')
    }
    previous = path
  })
  return value as unknown as SourceLayout
}
