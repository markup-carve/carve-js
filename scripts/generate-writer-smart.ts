// C2-I-104 to C2-I-117. Select smart sources by kind, independent of catalog order.
import type { SmartPunctuationNode } from '../src/ast-nodes.ts'
import { SMART_KIND_NAMES } from '../src/inline-tables.ts'
import type { Positions } from './generate-writer-atoms.ts'
import type { DataReader, WriterCatalog } from './generate-writer-tables.ts'
import { constants, literal } from './writer-table-utils.ts'

type Kind = SmartPunctuationNode['kind']
type Source = { kind: Kind, source: string }
type InputRun = { source: string, replaced: boolean, kind?: Kind }
type Run = (Source & { replaced: true }) | { source: string, replaced: false }

interface SmartData {
  quotes: (Source & { glyph: string })[]
  runs: Run[]
}

function readRun(row: InputRun): Run {
  // Literal runs also contribute neighbors to the writer's conservative run check.
  if (typeof row.source !== 'string' || row.source.length === 0) throw new Error('Invalid smart punctuation source')
  if (row.replaced === false) return { source: row.source, replaced: false }
  if (row.replaced !== true || !row.kind || !SMART_KIND_NAMES.includes(row.kind)) {
    throw new Error('Invalid smart punctuation replacement ' + row.source)
  }
  return { source: row.source, replaced: true, kind: row.kind }
}

/** Each active parser row has exactly one writer predicate, and conversely. */
function checkSources(catalog: WriterCatalog, family: 'smart_punctuation_run' | 'smart_dash' | 'smart_quote',
  rows: Source[]): void {
  const kinds = new Set(rows.map(row => row.kind))
  const predicates = catalog.kind(family).predicates
  if (kinds.size !== rows.length || rows.length !== predicates.length) throw new Error('Incomplete writer sources for ' + family)
  for (const { kind, source } of rows) {
    if (!SMART_KIND_NAMES.includes(kind) || !source || catalog.row(family, kind).opener !== source) {
      throw new Error('Inconsistent smart punctuation source ' + source)
    }
  }
}

/** C2-W-099: escape the second unit, then advance by the full minimum run. */
function checkDashPlacement(catalog: WriterCatalog, min: number): void {
  const dash = catalog.row('hyphen_run', 'hyphen_run')
  const en = catalog.row('smart_dash', 'en_dash')
  const em = catalog.row('smart_dash', 'em_dash')
  const mark = dash.escape_target
  if (min !== 2 || dash.value !== min || mark.length !== 1 || dash.opener !== mark.repeat(min) ||
    en.opener !== dash.opener || em.opener !== en.opener + mark) throw new Error('Inconsistent hyphen run')
  const led = catalog.kind('smart_punctuation_run').predicates.filter(row => row.opener.startsWith(dash.opener))
  for (const row of [dash, en, em, ...led]) {
    if (row.escape_target !== mark || row.escape_offset !== min - 1) throw new Error('Inconsistent dash placement')
  }
}

function readSmart(read: DataReader, catalog: WriterCatalog): SmartData {
  const data = JSON.parse(read('smart-punctuation.json')) as {
    quotes: SmartData['quotes']
    dashes: Source[]
    hyphen_run: { min: number }
    runs: InputRun[]
  }
  const runs = data.runs.map(readRun)
  checkSources(catalog, 'smart_punctuation_run', runs.filter(row => row.replaced))
  checkSources(catalog, 'smart_quote', data.quotes)
  checkSources(catalog, 'smart_dash', data.dashes)
  checkDashPlacement(catalog, data.hyphen_run.min)
  return { quotes: data.quotes, runs }
}

function quoteTables(data: SmartData, positions: Positions): string[] {
  const opening = (kind: Kind) => {
    const row = data.quotes.find(quote => quote.kind === kind)
    if (!row) throw new Error(`Missing smart quote ${kind}`)
    const glyph = row.glyph.codePointAt(0)
    if (glyph === undefined || [...row.glyph].length !== 1) throw new Error(`Invalid smart quote glyph for ${kind}`)
    return { source: row.source, glyph }
  }
  const single = opening('left_single_quote')
  const double = opening('left_double_quote')
  const neighbors = positions.probes.edge.quote_retry_neighbors
  return [
    ...constants({
      SINGLE_QUOTE: single.source, DOUBLE_QUOTE: double.source,
      LEFT_SINGLE: single.glyph, LEFT_DOUBLE: double.glyph,
    }),
    'export function isQuoteRetryNeighbor(char: string | undefined): boolean {',
    `  return ${neighbors.map(mark => 'char === ' + JSON.stringify(mark)).join(' || ')}`,
    '}', '',
    'export function isStraightQuote(char: string | undefined): boolean {',
    '  return char === SINGLE_QUOTE || char === DOUBLE_QUOTE',
    '}', '',
  ]
}

