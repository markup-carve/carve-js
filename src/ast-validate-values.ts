// The value checks of the tree document: strings, arrays, attributes, options, positions, markers and enums, and
// the walk state every check reads.
import { AST_VERSION, isRecord, pointerKey } from './ast.ts'
import { isFenceWord } from './opener.ts'
import { isIncludeIdentifier, isRange } from './include.ts'
import { utf8Length } from './positions.ts'
import { TASK_STATUS } from './tree-tables.ts'
import { isAttributeKey } from './attributes.ts'
import { type ExtensionDefinition } from './extensions/types.ts'
import { keyIdentity } from './ast-attributes.ts'
import { CarveTreeError, type TreeErrorReason } from './tree-error.ts'
import { BOOLEAN_SET, ENUMS_BY_FIELD, INTEGER_SET, ORDERED_STYLES, POSITION_FIELDS, STAGES, STRING_SET } from './ast-validate-schema.ts'

export type Value = unknown
export type Fields = Record<string, Value>

export function fail(path: string, detail: string, reason: TreeErrorReason = 'invalid-value'): never {
  throw new CarveTreeError(path, reason, detail)
}

export function requireString(value: Value, path: string, reason: TreeErrorReason = 'invalid-value'): string {
  return typeof value === 'string' ? value : fail(path, 'not a string', reason)
}

export function requireArray(value: Value, path: string, reason: TreeErrorReason = 'invalid-value'): Value[] {
  return Array.isArray(value) ? value : fail(path, 'not a list', reason)
}

function isPair(value: Value): boolean {
  return Array.isArray(value) && value.length === 2 && typeof value[0] === 'string' && typeof value[1] === 'string'
}

function checkPairs(value: Value, path: string): void {
  const pairs = requireArray(value, path)
  for (let index = 0; index < pairs.length; index++) {
    // As `forEach` reads a list, a hole is no entry.
    if (index in pairs && !isPair(pairs[index])) fail(`${path}/${index}`, 'not a pair of two strings')
  }
}

const MAX_SHIFT = 999_999_999

/** C2-A-181: decoded values under the six include option names. */
const OPTION_CHECKS: ReadonlyMap<string, (item: Value, path: string) => void> = new Map([
  // C2-A-181: an identifier, as C2-B-205 shapes the value.
  ['region', (item: Value, path: string) => {
    if (!isIncludeIdentifier(requireString(item, path))) fail(path, 'not an identifier')
  }],
  ['lines', checkRange],
  ['rows', checkRange],
  ['cols', (item: Value, path: string) => {
    if (typeof item === 'string') return checkRange(item, path)
    // C2-A-181: a list of names, at least one, none empty, as the schema shapes it.
    const names = requireArray(item, path)
    if (names.length === 0) fail(path, 'a list of names with no name')
    names.forEach((name, index) => {
      if (requireString(name, `${path}/${index}`) === '') fail(`${path}/${index}`, 'an empty name')
    })
  }],
  ['shift', (item: Value, path: string) => {
    // C2-B-205: at most nine digits.
    const shift = typeof item === 'number' && Number.isInteger(item) && Math.abs(item) <= MAX_SHIFT
    if (item !== 'auto' && !shift) fail(path, 'not an integer of nine digits or auto')
  }],
  ['code', (item: Value, path: string) => {
    // C2-A-181: `code` is a syntax string, a language word (C2-B-117), or `true`.
    if (item !== true && (typeof item !== 'string' || !isFenceWord(item, false))) fail(path, 'not a syntax string or true')
  }],
])

function checkOption(name: string, item: Value, path: string): void {
  const check = OPTION_CHECKS.get(name)
  if (check === undefined) fail(path, 'not an include option')
  check(item, path)
}

/** C2-A-181, C2-B-205: a range string, two numbers with the first not greater than the second. */
function checkRange(item: Value, path: string): void {
  if (!isRange(requireString(item, path))) fail(path, 'not a range of two numbers, the first not greater than the second')
}

/** C2-A-181: a non-empty list of options as written, each starting with `@`. */
export function checkInvalid(value: Value, path: string): void {
  const entries = requireArray(value, path)
  if (entries.length === 0) fail(path, 'an empty list of invalid options')
  entries.forEach((entry, index) => {
    if (typeof entry !== 'string' || !entry.startsWith('@')) fail(`${path}/${index}`, 'not an option as written')
  })
}

export function checkOptions(value: Value, path: string): void {
  if (!isRecord(value)) fail(path, 'options is not an object')
  for (const [name, item] of Object.entries(value)) checkOption(name, item, `${path}/${name}`)
}

