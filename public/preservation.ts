import { parse, renderWithDiagnostics } from '../src/api.ts'
import type { DocumentNode } from '../src/ast.ts'
import type { Diagnostic } from '../src/diagnostics.ts'
import { toAnsi, toMarkdown, toPlainText, type AnsiExportOptions, type MarkdownExportOptions,
  type PlainTextExportOptions } from '../src/export/index.ts'
import type { RenderOptions } from '../src/options.ts'
import { assessTablePreservation, type TablePreservationOptions, type TablePreservationReport,
  type TableTarget } from '../src/table-preservation.ts'

export type HtmlPreservationOptions = TablePreservationOptions & RenderOptions
export type MarkdownPreservationOptions = TablePreservationOptions & MarkdownExportOptions
export type PlainPreservationOptions = TablePreservationOptions & PlainTextExportOptions
export type AnsiPreservationOptions = TablePreservationOptions & AnsiExportOptions
type PreservationOptions = HtmlPreservationOptions | MarkdownPreservationOptions
  | PlainPreservationOptions | AnsiPreservationOptions

export interface TablePreservationOutput {
  output: string
  diagnostics: Diagnostic[]
  preservation: TablePreservationReport
}

function parseSource(source: string, options?: PreservationOptions): DocumentNode {
  const htmlOptions = options as HtmlPreservationOptions | undefined
  return parse(source, {
    ...(options?.extensions === undefined ? {} : { extensions: options.extensions }),
    ...(htmlOptions?.includes === undefined ? {} : { includes: htmlOptions.includes }),
    ...(htmlOptions?.headingIds === undefined ? {} : { headingIds: htmlOptions.headingIds }),
  })
}

/** Parse or validate once, then assess and render the same tree (C2-T-075). */
export function renderWithTablePreservation(sourceOrTree: string | DocumentNode, target: 'html',
  options?: HtmlPreservationOptions): TablePreservationOutput
export function renderWithTablePreservation(sourceOrTree: string | DocumentNode, target: 'markdown',
  options?: MarkdownPreservationOptions): TablePreservationOutput
export function renderWithTablePreservation(sourceOrTree: string | DocumentNode, target: 'plain',
  options?: PlainPreservationOptions): TablePreservationOutput
export function renderWithTablePreservation(sourceOrTree: string | DocumentNode, target: 'ansi',
  options?: AnsiPreservationOptions): TablePreservationOutput
export function renderWithTablePreservation(sourceOrTree: string | DocumentNode, target: TableTarget,
  options?: TablePreservationOptions): TablePreservationOutput
export function renderWithTablePreservation(sourceOrTree: string | DocumentNode, target: TableTarget,
  options?: PreservationOptions): TablePreservationOutput {
  const tree = typeof sourceOrTree === 'string' ? parseSource(sourceOrTree, options) : sourceOrTree
  const { maxDiagnostics, strictPreservation, ...renderOptions } = options ?? {}
  const preservation = assessTablePreservation(tree, target, {
    ...(maxDiagnostics !== undefined ? { maxDiagnostics } : {}),
    ...(strictPreservation !== undefined ? { strictPreservation } : {}),
    ...(options?.extensions !== undefined ? { extensions: options.extensions } : {}),
    ...(options?.profile !== undefined ? { profile: options.profile } : {}),
  })
  if (target === 'html') {
    const rendered = renderWithDiagnostics(tree, renderOptions as RenderOptions)
    return { output: rendered.html, diagnostics: rendered.diagnostics, preservation }
  }
  const rendered = target === 'markdown' ? toMarkdown(tree, renderOptions as MarkdownExportOptions)
    : target === 'ansi' ? toAnsi(tree, renderOptions as AnsiExportOptions)
      : toPlainText(tree, renderOptions as PlainTextExportOptions)
  return { output: rendered.output, diagnostics: rendered.diagnostics, preservation }
}