function signTables(data: SmartData, catalog: WriterCatalog): string[] {
  const run = (kind: Kind) => catalog.row('smart_punctuation_run', kind).opener
  const signs = [run('not_equal'), run('less_than_or_equal'), run('greater_than_or_equal')]
  const equal = run('not_equal').charAt(1)
  const less = run('less_than_or_equal').charAt(0)
  const greater = run('greater_than_or_equal').charAt(0)
  const plus = run('plus_minus').charAt(0)
  const hyphen = catalog.row('hyphen_run', 'hyphen_run').escape_target
  const trademark = run('trademark')
  if (signs.some(sign => sign.length !== 2 || sign[1] !== equal) || run('plus_minus') !== plus + hyphen ||
    run('rightwards_double_arrow') !== equal.repeat(2) + greater || run('leftwards_double_arrow') !== less + equal.repeat(2)) {
    throw new Error('Inconsistent comparison and arrow runs')
  }
  const dots = run('ellipsis')
  if (dots !== dots.charAt(0).repeat(3) || trademark.length !== 4 || trademark[0] !== catalog.row('inline_run', 'link_tail').opener) {
    throw new Error('Inconsistent ellipsis or trademark shape')
  }
  const firsts = signs.map(sign => sign[0]).join('')
  const tick = catalog.row('inline_run_with_count', 'code_span').opener
  const punctuation = data.runs.map(row => row.source).join('').replace(/[A-Za-z]/gu, '')
  return [
    ...constants({
      PLUS_MARK: plus, PLUS_CODE: plus.charCodeAt(0), EQUAL_MARK: equal, EQUAL_CODE: equal.charCodeAt(0),
      LESS_CODE: less.charCodeAt(0), GREATER_CODE: greater.charCodeAt(0), GREATER_MARK: greater,
      NOT_EQUAL: run('not_equal'), COMPARISON_STARTS: firsts, COMPARISON_NEIGHBORS: firsts + equal,
      BEFORE_GREATER: hyphen + equal + less, AFTER_EQUAL: equal + greater, AFTER_IMAGE_SIGIL: tick + equal,
      ELLIPSIS_MARK: dots.charAt(0), ELLIPSIS_CODE: dots.charCodeAt(0),
      TRADEMARK_FIRST: trademark.charAt(1), TRADEMARK_SECOND: trademark.charCodeAt(2),
      RUN_CHARACTERS: [...new Set(punctuation)].join(''),
    }),
    'export function startsComparison(text: string, at: number): boolean {',
    '  return at >= 0 && text[at + 1] === EQUAL_MARK && COMPARISON_STARTS.includes(text.charAt(at))',
    '}', '',
  ]
}

export function smartTables(read: DataReader, catalog: WriterCatalog, positions: Positions): string[] {
  const data = readSmart(read, catalog)
  const dash = catalog.row('hyphen_run', 'hyphen_run')
  const en = catalog.row('smart_dash', 'en_dash').opener
  const em = catalog.row('smart_dash', 'em_dash').opener
  const brace = catalog.row('brace_dispatch', 'attribute_block').opener
  // C2-W-090: shift one unit toward the text before a tree dash, or past the brace in a braced dash.
  if (positions.ownership.hyphen_offset_when_second_starts_tree_dash !== dash.escape_offset - 1 ||
    positions.probes.edge.braced_dash_offset !== brace.length + dash.escape_offset) throw new Error('Invalid writer position offset')
  const slash = catalog.row('inline_run', 'backslash_escape').opener
  return [
    '/** C2-W-095, C2-W-099 and C2-W-125. Run boundaries and repair offsets. */',
    ...constants({
      HYPHEN_CODE: dash.escape_target.charCodeAt(0), DASH_OFFSET: dash.escape_offset,
      TREE_DASH_OFFSET: positions.ownership.hyphen_offset_when_second_starts_tree_dash,
      BRACED_DASH_OFFSET: positions.probes.edge.braced_dash_offset,
      EN_DASH: en, EM_DASH: em, DASH_START: dash.opener, ESCAPED_DASH: slash + dash.escape_target,
      DOUBLE_DASH_RUN: en.repeat(2),
    }),
    `export const ONLY_HYPHENS = /^${literal(dash.escape_target)}+$/u`,
    ...quoteTables(data, positions),
    ...signTables(data, catalog),
  ]
}
