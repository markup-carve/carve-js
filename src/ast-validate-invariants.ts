// The cross-field invariants of the tree document: roles, numbers, table groups and spans, cells, include captions,
// and the identity, source and definition of extension nodes.
import { isRecord, pointerKey } from './ast.ts'
import { isFenceWord } from './opener.ts'
import { DIV_KINDS } from './tree-tables.ts'
import { CLASS_EXTENSION_FIRST, CLASS_EXTENSION_REST, SMART_GLYPHS, SMART_KIND_NAMES, SMART_SOURCES } from './inline-tables.ts'
import { isClassWord } from './attributes.ts'
import { isAsciiNameCharacter } from './unicode.ts'
import { SCHEMA_EXTENSIONS } from './extensions/tabs-schema.ts'
import { type ExtensionDefinition } from './extensions/types.ts'
import { fail, type Fields, validName, validSegment, type Walk } from './ast-validate-values.ts'
import { COMMON } from './ast-validate-schema.ts'

/** C2-A-136, C2-A-184: the one node a paragraph role names, with only soft breaks and comments beside it. */
function checkRole(node: Fields, path: string): void {
  const role = node['role']
  if (role === undefined) return
  let found = 0
  for (const child of node['children'] as Fields[]) {
    const kind = child['type']
    if (role === 'image' ? kind === 'image' : kind === 'math' && child['display'] === true) found++
    else if (kind !== 'soft_break' && kind !== 'comment') found = 2
  }
  if (found !== 1) fail(`${path}/children`, `a paragraph with the role ${String(role)} does not have its shape`, 'reader-check')
}

/** C2-A-105, C2-A-120 and the other rules that tie two fields of one node together. */
export function checkDependencies(node: Fields, type: string, path: string, walk: Walk): void {
  if (type === 'link' || type === 'image') checkLinkFields(node, type, path)
  else if (type === 'inline_extension' || type === 'block_extension' || type === 'leaf_extension') {
    checkExtensionName(node, type, path, walk)
  }
  else DEPENDENCIES.get(type)?.(node, path)
}

/** C2-A-102: a display equation may carry `numberPrefix`, and `number` only with it; inline math carries neither. */
function checkMathNumber(node: Fields, path: string): void {
  for (const name of ['number', 'numberPrefix']) {
    if (node['display'] !== true && node[name] !== undefined) fail(`${path}/${name}`, 'a number on inline math', 'reader-check')
  }
  if (node['number'] !== undefined && node['numberPrefix'] === undefined) fail(`${path}/number`, 'a number without its prefix',
    'reader-check')
}

/** C2-A-098: the glyph and the source are those data/smart-punctuation.json gives the kind. */
function checkSmartPunctuation(node: Fields, path: string): void {
  const kind = SMART_KIND_NAMES.indexOf(node['kind'] as (typeof SMART_KIND_NAMES)[number])
  if (node['glyph'] !== SMART_GLYPHS[kind]) fail(`${path}/glyph`, 'not the glyph of its kind', 'reader-check')
  if (node['source'] !== SMART_SOURCES[kind]) fail(`${path}/source`, 'not the source of its kind', 'reader-check')
}

const GROUP_RANKS: ReadonlyMap<unknown, number> = new Map([['table_head', 0], ['table_body', 1], ['table_foot', 2]])

/** C2-A-086: at most one head, then the bodies, then at most one foot; C2-A-093: the span counts. */
function checkTable(node: Fields, path: string): void {
  // A head or a foot moves the rank half a step past its own, so a second one stands out of order.
  let rank = 0
  members(node, 'children').forEach((group, index) => {
    const at = GROUP_RANKS.get(isRecord(group) ? group['type'] : undefined)
    if (at === undefined) return
    if (at < rank) fail(`${path}/children/${index}`, 'the table groups are out of order', 'reader-check')
    rank = at === 1 ? 1 : at + 0.5
  })
  checkSpanCounts(node, path)
}

function isGroup(node: unknown, type: unknown): boolean {
  return isRecord(node) && node['type'] === type
}

/**
 * C2-A-091: a cell holds blocks, at least one, and a `cell_paragraph` only as its only child. C2-A-092: a span
 * mark cell stays empty, so the first rule reads the other cells.
 */
