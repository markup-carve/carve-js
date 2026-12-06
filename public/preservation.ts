import { parse, renderWithDiagnostics } from '../src/api.ts'
import type { DocumentNode } from '../src/ast.ts'
import type { Diagnostic } from '../src/diagnostics.ts'
import { exportTo, type AnsiExportOptions, type MarkdownExportOptions } from '../src/export/index.ts'
import type { RenderOptions } from '../src/options.ts'
import { assessTablePreservation, type TablePreservationOptions, type TablePreservationReport,
  type TableTarget } from '../src/table-preservation.ts'

export type PreservationRenderOptions = TablePreservationOptions & RenderOptions & MarkdownExportOptions & AnsiExportOptions

export interface TablePreservationOutput {
  output: string
  diagnostics: Diagnostic[]
  preservation: TablePreservationReport
}

/** Parse or validate once, then assess and render the same tree (C2-T-075). */
export function renderWithTablePreservation(sourceOrTree: string | DocumentNode, target: TableTarget,
  options?: PreservationRenderOptions): TablePreservationOutput {
  const tree = typeof sourceOrTree === 'string' ? parse(sourceOrTree) : sourceOrTree
  const { maxDiagnostics, strictPreservation, ...renderOptions } = options ?? {}
  const preservation = assessTablePreservation(tree, target, {
    ...(maxDiagnostics !== undefined ? { maxDiagnostics } : {}),
    ...(strictPreservation !== undefined ? { strictPreservation } : {}),
    ...(options?.extensions !== undefined ? { extensions: options.extensions } : {}),
  })
  if (target === 'html') {
    const rendered = renderWithDiagnostics(tree, renderOptions)
    return { output: rendered.html, diagnostics: rendered.diagnostics, preservation }
  }
  const rendered = exportTo(target, tree, renderOptions)
  return { output: rendered.output, diagnostics: rendered.diagnostics, preservation }
}
