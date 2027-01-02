// Markdown, GFM and Djot import through the HTML hub (ruling of 17 November): the reference library renders HTML and
// the 0.2 HTML importer reads it. Hooks here only shape what the library's HTML cannot carry on its own. This module
// drives the import and reconciles the tree; each route and repair family is in a hub-*.ts module.
import { withScopedEditMap } from './micromark-edit-map.ts'
import { type DocumentNode } from '../../src/index.ts'
import { type AbbreviationNode, childNodes, type Node } from '../../src/ast.ts'
import { commentEmptyItems, documentOf, type ImportDiagnostic, ImportInputError, ImportLimitError, type ImportResult,
  withoutHtmlRanges } from './kit.ts'
import { type DefaultTreeAdapterTypes as Html } from 'parse5'
import { importHtml } from './html.ts'
import { settleDjotNotes } from './html-notes.ts'
import { constructRecords, finishGfmAssessments } from './hub-constructs.ts'
import { gfmDestinationUrls } from './gfm-assessment-urls.ts'
import { applyPublishedHeadingIds } from './published-heading-ids.ts'
import { restoreDjotSpaces } from './djot-space.ts'
import { separateMathFromCode } from './gfm-math-code.ts'
import { restoreGfmAdmonitionCarriers, restoreGfmAdmonitionFields } from './gfm-admonition-carriers.ts'
import { restoreGfmDefinitionAttrs, restoreGfmDefinitionCarriers } from './gfm-definition-carriers.ts'
import { RawPlaceholders } from './raw-placeholders.ts'
import { respellNoteKeys } from './note-keys.ts'
import { orderNotesBySource, rankOf } from './note-order.ts'
import { rewriteHeadingFragmentCase } from './heading-fragment-case.ts'
import { restoreDjotHeadingRefs } from './djot-heading-refs.ts'
import { restoreGfmReferences } from './gfm-references.ts'
import { applyPassThrough, type PassThroughDialect, passThroughTree } from './md-dialect.ts'
import type { HubFormat, Sink } from './hub-sink.ts'
import { restoreRaw } from './hub-raw.ts'
import { restoreAbbreviationDefinitions } from './hub-abbreviation-definitions.ts'
import { commentEmptyDjotNotes, djotHtml, dropBreakMarks, restoreDjotNotes } from './hub-djot.ts'
import {
  attachListComments, gfmNoteKey, liftLooseTaskBoxes, markTightLists, restoreNoteLabels, splitLineComments,
} from './hub-node-fixes.ts'
import { reconcileImportedAbbreviations, resolveImportedAbbreviations, restoreGfmAbbrPairs } from './hub-abbreviations.ts'
import { dropNoteLabelPointers, githubAlerts, hasFragmentHref } from './hub-markdown-patches.ts'
import { markdownHtml } from './hub-markdown.ts'
import { append } from '../../src/append.ts'
export { type HubFormat } from './hub-sink.ts'
export { markdownHtml } from './hub-markdown.ts'
export { djotHtml } from './hub-djot.ts'

/** Apply the optional GFM heading fragment fixup to the tree the HTML bridge produced. */
function appendHeadingFragmentFixups(
  format: HubFormat, enabled: boolean, input: string, children: DocumentNode['children'], fixups: ImportDiagnostic[],
): void {
  if (format === 'gfm' && enabled) {
    append(fixups, rewriteHeadingFragmentCase(documentOf({ format: 'html', input, diagnostics: [] }, children)))
  }
}

function respellNotes(children: DocumentNode['children'], labels: Map<string, string> | undefined): void {
  const respelled = respellNoteKeys(children)
  if (respelled.size === 0 || labels === undefined) return
  for (const [id, label] of labels) labels.set(id, respelled.get(label) ?? label)
}

