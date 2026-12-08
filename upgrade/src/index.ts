export { ENGINE_01_VERSION } from './engines.ts'
export { type Comparison, compareHtml, type Difference } from './compare.ts'
export { type Entry, type EntryClass, ENTRIES, EXTENSIONS, formatRecord, HOST_OPTIONS_NOTICE, needsPerson,
  recordsInBytes, REPORT_SCHEMA_VERSION, type ReportRecord } from './report.ts'
export { canWriteUpgrade, needsAttention, upgrade, type UpgradeResult } from './upgrade.ts'
