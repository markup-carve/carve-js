// Project C2-I-043 and C2-I-047 to C2-I-055 onto the writer's text, byte and code-unit scans.
import type { Node } from '../src/ast.ts'
import { codesOf } from './generate-inline.ts'
import type { Positions } from './generate-writer-atoms.ts'
import { constants, literal, named } from './writer-table-utils.ts'
import type { DataReader, WriterCatalog } from './generate-writer-tables.ts'
import { wrapJson } from './wrap-literal.ts'

type DelimiterNode = Extract<Node['type'],
  'delete' | 'emphasis' | 'highlight' | 'insert' | 'strike' | 'strong' | 'subscript' | 'superscript' | 'underline'>
type Condition = 'not_word_character' | 'not_whitespace'
interface Boundary { before: Condition, after: Condition }
interface Delimiter {
  name: string
  node: DelimiterNode
  mark: string
  opener: string
  closer: string
  form: 'bare' | 'braced'
  can_open?: Boundary
  can_close?: Boundary
  max_run?: number
}

interface Attributes {
  block: { opener: string, closer: string }
  parts: { name: string, sigil?: string, separator?: string }[]
  shapes: { name: string, quotes?: string[], shape: { first?: string[], rest?: string[], excluded?: string[] } }[]
}

function boundary(rule: Boundary): string {
  const test = (condition: Condition, side: string) => {
    if (condition === 'not_word_character') return `!isWordCharacter(${side})`
    if (condition === 'not_whitespace') return `!isBoundarySpace(${side})`
    throw new Error(`Unsupported delimiter condition ${condition}`)
  }
  return `${test(rule.before, 'before')} && ${test(rule.after, 'after')}`
}

function barePredicates(catalog: WriterCatalog, rows: Delimiter[]): string[] {
  const rules = catalog.kind('bare_delimiter').predicates.map(predicate => {
    const row = named(rows, predicate.parser_row)
    if (row.max_run !== 1 || !row.can_open || !row.can_close || row.mark !== predicate.opener ||
      typeof predicate.value !== 'object' || predicate.value.before !== row.can_open.before ||
      predicate.value.after !== row.can_open.after) {
      throw new Error(`Inconsistent bare delimiter ${row.name}`)
    }
    return { open: boundary(row.can_open), close: boundary(row.can_close), mark: row.mark }
  })
  const first = rules[0]
  if (!first || rules.some(rule => rule.open !== first.open || rule.close !== first.close)) {
    throw new Error('The writer requires one shared bare delimiter boundary rule')
  }
  return [
    'export function canOpenBare(before: number, after: number): boolean {',
    `  return ${first.open}`,
    '}', '',
    'export function canCloseBare(before: number, after: number): boolean {',
    `  return ${first.close}`,
    '}', '',
    'export function isBareMark(mark: string | undefined): boolean {',
    `  return ${rules.map(rule => `mark === ${JSON.stringify(rule.mark)}`).join(' || ')}`,
    '}', '',
    'export function isBareCode(code: number): boolean {',
    `  return ${rules.map(rule => `code === ${rule.mark.charCodeAt(0)}`).join(' || ')}`,
    '}', '',
  ]
}

function mask(name: string, chars: string): string[] {
  const codes = new Array<number>(128).fill(0)
  for (const char of chars) codes[char.charCodeAt(0)] = 1
  return wrapJson(`export const ${name}: readonly number[] = `, codes)
}

function plannerMasks(catalog: WriterCatalog, marks: string, brace: string): string[] {
  const delimiters = marks + brace
  const starts = ['angle_opener', 'image_prefix', 'math_prefix', 'inline_extension', 'mention_or_tag_sigil', 'backtick_run']
    .flatMap(name => catalog.triggers(name))
  const quotes = catalog.kind('smart_quote').predicates.map(row => row.opener)
  const openers = [...starts, ...quotes, catalog.row('bracket_opener', 'plain_pair').opener,
    catalog.row('inline_run', 'line_comment').opener]
  return [
    ...mask('DELIMITER_CODES', delimiters),
    ...mask('TEXT_OPENER_CODES', delimiters + openers.map(value => value[0]).join('')),
    'export function isSmartQuoteCode(code: number): boolean {',
    `  return ${[...new Set(quotes)].map(char => `code === ${char.charCodeAt(0)}`).join(' || ')}`,
    '}', '',
  ]
}

