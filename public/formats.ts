/**
 * `@markup-carve/carve/import`: `importDocument` for Markdown, GFM, Djot, BBCode and HTML. The core entry never loads
 * this module, so the Markdown and Djot libraries it uses are loaded only by a host that imports it.
 *
 * Markdown and GFM (micromark) and Djot (djot.js) are rendered to HTML by their reference library and read by the 0.2
 * HTML importer (C2-M); BBCode is written as HTML by the engine. Every route writes its Carve source with the engine
 * writer. These formats are outside the specification (C2-T-003); `html` is the call of the core entry.
 */
import { importDocument as importAny, type ImportResult } from '../import/src/index.ts'
import { ImportInputError } from '../import/src/kit.ts'
import { CarveOptionError } from '../src/options.ts'
import { type RenderLossCode } from '../src/option-tables.ts'
import { checkOptions } from './check.ts'

export { BBCODE_MAX_INPUT_LENGTH, BbcodeInputTooLargeError } from '../import/src/bbcode.ts'
export { ImportInputError, ImportLimitError, type ImportDiagnostic, type ImportResult } from '../import/src/kit.ts'
export type { ImportConstruct } from '../import/src/hub-constructs.ts'

/** The formats this entry reads. */
export type ImportFormat = 'markdown' | 'gfm' | 'djot' | 'bbcode' | 'html'
const FORMATS: readonly string[] = ['markdown', 'gfm', 'djot', 'bbcode', 'html'] satisfies ImportFormat[]

/** The options of `importDocument`. */
export interface ImportOptions {
  /** The input format. */
  from: ImportFormat
  /** HTML only (C2-M-065, C2-M-066): keeps comments and raw elements as raw nodes. Markdown and Djot keep raw HTML always. */
  rawHtml?: boolean
  /** C2-M-101: the label map used when the HTML was rendered. */
  labels?: Readonly<Record<string, string>>
  /** HTML only (C2-M-102): the editor that wrote the HTML; default `generic`. */
  adapter?: 'generic' | 'tiptap' | 'prosemirror' | 'ckeditor' | 'tinymce' | 'word' | 'google-docs'
  /** HTML only (C2-M-112): a table with a cell of blocks becomes a list table. */
  listTable?: boolean
  /** Markdown and GFM only: convert dollar-delimited math; default false (carve#7026). */
  math?: boolean
  /** Markdown and GFM only: convert opt-in highlight pairs. */
  highlight?: boolean
  /** Markdown and GFM only: convert opt-in superscript pairs. */
  superscript?: boolean
  /** Markdown and GFM only (0.1 `fencedDivs`): a `::: name` fence opens a div as Carve reads it. */
  fencedDivs?: boolean
  /** Markdown and GFM only (0.1 `attributes`): `{...}` lists Carve reads as attributes, and `[text]{...}` spans. */
  attributes?: boolean
  /** Markdown and GFM only (0.1 `inlineFootnotes`): `^[body]` is an inline footnote. */
  inlineFootnotes?: boolean
  /** Markdown and GFM only (0.1 `abbreviations`): read `*[ABBR]: expansion` as a definition; default true for GFM, false for Markdown. */
  abbreviations?: boolean
  /**
   * Markdown and GFM only (carve#7116): the ids of the published page, one per heading in document order. Each id the
   * renderer would not generate becomes the heading's authored id; a list of another length throws `ImportInputError`.
   */
  preserveHeadingIds?: readonly string[]
  /** C2-M-082: HTML and BBCode refuse an unallowed loss with `CarveRenderError`; other formats mark each loss an error. */
  strictLosses?: boolean
  /** C2-H-204: render-loss codes left out of the result. */
  allowLosses?: readonly RenderLossCode[]
  /** C2-H-205: the cap on the losses the result keeps; default 100. */
  maxLosses?: number
  /** Markdown, GFM and Djot: adds `constructs`, a record of each construct of the input and whether the tree holds it. */
  constructs?: boolean
  /** Maximum HTML nodes, including cells produced by column spans. HTML only. */
  maxNodes?: number | null
  /** HTML only: the deepest element nesting, the body's top level being 1; deeper throws `ImportLimitError`. */
  maxDepth?: number
}

/**
 * Imports a document as a Carve 0.2 tree and writes its canonical source. Refuses an input the importer cannot read
 * with `ImportInputError` (BBCode past its limit with `BbcodeInputTooLargeError`) and an unknown option with
 * `CarveOptionError`.
 */
export function importDocument(input: string, options: ImportOptions): ImportResult {
  if (options === undefined) throw new CarveOptionError('from', 'required', 'missing')
  checkOptions(options, { from: 'string', rawHtml: 'boolean', labels: 'labels', adapter: 'string', listTable: 'boolean', math: 'boolean', highlight: 'boolean', superscript: 'boolean',
    fencedDivs: 'boolean', attributes: 'boolean', inlineFootnotes: 'boolean', abbreviations: 'boolean', strictLosses: 'boolean', allowLosses: 'losses', maxLosses: 'losses',
    constructs: 'boolean', maxNodes: 'count', maxDepth: 'count', preserveHeadingIds: 'ids' })
  if (!FORMATS.includes(options.from)) throw new CarveOptionError('from', `unknown value ${JSON.stringify(options.from)}`)
  if (typeof input !== 'string') throw new ImportInputError('the input is not text', options.from)
  return importAny(input, options)
}