function checkCellChildren(node: Fields, path: string): void {
  const children = members(node, 'children')
  if (children.length === 0 && node['span'] === undefined) fail(`${path}/children`, 'a cell with no children', 'reader-check')
  children.forEach((child, index) => {
    if (children.length > 1 && isGroup(child, 'cell_paragraph')) {
      fail(`${path}/children/${index}`, 'a cell_paragraph beside another block', 'reader-check')
    }
  })
}

/** C2-A-181: a caption stands only on a code include. */
function checkIncludeCaption(node: Fields, path: string): void {
  const options = node['options']
  if (node['caption'] !== undefined && !(isRecord(options) && options['code'] !== undefined)) {
    fail(`${path}/caption`, 'a caption on an include without code', 'reader-check')
  }
}

const DEPENDENCIES: ReadonlyMap<string, (node: Fields, path: string) => void> = new Map([
  ['paragraph', checkRole],
  ['math', checkMathNumber],
  ['smart_punctuation', checkSmartPunctuation],
  ['table', checkTable],
  ['table_cell', checkCellChildren],
  ['include', checkIncludeCaption],
  // C2-A-058, C2-A-120: `normal` is the absent mode.
  ['citation', (node, path) => { if (node['mode'] === 'normal') fail(`${path}/mode`, 'the default mode is never written',
    'reader-check') }],
  // C2-A-058, C2-A-216: `text` stands only where it differs from `href`.
  ['autolink', (node, path) => { if (node['text'] === node['href']) fail(`${path}/text`, 'a text equal to the href', 'reader-check') }],
])

function checkLinkFields(node: Fields, type: string, path: string): void {
  const present = ['key', 'namespace', 'refForm'].filter((name) => node[name] !== undefined).length
  if (present !== 0 && present !== 3) fail(path, 'key, namespace and refForm stand together or not at all', 'reader-check')
  // C2-A-115: alt text, unknown (neither field) or decorative; decorative false needs alt text.
  if (type === 'image' && (node['alt'] === undefined ? node['decorative'] === false : node['decorative'] === true)) {
    fail(path, 'decorative true requires alt to be absent, and decorative false requires alt', 'reader-check')
  }
}

function checkExtensionName(node: Fields, type: string, path: string, walk: Walk): void {
  const name = node['name']
  if (typeof name !== 'string') fail(`${path}/name`, 'not an extension name', 'invalid-extension')
  if (type === 'leaf_extension' && !isClaimableName('leaf', name, false)) fail(`${path}/name`, 'not a leaf extension name',
    'invalid-extension')
  checkExtensionIdentity(node, type, path, walk, name)
  if (type === 'leaf_extension') return
  checkExtensionSource(node, type, path)
  if (type === 'block_extension') checkSchemaConstants(node, path, name)
  checkExtensionDefinition(node, path, walk)
}

function checkExtensionIdentity(node: Fields, type: string, path: string, walk: Walk, name: string): void {
  const qualified = name.includes('.')
  const unqualifiedSource = type !== 'block_extension' && name.startsWith('_') && validSegment(`a${name.slice(1)}`)
  if (!validName(name, type === 'block_extension') && !unqualifiedSource) fail(`${path}/name`, 'not an extension name', 'invalid-extension')
  if (qualified && !walk.tree.declarations.has(name)) fail(`${path}/name`, 'an undeclared extension name', 'invalid-extension')
  if (qualified && node['fallback'] === undefined) fail(`${path}/fallback`, 'a required field is missing', 'invalid-extension')
  if (qualified && node['version'] !== walk.tree.declarations.get(name)?.version) {
    fail(`${path}/version`, 'version differs from declaration', 'invalid-extension')
  }
  if (!qualified) checkUnqualifiedFields(node, type, path)
  checkEmptyContainers(node, path)
}

