import { parse, renderSourceWithAssessment, renderWithDiagnostics } from '../src/api.ts'
import { cloneTree, type DocumentNode, type ReadonlyDocumentNode, treeForReader } from '../src/ast.ts'
import type { Diagnostic } from '../src/diagnostics.ts'
import { toAnsi, toMarkdown, toPlainText, type AnsiExportOptions, type MarkdownExportOptions,
  type PlainTextExportOptions, type ExportOptions } from '../src/export/index.ts'
import { checkExportOptions } from '../src/export/common.ts'
import { CarveOptionError, readOptions, type RenderOptions } from '../src/options.ts'
import { assessTablePreservation, type TablePreservationOptions, type TablePreservationReport,
  type TableTarget } from '../src/table-preservation.ts'

export type HtmlPreservationOptions = TablePreservationOptions & RenderOptions
export type MarkdownPreservationOptions = TablePreservationOptions & MarkdownExportOptions
export type PlainPreservationOptions = TablePreservationOptions & PlainTextExportOptions
export type AnsiPreservationOptions = TablePreservationOptions & AnsiExportOptions
export type PreservationOptions = HtmlPreservationOptions | MarkdownPreservationOptions
  | PlainPreservationOptions | AnsiPreservationOptions
export type CommonPreservationOptions = Pick<TablePreservationOptions, 'maxDiagnostics' | 'strictPreservation'> & ExportOptions
export type PreservationOptionsFor<T extends TableTarget> = [T] extends ['html'] ? HtmlPreservationOptions
  : [T] extends ['markdown'] ? MarkdownPreservationOptions
    : [T] extends ['ansi'] ? AnsiPreservationOptions
      : [T] extends ['plain'] ? PlainPreservationOptions : CommonPreservationOptions

export interface TablePreservationOutput {
  output: string
  diagnostics: Diagnostic[]
  preservation: TablePreservationReport
}

function preservationOptions(options?: PreservationOptions): TablePreservationOptions {
  return {
    ...(options?.maxDiagnostics !== undefined ? { maxDiagnostics: options.maxDiagnostics } : {}),
    ...(options?.strictPreservation !== undefined ? { strictPreservation: options.strictPreservation } : {}),
    ...(options?.extensions !== undefined ? { extensions: options.extensions } : {}),
    ...(options?.profile !== undefined ? { profile: options.profile } : {}),
    ...(options?.urlPolicy !== undefined ? { urlPolicy: options.urlPolicy } : {}),
    ...(options !== undefined && 'sourceLines' in options ? { sourceLines: options.sourceLines } : {}),
  }
}

function renderTarget(tree: DocumentNode, target: TableTarget, options: PreservationOptions | undefined):
  Pick<TablePreservationOutput, 'output' | 'diagnostics'> {
  const { maxDiagnostics, strictPreservation, ...renderOptions } = options ?? {}
  if (target === 'html') {
    const rendered = renderWithDiagnostics(tree, renderOptions)
    return { output: rendered.html, diagnostics: rendered.diagnostics }
  }
  const rendered = target === 'markdown' ? toMarkdown(tree, renderOptions)
    : target === 'ansi' ? toAnsi(tree, renderOptions)
      : toPlainText(tree, renderOptions)
  return { output: rendered.output, diagnostics: rendered.diagnostics }
}

function parseSource(source: string, options?: PreservationOptions): DocumentNode {
  return parse(source, {
    ...(options?.extensions === undefined ? {} : { extensions: options.extensions }),
  })
}

function validateRenderOptions(target: TableTarget, options?: PreservationOptions): void {
  const { maxDiagnostics, strictPreservation, ...rendererOptions } = options ?? {}
  if (target === 'html') readOptions(rendererOptions, 'render')
  else checkExportOptions(rendererOptions, target === 'ansi' ? ['useColors'] : target === 'markdown' ? ['roundtrip'] : [], target)
}

/** Parse or validate once, then assess and render the same tree (C2-T-075). */
export function renderWithTablePreservation<T extends TableTarget>(sourceOrTree: string | ReadonlyDocumentNode, target: T,
  options?: PreservationOptionsFor<NoInfer<T>>): TablePreservationOutput
export function renderWithTablePreservation(sourceOrTree: string | ReadonlyDocumentNode, target: TableTarget,
  options?: PreservationOptions): TablePreservationOutput {
  if (options !== undefined && (options === null || typeof options !== 'object' || Array.isArray(options))) {
    throw new CarveOptionError('options', 'not an object')
  }
  validateRenderOptions(target, options)
  if (typeof sourceOrTree === 'string' && target === 'html') {
    const { maxDiagnostics, strictPreservation, ...renderOptions } = options ?? {}
    const { rendered, assessment } = renderSourceWithAssessment(sourceOrTree, renderOptions,
      tree => assessTablePreservation(tree, target, preservationOptions(options)))
    return { output: rendered.html, diagnostics: rendered.diagnostics, preservation: assessment }
  }
  const tree = typeof sourceOrTree === 'string' ? parseSource(sourceOrTree, options) : cloneTree(treeForReader(sourceOrTree))
  const preservation = assessTablePreservation(tree, target, preservationOptions(options))
  const rendered = renderTarget(tree, target, options)
  return { ...rendered, preservation }
}
