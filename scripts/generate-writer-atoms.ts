// Project writer-only positions and the parser rows shared by the inline and table scans.
import { isDeepStrictEqual } from 'node:util'
import type { Inline } from '../src/ast-nodes.ts'
import { NODE_TYPES } from '../src/package-info.ts'
import { codesOf } from './generate-inline.ts'
import type { DataReader, WriterCatalog } from './generate-writer-tables.ts'
import { constants, literal, named } from './writer-table-utils.ts'
import { wrapJson } from './wrap-literal.ts'

interface Atom {
  name: string
  opener?: string
  closer?: string
  url?: { separator: string }
  email?: { separator: string }
}

interface Sigil {
  name: string
  sigil: string
  name_shape: { chars?: string[], joiner?: string, not_last: string[] }
  glued_after?: string
  not_after?: string[]
}

export interface Positions {
  spelling: {
    snippet_sigil: string
    snippet_name_first: string[]
    snippet_name_rest_extra: string[]
    heading_mark: string
    output_quote: string
    qualified_name_separator: string
    email_label_separator: string
    label_padding_before: { reference: string[], definition: string[] }
  }
  ownership: {
    hyphen_offset_when_second_starts_tree_dash: number
    code_run_edges: { starts_with_run: Inline['type'][], ends_with_run: Inline['type'][], end_requires_no_attributes: boolean }
  }
  probes: {
    edge: { quote_retry_neighbors: string[], braced_dash_offset: number, defer_in_group_after_name: string }
    brace: { key_rest_extra: string[] }
  }
}

interface TableMarks {
  cell_split: { separator: string }
  header_cell_mark: { mark: string }
  span_marks: { joins: 'cell_above' | 'cell_to_left', mark: string }[]
}

function code(char: string | undefined): number {
  if (typeof char !== 'string' || char.length !== 1 || char.charCodeAt(0) < 32 || char.charCodeAt(0) > 126) {
    throw new Error(`Expected one ASCII mark, got ${char}`)
  }
  return char.charCodeAt(0)
}

function hasEntries(values: readonly string[]): boolean {
  return Array.isArray(values) && values.length > 0 && values.every(value => typeof value === 'string' && value.length > 0)
}

function checkClass(entries: string[]): void {
  if (!hasEntries(entries)) throw new Error('Incomplete writer position lists')
  for (const entry of entries) {
    if (entry.length === 1) code(entry)
    else if (entry.length !== 3 || entry[1] !== '-' || code(entry[0]) > code(entry[2])) {
      throw new Error('Invalid ASCII character range ' + entry)
    }
  }
}

function checkEdges(edges: Positions['ownership']['code_run_edges']): void {
  if (typeof edges.end_requires_no_attributes !== 'boolean') throw new Error('Missing code run attribute guard')
  for (const types of [edges.starts_with_run, edges.ends_with_run]) {
    if (!hasEntries(types) || !types.every(type => NODE_TYPES.inline.includes(type))) {
      throw new Error('Invalid inline node type for code run')
    }
  }
}

/** Spec validation checks the full schema. Reject incomplete projections before emitting code. */
export function readPositions(read: DataReader): Positions {
  const { positions } = JSON.parse(read('writer-repairs.json')) as { positions?: Positions }
  if (!positions?.spelling || !positions.ownership?.code_run_edges || !positions.probes?.edge || !positions.probes.brace) {
    throw new Error('Missing writer positions')
  }
  const { spelling, ownership, probes } = positions
  checkEdges(ownership.code_run_edges)
  const marks = [spelling.snippet_sigil, spelling.heading_mark, spelling.output_quote, spelling.qualified_name_separator,
    spelling.email_label_separator, probes.edge.defer_in_group_after_name]
  for (const mark of marks) code(mark)
  checkClass(spelling.snippet_name_first)
  checkClass(spelling.snippet_name_rest_extra)
  const lists = [spelling.label_padding_before?.reference, spelling.label_padding_before?.definition,
    probes.edge.quote_retry_neighbors, probes.brace.key_rest_extra]
  if (!lists.every(hasEntries)) throw new Error('Incomplete writer position lists')
  for (const mark of lists.flat()) code(mark)
  return positions
}

