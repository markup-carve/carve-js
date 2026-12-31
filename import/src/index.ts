import { importThroughHtml } from './hub.ts'
import { simpleGfm } from './simple-gfm.ts'
import { simpleGfmProse } from './simple-gfm-prose.ts'
import { importBbcode } from './bbcode.ts'
import { importHtml } from './html.ts'
import { readAdapter, type Adapter } from './html-adapter.ts'
import { validateAlignmentClasses, type AlignmentClasses } from './html-alignment-classes.ts'
import { CarveOptionError, checkType } from '../../src/options.ts'
import { refuseStrictLosses, runImport, type Format, type ImportResult } from './kit.ts'

export { BBCODE_MAX_INPUT_LENGTH, BbcodeInputTooLargeError } from './bbcode.ts'
export {
  ImportInputError, type ImportInputReason, ImportLimitError, type ImportLimitOption, type ImportDiagnostic, type ImportResult,
} from './kit.ts'
export type { ImportConstruct } from './hub-constructs.ts'
export type { Format } from './kit.ts'
export { ADAPTERS, type Adapter } from './html-adapter.ts'

/** The options of an import. `rawHtml` keeps comments and raw elements of HTML as raw nodes (C2-M-065, C2-M-066). */
export interface ImportOptions {
  from: Format
  /** C2-M-121: map HTML text alignment to a caller's stylesheet class. */
  alignmentClasses?: AlignmentClasses
  rawHtml?: boolean
  /** C2-M-101: the label map used when the HTML was rendered. */
  labels?: Readonly<Record<string, string>>
  /** C2-M-102: the editor that wrote the HTML; default `generic`. */
  adapter?: Adapter
  /** C2-M-112: HTML only; a table with a cell of blocks becomes a list table. */
  listTable?: boolean
  /** Markdown and GFM only: convert dollar-delimited math. Off by default (carve#7026). */
  math?: boolean
  /** Markdown and GFM only: convert opt-in highlight pairs. */
  highlight?: boolean
  /** Markdown and GFM only: convert opt-in superscript pairs. */
  superscript?: boolean
  /** Markdown and GFM only: `::: name` fences open divs, as Carve reads them (0.1 `fencedDivs`). */
  fencedDivs?: boolean
  /** Markdown and GFM only: `{...}` lists Carve reads as attributes, and `[text]{...}` spans (0.1 `attributes`). */
  attributes?: boolean
  /** Markdown and GFM only: `^[body]` is an inline footnote (0.1 `inlineFootnotes`). */
  inlineFootnotes?: boolean
  /** Markdown and GFM only: read `*[ABBR]: expansion` as a definition; default true for GFM, false for Markdown (0.1 `abbreviations`). */
  abbreviations?: boolean
  strictLosses?: boolean
  /** Markdown, GFM and Djot: adds `constructs`, a record of each construct of the input. */
  constructs?: boolean
  allowLosses?: readonly string[]
  maxLosses?: number
  maxNodes?: number | null
  /** Markdown and GFM only (carve#7116): the published id of each heading in document order, kept as its authored id. */
  preserveHeadingIds?: readonly string[]
  /** HTML only: the deepest element nesting the input may have; a deeper element throws `ImportLimitError`. */
  maxDepth?: number | null
  /** The directory importer owns its link report and applies this fixup after cross-file checks. */
  deferFragmentCase?: boolean
}

function validateDialectOptions(options: ImportOptions): void {
  for (const key of ['math', 'highlight', 'superscript', 'fencedDivs', 'attributes', 'inlineFootnotes', 'abbreviations'] as const) {
    if (options[key] !== undefined && typeof options[key] !== 'boolean') throw new CarveOptionError(key, 'not a boolean')
    if (options[key] !== undefined && options.from !== 'markdown' && options.from !== 'gfm') {
      throw new CarveOptionError(key, 'Markdown or GFM only', 'unread-option')
    }
  }
}

