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
/** Where a checked object is: a pointer, or the index of a node entry. */
type Base = string | number
/** Checks the field `key` of the object at `base`; the pointer of a refused field is only built on failure. */
type Check = (value: unknown, base: Base, key: string) => void

/** The pointer of the field `key` of the object at `base`. */
function pointer(base: Base, key: string): string {
  return typeof base === 'number' ? `/nodes/${base}/${key}` : `${base}/${key}`
}

/** What `checkEntry` saw among the keys of an entry, so that absent facts are not read again. */
const HAS_WRAPS = 1
const HAS_RAW = 2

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

function isCell(node: Fields): boolean {
  return node['type'] === 'table_cell'
}

function fail(path: string, detail: string, reason: LayoutErrorReason = 'invalid-record'): never {
  throw new CarveLayoutError(path, reason, detail)
}

const checkBoolean: Check = (value, base, key) => {
  if (typeof value !== 'boolean') fail(pointer(base, key), 'is not a boolean')
}

const checkString: Check = (value, base, key) => {
  if (typeof value !== 'string') fail(pointer(base, key), 'is not a string')
}

function checkCount(value: unknown, base: Base, key: string, minimum = 0): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < minimum) {
    fail(pointer(base, key), `is not an integer of at least ${minimum}`)
  }
  return value
}

const checkCountField: Check = (value, base, key) => void checkCount(value, base, key)

function oneOf(values: readonly string[]): Check {
  return (value, base, key) => {
    if (typeof value !== 'string' || !values.includes(value)) fail(pointer(base, key), `is not one of ${values.join(', ')}`)
  }
}

/** C2-L-010: the empty string, or parts that each start with a slash, in which a tilde stands before 0 or 1. */
const checkPointer: Check = (value, base, key) => {
  if (typeof value !== 'string') fail(pointer(base, key), 'is not a string')
  if (value !== '' && value.charCodeAt(0) !== 0x2f) fail(pointer(base, key), 'is not a JSON Pointer')
  for (let at = value.indexOf('~'); at >= 0; at = value.indexOf('~', at + 1)) {
    if (value[at + 1] !== '0' && value[at + 1] !== '1') fail(pointer(base, key), 'is not a JSON Pointer')
  }
}

/** C2-L-020: each wrap has `line`, `path` and `offset`, and an optional `row` and `col`. */
const checkWraps: Check = (value, base, key) => {
  if (!Array.isArray(value)) fail(pointer(base, key), 'is not a list')
  value.forEach((wrap: unknown, index) => {
    const at = `${pointer(base, key)}/${index}`
    if (!isRecord(wrap)) fail(at, 'is not an object')
    for (const field of Object.keys(wrap)) if (!WRAP_FIELDS.includes(field)) fail(`${at}/${field}`, 'is not a field of a wrap')
    checkCount(wrap['line'], at, 'line', 1)
    checkPointer(wrap['path'], at, 'path')
    checkCount(wrap['offset'], at, 'offset')
    if (wrap['row'] !== undefined) checkCount(wrap['row'], at, 'row')
    if (wrap['col'] !== undefined) checkCount(wrap['col'], at, 'col')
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
    const own = checkCount(wrap['line'], at, 'line', 1)
    const ownRow = wrap['row'] === undefined ? 0 : checkCount(wrap['row'], at, 'row')
    const ownCol = wrap['col'] === undefined ? 0 : checkCount(wrap['col'], at, 'col')
    if (own < line) fail(`${at}/line`, 'is not sorted by line', 'invalid-wraps')
    if (own === line && ownRow < row) fail(`${at}/row`, 'is not sorted by row', 'invalid-wraps')
    if (own === line && ownRow === row && ownCol < col) fail(`${at}/col`, 'is not sorted by col', 'invalid-wraps')
    // Migration without source has a synthetic empty span while the wrap still indexes a text value.
    if (length > 0 && checkCount(wrap['offset'], at, 'offset') > span) {
      fail(`${at}/offset`, 'is past the source span of its cell', 'invalid-range')
    }
    line = own
    row = ownRow
    col = ownCol
  })
}

