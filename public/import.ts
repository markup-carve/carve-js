// The call `importDocument` of C2-T-005. The public entry imports HTML only: the Markdown, GFM and Djot importers of
// the reference engine are outside the specification (C2-T-003) and stay on the command line.
import { importHtml } from '../import/src/html.ts'
import { readAdapter, type Adapter } from '../import/src/html-adapter.ts'
import { ImportInputError, type ImportResult, refuseStrictLosses, runImport } from '../import/src/kit.ts'
import { CarveOptionError } from '../src/options.ts'
import { type RenderLossCode } from '../src/option-tables.ts'
import { checkOptions } from './check.ts'

export { ImportInputError, ImportLimitError, type ImportDiagnostic, type ImportResult } from '../import/src/kit.ts'

// The formats of the `/import` entry that this entry refuses with a pointer to it.
const OTHER_FORMATS = ['markdown', 'gfm', 'djot', 'bbcode'] as const

/** The options of `importDocument` (C2-M-001, C2-M-066, C2-M-082). */
export interface ImportOptions {
  /** The input format. */
  from: 'html'
  /** C2-M-065, C2-M-066: keeps comments and raw elements of HTML as raw nodes. */
  rawHtml?: boolean
  /** C2-M-101: the label map used when the HTML was rendered. */
  labels?: Readonly<Record<string, string>>
  /** C2-M-102: the editor that wrote the HTML; default `generic`. */
  adapter?: Adapter
  /** C2-M-112: a table with a cell of blocks becomes a list table. */
  listTable?: boolean
  /** C2-M-082: an unallowed loss refuses the import with `CarveRenderError`. */
  strictLosses?: boolean
  /** C2-H-204: render-loss codes left out of the result. */
  allowLosses?: readonly RenderLossCode[]
  /** C2-H-205: the cap on the losses the result keeps; default 100. */
  maxLosses?: number
  /** Maximum HTML nodes, including cells produced by column spans. */
  maxNodes?: number | null
  /** The deepest element nesting the HTML may have, the body's top level being 1; deeper throws `ImportLimitError`. */
  maxDepth?: number
}

/**
 * Imports an HTML document as a Carve 0.2 tree and writes its canonical source (C2-M-001). Refuses an input the
 * importer cannot read with `ImportInputError` (C2-M-006) and an option it does not know with `CarveOptionError`.
 */
export function importDocument(input: string, options: ImportOptions): ImportResult {
  if (options === undefined) throw new CarveOptionError('from', 'required', 'missing')
  checkOptions(options, { from: 'string', rawHtml: 'boolean', labels: 'labels', adapter: 'string', listTable: 'boolean', strictLosses: 'boolean', allowLosses: 'losses', maxLosses: 'losses', maxNodes: 'count', maxDepth: 'count' })
  if (options.from !== 'html') {
    const routed = (OTHER_FORMATS as readonly unknown[]).includes(options.from)
    throw new CarveOptionError('from', routed ? `${JSON.stringify(options.from)} is read by @markup-carve/carve/import`
      : `unknown value ${JSON.stringify(options.from)}`)
  }
  const adapter = readAdapter(options.adapter)
  if (typeof input !== 'string') throw new ImportInputError('the input is not text', 'html')
  return refuseStrictLosses('html', options, runImport('html', options,
    () => importHtml(input, options.rawHtml === true, {}, true, options.labels, adapter, options)))
}
