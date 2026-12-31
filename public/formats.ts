/**
 * `@markup-carve/carve/import`: `importDocument` for Markdown, GFM, Djot, BBCode and HTML. The core entry never loads
 * this module, so the Markdown and Djot libraries it uses are loaded only by a host that imports it.
 *
 * Markdown and GFM (micromark) and Djot (djot.js) are rendered to HTML by their reference library and read by the 0.2
 * HTML importer (C2-M); BBCode is written as HTML by the engine. Every route writes its Carve source with the engine
 * writer. Markdown, GFM and Djot are outside the specification (C2-T-003); the core entry's `importDocument` reads
 * `html` and `bbcode` with the same options.
 */
import { importDocument as importAny, type ImportResult } from '../import/src/index.ts'
import { CarveOptionError } from '../src/options.ts'
import { checkOptions, labelRecord } from './check.ts'
import { importText } from '../import/src/kit.ts'
import { type CoreImportOptions } from './import.ts'

export { BBCODE_MAX_INPUT_LENGTH, BbcodeInputTooLargeError } from '../import/src/bbcode.ts'
export {
  ImportInputError, type ImportInputReason, ImportLimitError, type ImportLimitOption, type ImportDiagnostic, type ImportResult,
} from '../import/src/kit.ts'
export type { ImportConstruct } from '../import/src/hub-constructs.ts'
export type { Adapter } from './import.ts'

/** The formats this entry reads. */
export type ImportFormat = 'markdown' | 'gfm' | 'djot' | 'bbcode' | 'html'
const FORMATS: readonly string[] = ['markdown', 'gfm', 'djot', 'bbcode', 'html'] satisfies ImportFormat[]

/**
 * The options of `importDocument`: those of the root entry's `importDocument`, which reads HTML and BBCode, and the
 * options of the formats outside the specification.
 */
export interface ImportOptions extends Omit<CoreImportOptions, 'from'> {
  /** The input format. */
  from: ImportFormat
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
  /** Markdown, GFM and Djot: adds `constructs`, a record of each construct of the input and whether the tree holds it. */
  constructs?: boolean
}

/**
 * Imports a document, as text or UTF-8 bytes, as a Carve 0.2 tree and writes its canonical source. Refuses an input
 * the importer cannot read with `ImportInputError` (BBCode past its limit with `BbcodeInputTooLargeError`) and an
 * unknown option with `CarveOptionError`.
 */
export function importDocument(input: string | Uint8Array, options: ImportOptions): ImportResult {
  if (options === undefined) throw new CarveOptionError('from', 'required')
  checkOptions(options, { from: 'string', rawHtml: 'boolean', labels: 'labels', adapter: 'string', listTable: 'boolean',
    alignmentClasses: 'alignment-classes', math: 'boolean', highlight: 'boolean', superscript: 'boolean',
    fencedDivs: 'boolean', attributes: 'boolean', inlineFootnotes: 'boolean', abbreviations: 'boolean', strictLosses: 'boolean', allowLosses: 'losses', maxLosses: 'losses',
    constructs: 'boolean', maxNodes: 'count', maxDepth: 'count', preserveHeadingIds: 'ids' })
  if (!FORMATS.includes(options.from)) throw new CarveOptionError('from', `unknown value ${JSON.stringify(options.from)}`)
  const { labels, ...rest } = options
  return importAny(importText(input, options.from), { ...rest,
    ...(labels === undefined ? {} : { labels: labelRecord(labels) }) })
}
