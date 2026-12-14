// The call `importDocument` of C2-T-005: HTML and BBCode (C2-T-076). The Markdown, GFM and Djot importers of the
// reference engine are outside the specification (C2-T-003) and live in `@markup-carve/carve/import`.
import { importBbcode } from '../import/src/bbcode.ts'
import { importHtml } from '../import/src/html.ts'
import { readAdapter, type Adapter } from '../import/src/html-adapter.ts'
import type { AlignmentClasses } from '../import/src/html-alignment-classes.ts'
import { ImportInputError, type ImportResult, refuseStrictLosses, runImport } from '../import/src/kit.ts'
import { CarveOptionError } from '../src/options.ts'
import { type Labels } from '../src/options.ts'
import { type RenderLossCode } from '../src/option-tables.ts'
import { checkOptions, labelRecord } from './check.ts'

export {
  ImportInputError, type ImportInputReason, ImportLimitError, type ImportLimitOption, type ImportDiagnostic, type ImportResult,
} from '../import/src/kit.ts'
export { type Adapter } from '../import/src/html-adapter.ts'

// The formats of the `/import` entry that this entry refuses with a pointer to it.
const OTHER_FORMATS = ['markdown', 'gfm', 'djot'] as const
const HTML_ONLY = ['rawHtml', 'labels', 'adapter', 'listTable', 'maxNodes', 'maxDepth', 'alignmentClasses'] as const
const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

/** The formats of the root `importDocument` (C2-T-005). */
export type CoreImportFormat = 'html' | 'bbcode'

/** The options of the root `importDocument` (C2-M-001, C2-M-066, C2-M-082, C2-T-076). */
export interface CoreImportOptions {
  /** The input format. */
  from: CoreImportFormat
  /** HTML only (C2-M-065, C2-M-066): keeps comments and raw elements as raw nodes. */
  rawHtml?: boolean
  /** HTML only (C2-M-101): the label map used when the HTML was rendered. */
  labels?: Readonly<Labels>
  /** HTML only (C2-M-102): the editor that wrote the HTML; default `generic`. */
  adapter?: Adapter
  /** HTML only (C2-M-121): map text alignment to stylesheet classes. */
  alignmentClasses?: AlignmentClasses
  /** HTML only (C2-M-112): a table with a cell of blocks becomes a list table. */
  listTable?: boolean
  /** C2-M-082: an unallowed loss refuses the import with `CarveRenderError`. */
  strictLosses?: boolean
  /** C2-H-204: render-loss codes left out of the result. */
  allowLosses?: readonly RenderLossCode[]
  /** C2-H-205: the cap on the losses the result keeps; default 100. */
  maxLosses?: number
  /** HTML only: maximum HTML nodes, including cells produced by column spans. */
  maxNodes?: number | null
  /** HTML only: the deepest element nesting, the body's top level being 1; deeper throws `ImportLimitError`. */
  maxDepth?: number | null
}

/** The text of an import input: a string as it is, bytes decoded as UTF-8; ill-formed bytes throw `ImportInputError`. */
export function importText(input: string | Uint8Array, from: string): string {
  if (typeof input === 'string') return input
  if (!(input instanceof Uint8Array)) throw new ImportInputError('the input is not text or bytes', from)
  try {
    return STRICT_UTF8.decode(input)
  } catch (error) {
    throw new ImportInputError('the input bytes are not well-formed UTF-8', from, 'invalid-encoding', { cause: error })
  }
}

function checkFormat(options: CoreImportOptions): void {
  if (options.from === 'html' || options.from === 'bbcode') return
  const routed = (OTHER_FORMATS as readonly unknown[]).includes(options.from)
  throw new CarveOptionError('from', routed ? `${JSON.stringify(options.from)} is read by @markup-carve/carve/import`
    : `unknown value ${JSON.stringify(options.from)}`)
}

/**
 * Imports an HTML or BBCode document, as text or UTF-8 bytes, as a Carve 0.2 tree and writes its canonical source
 * (C2-M-001, C2-T-076). Refuses an input the importer cannot read with `ImportInputError` (C2-M-006, C2-T-078) and an
 * option it does not know, or an HTML-only option on BBCode, with `CarveOptionError`.
 */
export function importDocument(input: string | Uint8Array, options: CoreImportOptions): ImportResult {
  if (options === undefined) throw new CarveOptionError('from', 'required')
  checkOptions(options, { from: 'string', rawHtml: 'boolean', labels: 'labels', adapter: 'string', listTable: 'boolean',
    alignmentClasses: 'alignment-classes', strictLosses: 'boolean', allowLosses: 'losses', maxLosses: 'losses',
    maxNodes: 'count', maxDepth: 'count' }, 'importDocument')
  checkFormat(options)
  if (options.from === 'bbcode') {
    for (const key of HTML_ONLY) if (options[key] !== undefined) throw new CarveOptionError(key, 'HTML only', 'unread-option')
    const text = importText(input, 'bbcode')
    return refuseStrictLosses('bbcode', options, runImport('bbcode', options, () => importBbcode(text)))
  }
  const adapter = readAdapter(options.adapter)
  const text = importText(input, 'html')
  return refuseStrictLosses('html', options, runImport('html', options,
    () => importHtml(text, options.rawHtml === true, {}, true, labelRecord(options.labels), adapter, options)))
}
