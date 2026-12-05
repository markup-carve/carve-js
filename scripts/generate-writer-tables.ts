// Writes src/write-tables.ts from the pinned specification's resolved writer escape table.
//   node scripts/generate-writer-tables.ts
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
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

/** The text of src/write-tables.ts for the data files `read` returns. */
export function generateWriterTables(read: DataReader): string {
  const table = JSON.parse(read('conformance/writer-escape-tables.json')) as Contexts
  const repairs = JSON.parse(read('writer-repairs.json')) as Repairs
  const contexts = table.contexts
  const kinds = table.opener_kinds
  const kind = (name: string): OpenerKind => {
    const found = kinds.find((entry) => entry.name === name)
    if (found === undefined) throw new Error(`missing writer opener kind ${name}`)
    return found
  }
  // C2-B-133: a line comment also opens after whitespace inside a line.
  const inline = firstCodes(contexts, (context) => context.group !== 'block' || context.positions.includes('after_whitespace'))
  const line = firstCodes(contexts, (context) => context.group === 'block')
  // C2-W-095: the runs that smart typography replaces where the tree holds text.
  const sources = ['smart_dash', 'smart_punctuation_run', 'smart_quote']
    .flatMap((name) => kind(name).predicates.map((entry) => entry.opener))
  for (const source of sources) inline[source.charCodeAt(0)] = 1
  // C2-W-093: the closer of a braced span is its mark before a closing brace.
  const marks = [...new Set(kind('braced_opener').predicates.map((entry) => entry.opener.slice(1)))].sort()
  for (const mark of marks) inline[mark.charCodeAt(0)] = 1
  inline['}'.charCodeAt(0)] = 1
  const ordered = kind('ordered_delimiter').predicates.map((entry) => entry.opener).join('')
  return [
    '// Generated from data/conformance/writer-escape-tables.json',
    '// by scripts/generate-writer-tables.ts. Do not edit.',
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
    '/** Parser-linked opener predicates, with escape placement, from the pinned specification. */',
    `export const OPENER_KINDS = ${JSON.stringify(kinds, null, 2)}`,
    '',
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

if (process.argv[1] === import.meta.filename) {
  const root = join(import.meta.dirname, '..')
  writeFileSync(join(root, 'src/write-tables.ts'), generateWriterTables((file) => readFileSync(join(root, 'data', file), 'utf8')))
}