const checkOptionSpelling: Check = (value, base, key) => {
  const path = pointer(base, key)
  if (!isRecord(value)) fail(path, 'is not an object')
  for (const [name, written] of Object.entries(value)) {
    if (!INCLUDE_OPTIONS.has(name)) fail(`${path}/${name}`, 'is not an include option')
    checkString(written, path, name)
  }
}

/** C2-L-009: the facts an entry may have, each with the check of its value. */
const FACTS = new Map<string, Check>([
  ['bare', checkBoolean],
  ['fenced', checkBoolean],
  ['hardBreakOpener', checkBoolean],
  ['wraps', checkWraps],
  ['continuationLines', checkCountField],
  ['rawRef', checkString],
  ['optionSpelling', checkOptionSpelling],
  ['sourceFormat', oneOf(['pipe', 'csv', 'tsv'])],
  ['headerRows', checkCountField],
  ['markerRaw', checkString],
  ['markerColumn', checkCountField],
  ['contentColumn', checkCountField],
  ['continuationStyle', oneOf(['lazy', 'indent', 'marker-line', 'none'])],
  ['blankLinesBefore', checkCountField],
  ['blankLinesAfter', checkCountField],
  ['openerRaw', checkString],
  ['closerRaw', checkString],
  ['metadataSeparatorRaw', checkString],
  ['attachment', oneOf(['preceding', 'none'])],
])

/** C2-L-027: the two runs come as a pair, and the opener is never empty. */
function fencePairs(entry: Fields): boolean {
  const opener = entry['openerRaw']
  return (opener === undefined) === (entry['closerRaw'] === undefined) && opener !== ''
}

function checkFence(entry: Fields, path: string): void {
  const opener = entry['openerRaw']
  if ((opener === undefined) !== (entry['closerRaw'] === undefined)) fail(path, 'openerRaw and closerRaw come as a pair', 'unpaired-raw')
  if (opener === '') fail(`${path}/openerRaw`, 'is empty', 'unpaired-raw')
}

/**
 * Checks the entry at `index` and returns HAS_WRAPS and HAS_RAW for the facts it has. `length` is the byte length of the
 * source (C2-L-012).
 */
function checkEntry(entry: unknown, index: number, length: number): number {
  if (!isRecord(entry)) fail(`/nodes/${index}`, 'is not an object')
  checkPointer(entry['path'], index, 'path')
  const start = checkCount(entry['startOffset'], index, 'startOffset')
  const end = checkCount(entry['endOffset'], index, 'endOffset')
  if (start > end) fail(pointer(index, 'startOffset'), 'is behind endOffset', 'invalid-range')
  if (end > length) fail(pointer(index, 'endOffset'), 'is past the end of the source', 'invalid-range')
  let seen = 0
  for (const key of Object.keys(entry)) {
    if (key === 'path' || key === 'startOffset' || key === 'endOffset') continue
    const check = FACTS.get(key)
    if (check === undefined) fail(pointer(index, key), 'is not a field of a node entry')
    check(entry[key], index, key)
    if (key === 'wraps') seen |= HAS_WRAPS
    else if (key === 'openerRaw' || key === 'closerRaw') seen |= HAS_RAW
  }
  return seen
}