/** C2-A-124: an unqualified inline extension carries its name, its children and the common fields only. */
function checkUnqualifiedFields(node: Fields, type: string, path: string): void {
  if (node['version'] !== undefined) fail(`${path}/version`, 'an unqualified extension has no version', 'invalid-extension')
  if (type !== 'inline_extension' && type !== 'leaf_extension') return
  for (const name of Object.keys(node)) {
    if (name !== 'name' && name !== 'children' && !COMMON.includes(name)) fail(`${path}/${name}`, 'not a field of an unqualified extension',
      'unknown-field')
  }
}

/** C2-A-058: an empty props, slots, payload or resourceIds is a second encoding of the absent field. */
function checkEmptyContainers(node: Fields, path: string): void {
  for (const name of ['props', 'slots', 'payload', 'resourceIds']) {
    const value = node[name]
    const empty = Array.isArray(value) ? value.length === 0 : isRecord(value) && Object.keys(value).length === 0
    if (empty) fail(`${path}/${name}`, `an empty ${name}`, 'invalid-extension')
  }
}

function checkExtensionSource(node: Fields, type: string, path: string): void {
  const source = node['source']
  if (source !== undefined && isRecord(source)) {
    const form = source['form']
    if (form === 'inline' && type !== 'inline_extension') fail(`${path}/source/form`, 'inline source on a block extension',
      'invalid-extension')
    if (form !== 'inline' && type !== 'block_extension') fail(`${path}/source/form`, 'block source on an inline extension',
      'invalid-extension')
    if (form === 'leaf' && (source['title'] !== undefined || source['groupLabel'] !== undefined)) {
      fail(`${path}/source`, 'a leaf source has no title or group label', 'invalid-extension')
    }
    const name = source['name']
    const titled = source['title'] !== undefined || source['groupLabel'] !== undefined
    if (typeof name === 'string' && !isClaimableName(form, name, titled)) {
      fail(`${path}/source/name`, `no ${String(form)} matcher can claim this name`, 'invalid-extension')
    }
  }
}

/** C2-A-170: the AST schema fixes the version and the source of `carve.tabs` and `carve.tab`, registered or not. */
function checkSchemaConstants(node: Fields, path: string, name: string): void {
  const schema = SCHEMA_EXTENSIONS.get(name)
  if (schema === undefined) return
  const source = isRecord(node['source']) ? node['source'] : { form: 'div', name: name.slice('carve.'.length) }
  if (node['version'] !== schema.version) fail(`${path}/version`, 'not the version of the schema', 'invalid-value')
  if (source['form'] !== 'div') fail(`${path}/source/form`, 'not the source form of the schema', 'invalid-value')
  if (source['name'] !== name.slice('carve.'.length)) fail(`${path}/source/name`, 'not the source name of the schema', 'invalid-value')
}

/** C2-X-038: the registered definition of an extension; it cannot weaken what the AST schema holds for every reader. */
export function readerDefinition(walk: Walk, node: Fields): ExtensionDefinition | undefined {
  const name = String(node['name'])
  const registered = walk.tree.registry.get(name)
  const schema = node['type'] === 'block_extension' ? SCHEMA_EXTENSIONS.get(name) : undefined
  return schema === undefined ? registered : { ...registered, ...schema }
}

/** C2-X-025: a div name makes a plain div (C2-B-127), a fence name opens a code block, an inline name is C2-I-094's. */
export function isClaimableName(form: unknown, name: string, titled: boolean): boolean {
  if (form === 'inline' || form === 'leaf') return isClassWord(name, CLASS_EXTENSION_FIRST, CLASS_EXTENSION_REST) &&
    !name.endsWith('-') && !name.endsWith('_')
  if (form === 'fence') return isFenceWord(name, false)
  for (let at = 0; at < name.length; at++) if (!isAsciiNameCharacter(name.charCodeAt(at))) return false
  const kind = DIV_KINDS.get(name)
  // C2-B-127: `figure` with a title or a label is a plain div.
  return name !== '' && (kind === undefined || (kind === 'figure_group' && titled))
}