function finishImportedChildren(
  children: DocumentNode['children'], sink: Sink, lead: DocumentNode['children'], format: HubFormat, input: string,
): DocumentNode['children'] {
  const hasGfmComment = format === 'gfm' && input.includes('<!--')
  const restored = sink.raw.size > 0 || hasGfmComment ? restoreRaw(children, sink.raw, format) : children
  const mapped = sink.abbreviationParagraphs?.some(entry => entry.lines.some(line => line?.authored === true)) === true
    ? restoreAbbreviationDefinitions(restored, sink.abbreviationParagraphs, sink.references) : restored
  if (sink.djotBreakMark !== undefined) dropBreakMarks(mapped, sink.djotBreakMark)
  commentEmptyItems(mapped)
  if (sink.djotSentinel !== undefined) restoreDjotSpaces(mapped, sink.djotSentinel)
  const hasDjotNotes = format === 'djot' && input.includes('[^')
  if (hasDjotNotes) commentEmptyDjotNotes(mapped)
  const placed = hasDjotNotes ? restoreDjotNotes(mapped, sink.djotNotePositions ?? []) : mapped
  const all = [...lead, ...placed]
  restoreGfmAdmonitionFields(all, sink.carrierAdmonitions)
  restoreGfmDefinitionAttrs(all, sink.carrierListAttrs)
  if (hasGfmComment) {
    splitLineComments(all)
    attachListComments(all)
  }
  if (sink.references !== undefined) {
    orderNotesBySource(all, sink.tableNoteKeys === undefined
      ? rankOf(sink.references.notes.map(note => note.key), gfmNoteKey(sink.tableFootnotes))
      : rankOf(sink.tableNoteKeys, key => key.toLowerCase()))
    restoreGfmReferences(all, sink.references)
    sink.noteLabels = restoreNoteLabels(all, sink.references, sink.tableFootnotes)
  }
  separateMathFromCode(all, /[`$]/u.test(input))
  restoreDjotHeadingRefs(all, sink.djotHeadingRefs)
  return all
}

function prepareGfmNodeMarkers(nodes: Html.ChildNode[], input: string, html: string, sink: Sink): void {
  if (/data-carve-import-task/iu.test(html)) liftLooseTaskBoxes(nodes)
  if (/<\/?abbr(?:\s|>)/iu.test(input)) restoreGfmAbbrPairs(nodes, input, sink.constructs)
  if (/data-footnote-ref/iu.test(html)) dropNoteLabelPointers(nodes)
  if (input.includes('<!-- carve:')) {
    sink.carrierListAttrs = restoreGfmDefinitionCarriers(nodes, sink.raw, input)
    sink.carrierAdmonitions = restoreGfmAdmonitionCarriers(nodes, sink.raw, input)
  }
}

function markGfmQuotes(nodes: Html.ChildNode[], sink: Sink): void {
  const eligible = (sink.alertQuotes ?? []).filter(quote => quote.topLevel).map(quote => quote.eligible)
  const converted = eligible.some(Boolean) ? githubAlerts(nodes, eligible) : []
  let quote = 0
  let topLevel = 0
  for (const entry of sink.constructs ?? []) {
    if (entry.construct !== 'blockQuote') continue
    const info = sink.alertQuotes?.[quote++]
    if (info?.topLevel) entry.node = converted[topLevel++] === true ? 'admonition' : 'block_quote'
  }
}

function prepareHubNodes(nodes: Html.ChildNode[], format: HubFormat, input: string, html: string, sink: Sink): void {
  if (format === 'djot') {
    sink.djotNestedLinks?.restore(nodes)
    if (sink.djotNoteLikeMarkup === true) settleDjotNotes(nodes)
  }
  if (format === 'gfm') prepareGfmNodeMarkers(nodes, input, html, sink)
  if (/<(?:ul|ol)(?:\s|\/|>)/iu.test(html)) markTightLists(nodes)
  if (sink.passThrough) applyPassThrough(nodes, sink.passThrough)
  if (format === 'gfm') markGfmQuotes(nodes, sink)
}

/** carve#7193: the 0.1 `MarkdownDialect` flags beside `math`, `highlight` and `superscript`. */
export interface MarkdownDialectFlags extends Partial<PassThroughDialect> {
  abbreviations?: boolean
}

function applyDialectFlags(sink: Sink, dialect: MarkdownDialectFlags): void {
  const passThrough = { fencedDivs: dialect.fencedDivs === true, attributes: dialect.attributes === true,
    inlineFootnotes: dialect.inlineFootnotes === true }
  if (passThrough.fencedDivs || passThrough.attributes || passThrough.inlineFootnotes) sink.passThrough = passThrough
  if (dialect.abbreviations !== undefined) sink.abbreviations = dialect.abbreviations
}

function hubSink(input: string, format: HubFormat, constructs: boolean): Sink {
  return { raw: new RawPlaceholders(input), ...(constructs ? { constructs: [] } : {}),
    ...(format === 'gfm' ? { assessments: [], paragraphParents: new Map() } : {}) }
}

function hubHtml(input: string, format: HubFormat, sink: Sink, enableMath: boolean,
  highlight: boolean, superscript: boolean): string {
  try {
    return format === 'djot' ? djotHtml(input, sink)
      : withScopedEditMap(() => markdownHtml(input, format, sink, enableMath, highlight, superscript))
  } catch (error) {
    if (error instanceof ImportInputError || error instanceof ImportLimitError) throw error
    throw new ImportInputError(error instanceof Error ? error.message : String(error), format)
  }
}

/** Imports through the hub: library HTML, then the 0.2 HTML importer with raw HTML kept, then the frontmatter. */
export function importThroughHtml(input: string, format: HubFormat, constructs = false, enableMath = false,
  fragmentCase = true, highlight = false, superscript = false,
  headingIds?: readonly string[], dialect?: MarkdownDialectFlags): ImportResult {
  // djot.js breaks lines at LF and CRLF only; a lone CR becomes LF as in 0.1, keeping every offset and line number.
  if (format === 'djot' && input.includes('\r')) input = input.replace(/\r(?!\n)/gu, '\n')
  const sink = hubSink(input, format, constructs)
  if (dialect !== undefined) applyDialectFlags(sink, dialect)
  const html = hubHtml(input, format, sink, enableMath, highlight, superscript)
  const lead: DocumentNode['children'] = sink.format === undefined ? []
    : [{ type: 'frontmatter', format: sink.format, value: sink.value ?? '' }]
  const fixups: ImportDiagnostic[] = []
  let imported = new Map<AbbreviationNode, string>()
  // The bridge discards generated-HTML ranges; only an authored empty head needs its location to distinguish it
  // from parse5's implied empty head.
  const headLocation = /<head(?:\s|>)/iu.test(html)
  let result = importHtml(html, true, { source: input, sourceForms: true,
    markdownEdges: format !== 'djot', throughHub: true,
    djotImageAlt: sink.djotAltCarrier,
    prepare: nodes => prepareHubNodes(nodes, format, input, html, sink),
    finish: children => {
      const fragments = fragmentCase && (format !== 'gfm' || hasFragmentHref(html)
        || sink.references?.definitions.some(definition => definition.href.startsWith('#')) === true)
      const finished = finishImportedChildren(children, sink, lead, format, input)
      if (headingIds !== undefined) applyPublishedHeadingIds(finished, headingIds, format)
      if (sink.passThrough !== undefined) passThroughTree(finished)
      sink.djotNoteAttrs?.apply(finished)
      respellNotes(finished, sink.noteLabels)
      imported = resolveImportedAbbreviations(finished, sink)
      // The fixup matches the ids and reports the paths of the finished tree.
      appendHeadingFragmentFixups(format, fragments, input, finished, fixups)
      return finished
    } }, headLocation)
  result = reconcileImportedAbbreviations(result, imported)
  if (sink.tableFootnotes !== undefined && sink.tableFootnotes.size > 0) restoreTableFootnotes(result, sink.tableFootnotes)
  if (sink.attributeLosses !== undefined) append(fixups, sink.attributeLosses)
  return finishHubImport(result, sink, input, fixups)
}

function finishHubImport(result: ImportResult, sink: Sink, input: string, fixups: ImportDiagnostic[]): ImportResult {
  // The libraries' own line breaks around tags are no whitespace of the input.
  const diagnostics = [...withoutHtmlRanges(result.diagnostics), ...fixups]
  const records = sink.constructs === undefined ? undefined : constructRecords(input, sink.constructs, result.tree, diagnostics)
  const urls = deniedDestinationUrls(sink, diagnostics, input)
  const assessments = sink.assessments === undefined ? [] : finishGfmAssessments(sink.assessments, diagnostics,
    result.tree, records, sink.paragraphParents, urls)
  return { ...result, diagnostics: [...assessments, ...sink.losses ?? [], ...diagnostics], ...(records ? { constructs: records } : {}) }
}

function deniedDestinationUrls(sink: Sink, diagnostics: readonly ImportResult['diagnostics'][number][], input: string):
  Map<ImportResult['diagnostics'][number], string | null> | undefined {
  if (!diagnostics.some(entry => entry.code === 'import-destination-denied')) return undefined
  if (sink.gfmEvents === undefined || sink.assessments === undefined) return undefined
  return gfmDestinationUrls(sink.gfmEvents, sink.assessments, sink.gfmSource ?? input, noteKeys(sink))
}

/** Micromark note id to the key the document ends up with. */
function noteKeys(sink: Sink): Map<string, string> | undefined {
  if (sink.noteLabels === undefined || sink.noteLabels.size === 0) return sink.tableFootnotes
  return new Map([...sink.tableFootnotes ?? [], ...sink.noteLabels])
}

function restoreTableFootnotes(result: ImportResult, keys: Map<string, string>): void {
  const pending: Node[] = [result.tree]
  while (pending.length > 0) {
    const node = pending.pop()!
    if (node.type === 'footnote_ref' || node.type === 'footnote') node.key = keys.get(node.key) ?? node.key
    append(pending, childNodes(node))
  }
  for (const [temporary, key] of keys) result.source = result.source.replaceAll(temporary, () => key)
}
