// Writes src/inline-tables.ts from the inline data files in data/.
//   node scripts/generate-inline.ts
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { isMain } from './is-main.mjs'
import { wrapJson } from './wrap-literal.ts'

const ASCII = 128

interface Shape {
  first?: string[]
  rest?: string[]
  chars?: string[]
  excluded?: string[]
}

interface Named {
  name: string
}

interface Run {
  source: string
  replaced: boolean
  kind?: string
  glyph?: string
  clauses: string[]
}

interface Glyph {
  kind: string
  glyph: string
}

export type DataReader = (file: string) => string

function load<T>(read: DataReader, file: string): T {
  return JSON.parse(read(file)) as T
}

function byName<T extends Named>(rows: T[], name: string): T {
  const row = rows.find((candidate) => candidate.name === name)
  if (row === undefined) throw new Error(`no row ${name}`)
  return row
}

/** The codes an entry stands for: one character or a range such as `a-z`. */
export function codesOf(entries: string[]): number[] {
  const codes: number[] = []
  for (const entry of entries) {
    const from = entry.charCodeAt(0)
    const to = entry.length === 3 ? entry.charCodeAt(2) : from
    for (let code = from; code <= to; code++) codes.push(code)
  }
  return codes
}

/**
 * C2-I-021: the name is a raw format name (C2-B-225), the `raw_format` ref of line-shapes.json. The
 * `suffix_name` of inline-atoms.json lets `_` start the name, which the clause does not.
 */
function rawFormatShape(read: DataReader): Shape {
  const refs = load<{ refs: (Named & { chars: string[], not_first: string[] })[] }>(read, 'line-shapes.json').refs
  const shape = byName(refs, 'raw_format')
  return { first: shape.chars.filter((entry) => !shape.not_first.includes(entry)), rest: shape.chars }
}

interface ClosesBefore { after_chars: string[], chars: string[], chars_apply_after?: string[] }

type QuoteRule = Shape & { closes_before: ClosesBefore }

/**
 * C2-I-104: the pinned rule with the fields of data/smart-punctuation-ahead.json, rulings newer than the pin. A field the
 * pin already states that way is stale and has to leave the file.
 */
function quoteRule(read: DataReader): QuoteRule {
  const pinned = load<{ quote_opens_after: QuoteRule }>(read, 'smart-punctuation.json').quote_opens_after
  const ahead = load<{ quote_opens_after?: Partial<QuoteRule> }>(read, 'smart-punctuation-ahead.json').quote_opens_after
  if (ahead === undefined) return pinned
  for (const field of Object.keys(ahead) as (keyof QuoteRule)[]) {
    if (!isDeepStrictEqual(ahead[field], pinned[field])) continue
    throw new Error(`smart-punctuation-ahead: the pin already states ${field} of quote_opens_after`)
  }
  return { ...pinned, ...ahead }
}

/** The character classes of the inline scan, as [constant, characters]. A class is one bit of the table. */
function characterClasses(read: DataReader): [string, string[]][] {
  const atoms = load<{ atoms: (Named & {
    url?: { scheme: Shape, body: Shape }
    email?: { local: Shape, domain: Shape, last_label: Shape }
    suffix_name?: Shape
  })[] }>(read, 'inline-atoms.json').atoms
  const sigils = load<{ sigils: (Named & { name_shape: Shape }) [] }>(read, 'inline-sigils.json').sigils
  const attributes = load<{ shapes: (Named & { shape: Shape })[] }>(read, 'attribute-block.json').shapes
  const braces = load<{ order: (Named & { marks?: string[] })[] }>(read, 'inline-braces.json').order
  const quote = quoteRule(read)
  const autolink = byName(atoms, 'autolink')
  const raw = rawFormatShape(read)
  const extension = byName(sigils, 'inline_extension').name_shape
  const symbol = byName(sigils, 'symbol').name_shape
  const key = byName(attributes, 'key').shape
  return [
    ['SCHEME_FIRST', autolink.url!.scheme.first!],
    ['SCHEME_REST', autolink.url!.scheme.rest!],
    ['URL_BODY', autolink.url!.body.chars!],
    ['EMAIL_LOCAL', autolink.email!.local.chars!],
    ['EMAIL_DOMAIN', autolink.email!.domain.chars!],
    ['EMAIL_LAST', autolink.email!.last_label.chars!],
    ['RAW_FIRST', raw.first!],
    ['RAW_REST', raw.rest!],
    ['EXTENSION_FIRST', extension.first!],
    ['EXTENSION_REST', extension.rest!],
    ['SYMBOL_FIRST', symbol.first!],
    ['SYMBOL_REST', symbol.rest!],
    ['MENTION', byName(sigils, 'mention').name_shape.chars!],
    ['NAME', byName(attributes, 'name').shape.chars!],
    ['KEY_FIRST', key.first!],
    ['KEY_REST', key.rest!],
    ['BARE_KEY_FIRST', byName(attributes, 'bare_key').shape.first!],
    ['LANGUAGE', byName(attributes, 'language_tag').shape.chars!],
    ['VALUE_END', byName(attributes, 'unquoted_value').shape.excluded!],
    ['BRACED_MARK', byName(braces, 'braced_opener').marks!],
    // C2-I-104: the two curly opening quotes are not ASCII, and the quote rule tests them by their code.
    ['QUOTE_OPENS_AFTER', quote.chars!.filter((char) => char.charCodeAt(0) < ASCII)],
    ['QUOTE_READS_NEXT', quote.closes_before.after_chars],
    ['QUOTE_CLOSES_BEFORE', quote.closes_before.chars],
    ['QUOTE_READS_PUNCTUATION', quote.closes_before.chars_apply_after ?? quote.closes_before.after_chars],
  ]
}