function checkExtensionDefinition(node: Fields, path: string, walk: Walk): void {
  const definition = readerDefinition(walk, node)
  if (definition?.children === 'none' && Array.isArray(node['children']) && node['children'].length > 0) {
    fail(`${path}/children`, 'extension children must be empty', 'invalid-extension')
  }
  const parent = definition?.parent
  if (parent !== undefined && (parent.name !== walk.parent?.name || parent.slot !== walk.parent.slot)) {
    fail(path, 'extension stands outside its parent slot', 'invalid-extension')
  }
  if (definition === undefined) return
  if (isRecord(node['props'])) checkProps(node['props'], path, definition)
  // C2-X-004: another version is an unknown extension, which its fallback stands for.
  if (definition.version === node['version']) checkRequiredSlots(node['slots'], path, definition)
}

/** C2-X-038, C2-X-046: the refusal names the node, whether `slots` is absent or lacks the slot. */
function checkRequiredSlots(slots: unknown, path: string, definition: ExtensionDefinition): void {
  for (const [name, rule] of Object.entries(definition.slots)) {
    if (!rule.optional && !(isRecord(slots) && Object.hasOwn(slots, name))) fail(path, `the required slot ${name} is missing`,
      'invalid-extension')
  }
}

function checkProps(props: Fields, path: string, definition: ExtensionDefinition): void {
  for (const [key, value] of Object.entries(props)) {
    const kind = definition.props[key]
    const valid = kind === 'array' ? Array.isArray(value) : kind === 'object' ? isRecord(value) : typeof value === kind
    if (kind === undefined || !valid) fail(`${path}/props/${pointerKey(key)}`, 'invalid extension prop', 'invalid-extension')
  }
}

function members(node: unknown, field: string): unknown[] {
  if (!isRecord(node)) return []
  const value = node[field]
  return Array.isArray(value) ? value : []
}

function tableRows(group: unknown): [Fields, number][] {
  return members(group, 'children').flatMap((row, index) => isRecord(row) && row['type'] === 'table_row' ? [[row, index]] : [])
}

function markRun(cells: unknown[], index: number, kind: string): number {
  let count = 0
  for (let at = index + 1; at < cells.length; at++) {
    const cell = cells[at]
    if (!isRecord(cell) || cell['span'] !== kind) break
    count++
  }
  return count
}

/**
 * The `^` marks below the cell at `index` of row `row` that join it. Below a cell with `run` marks of its own columns a
 * mark joins only with the same run of `<` behind it (C2-B-172).
 */
function rowMarks(rows: readonly [Fields, number][], row: number, index: number, run: number): number {
  let count = 0
  for (let at = row + 1; at < rows.length; at++) {
    const cells = members(rows[at]?.[0], 'children')
    const cell = cells[index]
    if (!isRecord(cell) || cell['span'] !== 'rowspan' || (run > 0 && markRun(cells, index, 'colspan') !== run)) break
    count++
  }
  return count
}

/**
 * C2-A-093: a count authored alongside a mark agrees with the mark cells it covers, and a row span stays
 * inside the group of its cell (C2-B-174).
 */
function checkSpanCounts(table: Fields, path: string): void {
  const groups = members(table, 'children')
  groups.forEach((group, groupIndex) => {
    const rows = tableRows(group)
    rows.forEach(([row, rowIndex], rowOffset) => {
      const cells = members(row, 'children')
      cells.forEach((cell, cellIndex) => {
        if (!isRecord(cell) || cell['span'] !== undefined) return
        const cellPath = `${path}/children/${groupIndex}/children/${rowIndex}/children/${cellIndex}`
        if (typeof cell['rowspan'] === 'number' && rowOffset + cell['rowspan'] > rows.length) {
          fail(`${cellPath}/rowspan`, 'a row span reaches past the last row of its group', 'reader-check')
        }
        const cols = markRun(cells, cellIndex, 'colspan')
        if (cols > 0 && cell['colspan'] !== undefined && cell['colspan'] !== cols + 1) {
          fail(`${cellPath}/colspan`, 'a count contradicts its authored span mark', 'reader-check')
        }
        const rowsBelow = rowMarks(rows, rowOffset, cellIndex, cols)
        if (rowsBelow > 0 && cell['rowspan'] !== undefined && cell['rowspan'] !== rowsBelow + 1) {
          fail(`${cellPath}/rowspan`, 'a count contradicts its authored span mark', 'reader-check')
        }
      })
    })
  })
}