/** C2-A-032, C2-A-034: an optional id, a list of classes and a list of pairs; `id` and `class` are no keys. */
export function checkAttrs(value: Value, path: string, span = false): void {
  if (!isRecord(value)) fail(path, 'attrs is not an object')
  const names = Object.keys(value)
  // C2-A-058: absent attributes have one encoding, so an empty object or list is refused.
  if (names.length === 0) fail(path, 'an empty attrs')
  for (const name of names) {
    if (name !== 'id' && name !== 'classes' && name !== 'keyValues') fail(`${path}/${name}`, 'unknown field of attrs')
  }
  if (value['id'] !== undefined) requireString(value['id'], `${path}/id`)
  if (value['classes'] !== undefined) {
    const classes = requireArray(value['classes'], `${path}/classes`)
    if (classes.length === 0) fail(`${path}/classes`, 'an empty list of classes')
    classes.forEach((name, index) => requireString(name, `${path}/classes/${index}`))
  }
  if (value['keyValues'] !== undefined) checkKeyValues(value['keyValues'], `${path}/keyValues`, span)
}

function checkKeyValues(value: Value, path: string, span: boolean): void {
  checkPairs(value, path)
  const pairs = value as [string, string][]
  if (pairs.length === 0) fail(path, 'an empty list of key-value pairs')
  const seen = pairs.length > 1 ? new Set<string>() : null
  for (let index = 0; index < pairs.length; index++) {
    if (!(index in pairs)) continue
    const key = pairs[index]![0]
    // C2-A-035: a key occurs once, compared without ASCII letter case, and is a key by C2-I-030.
    if (!isAttributeKey(key)) fail(`${path}/${index}/0`, `${JSON.stringify(key)} is no key`)
    const name = keyIdentity(key, span)
    if (seen?.has(name) === true) fail(path, `the key ${key} occurs twice`, 'reader-check')
    seen?.add(name)
    if (name === 'ordinary:id' || name === 'ordinary:class') fail(path, `the key ${key} folds into the id or the classes`)
  }
}

/** C2-A-139, C2-A-140: six integers, never null, with the start not behind the end. */
export function checkPosition(value: Value, path: string, walk?: Walk): void {
  if (!isRecord(value)) fail(path, 'pos is not an object')
  checkPositionFields(value, path)
  if (value['file'] !== undefined) requireString(value['file'], `${path}/file`)
  if ((value['startOffset'] as number) > (value['endOffset'] as number)) fail(path, 'the start lies behind the end', 'reader-check')
  if (walk?.tree.sourcePositions !== undefined && value['file'] === undefined) {
    checkPositionSource(value, path, walk.tree.sourcePositions)
  }
}

const POSITION_MINIMUMS = POSITION_FIELDS.map((name) => name.endsWith('Offset') ? 0 : 1)
const POSITION_NAMES: ReadonlySet<string> = new Set([...POSITION_FIELDS, 'file'])

function checkPositionFields(value: Fields, path: string): void {
  for (let at = 0; at < POSITION_FIELDS.length; at++) {
    const name = POSITION_FIELDS[at]!
    const field = value[name]
    if (!Number.isInteger(field)) fail(`${path}/${name}`, 'not an integer')
    const minimum = POSITION_MINIMUMS[at]!
    if ((field as number) < minimum) fail(`${path}/${name}`, `below ${minimum}`)
  }
  for (const name of Object.keys(value)) {
    if (!POSITION_NAMES.has(name)) fail(`${path}/${name}`, 'unknown field of pos')
  }
}

function checkPositionSource(value: Fields, path: string, source: ReadonlyMap<number, readonly [number, number]>): void {
  for (const end of ['start', 'end']) {
    const position = source.get(value[`${end}Offset`] as number)
    if (position === undefined || position[0] !== value[`${end}Line`] || position[1] !== value[`${end}Column`]) {
      fail(path, `${end} coordinates disagree with the source`, 'reader-check')
    }
  }
}

/** C2-A-054 to C2-A-058. */
export function checkMarker(value: Value, path: string): void {
  if (!isRecord(value)) fail(path, 'marker is not an object')
  const ordered = value['kind'] === 'ordered'
  if (!ordered && value['kind'] !== 'bullet') fail(`${path}/kind`, 'neither bullet nor ordered')
  const allowed = ordered ? ['kind', 'style', 'delimiter', 'start'] : ['kind', 'char']
  for (const name of Object.keys(value)) {
    if (!allowed.includes(name)) fail(`${path}/${name}`, 'a field of the other kind of marker')
  }
  if (ordered) checkOrderedMarker(value, path)
  else if (value['char'] !== '-' && value['char'] !== '*') fail(`${path}/char`, 'not a bullet character')
}

// The schema bound of `marker.start`: nine digits at most (C2-B-219).
const MAX_START = 999_999_999