function classLines(classes: [string, string[]][], triggers: number[]): string[] {
  const table = new Array<number>(ASCII).fill(0)
  const lines: string[] = []
  classes.forEach(([name, entries], bit) => {
    lines.push(`export const CLASS_${name} = ${1 << bit}`)
    for (const code of codesOf(entries)) table[code]! |= 1 << bit
  })
  lines.push(`export const CLASS_SMART_TRIGGER = ${1 << classes.length}`)
  for (const code of triggers) table[code]! |= 1 << classes.length
  lines.push('', '/** The classes of each ASCII character. */', 'export const CHARACTER_CLASSES: readonly number[] = [')
  for (let row = 0; row < ASCII; row += 16) lines.push(`  ${table.slice(row, row + 16).join(', ')},`)
  lines.push(']')
  return lines
}

function smartLines(read: DataReader): { lines: string[], triggers: number[] } {
  const smart = load<{
    runs: Run[]
    quotes: Glyph[]
    dashes: Glyph[]
    arrow_run: { max_bars: number }
  }>(read, 'smart-punctuation.json')
  const replaced = smart.runs.filter((run) => run.replaced)
  const isArrow = (run: Run): boolean => run.clauses.includes('C2-I-115')
  const kinds = new Map<string, string>()
  const sources = new Map<string, string>()
  for (const row of [...replaced, ...smart.quotes, ...smart.dashes] as (Glyph & { source: string })[]) {
    kinds.set(row.kind, row.glyph)
    sources.set(row.kind, row.source)
  }
  const names = [...kinds.keys()].sort()
  const lines = names.map((name, index) => `export const SMART_${name.toUpperCase()} = ${index}`)
  lines.push('', ...wrapJson('export const SMART_KIND_NAMES = ', names, ' as const'))
  lines.push(...wrapJson('export const SMART_GLYPHS: readonly string[] = ', names.map((name) => kinds.get(name))))
  lines.push('/** C2-A-098: the source of each kind, as SMART_KIND_NAMES orders them. */')
  lines.push(...wrapJson('export const SMART_SOURCES: readonly string[] = ', names.map((name) => sources.get(name))))
  // C2-I-115: the arrows, matched by their whole run in typography.ts, and the longest run an arrow has.
  lines.push('', '/** C2-I-115: each arrow spelling and its kind. */')
  lines.push('export const SMART_ARROWS: ReadonlyMap<string, number> = new Map([')
  for (const run of replaced.filter(isArrow)) lines.push(`  [${JSON.stringify(run.source)}, ${names.indexOf(run.kind!)}],`)
  lines.push('])')
  lines.push(`export const ARROW_MAX_BARS = ${smart.arrow_run.max_bars}`)
  // The fixed runs matched in text, the longest first (C2-I-117). The braced en dash is an atom of the scan.
  const runs = replaced
    .filter((run) => !run.source.startsWith('{') && !isArrow(run))
    .sort((a, b) => b.source.length - a.source.length || (a.source < b.source ? -1 : 1))
  lines.push('', '/** The replaced runs, the longest first, as [source, kind]. */')
  lines.push(`export const SMART_RUNS: readonly (readonly [string, number])[] = [`)
  for (const run of runs) lines.push(`  [${JSON.stringify(run.source)}, ${names.indexOf(run.kind!)}],`)
  lines.push(']')
  const first = (row: { source: string }): number => row.source.charCodeAt(0)
  const glyphs = [...smart.quotes, ...smart.dashes] as (Glyph & { source: string })[]
  const triggers = [...new Set([...replaced.map(first), ...glyphs.map(first)])]
  return { lines, triggers }
}

function markLines(read: DataReader): string[] {
  const delimiters = load<{ delimiters: { node: string, form: string, mark: string }[] }>(read, 'inline-delimiters.json').delimiters
  const braces = load<{ order: (Named & { marks?: string[] })[] }>(read, 'inline-braces.json').order
  const marks = byName(braces, 'braced_opener').marks!
  const nodes = marks.map((mark) => delimiters.find((row) => row.form === 'braced' && row.mark === mark)!.node)
  const bare = delimiters.filter((row) => row.form === 'bare').map((row) => row.mark)
  return [
    '/** The marks of the braced forms, the node each makes, and the marks that are bare delimiters. */',
    `export const BRACED_MARKS = ${JSON.stringify(marks.join(''))}`,
    ...wrapJson('export const BRACED_NODES: readonly string[] = ', nodes),
    `export const BARE_MARKS = ${JSON.stringify(bare.join(''))}`,
  ]
}

/** The text of src/inline-tables.ts for the data files `read` returns. */
export function generateInlineTables(read: DataReader): string {
  const smart = smartLines(read)
  const cap = load<{ limits: (Named & { value: number })[] }>(read, 'limits.json').limits
  return [
    '// Generated from the inline data files in data/ by scripts/generate-inline.ts. Do not edit.',
    '',
    ...classLines(characterClasses(read), smart.triggers),
    '',
    ...smart.lines,
    '',
    ...markLines(read),
    '',
    `export const DEPTH_CAP = ${byName(cap, 'inline_depth').value}`,
    '',
  ].join('\n')
}

if (isMain(import.meta.url)) {
  const root = join(import.meta.dirname, '..')
  const text = generateInlineTables((file) => readFileSync(join(root, 'data', file), 'utf8'))
  writeFileSync(join(root, 'src/inline-tables.ts'), text)
}
