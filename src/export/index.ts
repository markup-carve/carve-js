// The Markdown, plain-text and ANSI exports of a 0.2 tree: one call per format, and a writer of each target for the
// writer registry.
import { type DocumentNode, type ReadonlyDocumentNode } from '../ast.ts'
import { withTextTypography } from '../ast-text.ts'
import {
  applyExportProfile, checkExportOptions, type ExportOptions, type ExportResult, type ExportTarget, finishExport, loss,
  type MarkdownSocialOptions, startExport,
} from './common.ts'
import { firstAboveSix, HEADING_SHIFT_CODE, headingShiftMessage, shiftHeadings } from '../heading-shift.ts'
import { CarveOptionError } from '../options.ts'
import { exportMarkdown } from './markdown.ts'
import { exportText } from './text.ts'

export { CarveExportError, EXPORT_LOSS_CODES, type ExportOptions, type ExportResult, type ExportTarget } from './common.ts'

export interface MarkdownExportOptions extends ExportOptions, MarkdownSocialOptions {
  /** C2-H-209: levels every heading moves down, 0 to 5; a level above 6 is written as 6 and reported. */
  headingShift?: number
  /** Carries flattened Carve containers in Markdown comments for GFM reimport. */
  roundtrip?: boolean
}
export type PlainTextExportOptions = ExportOptions
export interface AnsiExportOptions extends ExportOptions {
  /** Keeps ANSI layout and omits SGR color and style sequences when false. */
  useColors?: boolean
}

/** The targets of the exports, in the order the writer registry lists them. */
export { EXPORT_TARGETS } from '../target-names.ts'

/** How deep a recursive writer gets depends on the stack of the host, so an overflow is refused like `MAX_EXPORT_DEPTH`. */
function refuseOverflow(write: () => string): string {
  try {
    return write()
  } catch (error) {
    if (!(error instanceof RangeError) || !error.message.includes('call stack')) throw error
    throw new CarveOptionError('document', 'nested deeper than the call stack holds')
  }
}

function run(target: ExportTarget, document: ReadonlyDocumentNode,
  options: (MarkdownExportOptions & AnsiExportOptions) | undefined): ExportResult {
  checkExportOptions(options, target === 'ansi' ? ['useColors'] : target === 'markdown' ? ['roundtrip'] : [], target)
  const x = startExport(target, document as DocumentNode, options)
  const headingShift = options?.headingShift
  // C2-H-209: the shift runs on the resolved copy, and the Markdown writer spells a level above 6 as 6.
  if (headingShift !== undefined && headingShift !== 0) {
    shiftHeadings(x.document, headingShift)
    const above = firstAboveSix(x.document)
    if (above !== undefined) loss(x, above, HEADING_SHIFT_CODE, headingShiftMessage(headingShift))
  }
  const output = withTextTypography(x.smartTypography, x.quotes, () => refuseOverflow(() => {
    applyExportProfile(x, options)
    return target === 'markdown' ? exportMarkdown(x, options?.roundtrip === true)
      : exportText(x, target === 'ansi', options?.useColors !== false)
  }))
  return finishExport(x, output, options)
}

/** The Markdown (CommonMark with GFM tables, task lists, strikethrough and footnotes) of a tree. */
export function toMarkdown(document: ReadonlyDocumentNode, options?: MarkdownExportOptions): ExportResult {
  return run('markdown', document, options)
}

/** The plain text of a tree. */
export function toPlainText(document: ReadonlyDocumentNode, options?: PlainTextExportOptions): ExportResult {
  return run('plain', document, options)
}

/** The text of a tree styled with ANSI escape sequences for a terminal. */
export function toAnsi(document: ReadonlyDocumentNode, options?: AnsiExportOptions): ExportResult {
  return run('ansi', document, options)
}

/** The export of `document` for `target`. */
export function exportTo(target: ExportTarget, document: ReadonlyDocumentNode,
  options?: MarkdownExportOptions & AnsiExportOptions): ExportResult {
  return run(target, document, options)
}