function angleTables(read: DataReader, catalog: WriterCatalog, spelling: Positions['spelling']): string[] {
  const { atoms } = JSON.parse(read('inline-atoms.json')) as { atoms: Atom[] }
  const link = named(atoms, 'autolink')
  const cross = named(atoms, 'cross_reference')
  const opener = catalog.row('inline_run', 'cross_reference').opener
  if (!link.url || !link.email || !link.closer || link.opener !== catalog.row('inline_run', 'autolink').opener ||
    cross.opener !== opener || opener.length !== 3 || opener[0] !== link.opener || cross.closer !== link.closer) {
    throw new Error('Inconsistent angle atom boundaries')
  }
  return constants({
    ANGLE_OPEN: link.opener, ANGLE_CLOSE: link.closer, ANGLE_END_CODE: code(link.closer),
    XREF_OPEN: opener, XREF_SLASH: code(opener[1]), XREF_HASH: code(opener[2]),
    URL_SEPARATOR: code(link.url.separator), EMAIL_SEPARATOR: code(link.email.separator),
    EMAIL_DOT: code(spelling.email_label_separator),
  })
}

function codeTables(catalog: WriterCatalog, edges: Positions['ownership']['code_run_edges']): string[] {
  const tick = catalog.row('inline_run_with_count', 'code_span').opener
  const prefix = (name: string) => catalog.row('inline_atom_prefix', name).opener
  const slash = catalog.row('inline_run', 'backslash_escape').opener
  for (const kind of ['inline_atom_prefix', 'bracket_opener']) {
    for (const row of catalog.kind(kind).predicates) {
      const glued = row.when_glued_target_is_tree_node
      if (glued && (glued.escape_offset !== row.escape_offset - 1 || glued.escape_target !== row.opener[glued.escape_offset])) {
        throw new Error('Inconsistent glued target for ' + row.parser_row)
      }
    }
  }
  const guard = edges.end_requires_no_attributes ? 'node.attrs === undefined && ' : ''
  const types = (name: string, kinds: Inline['type'][]) =>
    `export const ${name}: ReadonlySet<Node['type']> = new Set(${JSON.stringify(kinds)})`
  if (prefix('literal_text_span') !== catalog.row('bracket_opener', 'image').opener[0] + tick ||
    prefix('math_inline') !== catalog.triggers('math_prefix')[0] + tick) throw new Error('Inconsistent glued code prefixes')
  return [
    ...constants({
      CODE_UNIT: code(tick), MATH_CODE: code(prefix('math_inline')[0]), PADDED_OPEN: ' ' + tick, PADDED_CLOSE: tick + ' ',
      HARD_BREAK_END: slash + '\n',
    }),
    `export const INITIAL_CODE_RUN = /^${literal(tick)}+/u`,
    `export const FINAL_CODE_RUN = /${literal(tick)}+$/u`,
    types('STARTS_CODE_RUN', edges.starts_with_run),
    types('CODE_END_TYPES', edges.ends_with_run),
    'export function endsWithCodeRun(node: Node | undefined): boolean {',
    `  return node !== undefined && ${guard}CODE_END_TYPES.has(node.type)`,
    '}', '',
    types('CODE_LIKE', [...new Set([...edges.starts_with_run, ...edges.ends_with_run])]),
  ]
}

function snippetTables(spelling: Positions['spelling']): string[] {
  const mask = new Array<number>(128).fill(0)
  const units = [' ', spelling.snippet_sigil, ...spelling.snippet_name_first, ...spelling.snippet_name_rest_extra]
  for (const unit of codesOf(units)) mask[unit] = 1
  return [
    ...constants({ SNIPPET_CODE: code(spelling.snippet_sigil), HEADING_MARK: spelling.heading_mark }),
    ...wrapJson('const SNIPPET_UNITS: readonly number[] = ', mask),
    'export function isUseUnit(value: number): boolean {',
    '  return value < 128 && SNIPPET_UNITS[value] === 1',
    '}', '',
  ]
}

function cellTables(read: DataReader, catalog: WriterCatalog): string[] {
  const table = JSON.parse(read('table-marks.json')) as TableMarks
  const pipe = table.cell_split.separator
  const header = table.header_cell_mark.mark
  const span = (joins: TableMarks['span_marks'][number]['joins']) => table.span_marks.find(row => row.joins === joins)?.mark
  const above = span('cell_above')
  const left = span('cell_to_left')
  if (!above || !left || new Set([above, left, pipe]).size !== 3 || table.span_marks.length !== 2) {
    throw new Error('Invalid table span marks')
  }
  code(above)
  code(left)
  if (catalog.triggers('cell_pipe')[0] !== pipe || catalog.triggers('table_row_pipe')[0] !== pipe ||
    !header.startsWith(pipe) || header.length !== 2) throw new Error('Inconsistent table boundaries')
  return [
    ...constants({ CELL_PIPE: pipe, PIPE_CODE: code(pipe), HEADER_SUFFIX: header.slice(1),
      ESCAPED_PIPE: catalog.row('inline_run', 'backslash_escape').opener + pipe }),
    `export const SPAN_MARKS = ${JSON.stringify({ rowspan: above, colspan: left })} as const`,
    'export function isSpanMark(text: string | undefined): boolean {',
    '  return text === SPAN_MARKS.rowspan || text === SPAN_MARKS.colspan',
    '}', '',
  ]
}

