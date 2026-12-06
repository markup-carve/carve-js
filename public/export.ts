/**
 * The exports of a Carve 0.2 tree (`@markup-carve/carve/export`): Markdown, plain text and ANSI. The core entry never
 * loads this one. Each format has one call that returns the text and the losses of the run; the writers of the
 * targets `markdown`, `plain` and `ansi` put the same calls behind the writer registry.
 */
import { type ReadonlyDocumentNode } from '../src/ast.ts'
import {
  exportTo, type AnsiExportOptions, type ExportOptions, EXPORT_TARGETS, type ExportTarget,
  type MarkdownExportOptions, type PlainTextExportOptions,
} from '../src/export/index.ts'
import {
  createWriterRegistry, EXPORT_WRITER, type BuiltInWriterOptions, type Writer, type WriterOptions, type WriterRegistry,
  type WriterResult,
} from './writers.ts'

export {
  type AnsiExportOptions, CarveExportError, EXPORT_TARGETS, type ExportOptions, type ExportResult, type ExportTarget,
  type MarkdownExportOptions, type PlainTextExportOptions, toAnsi, toMarkdown, toPlainText,
} from '../src/export/index.ts'
export { assessTablePreservation, CarvePreservationError, type TableField, type TableFinding,
  type TablePreservationOptions, type TablePreservationReport, type TableReason, type TableTarget } from '../src/table-preservation.ts'
export { renderWithTablePreservation, type HtmlPreservationOptions, type MarkdownPreservationOptions,
  type PlainPreservationOptions, type AnsiPreservationOptions, type TablePreservationOutput } from './preservation.ts'

function exportWriter(target: ExportTarget): Writer {
  return {
    target,
    [EXPORT_WRITER]: true,
    write: (document: ReadonlyDocumentNode, options?: WriterOptions) => exportTo(target, document, options as ExportOptions | undefined),
  } as Writer
}

/** The writers of the three export targets, for `WriterRegistry.register`. */
export const exportWriters: readonly Writer[] = EXPORT_TARGETS.map(exportWriter)

/** Registers the writers of `markdown`, `plain` and `ansi` on `registry`, which has none of them yet. */
export function registerExports(registry: WriterRegistry): WriterRegistry {
  for (const writer of exportWriters) registry.register(writer)
  return registry
}

const registry = registerExports(createWriterRegistry())

/**
 * Writes `document` for a target by name: `html`, `carve`, `markdown`, `plain` or `ansi`. An unknown target is
 * refused with `CarveOptionError`, whose message lists the known targets.
 */
interface ExportWriterOptions extends BuiltInWriterOptions {
  markdown: MarkdownExportOptions
  plain: PlainTextExportOptions
  ansi: AnsiExportOptions
}

export function exportDocument<T extends string>(
  target: T, document: ReadonlyDocumentNode,
  options?: T extends keyof ExportWriterOptions ? ExportWriterOptions[T] : object,
): WriterResult {
  return registry.write(target as string, document, options)
}

/** The targets `exportDocument` writes. */
export function exportTargets(): string[] {
  return registry.targets()
}
