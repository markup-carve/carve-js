/**
 * The exports of a Carve 0.2 tree (`@markup-carve/carve/export`): Markdown, plain text and ANSI. The core entry never
 * loads this one. Each format has one call that returns the text and the losses of the run; the writers of the
 * targets `markdown`, `plain` and `ansi` put the same calls behind the writer registry.
 */
import { type ReadonlyDocumentNode } from '../src/ast.ts'
import {
  exportTo, type ExportOptions, EXPORT_TARGETS, type ExportTarget,
} from '../src/export/index.ts'
export { type MarkdownSocialOptions } from '../src/export/common.ts'
import {
  EXPORT_WRITER, type Writer, type WriterOptions, type WriterRegistry,
} from './writers.ts'

export {
  type AnsiExportOptions, CarveExportError, EXPORT_TARGETS, type ExportOptions, type ExportResult, type ExportTarget,
  type MarkdownExportOptions, type PlainTextExportOptions, toAnsi, toMarkdown, toPlainText,
} from '../src/export/index.ts'
export { assessTablePreservation, CarvePreservationError, type TableField, type TableFinding,
  type TableAssessmentOptions, type TablePreservationOptions, type TablePreservationReport, type TableReason,
  type TableTarget } from '../src/table-preservation.ts'
export { renderWithTablePreservation, type HtmlPreservationOptions, type MarkdownPreservationOptions,
  type PlainPreservationOptions, type AnsiPreservationOptions, type TablePreservationOutput,
  type CommonPreservationOptions, type PreservationOptions, type PreservationOptionsFor } from './preservation.ts'

function exportWriter(target: ExportTarget): Writer {
  return {
    target,
    [EXPORT_WRITER]: true,
    write: (document: ReadonlyDocumentNode, options?: WriterOptions) => exportTo(target, document, options as ExportOptions | undefined),
  } as Writer
}

/** The writers of the three export targets, for `WriterRegistry.register`. */
export const exportWriters: readonly Writer[] = Object.freeze(EXPORT_TARGETS.map(exportWriter))

/** Registers the writers of `markdown`, `plain` and `ansi` on `registry`, which has none of them yet. */
export function registerExports(registry: WriterRegistry): WriterRegistry {
  for (const writer of exportWriters) registry.register(writer)
  return registry
}