export function atomTables(read: DataReader, catalog: WriterCatalog, positions: Positions): string[] {
  const caption = JSON.parse(read('caption-number.json')) as { mark: { char: string } }
  code(caption.mark?.char)
  return [
    '/** C2-I-014, C2-I-073, C2-I-096 and C2-W-125. Atom boundaries and run ownership. */',
    ...angleTables(read, catalog, positions.spelling),
    ...codeTables(catalog, positions.ownership.code_run_edges),
    ...constants({ NUMBER_MARK: caption.mark.char }),
    ...snippetTables(positions.spelling),
    ...cellTables(read, catalog),
    ...sigilTables(read, catalog, positions),
  ]
}

function codeTest(name: string, chars: string[]): string[] {
  if (!chars.length) throw new Error(`Missing character class for ${name}`)
  return [
    `export function ${name}(code: number | undefined): boolean {`,
    `  return ${chars.map(char => 'code === ' + code(char)).join(' || ')}`,
    '}', '',
  ]
}

// A parser class may spell the same alphabet with ranges, singletons or a mix.
function characters(entries: string[]): string[] {
  checkClass(entries)
  return [...new Set(codesOf(entries))].sort((a, b) => a - b).map(unit => String.fromCharCode(unit))
}

function nameShape({ name_shape: shape }: Sigil) {
  // Only these three inputs are shared by the writer's run and trimming predicates.
  return { joiner: shape.joiner, chars: characters(shape.chars ?? []), not_last: characters(shape.not_last) }
}

function sigilTables(read: DataReader, catalog: WriterCatalog, positions: Positions): string[] {
  const { sigils } = JSON.parse(read('inline-sigils.json')) as { sigils: Sigil[] }
  const mention = named(sigils, 'mention')
  const tag = named(sigils, 'tag')
  const ext = named(sigils, 'inline_extension')
  const symbol = named(sigils, 'symbol')
  for (const row of [mention, tag, ext, symbol]) {
    if (catalog.row('sigil_opener', row.name).opener !== row.sigil) throw new Error(`Inconsistent sigil for ${row.name}`)
  }
  const name = nameShape(mention)
  const punct = name.chars.filter(char => !/[a-zA-Z0-9]/u.test(char))
  if (!name.joiner || !punct.length || !isDeepStrictEqual(name, nameShape(tag))) {
    throw new Error('Expected shared mention and tag shape')
  }
  if (!symbol.glued_after || symbol.sigil !== ext.sigil || !ext.not_after?.length) throw new Error('Missing colon boundaries')
  const trim = name.not_last.join('')
  const deferred = positions.probes.edge.defer_in_group_after_name
  if (!punct.includes(deferred)) throw new Error('Group boundary outside name alphabet')
  return [
    '/** C2-I-090 to C2-I-094. Sigil boundaries in text, planned units and repair probes. */',
    ...constants({
      EXTENSION_MARK: ext.sigil, QUALIFIED_SEPARATOR: positions.spelling.qualified_name_separator,
      SYMBOL_END: code(symbol.glued_after), MENTION_MARK: mention.sigil, TAG_MARK: tag.sigil,
      NAME_DOT: code(name.joiner), NAME_DEFERRED: code(deferred),
    }),
    `export const NAME_CHARACTER = /^[\\p{L}\\p{N}${literal(punct.join(''))}]$/u`,
    `export const NAME_TAIL = /^[${literal(trim)}]+$/u`,
    ...codeTest('isNameEndPunctuation', [...new Set([...punct, name.joiner])]),
    ...codeTest('isTrimmedNameEnd', name.not_last),
    ...codeTest('blocksExtension', ext.not_after),
    ...codeTest('invalidExtensionEnd', characters(ext.name_shape.not_last)),
    ...codeTest('invalidSymbolEnd', characters(symbol.name_shape.not_last)),
    'export function isExtensionNameChar(code: number): boolean {',
    '  return ((CHARACTER_CLASSES[code] ?? 0) & CLASS_EXTENSION_REST) !== 0',
    '}', '',
    'export function isExtensionStart(code: number): boolean {',
    '  return ((CHARACTER_CLASSES[code] ?? 0) & CLASS_EXTENSION_FIRST) !== 0',
    '}', '',
  ]
}
