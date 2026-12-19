// Writes the writer table modules from the pinned specification's resolved escape table.
//   node scripts/generate-writer-tables.ts
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { atomTables, type Positions } from './generate-writer-atoms.ts'
import { smartTables } from './generate-writer-smart.ts'
import { blockTables } from './generate-writer-blocks.ts'
import { bracketTables } from './generate-writer-brackets.ts'
import { delimiterTables, readAttributes } from './generate-writer-delimiters.ts'
import { wrapJson } from './wrap-literal.ts'

export type DataReader = (file: string) => string

interface Context {
  name: string
  group: string
  triggers: string[]
  positions: string[]
}

interface Contexts {
  contexts: Context[]
  opener_kinds: OpenerKind[]
}

interface Predicate {
  parser_row: string
  opener: string
  value: string | number | Record<string, string>
  escape_target: string
  escape_offset: number
  when_glued_target_is_tree_node?: { escape_target: string, escape_offset: number }
}

interface OpenerKind {
  name: string
  unit: string
  candidate: string
  parser_file: string
  parser_field: string
  predicates: Predicate[]
}

interface RepairCase {
  rank: number
  name: string
  action: string
  when: string
  escape_at: string
}

interface Repairs {
  procedure: Record<string, string>
  repairs: RepairCase[]
  repair_fallback: Record<string, string | string[]>
}

const ASCII = 128

/** 1 at the first code of every trigger of the contexts that `wanted` keeps. */
function firstCodes(contexts: readonly Context[], wanted: (context: Context) => boolean): number[] {
  const codes = new Array<number>(ASCII).fill(0)
  for (const context of contexts) {
    if (!wanted(context)) continue
    for (const trigger of context.triggers) codes[trigger.charCodeAt(0)] = 1
  }
  return codes
}

const HEADER = [
  '// Generated from data/conformance/writer-escape-tables.json',
  '// by scripts/generate-writer-tables.ts. Do not edit.',
  '',
]

/** Each half owns a bounded set of opener predicates. */
export function generateWriterOpenerTables(read: DataReader, half: 0 | 1): string {
  const kinds = (JSON.parse(read('conformance/writer-escape-tables.json')) as Contexts).opener_kinds
  const name = half === 0 ? 'OPENER_KINDS_A' : 'OPENER_KINDS_B'
  const entries = half === 0 ? kinds.slice(0, 9) : kinds.slice(9)
  return [...HEADER, `export const ${name} = ${JSON.stringify(entries, null, 2)}`, ''].join('\n')
}

/** The ordered repair data, separate from opener predicates. */
export function generateWriterRepairTables(read: DataReader): string {
  const repairs = JSON.parse(read('writer-repairs.json')) as Repairs
  return [
    ...HEADER,
    '/** C2-W-125 repair cases in their normative order. */',
    `export const REPAIR_PROCEDURE = ${JSON.stringify(repairs.procedure, null, 2)}`,
    '',
    `export const REPAIR_CASES = ${JSON.stringify(repairs.repairs, null, 2)} as const`,
    '',
    '/** The outcome when no ordered C2-W-125 repair applies. */',
    `export const REPAIR_FALLBACK = ${JSON.stringify(repairs.repair_fallback, null, 2)}`,
    '',
  ].join('\n')
}

/** Named lookups keep writer projections independent of catalog ordering. */
export class WriterCatalog {
  readonly contexts: Context[]
  private readonly kinds: OpenerKind[]

  constructor(read: DataReader) {
    const table = JSON.parse(read('conformance/writer-escape-tables.json')) as Contexts
    this.contexts = table.contexts
    this.kinds = table.opener_kinds
  }

  kind(name: string): OpenerKind {
    const found = this.kinds.find(entry => entry.name === name)
    if (!found) throw new Error(`Missing writer opener kind ${name}`)
    return found
  }

  row(kind: string, name: string): Predicate {
    const row = this.kind(kind).predicates.find(entry => entry.parser_row === name)
    if (!row) throw new Error(`Missing writer predicate ${kind}.${name}`)
    return row
  }

  triggers(name: string): string[] {
    const context = this.contexts.find(entry => entry.name === name)
    if (!context) throw new Error(`Missing writer context ${name}`)
    return context.triggers
  }
}