function checkMaxDepth(options: ImportOptions): void {
  checkType('maxDepth', options.maxDepth)
  if (options.maxDepth !== undefined && options.from !== 'html') throw new CarveOptionError('maxDepth', 'HTML only', 'unread-option')
}

function checkHeadingIds(options: ImportOptions): void {
  if (options.preserveHeadingIds === undefined) return
  if (options.from !== 'markdown' && options.from !== 'gfm') {
    throw new CarveOptionError('preserveHeadingIds', 'Markdown or GFM only', 'unread-option')
  }
}

function checkAlignmentClasses(options: ImportOptions): void {
  const classes = options.alignmentClasses
  if (classes === undefined) return
  if (options.from !== 'html') throw new CarveOptionError('alignmentClasses', 'HTML only', 'unread-option')
  validateAlignmentClasses(classes)
}

/** Parse a foreign document to a Carve 0.2 tree and write its canonical source. */
export function importDocument(input: string, options: ImportOptions): ImportResult {
  return refuseStrictLosses(options.from, options, importRecord(input, options))
}

/** `importDocument` without the strict-loss refusal: the command line reports the losses before it fails the file. */
export function importRecord(input: string, options: ImportOptions): ImportResult {
  if (options.from === 'bbcode') {
    for (const key of ['rawHtml', 'labels', 'adapter', 'listTable'] as const) {
      if (options[key] !== undefined) throw new CarveOptionError(key, 'HTML only', 'unread-option')
    }
  }
  const adapter = readAdapter(options.adapter)
  if (adapter !== 'generic' && options.from !== 'html') throw new CarveOptionError('adapter', 'HTML only', 'unread-option')
  if (options.listTable !== undefined && typeof options.listTable !== 'boolean') throw new CarveOptionError('listTable', 'not a boolean')
  if (options.listTable === true && options.from !== 'html') throw new CarveOptionError('listTable', 'HTML only', 'unread-option')
  checkType('maxNodes', options.maxNodes)
  if (options.maxNodes !== undefined && options.from !== 'html') throw new CarveOptionError('maxNodes', 'HTML only', 'unread-option')
  checkMaxDepth(options)
  checkHeadingIds(options)
  checkAlignmentClasses(options)
  validateDialectOptions(options)
  return runImport(options.from, options, () => {
    const markdown = options.from === 'markdown' || options.from === 'gfm'
    // A second mark is text, and micromark would drop it as the first one of the shorter input.
    if (!markdown || typeof input !== 'string' || !/^\uFEFF(?!\uFEFF)/u.test(input)) return importByFormat(input, options)
    return behindByteOrderMark(importByFormat(input.slice(1), options))
  })
}

/** A byte-order mark is no text of a Markdown file; the ranges still count its three bytes. The object keeps its loss count. */
function behindByteOrderMark(result: ImportResult): ImportResult {
  const move = <T extends { range?: { startOffset: number, endOffset: number } }>(entry: T): T => entry.range === undefined ? entry
    : { ...entry, range: { startOffset: entry.range.startOffset + 3, endOffset: entry.range.endOffset + 3 } }
  result.diagnostics = result.diagnostics.map(move)
  if (result.constructs !== undefined) result.constructs = result.constructs.map(move)
  return result
}

function importByFormat(input: string, options: ImportOptions): ImportResult {
  switch (options.from) {
    case 'markdown':
    case 'gfm':
      if (options.from === 'gfm' && typeof input === 'string'
        && Object.getPrototypeOf(options) === Object.prototype && Object.keys(options).every(key => key === 'from')) {
        const simple = simpleGfm(input) ?? simpleGfmProse(input)
        if (simple !== undefined) return simple
      }
      return importThroughHtml(input, options.from, options.constructs === true, options.math === true,
        options.deferFragmentCase !== true, options.highlight === true, options.superscript === true,
        options.preserveHeadingIds, options)
    case 'djot': return importThroughHtml(input, options.from, options.constructs === true)
    case 'bbcode': return importBbcode(input)
    case 'html': return importHtml(input, options.rawHtml === true, {}, true, options.labels, readAdapter(options.adapter), options)
  }
}