/** C2-A-056, C2-A-058: an ordered marker always carries its style and delimiter; a start of 1 is omitted. */
function checkOrderedMarker(value: Fields, path: string): void {
  if (!ORDERED_STYLES.includes(value['style'] as string)) fail(`${path}/style`, 'no ordered style')
  const delimiter = value['delimiter']
  if (delimiter !== '.' && delimiter !== ')') fail(`${path}/delimiter`, 'no ordered delimiter')
  const start = value['start']
  if (start === undefined) return
  if (typeof start !== 'number' || !Number.isInteger(start)) fail(`${path}/start`, 'not an integer')
  if (start === 1) fail(`${path}/start`, 'a start of 1 is omitted')
  if (start < 0 || start > MAX_START) fail(`${path}/start`, 'a start outside 0 to 999999999')
}

/** C2-A-060, C2-A-061: the status follows from the mark. */
export function checkTask(value: Value, path: string): void {
  if (!isRecord(value)) fail(path, 'task is not an object')
  for (const name of Object.keys(value)) if (name !== 'mark') fail(`${path}/${name}`, 'not a field of task')
  if (typeof value['mark'] !== 'string' || !TASK_STATUS.has(value['mark'])) fail(`${path}/mark`, 'unknown task mark')
}

export function checkStrings(value: Value, path: string): void {
  requireArray(value, path).forEach((item, index) => requireString(item, `${path}/${index}`))
}

export function checkHeaderIds(value: Value, path: string): void {
  checkStrings(value, path)
}

function checkEnum(type: string, name: string, value: Value, path: string): void {
  const types = ENUMS_BY_FIELD.get(name)
  const values = types === undefined ? undefined : types.get(type) ?? types.get('*')
  if (values !== undefined && !values.includes(value as string)) fail(path, `unknown value ${JSON.stringify(value)}`)
}

/** C2-B-212: a fraction of the table width, above 0 and at most 1. */
function isWidth(value: Value): boolean {
  return typeof value === 'number' && value > 0 && value <= 1
}

export function checkScalar(type: string, name: string, value: Value, path: string): boolean {
  if (type === 'xref' && name === 'display') {
    requireString(value, path)
    checkEnum(type, name, value, path)
    return true
  }
  if (name === 'width') return isWidth(value) || fail(path, 'not a fraction above 0 and at most 1')
  if (BOOLEAN_SET.has(name)) return typeof value === 'boolean' || fail(path, 'not a boolean')
  if (INTEGER_SET.has(name)) return checkCount(name, value, path)
  if ((name === 'source' && type !== 'smart_punctuation') || (!STRING_SET.has(name) && name !== 'dir')) return false
  requireString(value, path)
  checkEnum(type, name, value, path)
  return true
}

function checkCount(name: string, value: Value, path: string): boolean {
  const minimum = name === 'level' || name === 'colspan' || name === 'rowspan' ? 1 : 0
  return (Number.isInteger(value) && (value as number) >= minimum) || fail(path, `not a count of at least ${minimum}`)
}

/** What the walk counts over the whole tree for the bounds of C2-A-132 and the manifest of C2-A-131. */
export interface TreeFacts {
  snippetUses?: boolean
  headings?: Fields[]
  resourceReferences: number
  metadataFields: number
  annotationIds: Map<string, string>
  declarations: ReadonlyMap<string, { version: string, required: boolean, slots: readonly string[] }>
  registry: ReadonlyMap<string, ExtensionDefinition>
  headerIds: Set<string>
  headerReferences: [string, string][]
  /** Whether a node carries the core `id` field (C2-A-224), so the duplicate walk of C2-A-225 runs. */
  nodeIds?: boolean
  sourcePositions: ReadonlyMap<number, readonly [number, number]> | undefined
  /** Each resource id a node names, and the path of the field that names it. */
  references: [string, string][]
  /** Set for a render view that holds snippet copies. */
  copies?: CopyLevels
  /** The checks below a depth the stack can hold, run after the walk that found them. */
  pending: (() => void)[]
}

/** C2-N-093: each content of a view may hold copies nested in it, and every copy brings the levels of its own content. */
export interface CopyLevels {
  /** How many contents may be nested in one another, the outermost included. */
  contents: number
}

export function validSegment(value: string): boolean {
  if (value.length === 0) return false
  const first = value.charCodeAt(0)
  if (!((first >= 65 && first <= 90) || (first >= 97 && first <= 122))) return false
  for (let at = 1; at < value.length; at++) {
    const code = value.charCodeAt(at)
    const letter = (code >= 65 && code <= 90) || (code >= 97 && code <= 122)
    if (!letter && !(code >= 48 && code <= 57) && code !== 45 && code !== 95) return false
  }
  return true
}

