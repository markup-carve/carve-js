/**
 * The source upgrade of the reference engine (`@markup-carve/carve/upgrade`, C2-T-003, spec/0.2/UPGRADING.md): it
 * rewrites Carve 0.1 source into Carve 0.2. Kept off the root entry because it carries the 0.1 reader.
 */
import { upgrade as upgradeImpl, type UpgradeResult as UpgradeCore } from '../upgrade/src/upgrade.ts'
import { upgradeEdits, type UpgradeEdit } from '../upgrade/src/source-edits.ts'
import { type ReportRecord as CoreRecord } from '../upgrade/src/report.ts'
import { CarveOptionError } from '../src/options.ts'
import { utf8Length } from '../src/positions.ts'
import { checkOptions } from './check.ts'
import { type RegisteredExtension } from '../upgrade/src/extension-respell.ts'

export { type UpgradeEdit } from '../upgrade/src/source-edits.ts'
export { type RegisteredExtension } from '../upgrade/src/extension-respell.ts'

/** One line of the upgrade report. */
export interface ReportRecord extends Omit<CoreRecord, 'range'> {
  /** The UTF-8 byte range of the input that needs review, as the ranges of diagnostics count (C2-A-173). */
  range?: { startOffset: number, endOffset: number }
}

/** The options of `upgrade`. */
export interface UpgradeOptions {
  /** Also returns `edits`, the changes from the 0.1 source to the 0.2 source, for an editor to offer as quick fixes. */
  edits?: boolean
  /** Default 0.1 host extensions whose source forms need a 0.2 spelling. */
  registeredExtensions?: readonly RegisteredExtension[]
}

export interface UpgradeResult extends Omit<UpgradeCore, 'records'> {
  records: ReportRecord[]
  /** With `edits`: one entry per change, in source order, with the UTF-8 byte range of the input and the upgrade row. */
  edits?: UpgradeEdit[]
}

/** The records with their UTF-16 ranges into `source` counted in UTF-8 bytes, in one pass over the source. */
function byteRanges(source: string, records: readonly CoreRecord[]): ReportRecord[] {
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

/**
 * Rewrites the Carve 0.1 document `source` into Carve 0.2 and checks the result against both engines. `records` name
 * the upgrade rows that applied; `check` is `pass` or `explained` when the output may be written.
 */
export function upgrade(source: string, options?: UpgradeOptions): UpgradeResult {
  checkOptions(options, { edits: 'boolean', registeredExtensions: 'extension-names' })
  if (typeof source !== 'string') throw new CarveOptionError('source', 'not a string')
  const core = upgradeImpl(source, options?.registeredExtensions)
  const result: UpgradeResult = { ...core, records: byteRanges(source, core.records) }
  if (options?.edits === true) result.edits = upgradeEdits(source, core.output, core.records)
  return result
}