function checkRoot(record: Fields): void {
  for (const key of ROOT_FIELDS) if (record[key] === undefined) fail(`/${key}`, 'is missing')
  for (const key of Object.keys(record)) if (!ROOT_FIELDS.includes(key)) fail(`/${key}`, 'is not a field of the record')
  // C2-L-008.
  if (record['version'] !== LAYOUT_VERSION) {
    fail('/version', `version ${String(record['version'])} is not implemented`, 'unsupported-version')
  }
  oneOf(ENCODINGS)(record['encoding'], '', 'encoding')
  checkString(record['source'], '', 'source')
  oneOf(LINE_ENDINGS)(record['lineEndings'], '', 'lineEndings')
  checkBoolean(record['bom'], '', 'bom')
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
    if (path === previous) return true
    const quick = quickOrder(path, previous)
    if (quick !== null) return quick
    const left = path.split('/')
    const right = previous.split('/')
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

/** The end of the segment of `path` that holds `at`. */
function segmentEnd(path: string, at: number): number {
  const end = path.indexOf('/', at)
  return end < 0 ? path.length : end
}

/** The value of the digits from `start` to `end` of `path`, or -1 where the segment is not a short run of digits. */
function index(path: string, start: number, end: number): number {
  if (end === start || end - start > 15) return -1
  let value = 0
  for (let at = start; at < end; at++) {
    const code = path.charCodeAt(at) - 0x30
    if (code < 0 || code > 9) return -1
    value = value * 10 + code
  }
  return value
}

/**
 * `notAfter` for two different paths without splitting them: the order of the first segment they differ in, or null
 * where that segment needs the full comparison (a named slot, or two numbers that read the same).
 */
/** The order of two paths of which one is an ancestor of the other, or null where neither is. */
function lineageOrder(path: string, previous: string): boolean | null {
  // A descendant follows its ancestor, and an ancestor never follows its descendant.
  if (path.length > previous.length && path.charCodeAt(previous.length) === 0x2f && path.startsWith(previous)) return false
  if (previous.length > path.length && previous.charCodeAt(path.length) === 0x2f && previous.startsWith(path)) return true
  return null
}

/** The start of the first segment in which `path` and `previous` differ: behind the deepest ancestor they share. */
function divergence(path: string, previous: string): number {
  let slash = path.lastIndexOf('/')
  while (slash > 0 && !(previous.charCodeAt(slash) === 0x2f && previous.startsWith(path.slice(0, slash)))) {
    slash = path.lastIndexOf('/', slash - 1)
  }
  return slash + 1
}

function quickOrder(path: string, previous: string): boolean | null {
  if (path.charCodeAt(0) !== 0x2f || previous.charCodeAt(0) !== 0x2f) return null
  const lineage = lineageOrder(path, previous)
  if (lineage !== null) return lineage
  const start = divergence(path, previous)
  const endA = segmentEnd(path, start)
  const endB = segmentEnd(previous, start)
  const first = index(path, start, endA)
  const second = index(previous, start, endB)
  if (first >= 0 && second >= 0 && first !== second) return first < second
  const a = path.slice(start, endA)
  const b = previous.slice(start, endB)
  if (a === b) return path.length < previous.length
  // The names below `slots` are ordered by the declaration, which notAfter reads.
  if (start > 1 && path.startsWith('slots/', path.lastIndexOf('/', start - 2) + 1)) return null
  const order = compareSegments(a, b)
  return order === 0 ? null : order < 0
}

/** The node `path` names in `tree`, or null where it names none (C2-L-058). */
function nodeAt(tree: ReadonlyDocumentNode, path: string): Fields | null {
  let node: unknown = tree
  for (const part of path.split('/').slice(1)) {
    if (!isRecord(node) && !Array.isArray(node)) return null
    const token = pointerToken(part)
    node = Object.hasOwn(node, token) ? Reflect.get(node, token) : undefined
  }
  return isRecord(node) && typeof node['type'] === 'string' ? node : null
}

/**
 * Runs `check` of a fact that C2-L-058 judges only on some nodes: a refusal stands without a tree, or where the node
 * `path` names in `tree` has the fact. The node is only looked up for a refusal.
 */
function judge(check: () => void, tree: ReadonlyDocumentNode | undefined, path: string, applies: (node: Fields) => boolean): void {
  try {
    check()
  } catch (error) {
    if (tree === undefined) throw error
    const node = nodeAt(tree, path)
    if (node !== null && applies(node)) throw error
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
  const length = inputLength(value)
  let previous: string | null = null
  ;(value['nodes'] as unknown[]).forEach((item, index) => {
    const seen = checkEntry(item, index, length)
    const entry = item as Fields
    const path = entry['path'] as string
    if ((seen & HAS_WRAPS) !== 0) {
      const span = (entry['endOffset'] as number) - (entry['startOffset'] as number)
      judge(() => checkWrapOrder(entry['wraps'] as unknown[], index, span, length), tree, path, isCell)
    }
    if ((seen & HAS_RAW) !== 0 && !fencePairs(entry)) {
      judge(() => checkFence(entry, `/nodes/${index}`), tree, path, (node) => hasRawRuns(node, entry))
    }
    // C2-L-011: in document order, each path once.
    if (previous !== null && order.notAfter(path, previous)) {
      fail(`/nodes/${index}/path`, path === previous ? 'is a duplicate path' : 'is not in document order', 'entry-order')
    }
    previous = path
  })
  return value as unknown as SourceLayout
}
