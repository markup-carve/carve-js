import entryTable from '../data/entries.json' with { type: 'json' }
import { utf8Length } from '../../src/positions.ts'

export type EntryClass = 'rewrite' | 'escape' | 'report' | 'none'

export interface Entry {
  id: string
  name: string
  class: EntryClass
  lint: string[]
}

/** One line of the report. `class` is the class of the entry, or what the self-check found. */
export interface ReportRecord {
  entry: string
  class: EntryClass | 'summary' | 'unverified-explanation' | 'mismatch'
  /** Line of the input, from 1. 0 for a record about the whole file. */
  line: number
  /** Source offsets of a construct that needs review: UTF-16 inside the tool, UTF-8 bytes in every report (`recordsInBytes`). */
  range?: { startOffset: number; endOffset: number }
  /** A machine-readable reason for a blocked residual difference. */
  status?: 'no-mapped-row'
  message: string
  lint?: string
}

export const ENTRIES: readonly Entry[] = entryTable.entries as Entry[]

/**
 * Entries of the tool itself, for cases the specification does not decide and the tool keeps as
 * 0.1 rendered them. They are not part of the contract.
 */
export const EXTENSIONS: readonly Entry[] = entryTable.extensions as Entry[]

const BY_ID = new Map([...ENTRIES, ...EXTENSIONS].map((entry) => [entry.id, entry]))

export function entryOf(id: string): Entry {
  const entry = BY_ID.get(id)
  if (entry === undefined) throw new Error(`no contract entry ${id}`)
  return entry
}

/** A record of `id` at `line`, with the class and the first lint rule of the entry. */
export function recordOf(id: string, line: number, message: string): ReportRecord {
  const entry = entryOf(id)
  const record: ReportRecord = { entry: id, class: entry.class, line, message }
  if (entry.lint[0] !== undefined) record.lint = entry.lint[0]
  return record
}

/** Whether `record` asks for a person: a report entry or an unexplained difference. */
export function needsPerson(record: ReportRecord): boolean {
  return record.class === 'report' || record.class === 'unverified-explanation' || record.class === 'mismatch'
}

/** The version of the JSON report of `carve upgrade --json`. */
export const REPORT_SCHEMA_VERSION = 1

/** U-079: written once per run, because the tool cannot see the render options of a host. */
export const HOST_OPTIONS_NOTICE = { entry: 'U-079', message: 'render options of the host are not in the document; in 0.2 '
  + 'rawHtml is off by default (pass --raw-html to keep raw HTML), codeBlockTabWidth is gone, and five roundtrip carrier '
  + 'names are removed' } as const

/** The records with their UTF-16 ranges into `source` counted in UTF-8 bytes, as diagnostic ranges count (C2-A-173). */
export function recordsInBytes(source: string, records: readonly ReportRecord[]): ReportRecord[] {
  const offsets = [...new Set(records.flatMap((record) => record.range === undefined ? [] : [record.range.startOffset,
    record.range.endOffset]))].sort((a, b) => a - b)
  const bytes = new Map<number, number>()
  let unit = 0
  let byte = 0
  for (const offset of offsets) {
    byte += utf8Length(source.slice(unit, offset))
    unit = Math.max(unit, offset)
    bytes.set(offset, byte)
  }
  const byteAt = (offset: number): number => bytes.get(offset) ?? utf8Length(source.slice(0, offset))
  return records.map((record) => record.range === undefined ? record : {
    ...record, range: { startOffset: byteAt(record.range.startOffset), endOffset: byteAt(record.range.endOffset) },
  })
}

export function formatRecord(file: string, record: ReportRecord): string {
  const place = record.line > 0 ? `${file}:${record.line}` : file
  const range = record.range === undefined ? '' : ` [source ${record.range.startOffset}..${record.range.endOffset}]`
  const lint = record.lint === undefined ? '' : ` [${record.lint}]`
  return `${place}: ${record.entry} ${record.class}: ${record.message}${range}${lint}`
}

/** An explained literal reading cannot preserve an empty span at a rewritten attachment boundary. */
export function losesAttachedRun(records: readonly ReportRecord[]): boolean {
  const boundaries = new Set<number>()
  for (const record of records) {
    if (record.entry === 'U-125') boundaries.add(record.line)
    if (record.entry === 'U-017') boundaries.add(record.line + 1)
  }
  return records.some(({ entry, line }) => entry === 'U-439' && (boundaries.has(line) || boundaries.has(line + 1)))
}