function attributes(data: Attributes, marks: string, raw: string, positions: Positions): string[] {
  const { opener, closer } = data.block
  const quotes = named(data.shapes, 'quoted_value').quotes
  const excluded = named(data.shapes, 'unquoted_value').shape.excluded
  const key = named(data.shapes, 'key').shape
  const separator = named(data.parts, 'key_value').separator
  const id = named(data.parts, 'id').sigil
  const cls = named(data.parts, 'class').sigil
  if (!quotes?.[0] || !excluded || !key.first || !key.rest || !separator || !id || !cls) throw new Error('Incomplete attributes')
  // C2-W-050 chooses double quotes independently of the order of the reader's alternatives.
  const quote = positions.spelling.output_quote
  const bareFirst = named(data.shapes, 'bare_key').shape.first
  if (!bareFirst || !quotes.includes(quote)) throw new Error('Missing bare key starts or canonical quote')
  const starts = String.fromCharCode(...codesOf(key.first))
  const bare = String.fromCharCode(...codesOf(bareFirst))
  const blockMarks = [...marks].filter(mark => !starts.includes(mark)).join('')
  const braces = literal(opener + closer)
  const rest = key.rest.map(char => char.length === 1 ? literal(char) : char).join('')
  const keys = `[${key.first.join('')}][${rest}${literal(positions.probes.brace.key_rest_extra.join(''))}]*${literal(separator)}`
  return [
    ...constants({
      OPEN_BRACE: opener, CLOSE_BRACE: closer, BRACE_OPEN: opener.charCodeAt(0), BRACE_CLOSE: closer.charCodeAt(0),
      ATTR_EQUALS: separator, ATTR_EQUALS_CODE: separator.charCodeAt(0), ATTR_QUOTE: quote,
      ATTR_KEY_END: ' \t' + separator + opener + quote,
      NONBARE_KEY_STARTS: [...starts].filter(char => !bare.includes(char)).join(''),
      BLOCK_BRACED_MARKS: blockMarks, AFTER_CODE_MARKS: blockMarks.replace(raw, ''),
    }),
    `export const ATTRIBUTE_START = /^[${literal(cls + id)}][^\\s${braces}]|^${keys}/u`,
    `export const ATTRIBUTE_QUOTE_TEXT = /${literal(opener)}[^${braces}\\n]*${literal(separator)}` +
      `[${[...quotes].sort().map(literal).join('')}]${literal(opener)}$/u`,
    'export function isAttributeQuote(code: number): boolean {',
    `  return ${codesOf(quotes).sort((a, b) => a - b).map(code => `code === ${code}`).join(' || ')}`,
    '}', '',
    'export function needsAttributeQuote(code: number): boolean {',
    `  return ${codesOf(excluded).map(code => `code === ${code}`).join(' || ')}`,
    '}', '',
  ]
}

function markOf(rows: Delimiter[], node: DelimiterNode): string {
  return named(rows, node + '_braced').mark
}

function lintPatterns(catalog: WriterCatalog, rows: Delimiter[]): string[] {
  const mark = (node: DelimiterNode) => markOf(rows, node)
  const single = mark('strike') + mark('underline')
  const equal = mark('highlight')
  const strong = mark('strong')
  const double = literal(strong.repeat(2))
  const pipe = catalog.triggers('cell_pipe')[0]!
  const escape = catalog.row('inline_run', 'backslash_escape').opener
  return [
    ...constants({ PAIR_MARKS: single + equal + strong, ESCAPED_HEADER: escape + pipe + equal }),
    `export const PAIR_MARK = /[${literal(single + equal + strong)}]/`,
    `export const PAIR_RUN = /[${literal(single + equal)}]|${double}/`,
    `export const TABLE_PAIR_RUN = /[${literal(single)}]|${double}|(?:^|[^${literal(pipe)}])${literal(equal)}/`,
  ]
}

export function delimiterTables(read: DataReader, catalog: WriterCatalog, data: Attributes, marks: string,
  positions: Positions): string[] {
  const { delimiters } = JSON.parse(read('inline-delimiters.json')) as { delimiters: Delimiter[] }
  const { opener, closer } = data.block
  const braced = delimiters.filter(row => row.form === 'braced')
  if (braced.some(row => row.opener !== opener + row.mark || row.closer !== row.mark + closer) ||
    braced.map(row => row.mark).sort().join('') !== marks) throw new Error('Inconsistent braced delimiters')
  const mark = (node: DelimiterNode) => markOf(braced, node)
  if (new Set(delimiters.map(row => row.name)).size !== delimiters.length ||
    delimiters.some(row => row.name !== `${row.node}_${row.form}` || row.mark !== mark(row.node))) {
    throw new Error('Inconsistent delimiter node mapping')
  }
  const bare = catalog.kind('bare_delimiter').predicates.map(row => row.opener).join('')
  const comment = catalog.row('brace_dispatch', 'braced_comment').opener
  const editorial = catalog.row('brace_dispatch', 'editorial_comment').opener
  const caret = catalog.row('bracket_opener', 'footnote_reference').opener.slice(1)
  return [
    '/** C2-W-093, C2-W-096 and C2-W-146. Delimiters, brace dispatch and lint pair candidates. */',
    'export const MARK = {', ...braced.map(row => `  ${row.node}: ${JSON.stringify(row.mark)},`), '} as const',
    ...constants({
      SLASH: mark('emphasis').charCodeAt(0), STAR: mark('strong').charCodeAt(0), UNDERLINE_CODE: mark('underline').charCodeAt(0),
      DASH_MARK: catalog.row('hyphen_run', 'hyphen_run').opener.charAt(0),
      COMMENT_OPEN: comment, EDITORIAL_OPEN: editorial, EDITORIAL_MARK: editorial.slice(1), COMMENT_MARK: comment.slice(1),
      EDITORIAL_CODE: editorial.charCodeAt(1), REPAIR_MARKS: bare + mark('delete') + mark('highlight'),
    }),
    `export const BRACED_CLOSER = /[${literal(marks)}]${literal(closer)}/`,
    `export const BRACED_PAIR = /${literal(opener)}[${literal(bare)}]/`,
    `export const NON_BRACE_OR_CARET = /[^${literal(opener + caret)}]/`,
    ...lintPatterns(catalog, braced),
    'export function isBracedOpener(value: number): boolean {',
    '  return value >= 0 && BLOCK_BRACED_MARKS.includes(String.fromCharCode(value))',
    '}', '',
    ...plannerMasks(catalog, marks, opener),
    ...attributes(data, marks, catalog.row('brace_dispatch', 'raw_inline').opener.slice(1), positions),
    ...barePredicates(catalog, delimiters),
  ]
}

export function readAttributes(read: DataReader): Attributes {
  return JSON.parse(read('attribute-block.json')) as Attributes
}