/** The bounded entry table and compatibility exports for the pinned table checks. */
export function generateWriterTables(read: DataReader): string {
  const catalog = new WriterCatalog(read)
  const { positions } = JSON.parse(read('writer-repairs.json')) as { positions: Positions }
  const contexts = catalog.contexts
  // C2-B-133: a line comment also opens after whitespace inside a line.
  const inline = firstCodes(contexts, (context) => context.group !== 'block' || context.positions.includes('after_whitespace'))
  const line = firstCodes(contexts, (context) => context.group === 'block')
  // C2-W-095: the runs that smart typography replaces where the tree holds text.
  const sources = ['smart_dash', 'smart_punctuation_run', 'smart_quote']
    .flatMap((name) => catalog.kind(name).predicates.map((entry) => entry.opener))
  for (const source of sources) inline[source.charCodeAt(0)] = 1
  // C2-W-093: the closer of a braced span is its mark before a closing brace.
  const marks = [...new Set(catalog.kind('braced_opener').predicates.map((entry) => entry.opener.slice(1)))].sort()
  for (const mark of marks) inline[mark.charCodeAt(0)] = 1
  const attrs = readAttributes(read)
  inline[attrs.block.closer.charCodeAt(0)] = 1
  const ordered = catalog.kind('ordered_delimiter').predicates.map((entry) => entry.opener).join('')
  return [
    '// Generated from the writer escape catalog, writer-repairs.json and parser data',
    '// by scripts/generate-writer-tables.ts. Do not edit.',
    '',
    "import { CHARACTER_CLASSES, CLASS_EXTENSION_FIRST, CLASS_EXTENSION_REST } from './inline-tables.ts'",
    "import { isBoundarySpace, isWordCharacter } from './unicode.ts'",
    "import type { Node } from './ast.ts'",
    "import { OPENER_KINDS_A } from './write-opener-tables-a.ts'",
    "import { OPENER_KINDS_B } from './write-opener-tables-b.ts'",
    "export { REPAIR_PROCEDURE, REPAIR_CASES, REPAIR_FALLBACK } from './write-repair-tables.ts'",
    '',
    '/** C2-W-093 to C2-W-098: 1 where an ASCII code can start an inline construct, the reader rules of C2-I behind it. */',
    ...wrapJson('export const INLINE_TRIGGERS: readonly number[] = ', inline),
    '',
    '/** C2-W-092: 1 where an ASCII code can start a block opener at the start of a content line. */',
    ...wrapJson('export const LINE_TRIGGERS: readonly number[] = ', line),
    '',
    '/** C2-W-095: the sources of smart punctuation that the reader replaces (C2-I-104 to C2-I-117). */',
    ...wrapJson('export const SMART_SOURCES: readonly string[] = ', [...new Set(sources)].sort()),
    '',
    `export const BRACED_CLOSER_MARKS = ${JSON.stringify(marks.join(''))}`,
    `export const ORDERED_DELIMITERS = ${JSON.stringify(ordered)}`,
    '',
    ...bracketTables(read, catalog, inline, positions.spelling),
    ...delimiterTables(read, catalog, attrs, marks.join(''), positions),
    ...blockTables(read, catalog),
    ...atomTables(read, catalog, positions),
    ...smartTables(read, catalog, positions),
    '/** Parser-linked opener predicates, with escape placement, from the pinned specification. */',
    'export const OPENER_KINDS = [...OPENER_KINDS_A, ...OPENER_KINDS_B]',
    '',
  ].join('\n')
}

if (process.argv[1] === import.meta.filename) {
  const root = join(import.meta.dirname, '..')
  const read = (file: string): string => readFileSync(join(root, 'data', file), 'utf8')
  writeFileSync(join(root, 'src/write-tables.ts'), generateWriterTables(read))
  writeFileSync(join(root, 'src/write-opener-tables-a.ts'), generateWriterOpenerTables(read, 0))
  writeFileSync(join(root, 'src/write-opener-tables-b.ts'), generateWriterOpenerTables(read, 1))
  writeFileSync(join(root, 'src/write-repair-tables.ts'), generateWriterRepairTables(read))
}