/** C2-A-123: every segment is an ASCII identifier, and a qualified name has at least two. */
export function validName(value: string, qualified: boolean): boolean {
  const parts = value.split('.')
  return (!qualified || parts.length >= 2) && parts.every(validSegment)
}

export function declaredNames(value: unknown): [string, { version: string, required: boolean, slots: readonly string[] }][] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => isRecord(entry) && typeof entry['name'] === 'string' &&
    typeof entry['version'] === 'string' && typeof entry['required'] === 'boolean' && Array.isArray(entry['slots'])
    ? [[entry['name'], { version: entry['version'], required: entry['required'], slots: entry['slots'] }]] : [])
}

/** Where the walk stands: the nesting of nodes, the nesting of extension fallbacks, and the facts of the tree. */
export interface Walk {
  depth: number
  fallbacks: number
  qualified?: number | undefined
  coreFallback?: boolean | undefined
  tree: TreeFacts
  parent?: { name: string, slot: string } | undefined
  /** C2-A-171: the open blocks and the inline levels of the current inline content above the node, within its file. */
  blocks?: number
  inlines?: number
  /** How many expanded includes stand above the node. */
  files?: number
}

export function checkStages(value: Value, path: string): void {
  requireArray(value, path).forEach((stage, index) => {
    if (!STAGES.includes(stage as string)) fail(`${path}/${index}`, 'unknown stage')
  })
}

export function validSlotName(value: string): boolean {
  const first = value.charCodeAt(0)
  if (first < 97 || first > 122) return false
  for (let at = 1; at < value.length; at++) {
    const code = value.charCodeAt(at)
    if ((code < 97 || code > 122) && (code < 48 || code > 57) && code !== 95) return false
  }
  return true
}

export function closedObject(value: Value, path: string, allowed: readonly string[], required: readonly string[] = []): Fields {
  if (!isRecord(value)) fail(path, 'not an object')
  for (const name of Object.keys(value)) if (!allowed.includes(name)) fail(`${path}/${pointerKey(name)}`, 'unknown field')
  for (const name of required) if (value[name] === undefined) fail(`${path}/${name}`, 'required field absent')
  return value
}

export function nonempty(value: Value, path: string): string {
  if (typeof value !== 'string' || value.length === 0) fail(path, 'not a nonempty string')
  return value
}

export function positiveNumber(value: Value, path: string, zero: boolean): void {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || (!zero && value === 0)) {
    fail(path, zero ? 'not a nonnegative number' : 'not a positive number')
  }
}

/** One open array or object; `keys` is null for an array. */
interface JsonLevel { item: object, at: string, keys: readonly string[] | null, size: number, next: number }

/** The value may be nested deeper than the call stack, so the open levels are a list. */
export function checkJson(value: Value, path: string): void {
  const active = new Set<object>()
  const open: JsonLevel[] = []
  const enter = (item: Value, at: string): void => {
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return
    if (typeof item === 'number' && Number.isFinite(item)) return
    if (typeof item !== 'object') fail(at, 'not JSON')
    if (active.has(item)) fail(at, 'a cycle is not JSON')
    active.add(item)
    if (Array.isArray(item)) open.push({ item, at, keys: null, size: item.length, next: 0 })
    else {
      const keys = Object.keys(item)
      open.push({ item, at, keys, size: keys.length, next: 0 })
    }
  }
  enter(value, path)
  for (let level = open.at(-1); level !== undefined; level = open.at(-1)) {
    const index = level.next++
    if (index >= level.size) {
      active.delete(level.item)
      open.pop()
      continue
    }
    const key = level.keys?.[index] ?? index
    // An array may have holes.
    if (key in level.item) enter(Reflect.get(level.item, key), `${level.at}/${typeof key === 'string' ? pointerKey(key) : key}`)
  }
}

/** C2-A-014: `major.minor` without a leading zero. C2-A-018, C2-A-019: the major is 3; a higher minor is accepted. */
export function checkVersion(value: Value, path: string): void {
  const version = requireString(value, path)
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) fail(path, 'not major.minor', 'unsupported-version')
  if (version.split('.')[0] !== AST_VERSION.split('.')[0]) {
    fail(path, `major version ${version.split('.')[0]!} is not read by this engine`, 'unsupported-version')
  }
}

export function sourcePositions(source: string): ReadonlyMap<number, readonly [number, number]> {
  const positions = new Map<number, readonly [number, number]>([[0, [1, 1]]])
  let offset = 0
  let line = 1
  let column = 1
  for (const char of source) {
    offset += utf8Length(char)
    if (char === '\n') { line++; column = 1 }
    else if (char !== '\ufeff' || offset !== 3) column++
    positions.set(offset, [line, column])
  }
  return positions
}
