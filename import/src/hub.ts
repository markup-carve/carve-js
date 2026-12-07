// Markdown, GFM and Djot import through the HTML hub (ruling of 17 November): the reference library renders HTML and
// the 0.2 HTML importer reads it. Hooks here only shape what the library's HTML cannot carry on its own.
import { compile, parse as parseMarkdown, postprocess, preprocess } from 'micromark'
import type { CompileContext, Construct, Event, Extension, Handle, HtmlExtension, Options, State, Token } from 'micromark-util-types'
import { micromarkLinear, parseLinear } from './micromark-linear.ts'
import { withScopedEditMap } from './micromark-edit-map.ts'
import { gfmNotes, noteBoundaryHtml, TIGHT_PARAGRAPH } from './gfm-note-blocks.ts'
import { gfm } from 'micromark-extension-gfm'
import { gfmAutolinkLiteral, gfmAutolinkLiteralHtml } from 'micromark-extension-gfm-autolink-literal'
import { gfmFootnoteHtml } from 'micromark-extension-gfm-footnote'
import { gfmStrikethrough, gfmStrikethroughHtml } from 'micromark-extension-gfm-strikethrough'
import { gfmTable, gfmTableHtml } from 'micromark-extension-gfm-table'
import { gfmTaskListItem, gfmTaskListItemHtml } from 'micromark-extension-gfm-task-list-item'
import { decodeString } from 'micromark-util-decode-string'
import { normalizeIdentifier } from 'micromark-util-normalize-identifier'
import { frontmatter } from 'micromark-extension-frontmatter'
import { directive, directiveHtml, type Directive } from 'micromark-extension-directive'
import { HTMLRenderer } from '@markup-carve/djot-importer'
import type { Definition, Doc, Email, Image, Link, Para, Pos } from '@markup-carve/djot-importer'
import { parseTree, writeWithDiagnostics, type DocumentNode } from '../../src/index.ts'
import { writeTreeWithStats, writerHasLoss } from '../../src/write.ts'
import { urlEnd } from '../../src/inline-atoms.ts'
import {
  childNodes, isBlockParent, isInlineParent, type AbbreviationNode, type CommentNode, type ListNode, type Node,
} from '../../src/ast.ts'
import { foldLabel } from '../../src/ast-attributes.ts'
import { applyAbbreviations } from '../../src/ast-abbreviations.ts'
import type { TreeContext } from '../../src/ast-inline.ts'
import { derivedTextBudget } from '../../src/derived-text.ts'
import { utf8Length } from '../../src/positions.ts'
import { isUrlAllowed } from '../../src/html-attributes.ts'
import { commentEmptyItems, documentOf, ensureForeignDepth, ImportInputError, type ImportDiagnostic, type ImportResult,
  withoutHtmlRanges } from './kit.ts'
import { defaultTreeAdapter, parseFragment as parseHtmlFragment, type DefaultTreeAdapterTypes as Html } from 'parse5'
import { ADMONITION_KINDS, importHtml } from './html.ts'
import { CARRIERS, droppedAttribute } from './html-dom.ts'
import { settleDjotNotes } from './html-notes.ts'
import { constructRecords, djotConstructs, finishGfmAssessments, GFM_ASSESSMENT_TYPES, gfmAssessment,
  markdownConstructs } from './hub-constructs.ts'
import { gfmDestinationUrls } from './gfm-assessment-urls.ts'
import { linkCandidates, type LinkCandidate } from './gfm-recovery-candidates.ts'
import {
  withDjotBlockStarts, withDroppedBlockAttributes, withVerbatimKinds, type DjotBlockStart,
} from './djot-upstream.ts'
import { PROTO_ATTRIBUTE, readDjot } from './djot-tree.ts'
import { djotBlockAttributeLosses } from './djot-block-attributes.ts'
import { djotNoteAttributeLosses, mayHaveNoteAttributeLoss } from './djot-note-attributes.ts'
import { applyPublishedHeadingIds } from './published-heading-ids.ts'
import { siteFrontmatter } from './djot-frontmatter.ts'
import { djotNoteAltText, imageForHtml, needsSourcePositions, repairFullReferenceKeys, unresolvedMediaRendersText,
  unresolvedReferenceOverrides, unresolvedReferences } from './djot-unresolved.ts'
import { djotNestedLinks, type NestedLinks } from './djot-nested-links.ts'
import { repairDjotWordAttributes } from './djot-word-attributes.ts'
import { djotSpaceMarker, restoreDjotSpaces } from './djot-space.ts'
import { mayLoseDjotWhitespace, reportDjotWhitespaceLosses } from './djot-whitespace-loss.ts'
import { separateMathFromCode } from './gfm-math-code.ts'
import { restoreGfmAdmonitionCarriers, restoreGfmAdmonitionFields } from './gfm-admonition-carriers.ts'
import { restoreGfmDefinitionAttrs, restoreGfmDefinitionCarriers } from './gfm-definition-carriers.ts'
import { renameNotes, respellNoteKeys } from './note-keys.ts'
import { orderNotesBySource, rankOf } from './note-order.ts'
import { codeBlockLines } from './gfm-code-lines.ts'
import { gfmTableLabels, gfmTablePipeEscapes, gfmTableCodeBackslashes } from './gfm-table-labels.ts'
import { gfmTableLinks, type TableLinks } from './gfm-table-links.ts'
import { gfmShortcutFollowers } from './gfm-shortcut-followers.ts'
import { gfmTableUrls } from './gfm-table-urls.ts'
import { authoredDestinations } from './authored-destinations.ts'
import { cappedGfmQuotes } from './gfm-quote-cap.ts'
import { escapedGfmEmails } from './gfm-email-escapes.ts'
import { scopedGfmTasks } from './gfm-task-scope.ts'
import { gfmLiteralUrlSpaces } from './gfm-literal-url-spaces.ts'
import { gfmMailtoSchemes } from './gfm-mailto-schemes.ts'
import { commonmarkReferences } from './character-references.ts'
import { linkedTextEmails } from './gfm-text-emails.ts'
import { rewriteHeadingFragmentCase } from './heading-fragment-case.ts'
import { djotHeadingRefs, markDjotHeadings, renderDjotHeadingReference, restoreDjotHeadingRefs,
  type DjotHeadingRefs } from './djot-heading-refs.ts'
import { gfmStrikeFlanks } from './gfm-strike-flanks.ts'
import { gfmAutolinkTail } from './gfm-autolink-tail.ts'
import { gfmControlUrl } from './gfm-control-url.ts'
import { flattenMediaText } from './gfm-media-text.ts'
import { gfmReferences, withTableMedia, restoreGfmReferences, type GfmReferences } from './gfm-references.ts'
import { dollarMath, dollarMathHtml, stripDollarMathFlowIndent } from './gfm-dollar-math.ts'
import { applyPassThrough, passThroughHtml, passThroughTree, passThroughSyntax, type PassThroughDialect } from './md-dialect.ts'

export type HubFormat = 'markdown' | 'gfm' | 'djot'

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

function writeDialectPair(context: CompileContext, value: string, match: RegExpMatchArray, highlight: boolean): void {
  const at = match.index ?? 0
  const mark = highlight && match[1] !== undefined
  const literal = mark && (/[\p{L}\p{N}]/u.test(value[at - 1] ?? '')
    || /[\p{L}\p{N}]/u.test(value[at + match[0].length] ?? ''))
  const body = context.encode(match[mark ? 1 : highlight ? 2 : 1]!)
  if (literal) { context.raw(`=${body}=`); return }
  context.tag(mark ? '<mark>' : '<sup>')
  context.raw(body)
  context.tag(mark ? '</mark>' : '</sup>')
}

/** Render the released opt-in dialect pairs only in ordinary Markdown text tokens. */
function dialectHtml(highlight: boolean, superscript: boolean): HtmlExtension {
  const pairs = new RegExp([
    highlight ? '==(?!\\s)([^=\\n]+?)(?<!\\s)==' : '(?!)',
    superscript ? '(?<![{\\[])\\^(?![\\s\\[])([^^\\n]+?)(?<![\\s\\[])\\^(?!\\})' : '(?!)',
  ].join('|'), 'gu')
  return { exit: { data(this: CompileContext, token: Token) {
    const value = this.sliceSerialize(token)
    if (this.getData('ignoreEncode')) { this.raw(this.encode(value)); return }
    let start = 0
    for (const match of value.matchAll(pairs)) {
      this.raw(this.encode(value.slice(start, match.index)))
      writeDialectPair(this, value, match, highlight)
      start = match.index + match[0].length
    }
    this.raw(this.encode(value.slice(start)))
  } } }
}

function dataPair(events: readonly Event[], at: number): readonly [Event, Event] | undefined {
  const enter = events[at]
  const exit = events[at + 1]
  return enter?.[0] === 'enter' && enter[1].type === 'data' && exit?.[0] === 'exit' && exit[1] === enter[1]
    ? [enter, exit] : undefined
}

/** Micromark may split plain data at punctuation that did not become a construct. */
function joinDialectData(events: readonly Event[]): Event[] {
  const joined: Event[] = []
  for (let at = 0; at < events.length;) {
    const pair = dataPair(events, at)
    if (pair === undefined) {
      joined.push(events[at]!)
      at++
      continue
    }
    const [enter, exit] = pair
    const first = enter[1]
    let end = first.end
    let next = at + 2
    // Synthetic destination data keeps its own context and token, which its replacement text is keyed on.
    while (dataPair(events, next)?.[0][1].start.offset === end.offset && events[next]![2] === enter[2]) {
      end = events[next + 1]![1].end
      next += 2
    }
    if (next === at + 2) {
      joined.push(enter, exit)
    } else {
      const token = { ...first, end }
      joined.push(['enter', token, enter[2]], ['exit', token, exit[2]])
    }
    at = next
  }
  return joined
}

/** The YAML frontmatter is not HTML; the hub keeps its text and adds it to the tree after the HTML import. */
function frontmatterCapture(sink: Sink, typed: string | undefined): HtmlExtension {
  // `yaml` and `toml` are token types the frontmatter extension adds; the handle map does not list them.
  const enter: Record<string, Handle> = {}
  const exit: Record<string, Handle> = {}
  for (const kind of ['yaml', 'toml'] as const) {
    enter[kind] = function (this: CompileContext) { this.buffer() }
    exit[kind] = function (this: CompileContext, token: Token) {
      this.resume()
      this.setData('slurpOneLineEnding', true)
      const lines = this.sliceSerialize(token).split(/\r?\n|\r/u).slice(1, -1)
      sink.format = kind === 'yaml' ? typed ?? kind : kind
      sink.value = lines.length > 0 ? `${lines.join('\n')}\n` : ''
    }
  }
  return { enter, exit }
}

interface Sink {
  format?: string
  value?: string
  djotSentinel?: string
  djotAltCarrier?: string
  djotHeadingRefs?: DjotHeadingRefs | undefined
  raw: { format: string, value: string }[]
  carrierAdmonitions?: ReturnType<typeof restoreGfmAdmonitionCarriers>
  carrierListAttrs?: ReturnType<typeof restoreGfmDefinitionCarriers>
  /** Set when the caller asks for construct records; the routes then fill it. */
  constructs?: ReturnType<typeof markdownConstructs>
  alertQuotes?: { topLevel: boolean, eligible: boolean }[]
  tableFootnotes?: Map<string, string>
  noteLabels?: Map<string, string>
  tableUrls?: Map<number, string[]>
  tableUrlUses?: Map<number, number>
  abbreviationParagraphs?: AbbreviationParagraph[]
  /** carve#7193: the 0.1 dialect flags that read a Carve spelling as Carve. */
  passThrough?: PassThroughDialect
  /** carve#7193: whether a definition line is read; GFM reads it unless false, Markdown only when true. */
  abbreviations?: boolean
  assessments?: ImportResult['diagnostics']
  paragraphParents?: Map<ImportResult['diagnostics'][number], ImportResult['diagnostics'][number]>
  gfmEvents?: readonly Event[]
  gfmSource?: string
  references?: GfmReferences
  semanticTags?: Set<number>
  /**
   * carve-js#5833: the footnote definition attributes djot.js drops; carve#7402: the block attribute groups with no
   * following block in their container. Both located in the input.
   */
  attributeLosses?: ImportDiagnostic[]
  losses?: ImportDiagnostic[]
  djotNotePositions?: { key: string, before: number, at: number }[]
  djotBreakMark?: string | undefined
  djotNestedLinks?: NestedLinks
  /** The Djot render holds authored markup that the HTML importer could take for note markup. */
  djotNoteLikeMarkup?: boolean
}

const RAW_PLACEHOLDER = /^<!--carve-hub-raw-(\d+)-->\n$/u
const RAW_INLINE_PLACEHOLDER = /^<!--carve-hub-raw-(\d+)-->$/u
const GFM_COMMENT = /^[ \t]*<!--[ \t]*([\s\S]*?)[ \t]*-->[ \t]*(?:\r?\n|\r)?$/u
const GFM_INLINE_TAG = /^<\/?(?:b|del|em|i|ins|mark|s|strike|strong|sub|sup|u)(?:\s[^<>]*)?\s*>$/iu
const DEFINITION_LINE = /^(?:[ \t]*>[ \t]?)*[ \t]*\*\[[^\]\r\n]+\]:/u
const TAG_NAME = /^<(\/?)((?:b|del|em|i|ins|mark|s|strike|strong|sub|sup|u))(?:\s[^<>]*)?\s*>$/iu

function pairedSemanticTags(events: readonly Event[], input: string): Set<number> {
  const pairs = new Set<number>()
  const open: { name: string, at: number }[] = []
  const definition: DefinitionTags = { start: 0, tags: [], strongLines: new Set(),
    lines: input.includes('*[') ? lineStarts(input) : undefined }
  for (const [action, token] of events) {
    trackDefinitionLines(action, token, definition)
    if (action !== 'exit') continue
    if (INLINE_RUN_ENDS.has(token.type)) {
      open.length = 0
      keepDefinitionTagsRaw(pairs, input, definition)
      continue
    }
    if (token.type !== 'htmlText') continue
    const tag = TAG_NAME.exec(input.slice(token.start.offset, token.end.offset))
    if (tag === null) continue
    const name = tag[2]!.toLowerCase()
    if (tag[1] === '') { open.push({ name, at: token.start.offset }); continue }
    const last = open.at(-1)
    if (last?.name !== name) { open.length = 0; continue }
    pairs.add(last.at)
    pairs.add(token.start.offset)
    definition.tags.push(last.at, token.start.offset)
    open.pop()
  }
  return pairs
}

/** `lines` holds the line starts, only where the input can hold an abbreviation definition. */
interface DefinitionTags { start: number, tags: number[], strongLines: Set<number>, lines: number[] | undefined }

const INLINE_RUN_ENDS: ReadonlySet<string> = new Set(['paragraph', 'atxHeading', 'setextHeading', 'tableHeader', 'tableData'])

function trackDefinitionLines(action: string, token: Token, definition: DefinitionTags): void {
  if (action === 'enter' && token.type === 'paragraph') definition.start = token.start.offset
  if (action === 'exit' && token.type === 'strong' && definition.lines !== undefined) {
    definition.strongLines.add(paragraphLineStart(definition.lines, definition.start, token.start.offset))
  }
}

function lineStarts(input: string): number[] {
  const starts = [0]
  for (const match of input.matchAll(/\r\n?|\n/gu)) starts.push(match.index + match[0].length)
  return starts
}

function paragraphLineStart(lines: readonly number[], paragraph: number, at: number): number {
  let low = 0
  let high = lines.length - 1
  while (low < high) {
    const middle = (low + high + 1) >> 1
    if (lines[middle]! <= at) low = middle
    else high = middle - 1
  }
  return Math.max(paragraph, lines[low]!)
}

/**
 * The tags of an authored abbreviation definition line stay raw; the definition reads its expansion from the source.
 * A line with an authored strong run is no definition in 0.1 (hasStrongInline), so its tags stay semantic.
 */
function keepDefinitionTagsRaw(pairs: Set<number>, input: string, definition: DefinitionTags): void {
  const lines = definition.lines
  const authored = (at: number): boolean => {
    if (lines === undefined) return false
    const line = paragraphLineStart(lines, definition.start, at)
    return !definition.strongLines.has(line) && DEFINITION_LINE.test(input.slice(line, at))
  }
  for (let i = 0; i < definition.tags.length; i += 2) {
    const [open, close] = [definition.tags[i]!, definition.tags[i + 1]!]
    if (authored(open) || authored(close)) {
      pairs.delete(open)
      pairs.delete(close)
    }
  }
  definition.tags.length = 0
  definition.strongLines.clear()
}

/**
 * Raw HTML stays raw, as the 0.1 importer kept it: an inline run is the `data-carve-raw` carrier (C2-H-186), and a
 * block a placeholder comment (C2-M-065) the hub swaps back for the block's HTML after the import.
 */
function rawHtmlCarrier(sink: Sink, format: 'markdown' | 'gfm'): HtmlExtension {
  let slurp: boolean | undefined
  return {
    enter: {
      htmlFlow(this: CompileContext) {
        this.lineEndingIfNeeded()
        // A tight paragraph before the block leaves micromark slurping line endings; the block's own are its text.
        slurp = this.getData('slurpAllLineEndings')
        this.setData('slurpAllLineEndings')
        this.buffer()
        this.setData('ignoreEncode', true)
      },
      htmlText(this: CompileContext) { this.buffer(); this.setData('ignoreEncode', true) },
    },
    exit: {
      htmlFlow(this: CompileContext) {
        this.setData('ignoreEncode')
        this.setData('slurpAllLineEndings', slurp)
        this.tag(rawBlockPlaceholder(sink, 'html', this.resume()))
      },
      htmlText(this: CompileContext, token: Token) {
        this.setData('ignoreEncode')
        const value = this.resume()
        this.tag(format === 'gfm' && GFM_INLINE_TAG.test(value) && sink.semanticTags?.has(token.start.offset) === true ? value
          : `<span data-carve-raw="html">${escapeHtml(trimmedRawSpan(sink, value, token.start.line))}</span>`)
      },
    },
  }
}

const RAW_LINE_END_SPACE = /[ \t]+(?=\r\n?|\n)/gu

/** carve#2804: a raw span cannot end a content line in whitespace, so the span keeps its text without it. */
function trimmedRawSpan(sink: Sink, value: string, line: number): string {
  if (!value.includes(' \n') && !value.includes('\t\n') && !/[ \t]\r/u.test(value)) return value
  return value.replace(RAW_LINE_END_SPACE, (_space, at: number) => {
    (sink.losses ??= []).push({ code: 'raw-span-whitespace-trimmed', severity: 'warning', channel: 'render-loss',
      message: 'A raw span ends a content line in whitespace, which Carve drops; the whitespace did not reach the converted source',
      foreignType: 'htmlText', sourceLine: line + (value.slice(0, at).match(/\r\n?|\n/gu)?.length ?? 0),
      fidelity: 'degraded', confidence: 'exact' })
    return ''
  })
}

/**
 * micromark 4.0.3 drops the line endings of a code block that follows a tight paragraph or a run of definitions: both
 * leave `slurpAllLineEndings` on, and only a paragraph clears it. The code text clears it; neither token has an enter
 * handler of its own.
 */
function codeLineEndings(): HtmlExtension {
  const clear: Handle = function () { this.setData('slurpAllLineEndings') }
  return { enter: { codeFencedFence: clear, codeFlowValue: clear } }
}

/** A paragraph strips each line's initial whitespace (CommonMark 4.8); micromark keeps it inside a wrapped code span. */
function codeTextContinuations(data: Handle | undefined): HtmlExtension {
  let line = 0
  return {
    enter: { codeTextSequence(token) { line = token.start.line } },
    exit: { codeTextData(token) {
      const first = token.start.line !== line
      line = token.end.line
      const value = this.sliceSerialize(token)
      if (first && /^[ \t]/u.test(value)) this.raw(this.encode(value.replace(/^[ \t]+/u, '')))
      else if (data === undefined) this.raw(this.encode(value))
      else data.call(this, token)
    } },
  }
}

/** C2-B-010: the value holds line feeds, whatever line endings the input has. */
function rawBlockPlaceholder(sink: Sink, format: string, value: string): string {
  sink.raw.push({ format, value: value.replace(/\r\n?/gu, '\n') })
  return `<!--carve-hub-raw-${sink.raw.length - 1}-->`
}

/** The raw content a placeholder node stands for: a block ends in a line ending, inline content drops it. */
function keptRaw(record: Record<string, unknown>, raw: Sink['raw']): { format: string, value: string } | undefined {
  const block = record['type'] === 'raw_block'
  // A block in inline position, such as one after text in a tight list item, reaches the tree as inline raw content.
  if ((!block && record['type'] !== 'raw_inline') || typeof record['value'] !== 'string') return undefined
  const index = (block ? RAW_PLACEHOLDER : RAW_INLINE_PLACEHOLDER).exec(record['value'])?.[1]
  const kept = index === undefined ? undefined : raw[Number(index)]
  if (kept === undefined) return undefined
  if (block) return kept.value.endsWith('\n') ? kept : { format: kept.format, value: `${kept.value}\n` }
  return { format: kept.format, value: kept.value.replace(/(?:\r?\n|\r)+$/u, '') }
}

function nativeGfmComment(record: Record<string, unknown>, raw: Sink['raw'][number] | undefined):
  { type: 'comment', form: 'line' | 'block' | 'braced', value: string } | undefined {
  // An inline placeholder is a block in a tight item's paragraph (splitBlockPlaceholders).
  if (record['type'] !== 'raw_block' && (record['type'] !== 'raw_inline' || raw === undefined)) return undefined
  const value = raw?.value ?? record['value']
  if (typeof value !== 'string') return undefined
  const match = GFM_COMMENT.exec(value)
  if (match === null || match[1]!.includes('<!--') || match[1]!.includes('-->')) return undefined
  const form = match[1]!.includes('\n') ? 'block' : 'line'
  return { type: 'comment', form, value: match[1]!.trim() }
}

function blockPlaceholder(node: unknown, raw: Sink['raw']): Sink['raw'][number] | undefined {
  if (node === null || typeof node !== 'object' || Reflect.get(node, 'type') !== 'raw_inline') return undefined
  const value: unknown = Reflect.get(node, 'value')
  const index = typeof value === 'string' ? RAW_INLINE_PLACEHOLDER.exec(value)?.[1] : undefined
  return index === undefined ? undefined : raw[Number(index)]
}

function isLineBreak(node: unknown): boolean {
  const type: unknown = node !== null && typeof node === 'object' ? Reflect.get(node, 'type') : undefined
  return type === 'soft_break' || type === 'hard_break'
}

/**
 * A tight list item renders its paragraph without `<p>`, so an HTML block that interrupts it (CommonMark 4.6) reaches
 * the tree inside the paragraph. The block placeholder splits the paragraph again, as the 0.1 importer wrote it; a GFM
 * comment stays in the paragraph as a line comment.
 */
function splitBlockPlaceholders(children: unknown[], raw: Sink['raw'], format: HubFormat): unknown[] {
  const lineComment = (node: unknown): boolean => {
    const kept = blockPlaceholder(node, raw)
    return format === 'gfm' && kept !== undefined && nativeGfmComment({ type: 'raw_block' }, kept)?.form === 'line'
  }
  const splits = (node: unknown): boolean => blockPlaceholder(node, raw) !== undefined && !lineComment(node)
  const result: unknown[] = []
  for (const child of children) {
    const inlines: unknown = child !== null && typeof child === 'object' && Reflect.get(child, 'type') === 'paragraph'
      ? Reflect.get(child, 'children') : undefined
    if (!Array.isArray(inlines) || !inlines.some(node => blockPlaceholder(node, raw) !== undefined)) {
      result.push(child)
      continue
    }
    let run: unknown[] = []
    const flush = (): void => {
      while (run.length > 0 && isLineBreak(run[0])) run.shift()
      while (run.length > 0 && isLineBreak(run.at(-1))) run.pop()
      if (run.length > 0) result.push({ ...(child as Record<string, unknown>), children: run })
      run = []
    }
    inlines.forEach((inline, at) => {
      if (!splits(inline)) {
        run.push(inline)
        // A line comment runs to the end of its line; the 0.1 importer wrote the next line below it.
        const next: unknown = inlines[at + 1]
        if (lineComment(inline) && next !== undefined && !isLineBreak(next)) run.push({ type: 'soft_break' })
        return
      }
      flush()
      result.push({ type: 'raw_block', format: 'html', value: `${String(Reflect.get(inline as object, 'value'))}\n` })
    })
    flush()
  }
  return result
}

function restoredChildren(record: Record<string, unknown>, raw: Sink['raw'], format: HubFormat): unknown {
  const own = record['children'] as unknown[]
  const hasBlocks = record['type'] === 'document' || isBlockParent(record as unknown as Node)
  const children = restoreRaw(hasBlocks ? splitBlockPlaceholders(own, raw, format) : own, raw, format)
  const first = children[0] as Record<string, unknown> | undefined
  if (format === 'gfm' && record['type'] === 'paragraph' && children.length === 1 && first?.['type'] === 'comment') {
    return { ...first, form: 'line' }
  }
  return { ...record, children }
}

function restoreRaw<T>(value: T, raw: Sink['raw'], format: HubFormat): T {
  if (Array.isArray(value)) return value.map((item: unknown) => restoreRaw(item, raw, format)) as T
  if (value === null || typeof value !== 'object') return value
  const record = value as Record<string, unknown>
  const kept = keptRaw(record, raw)
  const comment = format === 'gfm' ? nativeGfmComment(record, kept) : undefined
  if (comment !== undefined) return comment as T
  if (kept !== undefined) return { ...record, ...kept } as T
  if (Array.isArray(record['children'])) return restoredChildren(record, raw, format) as T
  return value
}

/** Keep the line breaks between GFM inline nodes while recognizing whole definition lines. */
interface AbbreviationLine { parts: unknown[], separator?: unknown }
interface AbbreviationEvidence { value: string, raw: string, authored: boolean, start: number, end: number }
interface AbbreviationParagraph { lines: (AbbreviationEvidence | undefined)[] }
interface AbbreviationState {
  at: number, deferred: DocumentNode['children'], references: GfmReferences | undefined, restored: [number, number][]
  definitions?: Map<string, string[]>
}

function paragraphLines(node: unknown): AbbreviationLine[] | undefined {
  if (node === null || typeof node !== 'object' || Reflect.get(node, 'type') !== 'paragraph') return undefined
  const children: unknown = Reflect.get(node, 'children')
  if (!Array.isArray(children)) return undefined
  const lines: AbbreviationLine[] = [{ parts: [] }]
  for (const child of children) {
    const type: unknown = child !== null && typeof child === 'object' ? Reflect.get(child, 'type') : undefined
    if (type === 'soft_break' || type === 'hard_break') {
      lines[lines.length - 1]!.separator = child
      lines.push({ parts: [] })
    } else lines[lines.length - 1]!.parts.push(child)
  }
  return lines
}

function definitionLineText(line: AbbreviationLine): string | undefined {
  const part = line.parts[0]
  return line.parts.length === 1 && part !== null && typeof part === 'object' && Reflect.get(part, 'type') === 'text'
    ? Reflect.get(part, 'value') as string : undefined
}

function parsedAbbreviationDefinitions(value: string): DocumentNode['children'] | undefined {
  const parsed = parseTree(`${value}\n`, { positions: false }).document.children
  return parsed.length > 0 && parsed.every(node => node.type === 'abbreviation_def') ? parsed : undefined
}

/** Micromark removes backslashes before ASCII punctuation in paragraph text. */
function decodedGfmEscapes(value: string): string {
  return value.replace(/\\([\x21-\x2F\x3A-\x40\x5B-\x60\x7B-\x7E])/gu, '$1')
}

/** A formatted expansion follows the same GFM-to-HTML import path as ordinary inline content. */
function rawAbbreviationSource(line: AbbreviationLine): string {
  const document = { type: 'document', astVersion: '2.0', children: [{ type: 'paragraph', children: line.parts }] } as DocumentNode
  return writeWithDiagnostics(document).source.trimEnd().replace(/^\\\*/u, '*')
}

function recordAbbreviationStrikeTag(
  tag: RegExpMatchArray, open: { name: string, start: number, end: number, plain: boolean }[], spans: [number, number][],
): void {
  const name = tag[1]?.toLowerCase()
  if (name !== 'del' && name !== 's') return
  const start = tag.index!
  const end = start + tag[0].length
  if (tag[0].startsWith('</')) {
    const prior = open.at(-1)
    if (prior?.name !== name) return
    open.pop()
    if (prior.plain) spans.push([prior.start, prior.end], [start, end])
  } else if (!tag[0].endsWith('/>')) {
    const plain = tag[0].toLowerCase() === `<${name}>`
    open.push({ name, start, end, plain })
  }
}

/** The source ranges of paired strike tags; tag-looking text in quoted attributes does not count. */
function abbreviationStrikeSpans(html: string): [number, number][] {
  const tags = html.matchAll(/<!--[\s\S]*?-->|<\/?([A-Za-z][A-Za-z0-9:-]*)\b(?:[^<>"']|"[^"]*"|'[^']*')*>/gu)
  const open: { name: string, start: number, end: number, plain: boolean }[] = []
  const spans: [number, number][] = []
  for (const tag of tags) recordAbbreviationStrikeTag(tag, open, spans)
  return spans
}

const RAW_TEXT_TAGS = new Set(['script', 'style', 'textarea'])

function updateProtectedTags(stack: string[], name: string, tag: string): void {
  const top = stack.at(-1)
  // Inside raw text only the element's own closer is a tag.
  if (top !== undefined && RAW_TEXT_TAGS.has(top)) {
    if (tag.startsWith('</') && name === top) stack.pop()
    return
  }
  if (tag.startsWith('</')) {
    if (stack.at(-1) === name) stack.pop()
  } else if (!tag.endsWith('/>')) stack.push(name)
}

/** Replace only matched strike elements, leaving tag-looking attribute text and unpaired raw tags intact. */
function abbreviationStrikeHtml(html: string, marker: string): string {
  const spans = abbreviationStrikeSpans(html)
  if (spans.length === 0) return html
  spans.sort((a, b) => a[0] - b[0])
  let result = ''
  let at = 0
  for (const [start, end] of spans) {
    result += html.slice(at, start) + marker
    at = end
  }
  return result + html.slice(at)
}

/** An authored HTML break remains raw inline syntax inside a one-line definition. */
function abbreviationBreakTags(html: string): string[] {
  const tags: string[] = []
  const protectedTags: string[] = []
  for (const match of html.matchAll(/<!--[\s\S]*?-->|<\/?([A-Za-z][A-Za-z0-9:-]*)\b(?:[^<>"']|"[^"]*"|'[^']*')*>/gu)) {
    const name = match[1]?.toLowerCase()
    if (name === 'code' || name === 'pre' || name === 'script' || name === 'style' || name === 'textarea') {
      updateProtectedTags(protectedTags, name, match[0])
    } else if (name === 'br' && protectedTags.length === 0 && !match[0].startsWith('</')) tags.push(match[0])
  }
  return tags
}

function abbreviationInlineBreaks(source: string, html: string): string | undefined {
  const tags = abbreviationBreakTags(html)
  const breaks = source.match(/\\\n/gu)?.length ?? 0
  if (tags.length !== breaks) return source.includes('\n') ? undefined : source
  for (const tag of tags) {
    source = source.replace('\\\n', abbreviationRawTag(tag))
  }
  return source
}

function abbreviationRawTag(tag: string): string {
  const fence = '`'.repeat(1 + (tag.match(/`+/gu) ?? []).reduce((length, run) => Math.max(length, run.length), 0))
  return `${fence}${tag}${fence}{=html}`
}

/** An HTML comment in an expansion stays raw inline HTML, as in 0.1; the HTML importer would drop it. */
function abbreviationRawComments(raw: { html: string, markers: [string, string][] }): { html: string, markers: [string, string][] } {
  if (!raw.html.includes('<!--')) return raw
  let base = '\uE200'
  while (raw.html.includes(base)) base += '\uE201'
  const markers = [...raw.markers]
  // Tags are matched too, so comment-like text inside a quoted attribute value stays literal.
  const html = raw.html.replace(/<!--[\s\S]*?-->|<\/?[A-Za-z][A-Za-z0-9:-]*\b(?:[^<>"']|"[^"]*"|'[^']*')*>/gu, comment => {
    if (!comment.startsWith('<!--')) return comment
    const token = `${base}${markers.length}${base}`
    markers.push([token, abbreviationRawTag(comment)])
    return token
  })
  return { html, markers }
}

/** The tags the 0.1 GFM bridge read in an expansion, and only without attributes. */
const ABBREVIATION_READ_TAG = /^<\/?(?:b|code|del|em|i|ins|mark|s|strong|sub|sup|u)>$/iu

/** Pops the opener a closer names, and returns it only when the closer crosses no other opener. */
interface AbbreviationOpenTag { name: string, at: number, strikeInside: boolean }

function abbreviationPairOpener(open: AbbreviationOpenTag[], name: string): AbbreviationOpenTag | undefined {
  let depth = open.length - 1
  while (depth >= 0 && open[depth]!.name !== name) depth--
  if (depth < 0) return undefined
  const crossed = open.splice(depth)
  return crossed.length === 1 ? crossed[0] : undefined
}

/** An empty pair, code holding any element or comment, and a strike holding a strike stay raw. */
function abbreviationPairRead(opener: AbbreviationOpenTag, content: string): boolean {
  if (content === '') return false
  if (opener.name === 'code') return !content.includes('<')
  return !(opener.strikeInside && (opener.name === 'del' || opener.name === 's'))
}

/**
 * Which tags are read: only properly nested, non-empty pairs of attribute-less read tags. An unpaired or misnested read
 * tag stays raw, as does every opener a misnested closer crosses.
 */
function abbreviationReadTags(tags: readonly { tag: string, name: string | undefined, start: number, end: number }[],
  html: string, authored: string): boolean[] {
  const read = tags.map(() => false)
  const open: AbbreviationOpenTag[] = []
  for (const [at, { tag, name }] of tags.entries()) {
    if (name === undefined || !ABBREVIATION_READ_TAG.test(tag)) continue
    if (!tag.startsWith('</')) {
      open.push({ name, at, strikeInside: false })
      continue
    }
    const opener = abbreviationPairOpener(open, name)
    if (opener === undefined) continue
    if (name === 'del' || name === 's') for (const outer of open) outer.strikeInside = true
    if (abbreviationPairRead(opener, html.slice(tags[opener.at]!.end, tags[at]!.start).replaceAll(authored, ''))) {
      read[opener.at] = read[at] = true
    }
  }
  return read
}

/**
 * Any other authored tag stays raw inline HTML, as in 0.1; the rest of the expansion is read. Only authored tags count:
 * they carry the authored mark, while links and images render as unmarked tags.
 */
function abbreviationRawUnknownTags(raw: { html: string, markers: [string, string][] }, authored: string):
  { html: string, markers: [string, string][] } {
  const match = /^<p>([\s\S]*)<\/p>\n?$/u.exec(raw.html)
  if (!raw.html.includes(authored) || match === null || !match[1]!.includes('<')) return raw
  let base = '\uE400'
  while (raw.html.includes(base)) base += '\uE401'
  const markers = [...raw.markers]
  const tags = new RegExp(`(?<=${authored})(?:<\\?[\\s\\S]*?\\?>|<!\\[CDATA\\[[\\s\\S]*?\\]\\]>|<![A-Za-z][^>]*>`
    + `|<\\/?([A-Za-z][A-Za-z0-9:-]*)\\b(?:[^<>"']|"[^"]*"|'[^']*')*>)`, 'gu')
  const found = [...match[1]!.matchAll(tags)]
  const read = abbreviationReadTags(found.map(tag => ({
    tag: tag[0], name: tag[1]?.toLowerCase(), start: tag.index, end: tag.index + tag[0].length,
  })), match[1]!, authored)
  let at = 0
  const inner = match[1]!.replace(tags, (tag: string) => {
    if (read[at++] === true) return tag
    const token = `${base}${markers.length}${base}`
    markers.push([token, abbreviationRawTag(tag)])
    return token
  })
  return { html: `<p>${inner}</p>`, markers }
}

/** Prefixes authored inline HTML with a mark, so it stays apart from tags generated for links and images. */
function authoredHtmlMark(mark: { value: string, count: number }): HtmlExtension {
  return { enter: { htmlText(this: CompileContext) { mark.count++; this.raw(mark.value); this.setData('ignoreEncode', true) } } }
}

/** The expansion as HTML with authored tags marked; a decoded character reference can collide with the mark. */
function markedExpansionHtml(source: string, expansion: string): { html: string, authored: string } {
  let authored = '\uE500'
  for (;;) {
    while (expansion.includes(authored)) authored += '\uE501'
    const mark = { value: authored, count: 0 }
    const html = micromarkLinear(source, { allowDangerousHtml: true, extensions: [gfm(), gfmStrikeFlanks(), gfmAutolinkTail()],
      htmlExtensions: [gfmStrikethroughHtml(), authoredHtmlMark(mark)] })
    if (html.split(authored).length - 1 === mark.count) return { html, authored }
    authored += '\uE501'
  }
}

const BRACKETED_LABEL = /\[((?:\\[^]|[^\\[\]])*)\]/gu
const DEFINITION_LABEL = /^\[((?:\\[^]|[^\\[\]])*)\]:/u

function labelKey(label: string): string { return normalizeIdentifier(label).toLowerCase() }

/** Each expansion re-reads only the definitions its bracketed text can name; '' holds those whose label was not read. */
function definitionsByLabel(sources: readonly string[]): Map<string, string[]> {
  const found = new Map<string, string[]>()
  for (const source of sources) {
    const label = DEFINITION_LABEL.exec(source)?.[1]
    const key = label === undefined ? '' : labelKey(label)
    const entries = found.get(key)
    if (entries === undefined) found.set(key, [source])
    else entries.push(source)
  }
  return found
}

function releasedForm(kind: 'link' | 'image', form: 'full' | 'collapsed' | 'shortcut'): 'full' | 'collapsed' {
  return kind === 'image' || form === 'full' ? 'full' : 'collapsed'
}

/** The document's reference definitions follow the expansion, so its reference links resolve as in the document. */
function expansionReferences(
  source: string, definitions: ReadonlyMap<string, string[]>,
): { source: string, references?: GfmReferences } {
  const used = new Set<string>()
  for (const match of source.matchAll(BRACKETED_LABEL)) for (const entry of definitions.get(labelKey(match[1]!)) ?? []) used.add(entry)
  for (const entry of definitions.get('') ?? []) used.add(entry)
  if (used.size === 0) return { source }
  const withDefinitions = `${source}\n\n${[...used].join('\n\n')}\n`
  const events = parsedEvents(withDefinitions, { extensions: [gfm(), gfmStrikeFlanks(), gfmAutolinkTail()] })
  const found = gfmReferences(events, withDefinitions, false)
  // Strike markers change link text, so links match in order; 0.1 wrote image references in full and links collapsed.
  const media = found.media.map(entry => entry.kind === 'autolink' ? entry
    : { ...entry, matchByOrder: true, ...(entry.form === undefined ? {} : { form: releasedForm(entry.kind, entry.form) }) })
  return { source: withDefinitions, references: { ...found, media, definitions: [] } }
}

/** A temporary expansion has its document definitions in the caller, outside this fragment. */
function contextualAbbreviationSource(imported: ImportResult, references: GfmReferences | undefined): string | undefined {
  if (imported.diagnostics.length === 0) return imported.source
  if (imported.diagnostics.some(entry => entry.code !== 'field-unspellable')) return undefined
  const keys = new Set(references?.media.flatMap(entry => entry.key === undefined ? [] : [foldLabel(entry.key)]) ?? [])
  if (keys.size === 0) return undefined
  const contextual = writeTreeWithStats(imported.tree, undefined, 'plan', true, keys).output
  return writerHasLoss(contextual.diagnostics) ? undefined : contextual.source
}

function formattedAbbreviationSource(value: string, line: AbbreviationLine, definitions: ReadonlyMap<string, string[]>): string {
  const match = /^(\*\[[^\]]+\]:[ \t]*)(.*)$/u.exec(value)
  if (match === null) return value
  const expansion = match[2]!
  let prefix = '\uE200'
  while (expansion.includes(prefix)) prefix += '\uE201'
  prefix += ' '
  const { source, references } = expansionReferences(`${prefix}${expansion}`, definitions)
  const { html: withPrefix, authored } = markedExpansionHtml(source, expansion)
  if (!withPrefix.startsWith(`<p>${prefix}`)) return rawAbbreviationSource(line)
  const rendered = `<p>${withPrefix.slice(prefix.length + 3)}`
  let marker = '\uE000'
  while (rendered.includes(marker)) marker += '\uE001'
  const raw = abbreviationRawComments(abbreviationRawUnknownTags({ html: rendered, markers: [] }, authored))
  raw.html = raw.html.replaceAll(authored, '')
  raw.html = abbreviationStrikeHtml(raw.html, marker)
  const imported = importHtml(raw.html, false, references === undefined ? { sourceForms: true }
    : { sourceForms: true, finish: children => { restoreGfmReferences(children, references); return children } })
  const contextual = contextualAbbreviationSource(imported, references)
  if (contextual === undefined) return rawAbbreviationSource(line)
  const inline = abbreviationInlineBreaks(contextual.trimEnd(), raw.html)
  if (inline === undefined) return rawAbbreviationSource(line)
  let normalized = inline.replaceAll(marker, '~')
  for (const [token, tag] of raw.markers) normalized = normalized.replaceAll(token, tag)
  return `${match[1]}${normalized}`
}

/** The 0.1 GFM bridge leaves an authored strong run in a definition-shaped paragraph. */
function hasStrongInline(parts: readonly unknown[]): boolean {
  const pending = [...parts]
  while (pending.length > 0) {
    const part = pending.pop()
    if (part === null || typeof part !== 'object') continue
    if (Reflect.get(part, 'type') === 'strong') return true
    const children: unknown = Reflect.get(part, 'children')
    if (Array.isArray(children)) pending.push(...(children as unknown[]))
  }
  return false
}

function evidenceLineMatches(line: AbbreviationLine, expected: AbbreviationEvidence): boolean {
  if (definitionLineText(line) === decodedGfmEscapes(expected.value)) return true
  const prefix = /^(\*\[[^\]]+\]:[ \t]*)/u.exec(expected.value)?.[1]
  const first = line.parts[0]
  if (prefix === undefined || first === null || typeof first !== 'object') return false
  if (Reflect.get(first, 'type') === 'text') {
    return (Reflect.get(first, 'value') as string).startsWith(decodedGfmEscapes(prefix))
  }
  // A later emphasis marker can pair with the opening `*` of an authored definition.
  const children: unknown = Reflect.get(first, 'children')
  const lead: unknown = Array.isArray(children) ? children[0] : undefined
  return Reflect.get(first, 'type') === 'emphasis' && lead !== null && typeof lead === 'object' &&
    Reflect.get(lead, 'type') === 'text' && (Reflect.get(lead, 'value') as string).startsWith(prefix.slice(1))
}

function evidenceMatches(lines: readonly AbbreviationLine[], evidence: AbbreviationParagraph): boolean {
  if (lines.length !== evidence.lines.length) return false
  let matched = false
  for (let i = 0; i < lines.length; i++) {
    const expected = evidence.lines[i]
    if (expected === undefined) continue
    if (!evidenceLineMatches(lines[i]!, expected)) return false
    matched = true
  }
  return matched
}

function paragraphRun(node: object, lines: readonly AbbreviationLine[]): unknown {
  const children: unknown[] = []
  for (let i = 0; i < lines.length; i++) {
    children.push(...lines[i]!.parts)
    if (i + 1 < lines.length && lines[i]!.separator !== undefined) children.push(lines[i]!.separator)
  }
  return { ...node, children }
}

function appendParagraphRun(result: unknown[], node: object, pending: readonly AbbreviationLine[]): void {
  if (pending.length > 0) result.push(paragraphRun(node, pending))
}

function definitionsForLine(
  line: AbbreviationLine, candidate: AbbreviationEvidence | undefined, state: AbbreviationState,
): DocumentNode['children'] | undefined {
  if (candidate?.authored !== true || hasStrongInline(line.parts)) return undefined
  if (line.parts.length <= 1) return parsedAbbreviationDefinitions(candidate.value)
  state.definitions ??= definitionsByLabel(state.references?.definitionSources ?? [])
  const value = formattedAbbreviationSource(candidate.raw, line, state.definitions)
  return parsedAbbreviationDefinitions(value)
}

function restoredParagraph(
  node: object, lines: readonly AbbreviationLine[], evidence: AbbreviationParagraph, state: AbbreviationState, root: boolean,
): unknown[] | undefined {
  const result: unknown[] = []
  const pending: AbbreviationLine[] = []
  const delayed: DocumentNode['children'] = []
  let restored = false
  for (let i = 0; i < lines.length; i++) {
    const definitions = definitionsForLine(lines[i]!, evidence.lines[i], state)
    if (definitions === undefined) { pending.push(lines[i]!); continue }
    restored = true
    state.restored.push([evidence.lines[i]!.start, evidence.lines[i]!.end])
    if (pending.length > 0) delayed.push(...definitions)
    else if (root) result.push(...definitions)
    else state.deferred.push(...definitions)
  }
  appendParagraphRun(result, node, pending)
  if (root) result.push(...delayed)
  else state.deferred.push(...delayed)
  return restored ? result : undefined
}

function appendRestoredParagraph(
  result: unknown[], node: unknown, evidence: readonly AbbreviationParagraph[], state: AbbreviationState, root: boolean,
): boolean {
  const lines = paragraphLines(node)
  const next = evidence[state.at]
  if (lines === undefined || next === undefined || !evidenceMatches(lines, next)) return false
  state.at++
  const restored = restoredParagraph(node as object, lines, next, state, root)
  if (restored === undefined) return false
  result.push(...restored)
  return true
}

function appendRestoredBranch(
  result: unknown[], node: unknown, evidence: readonly AbbreviationParagraph[], state: AbbreviationState,
): void {
  if (node !== null && typeof node === 'object') {
    const children: unknown = Reflect.get(node, 'children')
    if (Array.isArray(children)) {
      const nested = restoreDefinitionChildren(children, evidence, state, false)
      result.push({ ...node, children: nested })
      return
    }
  }
  result.push(node)
}

function restoreDefinitionChildren(
  nodes: readonly unknown[], evidence: readonly AbbreviationParagraph[], state: AbbreviationState, root: boolean,
): unknown[] {
  const result: unknown[] = []
  for (const node of nodes) {
    if (!appendRestoredParagraph(result, node, evidence, state, root)) appendRestoredBranch(result, node, evidence, state)
    if (root && state.deferred.length > 0) result.push(...state.deferred.splice(0))
  }
  return result
}

function mediaOutside(media: GfmReferences['media'], ranges: [number, number][]): GfmReferences['media'] {
  ranges.sort((a, b) => a[0] - b[0])
  let range = 0
  return media.filter(entry => {
    while (range < ranges.length && ranges[range]![1] <= entry.at) range++
    return range === ranges.length || entry.at < ranges[range]![0]
  })
}

function restoreAbbreviationDefinitions(
  children: DocumentNode['children'], evidence: readonly AbbreviationParagraph[], references: GfmReferences | undefined,
): DocumentNode['children'] {
  const state: AbbreviationState = { at: 0, deferred: [], references, restored: [] }
  const restored = restoreDefinitionChildren(children, evidence, state, true) as DocumentNode['children']
  // The links of a restored line are gone from the tree; their sources must not pair with later links.
  if (references !== undefined && state.restored.length > 0) references.media = mediaOutside(references.media, state.restored)
  return restored
}

/** C2-B-138: a line comment below an item that ends with a list is read into the last item of that list. */
function commentItem(list: ListNode, comment: CommentNode): ListNode['children'][number] | undefined {
  let item = list.children.at(-1)
  if (comment.form !== 'line') return item
  for (let last = item?.children.at(-1); last?.type === 'list' && last.children.length > 0; last = item?.children.at(-1)) {
    item = last.children.at(-1)
  }
  return item
}

/** A comment following a GFM list belongs to its last item, including within a quote or list item. */
function attachListComments(children: Node[]): void {
  for (const child of children) {
    if ('children' in child && Array.isArray(child.children)) attachListComments(child.children as Node[])
  }
  for (let at = 1; at < children.length; at++) {
    const before = children[at - 1]
    const comment = children[at]
    if (before?.type !== 'list' || comment?.type !== 'comment') continue
    const item = commentItem(before, comment)
    if (item === undefined) continue
    item.children.push(comment)
    children.splice(at, 1)
    at--
  }
}

/** A comment after a GFM soft break occupies its own line in the native tree. */
function splitLineComments(nodes: Node[], inItem = false): void {
  for (let at = 0; at < nodes.length; at++) {
    const node = nodes[at]!
    if ('children' in node && Array.isArray(node.children)) splitLineComments(node.children as Node[], node.type === 'list_item')
    // A comment that interrupts a tight item's paragraph stays in it (splitBlockPlaceholders).
    if (node.type !== 'paragraph' || inItem) continue
    const last = node.children.at(-1)
    if (last?.type !== 'comment' || node.children.at(-2)?.type !== 'soft_break') continue
    node.children.splice(-2)
    nodes.splice(at + 1, 0, { ...last, form: 'line' })
    at++
  }
}

function gfmNoteKey(tableFootnotes: Map<string, string> | undefined): (key: string) => string {
  return key => {
    const decoded = tableFootnotes?.get(key) ?? key
    try { return decodeURIComponent(decoded).toLowerCase() } catch { return decoded.toLowerCase() }
  }
}

/** Micromark's note ids are lower-cased and percent-encoded; each note takes its first definition's label as written (C2-I-079). */
function restoreNoteLabels(children: DocumentNode['children'], references: GfmReferences,
  tableFootnotes: Map<string, string> | undefined): Map<string, string> {
  const labels = new Map<string, string>()
  if (references.notes.length === 0) return labels
  // Table cell labels stay encoded: a literal `|` would split the cell.
  const tableKeys = new Set(tableFootnotes?.values())
  for (const note of references.notes) {
    if (labels.has(note.key) || tableKeys.has(note.key)) continue
    labels.set(note.key, note.sourceKey.replace(/[\t\n\r ]+/gu, ' ').replace(/^ | $/gu, ''))
  }
  renameNotes(children, labels)
  return labels
}

function directiveAttributes(node: Directive, extraClass?: string): string {
  const entries = Object.entries(node.attributes ?? {})
  const classes = [extraClass, entries.find(([key]) => key === 'class')?.[1]].filter(Boolean).join(' ')
  return [...(classes ? [['class', classes]] : []), ...entries.filter(([key]) => key !== 'class')]
    .map(([key, value]) => ` ${key}="${escapeHtml(value ?? '')}"`).join('')
}

/** A container directive of an admonition kind is the Carve admonition carrier; any other directive a classed div or span. */
function directiveHandlers(): HtmlExtension {
  function container(this: CompileContext, node: Directive): void {
    const known = (ADMONITION_KINDS as readonly string[]).includes(node.name)
    this.tag(known ? `<aside${directiveAttributes(node, `admonition ${node.name}`)}>` : `<div${directiveAttributes(node, node.name)}>`)
    if (node.label) this.tag(`<p class="admonition-title">${node.label}</p>`)
    if (node.content) this.raw(node.content)
    this.tag(known ? '</aside>' : '</div>')
  }
  function any(this: CompileContext, node: Directive): boolean {
    if (node.type === 'containerDirective') container.call(this, node)
    else if (node.type === 'leafDirective') this.tag(`<div${directiveAttributes(node, node.name)}><p>${node.label ?? ''}</p></div>`)
    else this.tag(`<span${directiveAttributes(node, node.name)}>${node.label ?? ''}</span>`)
    return true
  }
  return directiveHtml({ '*': any })
}

function isLooseParagraph(node: Html.ChildNode): boolean {
  return defaultTreeAdapter.isElementNode(node) && node.tagName === 'p' && !node.attrs.some(entry => entry.name === TIGHT_PARAGRAPH)
}

/**
 * Both libraries write a tight list's paragraphs bare and a loose list's in `<p>`; the HTML alone reads an item of
 * several blocks as loose (C2-M-033), so the hub marks each list without an item paragraph with `data-carve-tight`.
 * A tight Djot list has the mark already (djotTight), since its attributed paragraphs are written in `<p>`.
 */
function markTightLists(nodes: Html.ChildNode[]): void {
  const pending = [...nodes]
  while (pending.length > 0) {
    const node = pending.pop()
    if (node === undefined || !defaultTreeAdapter.isElementNode(node)) continue
    pending.push(...defaultTreeAdapter.getChildNodes(node))
    if (node.tagName === 'p' && node.attrs.length > 0) node.attrs = node.attrs.filter(entry => entry.name !== TIGHT_PARAGRAPH)
    if (node.tagName !== 'ul' && node.tagName !== 'ol') continue
    if (node.attrs.some(entry => entry.name === 'data-carve-tight')) continue
    const items = node.childNodes.filter(child => defaultTreeAdapter.isElementNode(child) && child.tagName === 'li')
    const loose = items.some(item => defaultTreeAdapter.getChildNodes(item as Html.Element).some(isLooseParagraph))
    if (!loose) node.attrs.push({ name: 'data-carve-tight', value: '' })
  }
}

/** GFM puts a task box inside the paragraph of a loose item; the HTML mapping reads a box directly under the item. */
function generatedTaskBox(node: Html.ChildNode | undefined): node is Html.Element {
  return node !== undefined && defaultTreeAdapter.isElementNode(node) && node.tagName === 'input' &&
    node.attrs.some(entry => entry.name === 'data-carve-import-task')
}

function liftLooseTaskBoxes(nodes: Html.ChildNode[]): void {
  const pending = [...nodes]
  while (pending.length > 0) {
    const node = pending.pop()
    if (node === undefined || !defaultTreeAdapter.isElementNode(node)) continue
    pending.push(...defaultTreeAdapter.getChildNodes(node))
    if (node.tagName === 'input') {
      node.attrs = node.attrs.filter(entry => entry.name !== 'data-carve-import-task')
      continue
    }
    if (node.tagName !== 'li') continue
    const first = node.childNodes.find(child => !defaultTreeAdapter.isTextNode(child) || child.value.trim() !== '')
    if (first === undefined || !defaultTreeAdapter.isElementNode(first) || first.tagName !== 'p') continue
    const box = first.childNodes.find(child => !defaultTreeAdapter.isTextNode(child) || child.value.trim() !== '')
    if (!generatedTaskBox(box)) continue
    box.attrs = box.attrs.filter(entry => entry.name !== 'data-carve-import-task')
    first.childNodes.splice(first.childNodes.indexOf(box), 1)
    const after = first.childNodes[0]
    if (after !== undefined && defaultTreeAdapter.isTextNode(after) && after.value.startsWith(' ')) {
      after.value = after.value.slice(1)
    }
    node.childNodes.splice(node.childNodes.indexOf(first), 0, box)
    box.parentNode = node
  }
}

/** An abbr tag is semantic only when its matching tag is in the same inline parent. */
function rawAbbrTag(node: Html.ChildNode): { kind: 'open' | 'close', value: string } | undefined {
  if (!defaultTreeAdapter.isElementNode(node) || node.tagName !== 'span' ||
    !node.attrs.some(entry => entry.name === 'data-carve-raw' && entry.value === 'html') || node.childNodes.length !== 1) return
  const text = node.childNodes[0]
  if (text === undefined || !defaultTreeAdapter.isTextNode(text)) return
  if (/^<abbr(?:\s|>)/iu.test(text.value) && text.value.endsWith('>')) {
    const fragment = parseHtmlFragment(text.value)
    const element = fragment.childNodes[0]
    if (fragment.childNodes.length === 1 && element !== undefined && defaultTreeAdapter.isElementNode(element) &&
      element.tagName === 'abbr' && element.childNodes.length === 0) return { kind: 'open', value: text.value }
  }
  return /^<\/abbr\s*>$/iu.test(text.value) ? { kind: 'close', value: text.value } : undefined
}

type HubConstruct = NonNullable<Sink['constructs']>[number]

/** Tie authored HTML token ranges to their raw carrier spans before pairing changes the DOM. */
function abbrConstructs(nodes: readonly Html.ChildNode[], input: string, constructs: readonly HubConstruct[]):
  WeakMap<Html.ChildNode, HubConstruct> {
  const records = new Map<string, HubConstruct[]>()
  for (const entry of constructs) {
    if (entry.construct !== 'htmlText') continue
    const value = input.slice(entry.start, entry.end)
    if (!/^<\/?abbr(?:\s|>)/iu.test(value)) continue
    const queue = records.get(value) ?? []
    queue.push(entry)
    records.set(value, queue)
  }
  const matched = new WeakMap<Html.ChildNode, HubConstruct>()
  const pending = [...nodes].reverse()
  while (pending.length > 0) {
    const node = pending.pop()!
    if (!defaultTreeAdapter.isElementNode(node)) continue
    const tag = rawAbbrTag(node)
    const entry = tag === undefined ? undefined : records.get(tag.value)?.shift()
    if (entry !== undefined) matched.set(node, entry)
    pending.push(...node.childNodes.slice().reverse())
  }
  return matched
}

function mergeAbbrConstructs(
  opener: Html.ChildNode, closer: Html.ChildNode,
  constructs: Sink['constructs'], matched: WeakMap<Html.ChildNode, HubConstruct> | undefined,
): void {
  if (constructs === undefined || matched === undefined) return
  const first = matched.get(opener)
  const last = matched.get(closer)
  if (first === undefined || last === undefined) return
  first.node = 'span'
  first.end = last.end
  const at = constructs.indexOf(last)
  if (at >= 0) constructs.splice(at, 1)
}

function abbrPairs(children: readonly Html.ChildNode[]): Set<number> {
  const openers: number[] = []
  const paired = new Set<number>()
  for (let at = 0; at < children.length; at++) {
    const kind = rawAbbrTag(children[at]!)?.kind
    if (kind === 'open') openers.push(at)
    else if (kind === 'close' && openers.length > 0) paired.add(openers.pop()!)
  }
  return paired
}

interface AbbrFrame { opener: Html.ChildNode, children: Html.ChildNode[] }

function closeAbbrFrame(
  frame: AbbrFrame, closer: Html.ChildNode, constructs: Sink['constructs'],
  matched: WeakMap<Html.ChildNode, HubConstruct> | undefined,
): Html.ChildNode[] {
  const tag = rawAbbrTag(frame.opener)
  const element = tag === undefined ? undefined : parseHtmlFragment(`${tag.value}</abbr>`).childNodes[0]
  if (element === undefined || !defaultTreeAdapter.isElementNode(element)) {
    return [frame.opener, ...frame.children, closer]
  }
  element.childNodes = frame.children
  for (const child of frame.children) child.parentNode = element
  mergeAbbrConstructs(frame.opener, closer, constructs, matched)
  return [element]
}

function pairAbbrs(
  parent: Html.Element, constructs: Sink['constructs'], matched: WeakMap<Html.ChildNode, HubConstruct> | undefined,
): void {
  const children = parent.childNodes
  const paired = abbrPairs(children)
  if (paired.size === 0) return
  const frames: AbbrFrame[] = []
  const output: Html.ChildNode[] = []
  for (let at = 0; at < children.length; at++) {
    const child = children[at]!
    const kind = rawAbbrTag(child)?.kind
    if (kind === 'open' && paired.has(at)) {
      frames.push({ opener: child, children: [] })
      continue
    }
    const values = kind === 'close' && frames.length > 0
      ? closeAbbrFrame(frames.pop()!, child, constructs, matched) : [child]
    const destination = frames.length > 0 ? frames[frames.length - 1]!.children : output
    for (const value of values) destination.push(value)
  }
  parent.childNodes = output
  for (const child of output) child.parentNode = parent
}

function restoreGfmAbbrPairs(nodes: Html.ChildNode[], input: string, constructs: Sink['constructs']): void {
  const matched = constructs === undefined ? undefined : abbrConstructs(nodes, input, constructs)
  const pending = [...nodes]
  while (pending.length > 0) {
    const node = pending.pop()
    if (node === undefined || !defaultTreeAdapter.isElementNode(node)) continue
    pairAbbrs(node, constructs, matched)
    pending.push(...node.childNodes)
  }
}

const ALERT_KINDS: Record<string, string> = { NOTE: 'note', TIP: 'tip', IMPORTANT: 'info', WARNING: 'warning', CAUTION: 'danger' }
const ALERT = /^>[ \t]*\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]([ \t]*)(?:\r?\n|\r|$)/u
const ALERT_CONTAINERS = new Set(['blockQuote', 'listOrdered', 'listUnordered', 'listItem', 'directiveContainer',
  'gfmFootnoteDefinition'])

/** Keep the source escape evidence of definition-shaped lines before micromark decodes it. */
interface FoldedCodeSpan { start: number, end: number, source: string }

function codeSpanPart(kind: string, token: Token, input: string, lineStart: boolean): string | undefined {
  if (kind !== 'enter') return undefined
  if (token.type === 'codeTextData' || token.type === 'codeTextPadding') {
    const value = input.slice(token.start.offset, token.end.offset)
    return lineStart ? value.replace(/^[ \t]+/u, '') : value
  }
  return token.type === 'lineEnding' ? ' ' : undefined
}

function codeSpanLineEndings(events: readonly Event[], input: string): FoldedCodeSpan[] {
  const spans: FoldedCodeSpan[] = []
  let current: { start: number, end: number, fence: string, parts: string[], lineEnded: boolean } | undefined
  for (const [kind, token] of events) {
    if (kind === 'enter' && token.type === 'codeText') {
      const start = token.start.offset
      const end = token.end.offset
      if (!/[\r\n]/u.test(input.slice(start, end))) continue
      const fence = /^`+/u.exec(input.slice(start, end))?.[0] ?? '`'
      current = { start, end, fence, parts: [], lineEnded: false }
      continue
    }
    if (current === undefined) continue
    if (kind === 'exit' && token.type === 'codeText') {
      spans.push({ start: current.start, end: current.end,
        source: `${current.fence}${current.parts.join('')}${current.fence}` })
      current = undefined
      continue
    }
    const part = codeSpanPart(kind, token, input, current.lineEnded)
    if (part === undefined) continue
    current.lineEnded = kind === 'enter' && token.type === 'lineEnding'
    current.parts.push(part)
  }
  return spans
}

function paragraphWithFoldedCode(input: string, start: number, end: number, spans: readonly FoldedCodeSpan[],
  cursor: { at: number }): string {
  while (cursor.at < spans.length && spans[cursor.at]!.end <= start) cursor.at++
  let at = start
  let result = ''
  for (let i = cursor.at; i < spans.length && spans[i]!.start < end; i++) {
    const code = spans[i]!
    result += input.slice(at, code.start) + code.source
    at = code.end
  }
  return result + input.slice(at, end)
}

/** The input range of each paragraph line; a folded code span holds no line break. */
function paragraphLineOffsets(input: string, start: number, end: number, spans: readonly FoldedCodeSpan[],
  from: number): [number, number][] {
  const offsets: [number, number][] = []
  let lineStart = start
  let span = from
  for (let at = start; at < end; at++) {
    while (span < spans.length && spans[span]!.end <= at) span++
    if (span < spans.length && spans[span]!.start <= at) { at = spans[span]!.end - 1; continue }
    const char = input[at]
    if (char !== '\n' && char !== '\r') continue
    offsets.push([lineStart, at])
    if (char === '\r' && input[at + 1] === '\n') at++
    lineStart = at + 1
  }
  offsets.push([lineStart, end])
  return offsets
}

function abbreviationParagraphs(events: readonly Event[], input: string): AbbreviationParagraph[] {
  const found: AbbreviationParagraph[] = []
  const spans = codeSpanLineEndings(events, input)
  const cursor = { at: 0 }
  for (const [kind, token] of events) {
    if (kind !== 'enter' || token.type !== 'paragraph') continue
    const source = paragraphWithFoldedCode(input, token.start.offset, token.end.offset, spans, cursor)
    let offsets: [number, number][] | undefined
    const lines = source.split(/\r\n?|\n/u).map((line, index) => {
      const content = line.replace(/^(?:[ \t]*>[ \t]?)*[ \t]*/u, '')
      const match = /^(\\)?(\*\[[^\]\r\n]+\]:[^\r\n]*)$/u.exec(content)
      if (match === null) return undefined
      const raw = match[2]!.trimEnd()
      offsets ??= paragraphLineOffsets(input, token.start.offset, token.end.offset, spans, cursor.at)
      const [start, end] = offsets[index]!
      return { value: decodedGfmText(raw), raw, authored: match[1] === undefined, start, end }
    })
    if (lines.some(line => line !== undefined)) found.push({ lines })
  }
  return found
}

/** Decode character references as the HTML bridge does, without treating source angle brackets as elements. */
function decodedGfmText(value: string): string {
  const escaped = value.replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const span = parseHtmlFragment(`<span>${escaped}</span>`).childNodes[0]
  return span !== undefined && defaultTreeAdapter.isElementNode(span)
    ? span.childNodes.filter(defaultTreeAdapter.isTextNode).map(node => node.value).join('') : value
}

function authoredAlertMarker(source: string): boolean {
  const match = ALERT.exec(source)
  return match !== null && !match[1]!.endsWith('  ')
}

function recordMarkdownEvidence(sink: Sink, format: 'markdown' | 'gfm', events: readonly Event[], input: string,
  collectAssessments = false): void {
  if (format === 'gfm') {
    if (input.includes('>')) sink.alertQuotes = alertQuotes(events, input, collectAssessments ? sink : undefined)
    else {
      sink.alertQuotes = []
      if (collectAssessments) collectGfmAssessments(events, format, sink, input)
    }
  }
  if (input.includes('*[') && (sink.abbreviations ?? format === 'gfm')) sink.abbreviationParagraphs = abbreviationParagraphs(events, input)
  if (sink.constructs !== undefined) sink.constructs = markdownConstructs(events, input)
}

function recordGfmReferences(sink: Sink, format: 'markdown' | 'gfm', events: readonly Event[], input: string,
  enableMath: boolean): void {
  // CommonMark has no notes, so only a definition, an autolink or an empty title changes what the scan restores.
  const scan = format === 'gfm' ? input.includes('[') : input.includes(']:') || /""|''|\(\)/u.test(input)
  if (scan || input.includes('<')) {
    sink.references = gfmReferences(events, input, enableMath, format === 'gfm')
  }
}

function recordTableReferences(sink: Sink, prepared: MarkdownEvents, enableMath: boolean): void {
  if (prepared.linkRows.length === 0 || sink.references === undefined) return
  const cells = gfmReferences(prepared.events, prepared.source, enableMath)
  sink.references = withTableMedia(sink.references, cells, prepared.linkRows, prepared.originalOffset)
}

function recordSemanticTags(sink: Sink, format: 'markdown' | 'gfm', source: string, events: readonly Event[]): void {
  if (format === 'gfm' && source.includes('<')) sink.semanticTags = pairedSemanticTags(events, source)
}

function alertQuotes(events: readonly Event[], input: string, sink?: Sink): { topLevel: boolean, eligible: boolean }[] {
  const matches: { topLevel: boolean, eligible: boolean }[] = []
  let depth = 0
  const state: GfmAssessmentState = { definition: undefined, paragraph: undefined }
  for (const [kind, token] of events) {
    if (sink !== undefined && GFM_ASSESSMENT_TYPES.has(token.type)) recordGfmAssessmentEvent(kind, token, sink, input, state)
    if (!ALERT_CONTAINERS.has(token.type)) continue
    if (kind === 'exit') { depth--; continue }
    if (token.type === 'blockQuote') {
      const source = input.slice(token.start.offset, token.end.offset)
      const topLevel = depth === 0
      matches.push({ topLevel, eligible: topLevel && authoredAlertMarker(source) && source.split(/\r\n?|\n/u).slice(1)
        .some(line => line.replace(/^[ \t]*>[ \t]?/u, '').trim() !== '') })
    }
    depth++
  }
  return matches
}

function recordGfmAssessmentEvent(kind: Event[0], token: Token, sink: Sink, source: string,
  state: GfmAssessmentState): void {
  if (kind === 'exit') {
    if (token.type === 'definition') state.definition = undefined
    if (token.type === 'paragraph') state.paragraph = undefined
    return
  }
  addGfmAssessment(token, sink, source, state)
}

/** The alert kind of a quote whose first line is `[!KIND]` alone, and the text node that holds the marker. */
function alertOf(node: Html.Element):
  { kind: string, first: Html.Element, lead: Html.TextNode, marker: string } | undefined {
  if (node.tagName !== 'blockquote' || node.attrs.length > 0) return undefined
  const first = node.childNodes.find(child => !(defaultTreeAdapter.isTextNode(child) && child.value.trim() === ''))
  if (first === undefined || !defaultTreeAdapter.isElementNode(first) || first.tagName !== 'p') return undefined
  const lead = first.childNodes[0]
  if (lead === undefined || !defaultTreeAdapter.isTextNode(lead)) return undefined
  const match = /^\[!([A-Z]+)\](?:\n|$)/u.exec(lead.value)
  const kind = match?.[1] === undefined ? undefined : ALERT_KINDS[match[1]]
  return match === null || kind === undefined ? undefined : { kind, first, lead, marker: match[0] }
}

/** A GitHub alert is the admonition the 0.1 importer made of it (C2-A-066). */
function githubAlerts(nodes: Html.ChildNode[], eligible: readonly boolean[]): boolean[] {
  const pending = [...nodes].reverse()
  const converted: boolean[] = []
  while (pending.length > 0) {
    const node = pending.pop()
    if (node === undefined || !defaultTreeAdapter.isElementNode(node)) continue
    pending.push(...defaultTreeAdapter.getChildNodes(node).slice().reverse())
    if (node.tagName !== 'blockquote' || node.parentNode?.nodeName !== '#document-fragment') continue
    const index = converted.push(false) - 1
    if (eligible[index] !== true) continue
    const alert = alertOf(node)
    if (alert === undefined) continue
    alert.lead.value = alert.lead.value.slice(alert.marker.length)
    if (alert.lead.value === '') alert.first.childNodes.shift()
    if (alert.first.childNodes.every(child => defaultTreeAdapter.isTextNode(child) && child.value.trim() === '')) {
      node.childNodes.splice(node.childNodes.indexOf(alert.first), 1)
    }
    node.tagName = 'aside'
    node.nodeName = 'aside'
    node.attrs.push({ name: 'class', value: `admonition ${alert.kind}` })
    converted[index] = true
  }
  return converted
}

/** GFM points each note reference at the label heading of the notes, which C2-M-061 drops; the pointer goes with it. */
function dropNoteLabelPointers(nodes: Html.ChildNode[]): void {
  const pending = [...nodes]
  while (pending.length > 0) {
    const node = pending.pop()
    if (node === undefined || !defaultTreeAdapter.isElementNode(node)) continue
    pending.push(...defaultTreeAdapter.getChildNodes(node))
    if (node.tagName === 'a' && node.attrs.some(entry => entry.name === 'data-footnote-ref')) {
      node.attrs = node.attrs.filter(entry => !(entry.name === 'aria-describedby' && entry.value === 'footnote-label'))
    }
  }
}

/** GFM's HTML without the tag filter: raw HTML stays raw in the tree, and the render decides what reaches the output. */
/** Container directives only: text and leaf directives would claim ordinary prose such as `10:30` (CommonMark has none). */
function containerDirectives(): Extension {
  const flow = directive().flow?.[58]
  const constructs = (Array.isArray(flow) ? flow : flow === undefined ? [] : [flow])
    // The container construct is the only concrete one; the package does not export the constructs by name.
    .filter(construct => construct.concrete === true)
  return { flow: { 58: constructs } }
}

/**
 * micromark 4.0.3 reads every line below an open flow construct as an interruption, so a list after indented code has
 * to start at 1 and cannot be empty. CommonMark 0.31 sets those conditions only for a list that interrupts a paragraph.
 * The document reads `_gfmTableDynamicInterruptHack` on the flow as "this construct is not interrupted"; indented code
 * sets it while it is open.
 */
function indentedCodeDoesNotInterrupt(): Extension {
  const entry = parseMarkdown().constructs.flowInitial?.[32]
  const code = Array.isArray(entry) ? entry[0] : entry
  if (code?.tokenize === undefined) return {}
  const codeIndented: Construct = { ...code, tokenize(effects, ok, nok) {
    const done = (next: State): State => (value) => {
      this._gfmTableDynamicInterruptHack = false
      return next(value)
    }
    this._gfmTableDynamicInterruptHack = true
    return code.tokenize.call(this, effects, done(ok), done(nok))
  } }
  return { flowInitial: { [-2]: codeIndented, [-1]: codeIndented, 32: codeIndented } }
}

/**
 * micromark 4.0.3 lets an ordered list interrupt a paragraph only when its number is the single digit `1`; CommonMark
 * asks for start number 1, so `01.` and `001)` interrupt too. This construct runs before the core list on `0`: it
 * checks the run is zeros then `1`, then lets the core list read the number as if not interrupting, and restores the
 * interrupt flag at the marker so an empty item still cannot interrupt.
 */
function zeroPaddedListStart(): Extension {
  const entry = parseMarkdown().constructs.document?.[48]
  const list = Array.isArray(entry) ? entry[0] : entry
  if (list?.tokenize === undefined) return {}
  const paddedOne: Construct = { partial: true, tokenize(effects, ok, nok) {
    const zeros: State = (code) => code === 48 ? (effects.consume(code), zeros) : code === 49 ? (effects.consume(code), marker) : nok(code)
    const marker: State = (code) => {
      if (code !== 41 && code !== 46) return nok(code)
      effects.exit('listItemValue')
      return ok(code)
    }
    return (code) => {
      effects.enter('listItemValue')
      return zeros(code)
    }
  } }
  const padded: Construct = { ...list, tokenize(effects, ok, nok) {
    const interrupt = this.interrupt
    if (!interrupt) return nok
    const restore = (next: State): State => (code) => {
      this.interrupt = interrupt
      return next(code)
    }
    const exit = effects.exit
    const wrapped = { ...effects, exit: (type: Parameters<typeof exit>[0]) => {
      const token = exit(type)
      if (type === 'listItemMarker') this.interrupt = interrupt
      return token
    } }
    const start = (code: Parameters<State>[0]) => {
      this.interrupt = false
      return list.tokenize.call(this, wrapped, restore(ok), restore(nok))(code)
    }
    return effects.check(paddedOne, start, nok)
  } }
  return { document: { 48: padded } }
}

const CONTINUED_OVER_BLANKS = new Set(['listOrdered', 'listUnordered', 'gfmFootnoteDefinition'])
const CONTAINERS = new Set([...CONTINUED_OVER_BLANKS, 'blockQuote'])

/**
 * micromark 4.0.3 ends an unclosed fence in a container with one line ending of its own, which doubles the last one
 * when the code's text already holds it. The line endings the code is owed past its text, read from the events after it:
 * one for a last line of quote markers only, or for text that ends inside a line, and one per blank line a closing list
 * or note held.
 */
function owedLineEndings(events: Event[], exit: number, token: Token, text: string): number {
  if (endsOnQuoteMarkers(events, exit + 1)) return 1
  if (!/[\n\r]/u.test(text)) return 0
  if (!/[\n\r]$/u.test(text) || token.end.column > 1) return 1
  let continued = false
  let blanks = 0
  for (let index = exit + 1; index < events.length; index++) {
    const [kind, next] = events[index]!
    if (kind === 'exit' && CONTAINERS.has(next.type)) {
      continued ||= CONTINUED_OVER_BLANKS.has(next.type)
    } else if (next.type === 'lineEnding' && next.start.column === 1) {
      if (kind === 'enter') blanks++
    } else {
      break
    }
  }
  return continued ? blanks : 0
}

function endsOnQuoteMarkers(events: Event[], start: number): boolean {
  let index = start
  let markers = 0
  const prefixAt = (at: number): string | undefined => {
    const event = events[at]
    return event?.[0] === 'enter' && /^(?:blockQuotePrefix|linePrefix)$/u.test(event[1].type) ? event[1].type : undefined
  }
  for (let type = prefixAt(index); type !== undefined; type = prefixAt(index)) {
    while (index < events.length && !(events[index]![0] === 'exit' && events[index]![1].type === type)) index++
    index++
    if (type === 'blockQuotePrefix') markers++
  }
  if (markers === 0 || index >= events.length) return false
  for (; index < events.length; index++) {
    if (events[index]![0] !== 'exit' || !CONTAINERS.has(events[index]![1].type)) return false
  }
  return true
}

/** micromark's own exit of fenced code, with the line endings of an unclosed fence in a container counted. */
function unclosedFenceLineEndings(events: Event[]): HtmlExtension {
  const owed = new Map<Token, number>()
  let depth = 0
  events.forEach(([kind, token, context], index) => {
    if (CONTAINERS.has(token.type)) depth += kind === 'enter' ? 1 : -1
    if (kind === 'exit' && token.type === 'codeFenced' && depth > 0) {
      owed.set(token, owedLineEndings(events, index, token, context.sliceSerialize(token)))
    }
  })
  return { exit: { codeFenced(token) {
    const count = this.getData('fencesCount')
    const unclosed = count !== undefined && count < 2
    if (unclosed) this.raw('\n'.repeat(owed.get(token) ?? 0))
    if (this.getData('flowCodeSeenData')) this.lineEndingIfNeeded()
    this.tag('</code></pre>')
    if (unclosed) this.lineEndingIfNeeded()
    this.setData('flowCodeSeenData')
    this.setData('fencesCount')
    this.setData('slurpOneLineEnding')
  } } }
}

/** The 0.1 GFM import keeps two trailing spaces after a tab as a hard break in a paragraph. */
function tabbedTrailingBreaks(events: readonly Event[]): HtmlExtension {
  const breaks = new Set<Token>()
  let paragraph = 0
  events.forEach(([kind, token, context], index) => {
    if (token.type === 'paragraph') paragraph += kind === 'enter' ? 1 : -1
    if (paragraph === 0 || kind !== 'exit' || token.type !== 'lineSuffix') return
    const next = events[index + 1]
    if (next?.[0] === 'enter' && next[1].type === 'lineEnding' && /\t[ \t]* {2,}$/u.test(context.sliceSerialize(token))) {
      breaks.add(token)
    }
  })
  return { exit: { lineSuffix(token) {
    if (!breaks.has(token)) return
    this.raw(this.sliceSerialize(token).replace(/ {2,}$/u, ''))
    this.tag('<br />')
  } } }
}

/** micromark renders only the notes that have a call; the import keeps the others too. */
function allFootnotesHtml(): HtmlExtension {
  const html = gfmFootnoteHtml()
  return { ...html, exit: { ...html.exit, null() {
    const calls = this.getData('gfmFootnoteCallOrder') ?? []
    const counts = this.getData('gfmFootnoteCallCounts') ?? {}
    for (const id of Object.keys(this.getData('gfmFootnoteDefinitions') ?? {})) {
      if (Object.hasOwn(counts, id)) continue
      calls.push(id)
      counts[id] = 1
    }
    this.setData('gfmFootnoteCallOrder', calls)
    this.setData('gfmFootnoteCallCounts', counts)
    html.exit?.null?.call(this)
  } } }
}

function markedGfmTasks(): HtmlExtension {
  return {
    enter: { taskListCheck(this: CompileContext) { this.tag('<input data-carve-import-task="" type="checkbox" disabled="" ') } },
    exit: gfmTaskListItemHtml().exit,
  }
}

function tableUrlOriginal(sink: Sink): (token: Token) => string | undefined {
  return token => {
    const line = token.start.line
    const at = sink.tableUrlUses?.get(line) ?? 0
    sink.tableUrlUses?.set(line, at + 1)
    return sink.tableUrls?.get(line)?.[at]
  }
}

function gfmHtml(input: string, table: boolean): HtmlExtension[] {
  return [...(hasGfmLiteralUrlStart(input) ? [gfmAutolinkLiteralHtml()] : []),
    ...(input.includes('[^') ? [allFootnotesHtml()] : []),
    ...(input.includes('~') ? [gfmStrikethroughHtml()] : []),
    ...(table ? [gfmTableHtml()] : []),
    ...(input.includes('[') ? [markedGfmTasks()] : [])]
}

interface RecoveredDestinations { source: string, originalOffset: (at: number) => number }

function recoverySpace(char: string | undefined): boolean {
  return char === ' ' || char === '\t' || char === '\n' || char === '\r'
}

function afterSpaces(input: string, at: number): number {
  while (recoverySpace(input[at])) at++
  return at
}

// CommonMark escapes only ASCII punctuation; `\ ` ends a destination at its space, as in 0.1.17.
const ESCAPABLE = /[!-/:-@[-`{-~]/u

function destinationOpeners(input: string, at: number): { open: number[], end: number } {
  const open: number[] = []
  let end = afterSpaces(input, at + 2)
  for (; end < input.length; end++) {
    const char = input[end]
    if (char === '\\' && ESCAPABLE.test(input[end + 1] ?? '')) { end++; continue }
    if (char === '(') open.push(end)
    else if (char === ')') {
      if (open.length === 0) break
      open.pop()
    } else if (recoverySpace(char)) break
  }
  return { open, end }
}

function closesAfterTitle(input: string, end: number, failedUntil: Map<string, number>): boolean {
  let at = afterSpaces(input, end)
  const quote = input[at]
  if (quote === ')') return true
  if (quote !== '"' && quote !== "'" && quote !== '(') return false
  at++
  const close = quote === '(' ? ')' : quote
  if (at < (failedUntil.get(close) ?? 0)) return false
  while (at < input.length && input[at] !== close) {
    if (input[at] === '\\') at++
    at++
  }
  const closes = input[at] === close && input[afterSpaces(input, at + 1)] === ')'
  if (!closes) failedUntil.set(close, at)
  return closes
}

/** An angle destination is never recovered; one whose link fails hides no later link, as in 0.1.17. */
function angleEnd(input: string, start: number): number | undefined {
  for (let at = start + 1; at < input.length; at++) {
    const char = input[at]
    if (char === '>') return at + 1
    if (char === '<' || char === '\n' || char === '\r') return undefined
    if (char === '\\') at++
  }
  return undefined
}

// Angle tails start further right than the titles of the candidates inside them, so they keep their own failed spans.
interface FailedTitles { bare: Map<string, number>, angle: Map<string, number> }

function angleCloses(input: string, angle: number, failed: Map<string, number>): boolean {
  if (input[angle] === ')') return true
  return recoverySpace(input[angle]) && closesAfterTitle(input, angle, failed)
}

function recoveryAt(input: string, candidate: LinkCandidate, failed: FailedTitles):
  { open: number[], end: number } {
  if (!candidate.eligible) return { open: [], end: candidate.at + 2 }
  const start = afterSpaces(input, candidate.at + 2)
  if (input[start] === '<') {
    const angle = angleEnd(input, start)
    return { open: [], end: angle !== undefined && angleCloses(input, angle, failed.angle) ? angle : candidate.at + 2 }
  }
  const { open, end } = destinationOpeners(input, candidate.at)
  if (open.length === 0 || end === input.length || input[end] === ')') return { open: [], end }
  return { open: closesAfterTitle(input, end, failed.bare) ? open : [], end }
}

function recoveredSource(input: string, insert: number[]): RecoveredDestinations {
  insert.sort((a, b) => a - b)
  const unique = insert.filter((at, index) => index === 0 || at !== insert[index - 1])
  let source = ''
  let start = 0
  const placed: number[] = []
  for (const at of unique) {
    source += `${input.slice(start, at)}\\`
    placed.push(source.length - 1)
    start = at
  }
  source += input.slice(start)
  return { source, originalOffset: at => {
    let low = 0
    let high = placed.length
    while (low < high) {
      const mid = (low + high) >>> 1
      if (placed[mid]! < at) low = mid + 1
      else high = mid
    }
    return at - low
  } }
}

/** Escape unmatched destination openers before a title, so micromark reads the 0.1 recovery. */
function recoverNativeDestinations(input: string, events: readonly Event[]): RecoveredDestinations | undefined {
  if (!nativeCandidate(input)) return undefined
  const insert: number[] = []
  let scannedEnd = 0
  // An unclosed title can cover many later candidates on one line. Remember failed spans by closing character.
  const failedTitleUntil: FailedTitles = { bare: new Map(), angle: new Map() }
  for (const candidate of linkCandidates(input, events)) {
    if (candidate.at < scannedEnd) continue
    const result = recoveryAt(input, candidate, failedTitleUntil)
    scannedEnd = Math.max(candidate.at + 2, result.end)
    insert.push(...result.open)
  }
  return insert.length === 0 ? undefined : recoveredSource(input, insert)
}

function nativeCandidate(input: string): boolean {
  let at = input.indexOf('](')
  while (at >= 0) {
    let end = at + 2
    for (; end < input.length; end++) {
      const char = input[end]
      if (char === '\\') { end++; continue }
      if (char === '(') return true
      if (char === ')') break
    }
    at = input.indexOf('](', end + 1)
  }
  return false
}

/**
 * micromark-extension-frontmatter 2.0.0 tries an opening fence as a concrete construct up to the end of the input, so an
 * unclosed `---` on the first line kept the document from opening any list or quote. It runs only on a closed one.
 */
const CLOSED_FRONTMATTER = /^\uFEFF?(---|\+\+\+)[ \t]*(?:\r\n?|\n)(?:[^\n\r]*(?:\r\n?|\n))*?\1[ \t]*(?:\r\n?|\n|$)/u
const YAML_MAPPING_KEY = /^(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s\-[{"'#][^:\r\n]*):(?:[ \t]|$)/u

/** The three typed openers supported by 0.1 Markdown import, closed by a bare `---`. */
const TYPED_FRONTMATTER = /^\uFEFF?(--- ?(yaml|toml|json))[ \t]*(?:\r\n?|\n)(?:[^\n\r]*(?:\r\n?|\n))*?---[ \t]*(?:\r\n?|\n|$)/u

function frontmatterExtension(input: string, typed: RegExpExecArray | null): Extension[] {
  if (typed !== null) return [frontmatter([{ type: 'yaml', fence: { open: typed[1]!, close: '---' } }])]
  return closedFrontmatter(input) ? [frontmatter(['yaml', 'toml'])] : []
}

function frontmatterBodyStart(input: string): number {
  let at = (input.charCodeAt(0) === 0xFEFF ? 1 : 0) + 3
  while (input[at] === ' ' || input[at] === '\t') at++
  if (input[at] === '\r') at++
  if (input[at] === '\n') at++
  return at
}

/** The #2799 shape test applies to an ambiguous bare dash fence, never to an explicit format. */
function closedFrontmatter(input: string): boolean {
  if (!CLOSED_FRONTMATTER.test(input)) return false
  if (input.startsWith('+++', input.charCodeAt(0) === 0xFEFF ? 1 : 0)) return true
  let at = frontmatterBodyStart(input)
  while (at < input.length) {
    let end = at
    while (end < input.length && input[end] !== '\r' && input[end] !== '\n') end++
    const line = input.slice(at, end)
    if (/^---[ \t]*$/u.test(line)) return false
    if (line.trim() === '' || line.trimStart().startsWith('#')) {
      at = end + (input[end] === '\r' && input[end + 1] === '\n' ? 2 : 1)
      continue
    }
    return YAML_MAPPING_KEY.test(line)
  }
  return false
}

function markDeniedDefinition(definition: ImportResult['diagnostics'][number] | undefined, token: Token, source: string): void {
  if (definition === undefined || token.type !== 'definitionDestinationString' ||
    isUrlAllowed(decodeString(source.slice(token.start.offset, token.end.offset)))) return
  definition.severity = 'warning'
  definition.fidelity = 'dropped'
  definition.message = 'Denied URL scheme in reference definition'
}

interface GfmAssessmentState {
  definition: ImportResult['diagnostics'][number] | undefined
  paragraph: ImportResult['diagnostics'][number] | undefined
}

function addGfmAssessment(token: Token, sink: Sink, source: string, state: GfmAssessmentState,
  sourceLine?: (token: Token) => number): void {
  const assessment = gfmAssessment(token, token.start.line)
  if (assessment !== undefined) {
    if (sourceLine !== undefined) assessment.sourceLine = sourceLine(token)
    sink.assessments?.push(assessment)
    if (token.type === 'paragraph') state.paragraph = assessment
    else if (state.paragraph !== undefined) sink.paragraphParents?.set(assessment, state.paragraph)
  }
  if (token.type === 'definition') state.definition = assessment
  markDeniedDefinition(state.definition, token, source)
}

function collectGfmAssessments(events: readonly Event[], format: 'markdown' | 'gfm', sink: Sink,
  source: string, sourceLine?: (token: Token) => number): void {
  if (format !== 'gfm') return
  const state: GfmAssessmentState = { definition: undefined, paragraph: undefined }
  for (const [kind, token] of events) {
    if (kind === 'exit') {
      if (token.type === 'definition') state.definition = undefined
      if (token.type === 'paragraph') state.paragraph = undefined
      continue
    }
    if (GFM_ASSESSMENT_TYPES.has(token.type)) addGfmAssessment(token, sink, source, state, sourceLine)
  }
}

function parsedEvents(input: string, options: Options): Event[] {
  return postprocess(parseLinear(options, input.includes('[')).document().write(preprocess()(input, undefined, true)))
}

function lineAtSourceOffset(input: string): (offset: number) => number {
  const starts = [0]
  for (let at = 0; at < input.length; at++) {
    if (input[at] === '\r') { if (input[at + 1] === '\n') at++; starts.push(at + 1) }
    else if (input[at] === '\n') starts.push(at + 1)
  }
  return offset => {
    let low = 0
    let high = starts.length
    while (low + 1 < high) {
      const middle = (low + high) >>> 1
      if (starts[middle]! <= offset) low = middle
      else high = middle
    }
    return low + 1
  }
}

function quoteCappedEvents(input: string, events: Event[], options: Options): {
  source: string, events: Event[], originalOffset: (at: number) => number, transformed: boolean
} {
  const capped = cappedGfmQuotes(input, events)
  return capped === undefined
    ? { source: input, events, originalOffset: at => at, transformed: false }
    : { source: capped.source, events: parsedEvents(capped.source, options),
      originalOffset: capped.originalOffset, transformed: true }
}

function markdownRecovery(input: string, format: 'markdown' | 'gfm', options: Options, parsed?: Event[]):
  { source: string, events: Event[], originalOffset: (at: number) => number,
    transformed: boolean, shortcutStarts: Set<number> } {
  const original = parsed ?? parsedEvents(input, options)
  if (format !== 'gfm') return { source: input, events: original, originalOffset: at => at,
    transformed: false, shortcutStarts: new Set() }
  const shortcut = gfmShortcutFollowers(input, original)
  const capped = quoteCappedEvents(shortcut.input,
    shortcut.input === input ? original : parsedEvents(shortcut.input, options), options)
  const cappedSource = capped.source
  const cappedEvents = capped.events
  const native = recoverNativeDestinations(cappedSource, cappedEvents)
  const source = native?.source ?? cappedSource
  const events = native === undefined ? cappedEvents : parsedEvents(source, options)
  const toCapped = (at: number): number => native?.originalOffset(at) ?? at
  return { source, events, originalOffset: at => shortcut.originalOffset(capped.originalOffset(toCapped(at))),
    transformed: capped.transformed || shortcut.input !== input, shortcutStarts: shortcut.starts }
}

interface MarkdownEvents {
  source: string
  events: Event[]
  evidence: Event[]
  /** The parse of the unchanged input, if there is one beside `events`. */
  original: Event[] | undefined
  /** The table rows whose references only `events` resolves. */
  linkRows: TableLinks['rows']
  originalOffset: (at: number) => number
  transformed: boolean
  recovered: boolean
  shortcutStarts: Set<number>
  shortcutOffset: (at: number) => number
}

interface TablePrepared {
  source: string
  originalOffset: (at: number) => number
  links: TableLinks
  split: boolean
  footnotes: Map<string, string> | undefined
  /** The parse of the input, where a table pass needed one. */
  parsed: Event[] | undefined
}

function tablePrepared(input: string, format: 'markdown' | 'gfm', options: Options): TablePrepared {
  const unchanged = { input, originalOffset: (at: number): number => at }
  if (format !== 'gfm' || !input.includes('\\|')) {
    return { ...unchanged, source: input, links: { ...unchanged, rows: [] }, split: false, footnotes: undefined, parsed: undefined }
  }
  let parsed = /`{3}|~{3}| {4}|\t/u.test(input) ? parsedEvents(input, options) : undefined
  // Every pass keeps the lines, so all read the same code lines.
  const codeLines = codeBlockLines(parsed ?? [])
  const definitions = input.includes(']:')
  const links = definitions ? gfmTableLinks(input, codeLines, () => parsed ??= parsedEvents(input, options))
    : { ...unchanged, rows: [] }
  const split = gfmTablePipeEscapes(links.input, codeLines)
  const labels = definitions && split.input.includes('\\|')
    ? gfmTableLabels(split.input, codeLines, () => parsedEvents(split.input, options)) : undefined
  return { source: labels?.input ?? split.input, links, split: split.input !== links.input, footnotes: labels?.footnotes, parsed,
    originalOffset: at => links.originalOffset(split.originalOffset(labels?.originalOffset(at) ?? at)) }
}

function prepareMarkdownEvents(input: string, format: 'markdown' | 'gfm', options: Options, sink: Sink): MarkdownEvents {
  const table = tablePrepared(input, format, options)
  const original = table.source === input ? undefined : table.parsed
  const recovered = markdownRecovery(table.source, format, options, table.source === input ? table.parsed : undefined)
  const { source, events, transformed } = recovered
  const originalOffset = (at: number): number => table.originalOffset(recovered.originalOffset(at))
  if (format === 'gfm') { sink.gfmEvents = events; sink.gfmSource = source }
  const evidence = source !== input && (sink.constructs !== undefined || input.includes('>') || input.includes('*[')
    || input.includes('`') || input.includes('http'))
    ? original ?? parsedEvents(input, options) : events
  if (table.footnotes !== undefined) sink.tableFootnotes = table.footnotes
  return { source, events, evidence, original, linkRows: table.links.rows, originalOffset,
    shortcutStarts: recovered.shortcutStarts, shortcutOffset: recovered.originalOffset,
    transformed: transformed || table.split, recovered: transformed }
}

function recordPreparedMarkdownEvidence(input: string, format: 'markdown' | 'gfm', sink: Sink, prepared: MarkdownEvents): void {
  const { source, events, evidence, originalOffset, transformed } = prepared
  const fused = format === 'gfm' && evidence === events && source === input && !transformed
  recordMarkdownEvidence(sink, format, evidence, input, fused)
  const lineAt = transformed ? lineAtSourceOffset(input) : undefined
  const sourceLine = lineAt === undefined ? undefined : (token: Token): number => lineAt(originalOffset(token.start.offset))
  if (!fused) collectGfmAssessments(events, format, sink, source, sourceLine)
  if (sink.constructs !== undefined) sink.constructs = markdownConstructs(events, source, originalOffset)
}

/** A construct cannot tokenize if its required source marker is absent. */
function hasGfmLiteralUrlStart(input: string): boolean {
  return /https?:\/\/|www\.|@/iu.test(input)
}

function hasGfmMediaStart(input: string): boolean {
  return input.includes('[') || input.includes('<') || hasGfmLiteralUrlStart(input)
}

/** A fragment fixup can only change a link whose HTML href starts with a hash or a character reference for one. */
function hasFragmentHref(html: string): boolean {
  if (!html.includes('#') && !html.includes('&')) return false
  return /(?:^|[^A-Za-z0-9_-])href\s*=\s*['"]?[#&]/iu.test(html)
}

function hasGfmTableMarker(input: string): boolean {
  // Without a pipe, an alignment colon distinguishes a table delimiter from a setext heading, even in a container.
  return input.includes('|') || /:-+|-+:/u.test(input)
}

function gfmSyntax(input: string, table: boolean): Extension[] {
  const extensions: Extension[] = []
  const literalUrl = hasGfmLiteralUrlStart(input)
  const controlUrl = gfmControlUrl(input)
  if (controlUrl !== undefined) extensions.push(controlUrl)
  if (literalUrl) extensions.push(gfmAutolinkLiteral())
  if (input.includes('[^')) extensions.push(gfmNotes())
  if (input.includes('~')) extensions.push(gfmStrikethrough())
  if (table) extensions.push(gfmTable())
  if (input.includes('[')) extensions.push(gfmTaskListItem())
  if (input.includes('~')) extensions.push(gfmStrikeFlanks())
  if (literalUrl) extensions.push(gfmAutolinkTail())
  return extensions
}

function markdownSyntax(input: string, format: 'markdown' | 'gfm', enableMath: boolean,
  typed: RegExpExecArray | null, table: boolean, sink: Sink): Extension[] {
  return [...frontmatterExtension(input, typed),
    ...(enableMath ? [dollarMath()] : []), ...(sink.passThrough ? passThroughSyntax(sink.passThrough) : []),
    ...(input.includes(':::') ? [containerDirectives()] : []),
    ...(/(?: {4}|\t)/u.test(input) ? [indentedCodeDoesNotInterrupt()] : []),
    ...(/0+1[.)]/u.test(input) ? [zeroPaddedListStart()] : []),
    ...(format === 'gfm' ? gfmSyntax(input, table) : [])]
}

function urlHandlers(input: string, format: 'markdown' | 'gfm', sink: Sink): HtmlExtension[] {
  return input.includes('<') || format === 'gfm' && hasGfmLiteralUrlStart(input) ? [gfmTableUrls(tableUrlOriginal(sink))] : []
}

function markdownHtmlHandlers(input: string, format: 'markdown' | 'gfm', sink: Sink, enableMath: boolean,
  highlight: boolean, superscript: boolean, typed: RegExpExecArray | null, table: boolean): HtmlExtension[] {
  return [frontmatterCapture(sink, typed?.[2]),
    ...(input.includes('<') ? [rawHtmlCarrier(sink, format)] : []),
    ...(enableMath ? [dollarMathHtml(escapeHtml)] : []),
    ...(/(?:`{3}|~{3}| {4}|\t)/u.test(input) ? [codeLineEndings()] : []),
    ...(input.includes(':::') ? [directiveHandlers()] : []),
    ...(input.includes('&') ? [commonmarkReferences()] : []),
    ...(highlight || superscript ? [dialectHtml(highlight, superscript)] : []),
    ...(sink.passThrough ? [passThroughHtml()] : []),
    ...(format === 'gfm' ? gfmHtml(input, table) : []),
    ...urlHandlers(input, format, sink),
    // Last, so gfmTableHtml's own codeTextData handler does not replace it.
    codeTextContinuations(table ? gfmTableHtml().exit?.['codeTextData'] : undefined)]
}

/** Install only the dialect extensions the caller selected. */
function markdownOptions(input: string, format: 'markdown' | 'gfm', sink: Sink, enableMath: boolean,
  highlight: boolean, superscript: boolean): Options {
  const typed = TYPED_FRONTMATTER.exec(input)
  const table = format === 'gfm' && hasGfmTableMarker(input)
  return {
    allowDangerousHtml: true,
    allowDangerousProtocol: true,
    extensions: markdownSyntax(input, format, enableMath, typed, table, sink),
    htmlExtensions: markdownHtmlHandlers(input, format, sink, enableMath, highlight, superscript, typed, table),
  }
}

/** The authored text of a token of the prepared parse; table repairs read the slash runs the split removed. */
function authoredText(input: string, prepared: MarkdownEvents): (token: Token) => string {
  return token => input.slice(prepared.originalOffset(token.start.offset), prepared.originalOffset(token.end.offset))
}

function tableUrlEvidence(events: readonly Event[], authored: (token: Token) => string): Map<number, string[]> {
  const urls = new Map<number, string[]>()
  const types = new Set(['literalAutolinkHttp', 'literalAutolinkWww', 'literalAutolinkEmail',
    'autolinkProtocol', 'autolinkEmail'])
  for (const [kind, token] of events) {
    if (kind !== 'exit' || !types.has(token.type)) continue
    const row = urls.get(token.start.line) ?? []
    row.push(authored(token))
    urls.set(token.start.line, row)
  }
  return urls
}

function attachTableUrls(sink: Sink, input: string, prepared: MarkdownEvents, format: 'markdown' | 'gfm'): void {
  if (format !== 'gfm' || !input.includes('\\|') || prepared.source === input) return
  sink.tableUrls = tableUrlEvidence(prepared.events, authoredText(input, prepared))
  sink.tableUrlUses = new Map()
}

/** Task boxes and bare URLs end where cmark-gfm ends them. */
function gfmReachExtensions(source: string, events: readonly Event[], sink: Sink, dialect: boolean): HtmlExtension[] {
  const extensions: HtmlExtension[] = []
  if (source.includes('[^')) extensions.push(noteBoundaryHtml(events, source))
  if (source.includes('[')) extensions.push(scopedGfmTasks(source))
  // The opt-in dialects join and render data tokens themselves, so bare URLs keep micromark's end there.
  const urls = !dialect && hasGfmLiteralUrlStart(source) && (/[^\P{White_Space}\t\n\v\f\r ]/u.test(source)
    || source.includes('\\'))
    ? gfmLiteralUrlSpaces(events, tableUrlOriginal(sink)) : undefined
  if (urls !== undefined) extensions.push(urls)
  return extensions
}

function gfmCompileExtensions(input: string, source: string, events: readonly Event[], sink: Sink,
  dialect: boolean): HtmlExtension[] {
  return [...(input.includes('\t  ') ? [tabbedTrailingBreaks(events)] : []),
    ...gfmReachExtensions(source, events, sink, dialect)]
}

/**
 * A blank line after a list's last content does not make that list loose. Where a quote prefix keeps it inside, the list
 * ends before it, as outside a quote, so the blank line still counts for the list around it.
 */
function terminalListBlanks(events: Event[]): void {
  const suffix = new Set(['lineEnding', 'lineEndingBlank', 'linePrefix', 'blockQuotePrefix',
    'blockQuoteMarker', 'blockQuotePrefixWhitespace'])
  for (let index = 0; index < events.length; index++) {
    const exit = events[index]!
    if (exit[0] !== 'exit' || exit[1].type !== 'listOrdered' && exit[1].type !== 'listUnordered') continue
    let end = index
    for (let at = index - 1; at >= 0 && suffix.has(events[at]![1].type); at--) {
      if (events[at]![0] === 'enter' && events[at]![1].type === 'lineEndingBlank') end = at
    }
    if (end !== index) {
      events.copyWithin(end + 1, end, index)
      events[end] = exit
    } else if (events[index + 1]?.[1].type === 'lineEnding' && endsQuotePrefix(events, index)) {
      events[index + 1]![1].type = 'lineEndingBlank'
    }
  }
}

/** Whether the list exits up to `at` stand on a line that holds only quote prefixes; micromark takes its line ending for a filled one. */
function endsQuotePrefix(events: readonly Event[], at: number): boolean {
  while (events[at]?.[0] === 'exit' && /^list(?:Ordered|Unordered)$/u.test(events[at]![1].type)) at--
  return events[at]?.[0] === 'exit' && events[at]![1].type === 'blockQuotePrefix'
}

function compiledGfmEvents(source: string, events: Event[]): Event[] {
  const flattened = hasGfmMediaStart(source) ? flattenMediaText(events) : events
  return gfmMailtoSchemes(source, linkedTextEmails(source, flattened))
}

function finalizedMarkdownHtml(input: string, format: 'markdown' | 'gfm', prepared: MarkdownEvents, html: string): string {
  return format === 'gfm' ? gfmTableCodeBackslashes(input, prepared.events, authoredText(input, prepared), html) : html
}

function referenceEvents(input: string, prepared: MarkdownEvents, options: Options): Event[] {
  return prepared.source === input ? prepared.evidence : prepared.original ?? parsedEvents(input, options)
}

function recordRecoveredShortcutReferences(sink: Sink, prepared: MarkdownEvents, enableMath: boolean): void {
  if (prepared.shortcutStarts.size === 0 || sink.references === undefined) return
  const recovered = gfmReferences(prepared.events, prepared.source, enableMath)
  sink.references.media.push(...recovered.media.filter(media =>
    prepared.shortcutStarts.has(prepared.shortcutOffset(media.at)))
    .map(media => ({ ...media, at: prepared.originalOffset(media.at) })))
  sink.references.media.sort((a, b) => a.at - b.at)
}

/** Markdown (CommonMark) or GFM to HTML with micromark. */
export function markdownHtml(input: string, format: 'markdown' | 'gfm', sink: Sink, enableMath: boolean,
  highlight = false, superscript = false): string {
  const options = markdownOptions(input, format, sink, enableMath, highlight, superscript)
  const prepared = prepareMarkdownEvents(input, format, options, sink)
  recordPreparedMarkdownEvidence(input, format, sink, prepared)
  recordSemanticTags(sink, format, prepared.source, prepared.events)
  recordGfmReferences(sink, format, referenceEvents(input, prepared, options), input, enableMath)
  recordRecoveredShortcutReferences(sink, prepared, enableMath)
  recordTableReferences(sink, prepared, enableMath)
  const email = format === 'gfm' ? escapedGfmEmails(prepared.source, prepared.events)
    : { extension: undefined, restore: (html: string) => html }
  const preserve = (token: Token): boolean => !prepared.recovered || prepared.source.slice(token.start.offset, token.end.offset)
    === input.slice(prepared.originalOffset(token.start.offset), prepared.originalOffset(token.end.offset))
  const authored = authoredDestinations(prepared.source, prepared.events, authoredText(input, prepared), preserve)
  const compiled = format === 'gfm' ? compiledGfmEvents(prepared.source, authored.events)
    : input.includes('<') ? flattenMediaText(authored.events) : authored.events
  terminalListBlanks(compiled)
  if (enableMath) stripDollarMathFlowIndent(compiled)
  attachTableUrls(sink, input, prepared, format)
  const htmlExtensions = [...options.htmlExtensions ?? [], ...(email.extension === undefined ? [] : [email.extension]),
    ...(/`{3}|~{3}/u.test(input) ? [unclosedFenceLineEndings(compiled)] : []),
    ...(format === 'gfm' ? gfmCompileExtensions(input, prepared.source, compiled, sink, highlight || superscript) : [])]
  const html = email.restore(authored.restore(compile({ ...options, htmlExtensions })(
    highlight || superscript ? joinDialectData(compiled) : compiled)))
  return finalizedMarkdownHtml(input, format, prepared, html)
}

/** The characters the 0.1 importer percent-encoded in a Djot destination; Carve cannot spell whitespace there (C2-I-067). */
const UNSPELLED_DESTINATION = /[\s"<>`]/gu

function encodeDestination(holder: object): void {
  const destination: unknown = Reflect.get(holder, 'destination')
  if (typeof destination === 'string') {
    Reflect.set(holder, 'destination', destination.replace(UNSPELLED_DESTINATION, encodeURIComponent))
  }
}

function encodeReferenceDestinations(references: unknown): void {
  if (references === null || typeof references !== 'object') return
  for (const reference of Object.values(references as Record<string, unknown>)) {
    if (reference !== null && typeof reference === 'object') encodeDestination(reference)
  }
}

/** Percent-encode every link and image destination, inline or from a reference definition, before djot.js renders it. */
function encodeDjotDestinations(root: object): void {
  encodeReferenceDestinations(Reflect.get(root, 'references'))
  encodeReferenceDestinations(Reflect.get(root, 'autoReferences'))
  const pending: unknown[] = [root, ...djotFootnotes(root)]
  while (pending.length > 0) {
    const node = pending.pop()
    if (node === null || typeof node !== 'object') continue
    if ('tag' in node && (node.tag === 'link' || node.tag === 'image')) encodeDestination(node)
    pushDjotChildren(pending, node)
  }
}

/** Match code nodes to their Djot events, and drop generated ids that Carve supplies itself. */
function djotFootnotes(root: object): unknown[] {
  const footnotes: unknown = Reflect.get(root, 'footnotes')
  return footnotes !== null && typeof footnotes === 'object' ? Object.values(footnotes as Record<string, unknown>) : []
}

/** A single final definition already occupies the renderer's terminal note position. */
function singleTerminalDjotNote(input: string): boolean {
  const final = /(?:^|\r?\n)\[\^[^\]\r\n]+\]:[^\r\n]*(?:\r?\n)?$/u.exec(input)
  if (final === null) return false
  return !/\[\^[^\]\r\n]+\]:/u.test(input.slice(0, final.index))
}

/** These stay in the tree without content; an element for any other inline container is dropped when it is empty. */
const DJOT_KEPT_EMPTY: ReadonlySet<unknown> = new Set(['footnote_reference', 'verbatim', 'hard_break',
  'double_quoted', 'single_quoted'])
const DJOT_MATH: ReadonlySet<unknown> = new Set(['inline_math', 'display_math'])
const DJOT_MEDIA: ReadonlySet<unknown> = new Set(['link', 'image'])

/** Attributes the HTML importer maps keep an empty span; the classes of a comment make it an empty comment, which is dropped. */
function emptyDjotSpanSurvives(attributes: Record<string, string> = {}): boolean {
  const classes = Object.entries(attributes).find(([name]) => name.toLowerCase() === 'class')?.[1].trim() ?? ''
  if (/^(?:critic-comment|comment-start)(?!\S)/u.test(classes)) return false
  return Object.entries(attributes).some(([original, value]) => {
    const name = original.toLowerCase()
    return name === 'class' ? classes !== '' : !CARRIERS.has(name) && droppedAttribute(name, value) === undefined
  })
}

function djotLinkHasAllowedDestination(node: object): boolean {
  const destination: unknown = Reflect.get(node, 'destination')
  return typeof destination === 'string' && isUrlAllowed(destination)
}

interface DjotSurvival { claimed: WeakSet<object> | undefined, deniedReferences: ReadonlySet<string>,
  unresolved: ReturnType<typeof unresolvedReferences> | undefined }

function djotMediaSurvives(node: object, survival: DjotSurvival): boolean {
  if (djotLinkHasAllowedDestination(node)) return true
  const reference = Reflect.get(node, 'reference') as unknown
  if (typeof reference === 'string' && !survival.deniedReferences.has(reference)) return true
  if (emptyDjotSpanSurvives(Reflect.get(node, 'attributes') as Record<string, string> | undefined)) return true
  const label = Reflect.get(node, 'children') as unknown
  return Array.isArray(label) && label.some(child => djotInlineSurvives(child, false, survival))
}

/** HTML reads comment spans as plain text; an image alt is not text content of the span. */
function djotCommentTextSurvives(node: Image['children'][number], survival: DjotSurvival): boolean {
  if (node.tag === 'image' || node.tag === 'link') {
    if (unresolvedMediaRendersText(survival.unresolved, node)) return true
    if (node.tag === 'image') return false
  }
  if (node.tag === 'symb' || node.tag === 'non_breaking_space' || node.tag === 'soft_break') return true
  if ('text' in node) return node.text !== ''
  if ('children' in node) return node.children.some(child => djotCommentTextSurvives(child, survival))
  return false
}

function djotCommentHardBreaks(node: Image['children'][number]): number {
  if (node.tag === 'image') return 0
  if (node.tag === 'hard_break') return 1
  return 'children' in node ? node.children.reduce((total, child) => total + djotCommentHardBreaks(child), 0) : 0
}

/** A following inline keeps a hard break from being trimmed as the comment's final inline. */
function djotCommentHasNonfinalBreak(children: Image['children']): boolean {
  let breaks = 0
  for (const child of children) {
    if (breaks > 0) return true
    if (child.tag !== 'image' && 'children' in child && djotCommentHasNonfinalBreak(child.children)) return true
    breaks += djotCommentHardBreaks(child)
  }
  return false
}

function djotSpanSurvives(node: object, survival: DjotSurvival): boolean {
  const attributes = Reflect.get(node, 'attributes') as Record<string, string> | undefined
  const classes = djotAttribute(attributes, 'class')
  const children = Reflect.get(node, 'children') as Image['children'] | undefined
  const first = classes?.trim().split(/\s+/u)[0]
  if (first === 'critic-comment' || first === 'comment-start') {
    if (!Array.isArray(children)) return false
    if (children.some(child => djotCommentTextSurvives(child, survival))) return true
    if (first === 'comment-start') return children.some(child => djotCommentHardBreaks(child) > 0)
    return djotCommentHasNonfinalBreak(children)
  }
  if (emptyDjotSpanSurvives(attributes)) return true
  return !Array.isArray(children) || children.some(child => djotInlineSurvives(child, true, survival))
}

function djotInlineSurvives(node: unknown, nested: boolean, survival: DjotSurvival): boolean {
  if (node === null || typeof node !== 'object') return false
  if (survival.claimed?.has(node)) return false
  const tag = Reflect.get(node, 'tag') as unknown
  if (tag === 'span') return djotSpanSurvives(node, survival)
  if (tag === 'soft_break') return nested
  if (DJOT_MEDIA.has(tag)) return djotMediaSurvives(node, survival)
  if (DJOT_KEPT_EMPTY.has(tag)) return true
  const text = Reflect.get(node, 'text') as unknown
  if (tag === 'str') return nested || /[^ \t\r\n]/u.test(String(text ?? ''))
  if (DJOT_MATH.has(tag)) return text !== ''
  const children = Reflect.get(node, 'children') as unknown
  return !Array.isArray(children) || children.some(child => djotInlineSurvives(child, true, survival))
}

function djotAttribute(attributes: Record<string, string> | undefined, name: string): string | undefined {
  return Object.entries(attributes ?? {}).find(([key]) => key.toLowerCase() === name)?.[1]
}

/** The first authored id wins when Djot keeps differently cased attribute keys. */
function djotId(attributes: Record<string, string> | undefined): string | undefined {
  if (attributes === undefined) return undefined
  for (const key in attributes) {
    if (Object.hasOwn(attributes, key) && key.toLowerCase() === 'id') return attributes[key]
  }
  return undefined
}

function claimDjotCommentEnd(child: unknown, starts: Set<string>, claimed: WeakSet<object>): void {
  if (child === null || typeof child !== 'object' || Reflect.get(child, 'tag') !== 'span') return
  const attributes = Reflect.get(child, 'attributes') as Record<string, string> | undefined
  const id = djotAttribute(attributes, 'data-comment-id') ?? '\0'
  const kind = djotAttribute(attributes, 'class')?.trim().split(/\s+/u)[0]
  if (kind === 'comment-start') starts.add(id)
  else if (kind === 'comment-end' && starts.delete(id)) claimed.add(child as object)
}

function scanDjotCommentBlock(block: object, starts: Set<string>, claimed: WeakSet<object>): void {
  const pending: unknown[] = [block]
  while (pending.length > 0) {
    const node = pending.pop()
    if (node === null || typeof node !== 'object') continue
    claimDjotCommentEnd(node, starts, claimed)
    const children = Reflect.get(node, 'children') as unknown
    if (Array.isArray(children)) for (let at = children.length - 1; at >= 0; at--) pending.push(children[at])
  }
}

/** Range ends claimed by the HTML reader can be in a later paragraph. */
function claimedDjotCommentEnds(blocks: readonly object[]): WeakSet<object> {
  const starts = new Set<string>()
  const claimed = new WeakSet<object>()
  for (const block of blocks) scanDjotCommentBlock(block, starts, claimed)
  return claimed
}

function deniedDjotReferences(root: object): ReadonlySet<string> {
  const denied = new Set<string>()
  for (const name of ['references', 'autoReferences']) {
    const table = Reflect.get(root, name) as unknown
    if (table === null || typeof table !== 'object') continue
    for (const [key, definition] of Object.entries(table)) {
      if (definition === null || typeof definition !== 'object') continue
      const destination = Reflect.get(definition, 'destination') as unknown
      if (typeof destination === 'string' && !isUrlAllowed(destination)) denied.add(key)
    }
  }
  return denied
}

function djotSurvival(root: object, blocks: readonly object[], ranges: boolean, input: string): DjotSurvival {
  const comments = input.includes('critic-comment') || input.includes('comment-start')
  return { claimed: ranges ? claimedDjotCommentEnds(blocks) : undefined, deniedReferences: deniedDjotReferences(root),
    unresolved: comments && input.includes('][') ? unresolvedReferences(root, input, []) : undefined }
}

/** The HTML importer drops an empty paragraph, but keeps the heading that opens a section, as each top-level one does. */
function djotBlockSurvives(node: object, comments: boolean, survival: DjotSurvival): boolean {
  if (Reflect.get(node, 'tag') !== 'para') return true
  const children = Reflect.get(node, 'children') as unknown
  // The importer keeps a space that starts a line behind a comment (markDjotCommentFollowers).
  return Array.isArray(children) && children.some((child, at) =>
    djotInlineSurvives(child, false, survival) ||
    (comments && (at === 0 || isDjotBreak(children[at - 1])) && djotCommentFollower(child)))
}

function pushDjotSectionChildren(pending: unknown[], node: object): void {
  const inner: unknown = Reflect.get(node, 'children')
  if (Array.isArray(inner)) for (let index = inner.length - 1; index >= 0; index--) pending.push(inner[index])
}

function djotFlowBlocks(root: object, comments: boolean, ranges: boolean, input: string): object[] {
  const blocks = djotTopBlocks(root)
  const survival = djotSurvival(root, blocks, ranges, input)
  return blocks.filter(block => djotBlockSurvives(block, comments, survival))
}

function djotNotesByLabel(notes: unknown[]): Map<string, object> {
  const byLabel = new Map<string, object>()
  for (const note of notes) {
    if (note !== null && typeof note === 'object') byLabel.set(Reflect.get(note, 'label') as string, note)
  }
  return byLabel
}

function djotStart(node: object): number | undefined {
  return (Reflect.get(node, 'pos') as Pos | undefined)?.start.offset
}

const DJOT_EVENT_TAGS: Readonly<Record<string, readonly string[]>> = {
  '+para': ['para'], '+heading': ['heading'], '+block_quote': ['block_quote'], '+div': ['div'], '+table': ['table'],
  '+list': ['bullet_list', 'ordered_list', 'task_list', 'definition_list'], '+code_block': ['code_block', 'raw_block'],
  'thematic_break': ['thematic_break'],
}
const DJOT_UNPLACED_EVENTS = new Set(['+reference_definition', '+block_attributes'])

function djotTopBlocks(root: object): object[] {
  const pending: unknown[] = []
  pushDjotSectionChildren(pending, root)
  const blocks: object[] = []
  while (pending.length > 0) {
    const node = pending.pop()
    if (node === null || typeof node !== 'object') continue
    if (Reflect.get(node, 'tag') === 'section') pushDjotSectionChildren(pending, node)
    else blocks.push(node)
  }
  return blocks
}

interface DjotOffsets { blocks: number[], notes: Map<object, number> }

interface DjotPairing { located: DjotOffsets, blocks: object[], block: number, notes: Map<string, object>, note: number,
  comments: boolean, survival: DjotSurvival }

function pairDjotEvent(state: DjotPairing, event: DjotBlockStart, input: string): boolean {
  const bar = event.annot.indexOf('|')
  const base = bar < 0 ? event.annot : event.annot.slice(0, bar)
  if (base === '+footnote') state.note = event.start
  else if (base === 'note_label') {
    const found = state.notes.get(input.slice(event.start, event.end + 1).trim().replace(/[ \t\r\n]+/gu, ' '))
    if (found === undefined || state.note < 0 || event.depth !== 1) return false
    state.located.notes.set(found, state.note)
  } else if (!DJOT_UNPLACED_EVENTS.has(base)) {
    const node = state.blocks[state.block++]
    if (node === undefined || DJOT_EVENT_TAGS[base]?.includes(Reflect.get(node, 'tag') as string) !== true) return false
    if (djotBlockSurvives(node, state.comments, state.survival)) state.located.blocks.push(event.start)
  }
  return true
}

/** Pairs top-level block events with the tree; any event the table does not place means the positioned parse. */
function djotEventOffsets(root: object, byLabel: Map<string, object>, starts: readonly DjotBlockStart[], input: string):
  DjotOffsets | undefined {
  const blocks = djotTopBlocks(root)
  const state: DjotPairing = { located: { blocks: [], notes: new Map() }, blocks, block: 0,
    notes: byLabel, note: -1, comments: input.includes('{%'),
    survival: djotSurvival(root, blocks, input.includes('comment-start') && input.includes('comment-end'), input) }
  for (const event of starts) if (!pairDjotEvent(state, event, input)) return undefined
  return state.block === state.blocks.length && state.located.notes.size === state.notes.size ? state.located : undefined
}

/** Detached Djot notes render at the end; record their place among authored top-level blocks. */
function djotNotePositions(root: object, byLabel: Map<string, object>, comments: boolean, ranges: boolean,
  input: string, located?: DjotOffsets):
  { key: string, before: number, at: number }[] {
  const starts = located?.blocks ?? djotFlowBlocks(root, comments, ranges, input).map(block => djotStart(block) ?? Infinity)
  return [...byLabel.values()].flatMap(note => {
    const at = located !== undefined ? located.notes.get(note) : djotStart(note)
    const key = Reflect.get(note, 'label') as unknown
    if (at === undefined || typeof key !== 'string') return []
    let low = 0
    let high = starts.length
    while (low < high) {
      const middle = (low + high) >>> 1
      if (starts[middle]! < at) low = middle + 1
      else high = middle
    }
    return [{ key: djotNoteKey(key), before: low, at }]
  })
}

/** An empty Djot note needs a comment to have a Carve footnote spelling. */
function commentEmptyDjotNotes(children: DocumentNode['children']): DocumentNode['children'] {
  for (const node of children) {
    if (node.type === 'footnote' && node.children.length === 0) {
      node.children.push({ type: 'comment', form: 'line', value: '' })
    }
  }
  return children
}

function djotFootnoteNodes(children: DocumentNode['children']):
  { byKey: Map<string, DocumentNode['children'][number]>, blocks: number } {
  const byKey = new Map<string, DocumentNode['children'][number]>()
  let blocks = 0
  for (const node of children) {
    if (node.type === 'footnote') byKey.set(node.key, node)
    else blocks++
  }
  return { byKey, blocks }
}

function restoreDjotNotes(children: DocumentNode['children'], positions: readonly { key: string, before: number, at: number }[]):
  DocumentNode['children'] {
  if (positions.length === 0) return children
  const { byKey, blocks } = djotFootnoteNodes(children)
  if (byKey.size === 0) return children
  const ordered = positions.filter(entry => entry.before <= blocks && byKey.has(entry.key))
    .sort((a, b) => a.before - b.before || a.at - b.at)
  const moving = new Set(ordered.map(entry => entry.key))
  const flow: DocumentNode['children'] = []
  let placed = 0
  let passed = 0
  for (const node of children) {
    if (node.type === 'footnote' && moving.has(node.key)) continue
    if (node.type !== 'footnote') {
      while (ordered[placed] !== undefined && ordered[placed]!.before <= passed) {
        flow.push(byKey.get(ordered[placed]!.key)!)
        placed++
      }
      passed++
    }
    flow.push(node)
  }
  for (; placed < ordered.length; placed++) flow.push(byKey.get(ordered[placed]!.key)!)
  return flow
}

function unmatchedDjotCode(node: object, positioned: boolean, kind: boolean | undefined): boolean {
  if (positioned) {
    const pos = 'pos' in node ? node.pos as Pos | undefined : undefined
    return pos !== undefined && pos.start.offset === pos.end.offset
  }
  return kind === true
}

function pushDjotChildren(pending: unknown[], node: object, whitespaceLosses?: ImportDiagnostic[]): void {
  const children: unknown = Reflect.get(node, 'children')
  if (Array.isArray(children)) {
    if (whitespaceLosses !== undefined) {
      const parentTag = (node as { tag?: unknown }).tag
      reportDjotWhitespaceLosses(children, whitespaceLosses,
        parentTag === 'para' || parentTag === 'heading' || parentTag === 'caption')
    }
    for (let index = children.length - 1; index >= 0; index--) pending.push(children[index])
  }
  const caption: unknown = Reflect.get(node, 'caption')
  if (caption !== undefined) pending.push(caption)
}

function stripDjotMetadata(node: object, inNote: boolean): void {
  // carve#7053: a note heading keeps its Djot id; Carve generates note heading ids after the body's (C2-H-025).
  if ('autoAttributes' in node && !(inNote && Reflect.get(node, 'tag') === 'heading')) {
    Reflect.deleteProperty(node, 'autoAttributes')
  }
  if ('pos' in node) (node as { pos: Pos | undefined }).pos = undefined
}

function prepareDjotTree(root: object, kinds: readonly boolean[], positioned: boolean, strip = true,
  sentinel?: string, whitespaceLosses?: ImportDiagnostic[]): WeakSet<object> {
  const unmatched = new WeakSet<object>()
  const notes = positioned || sentinel !== undefined ? djotFootnotes(root) : []
  const pending: unknown[] = [root, ...notes]
  // Root is popped last, so every node before it belongs to a note.
  let inNote = notes.length > 0
  let code = 0
  while (pending.length > 0) {
    const node = pending.pop()
    if (node === null || typeof node !== 'object') continue
    if ('tag' in node && node.tag === 'verbatim') markUnmatchedDjotCode(node, kinds[code++], positioned, unmatched)
    if (sentinel !== undefined) markDjotCommentFollowers(node, sentinel)
    if (node === root) inNote = false
    if (strip) stripDjotMetadata(node, inNote)
    pushDjotChildren(pending, node, whitespaceLosses)
  }
  return unmatched
}

function markUnmatchedDjotCode(node: object, kind: boolean | undefined, positioned: boolean,
  unmatched: WeakSet<object>): void {
  if ('text' in node && node.text === '' && unmatchedDjotCode(node, positioned, kind)) unmatched.add(node)
}

/** Inside these the bridge keeps a leading space, and an authored one is legal, so only block starts are marked. */
const DJOT_INLINE_CONTAINERS: ReadonlySet<string> = new Set(['link', 'image', 'span', 'emph', 'strong', 'mark',
  'superscript', 'subscript', 'insert', 'delete', 'double_quoted', 'single_quoted'])

function markDjotCommentFollowers(node: object, sentinel: string): void {
  const children: unknown = Reflect.get(node, 'children')
  if (!Array.isArray(children)) return
  const inline = DJOT_INLINE_CONTAINERS.has(Reflect.get(node, 'tag') as string)
  for (let at = 0; at < children.length; at++) {
    const child: unknown = children[at]
    if ((at === 0 ? !inline : isDjotBreak(children[at - 1])) && djotCommentFollower(child)) {
      child.text = sentinel + child.text
    }
  }
}

function isDjotBreak(node: unknown): boolean {
  return node !== null && typeof node === 'object' && 'tag' in node &&
    (node.tag === 'soft_break' || node.tag === 'hard_break')
}

function djotCommentFollower(node: unknown): node is { text: string } {
  return node !== null && typeof node === 'object' && 'tag' in node && node.tag === 'str' &&
    'text' in node && typeof node.text === 'string' &&
    (node.text.startsWith(' ') || node.text.startsWith('\t'))
}

interface InTags { inTags: (tag: string, node: unknown, newlines: number, extra: Record<string, string>) => string }

/** A tight Djot list omits p tags, but a definition still needs them to carry separate paragraphs through HTML. */
function djotDefinition(node: Definition, renderer: HTMLRenderer): string {
  let paragraphs = 0
  for (const child of node.children) {
    if (child.tag === 'para') paragraphs++
    if (paragraphs === 2) break
  }
  if (paragraphs < 2) return renderer.inTags('dd', node, 2)
  // The pinned renderer's renderChildren honors a local tight flag and restores the enclosing list's setting.
  const expanded = { ...node, tight: false }
  return renderer.inTags('dd', expanded, 2)
}

/** The spacing carrier of a tight Djot list. */
function djotTight(node: { tight: boolean }): Record<string, string> {
  return node.tight ? { 'data-carve-tight': '' } : {}
}

/** Tight-list paragraphs still need an element when their attributes must cross the HTML bridge. */
function djotParagraph(node: Para, renderer: HTMLRenderer): string {
  return node.attributes !== undefined || node.autoAttributes !== undefined
    ? renderer.inTags('p', node, 1) : renderer.renderAstNodeDefault(node)
}

/** Correct djot.js#162, and carry the autolink kind only where Carve reads the same URL. */
function djotEmail(node: Email, renderer: HTMLRenderer): string {
  if (!/^[A-Za-z][A-Za-z0-9+.-]*:/u.test(node.text)) return renderer.renderAstNodeDefault(node)
  const href = node.text
  const carrier = urlEnd(`${href}>`, 0, href.length + 1) === href.length ? { 'data-carve-autolink': '' } : {}
  return `${renderer.renderTag('a', node, { href, ...carrier })}${renderer.escape(node.text)}</a>`
}

/** A blank label has no carrier; no Djot label holds `]`, and `respellNoteKeys` replaces it. */
function djotNoteKey(label: string): string { return label === '' ? ']' : label }

const INDEX_KEY = /^(?:0|[1-9]\d*)$/u

/** Unreferenced note labels in source order; object keys put integer-like labels first, so those take positions. */
function unreferencedDjotNotes(keys: string[], index: Record<string, number>, input: string): string[] {
  const unreferenced = keys.filter(key => !Object.hasOwn(index, key))
  if (unreferenced.length < 2 || !unreferenced.some(key => INDEX_KEY.test(key))) return unreferenced
  const footnotes = readDjot(input, { sourcePositions: true }).footnotes ?? {}
  const start = (key: string): number => Object.hasOwn(footnotes, key) ? footnotes[key]!.pos?.start.offset ?? Infinity : Infinity
  return unreferenced.sort((left, right) => start(left) - start(right))
}

/**
 * Add the parsed key to generated note items after the Djot renderer has numbered every reference. djot.js leaves out
 * a note no reference reaches, which 0.1 kept (carve-js#5908), so such notes are numbered after the referenced ones.
 */
function carryDjotNoteKeys(renderer: HTMLRenderer, input: string): void {
  // The importer drops backlinks, and one it never sees cannot be mistaken for a link the author wrote.
  renderer.addBacklink = note => note
  // djot.js looks labels up on plain objects, where `constructor` is taken and `__proto__` is lost.
  renderer.footnoteIndex = Object.create(null) as Record<string, number>
  renderer.renderNotes = notes => {
    for (const key of unreferencedDjotNotes(Object.keys(notes), renderer.footnoteIndex, input)) {
      renderer.footnoteIndex[key] = renderer.nextFootnoteIndex++
    }
    const rendered = new Map(Object.entries(notes).map(([key, note]) => [key, renderer.renderChildren(note)]))
    const items = Object.entries(renderer.footnoteIndex).sort(([, left], [, right]) => left - right).map(([key, number]) =>
      `<li id="fn${number}" data-carve-footnote-label="${escapeHtml(djotNoteKey(key))}">\n` +
      `${renderer.addBacklink(rendered.get(key) ?? '', number)}</li>\n`)
    return `<section role="doc-endnotes">\n<hr>\n<ol>\n${items.join('')}</ol>\n</section>\n`
  }
}

function watchDjotAttributes(renderer: HTMLRenderer, sink: Sink): void {
  const renderAttributes = renderer.renderAttributes.bind(renderer)
  renderer.renderAttributes = (node, extra) => {
    const reference = 'tag' in node && node.tag === 'footnote_reference'
    // An authored id replaces the generated one, which would otherwise win as the first of two.
    const id = reference ? djotId(node.attributes) : undefined
    const rendered = renderAttributes(node, id === undefined ? extra : { ...extra, id })
    if ((!reference || node.attributes !== undefined) && /footnote|doc-/iu.test(rendered)) {
      sink.djotNoteLikeMarkup = true
    }
    return rendered.replaceAll(` ${PROTO_ATTRIBUTE}="`, ' __proto__="')
  }
}

/** Parse Djot, with source positions when asked or when an unresolved reference needs them for its spelling. */
function parseDjotInput(input: string, positioned: boolean, hasCodeMark: boolean): {
  parsed: { value: Doc, kinds: readonly boolean[] }, positioned: boolean
} {
  positioned ||= /\]\[[^\]\n]*\{/u.test(input)
  const parsed = !positioned && hasCodeMark
    ? withVerbatimKinds(() => readDjot(input))
    : { value: readDjot(input, { sourcePositions: positioned }), kinds: [] }
  if (positioned || !input.includes('][') || !needsSourcePositions(parsed.value, input)) return { parsed, positioned }
  return { parsed: { value: readDjot(input, { sourcePositions: true }), kinds: [] }, positioned: true }
}

/** djot.js writes the note section only after a reference; a document whose notes are all unreferenced adds it. */
function renderDjot(renderer: HTMLRenderer, doc: Doc): string {
  const html = renderer.render(doc)
  if (renderer.nextFootnoteIndex > 1 || Object.keys(doc.footnotes ?? {}).length === 0) return html
  return html + renderer.renderNotes(doc.footnotes)
}

type DjotInline = Image['children'][number]

/** Unresolved references take the carrier spelling; other images drop note references from their alt text. */
function djotReferenceOverrides(unresolved: ReturnType<typeof unresolvedReferences> | undefined, altCarrier: string):
  { link?: (node: Link, renderer: HTMLRenderer) => string, image: (node: Image, renderer: HTMLRenderer) => string } {
  const carriers = unresolvedReferenceOverrides(unresolved, altCarrier)
  const image = carriers.image
  if (image === undefined) return { ...carriers, image: (node, renderer) => djotImageAlt(node, renderer, altCarrier) }
  return { ...carriers, image: (node, renderer) => unresolved?.has(node) === true
    ? image(node, renderer) : djotImageAlt(node, renderer, altCarrier) }
}

/** The 0.1 importer read image alt text without note references; djot.js writes their labels into it. */
function djotImageAlt(node: Image, renderer: HTMLRenderer, altCarrier: string): string {
  const image = imageForHtml(node, altCarrier)
  if (!hasDjotNoteReference(image.children)) return renderer.renderAstNodeDefault(image)
  return renderer.renderAstNodeDefault({ ...image, children: withoutDjotNoteReferences(image.children) })
}

/** Use a carrier name absent from the source, so an authored attribute with that name keeps its own meaning. */
function djotAltCarrier(input: string): string {
  const base = 'data-carve-djot-alt'
  if (!input.toLowerCase().includes(base)) return base
  const used = new Set((input.match(/data-carve-djot-alt(?:-[0-9]+)?/giu) ?? []).map(name => name.toLowerCase()))
  for (let index = 0; ; index++) {
    const candidate = `${base}-${index}`
    if (!used.has(candidate)) return candidate
  }
}

function hasDjotNoteReference(children: readonly DjotInline[]): boolean {
  return children.some(child => child.tag === 'footnote_reference'
    || ('children' in child && hasDjotNoteReference(child.children as DjotInline[])))
}

function withoutDjotNoteReferences(children: readonly DjotInline[]): DjotInline[] {
  return children.flatMap(child => {
    // Djot keeps an escaped punctuation mark in a note label's text. In an image alt it is visible text, even though
    // ordinary note references are omitted by the 0.1 import convention.
    if (child.tag === 'footnote_reference') {
      const text = djotNoteAltText(child.text)
      return text === '' ? [] : [{ tag: 'str', text }]
    }
    return 'children' in child ? [{ ...child, children: withoutDjotNoteReferences(child.children as DjotInline[]) } as DjotInline] : [child]
  })
}

/** The last hard break of each paragraph and heading, which the HTML reading trims as a `<br>` at a block edge. */
function trailingDjotBreaks(root: object): WeakSet<object> {
  const breaks = new WeakSet<object>()
  const pending: unknown[] = [root, ...djotFootnotes(root)]
  while (pending.length > 0) {
    const node = pending.pop()
    if (node === null || typeof node !== 'object') continue
    const tag = Reflect.get(node, 'tag') as unknown
    if (tag === 'para' || tag === 'heading') {
      const last = lastDjotInline(node)
      if (last !== undefined && Reflect.get(last, 'tag') === 'hard_break') breaks.add(last)
      continue
    }
    pushDjotChildren(pending, node)
  }
  return breaks
}

function lastDjotInline(node: object): object | undefined {
  let last: unknown = node
  for (let children = Reflect.get(node, 'children') as unknown; Array.isArray(children) && children.length > 0;
    children = Reflect.get(last as object, 'children') as unknown) last = children.at(-1) as unknown
  return last === node || last === null || typeof last !== 'object' ? undefined : last
}

/** A comment after a trailing break keeps it in the block; `dropBreakMarks` removes the comment again. */
interface BreakMarks { breaks: WeakSet<object>, mark: string }

/** The marker is a comment the input does not spell, so no authored raw inline is mistaken for it. */
function djotBreakMarkTargets(input: string, doc: object): BreakMarks | undefined {
  if (!input.includes('\\')) return undefined
  let mark = '<!--carve-hub-break-->'
  for (let index = 0; input.includes(mark); index++) mark = `<!--carve-hub-break-${index}-->`
  return { breaks: trailingDjotBreaks(doc), mark }
}

function dropBreakMarks(children: readonly unknown[], mark: string): void {
  for (const child of children) {
    if (child === null || typeof child !== 'object') continue
    const type = Reflect.get(child, 'type') as unknown
    const inner = Reflect.get(child, 'children') as unknown
    if (type === 'paragraph' || type === 'heading') dropLastBreakMark(child, mark)
    else if (Array.isArray(inner)) dropBreakMarks(inner, mark)
  }
}

function dropLastBreakMark(block: object, mark: string): void {
  for (let children = Reflect.get(block, 'children') as unknown; Array.isArray(children) && children.length > 0;) {
    const last = children.at(-1) as unknown
    if (last === null || typeof last !== 'object') return
    if (children.length > 1 && Reflect.get(last, 'type') === 'raw_inline' && Reflect.get(last, 'value') === mark
      && Reflect.get(children.at(-2) as object, 'type') === 'hard_break') {
      children.pop()
      return
    }
    children = Reflect.get(last, 'children') as unknown
  }
}

type DjotDoc = ReturnType<typeof readDjot>
interface DjotParse { parsed: { value: DjotDoc, kinds: readonly boolean[] }, positioned: boolean,
  positions: { key: string, before: number, at: number }[] }

/** Note placement reads top-level offsets from the event stream; the positioned parse is the fallback. */
function parseDjotNotes(input: string, notePositions: boolean, positioned: boolean): DjotParse {
  const comments = input.includes('{%')
  const ranges = input.includes('comment-start') && input.includes('comment-end')
  if (notePositions && !positioned) {
    const { value, starts } = withDjotBlockStarts(() => readDjot(input))
    repairFullReferenceKeys(value, input)
    const byLabel = djotNotesByLabel(djotFootnotes(value))
    const offsets = input.includes('][') && needsSourcePositions(value, input) ? undefined : djotEventOffsets(value, byLabel, starts, input)
    if (offsets !== undefined) {
      return { parsed: { value, kinds: [] }, positioned, positions: djotNotePositions(value, byLabel, comments, ranges, input, offsets) }
    }
  }
  const { parsed, positioned: located } = parseDjotInput(input, positioned || notePositions, input.includes('`'))
  repairFullReferenceKeys(parsed.value, input)
  const positions = notePositions
    ? djotNotePositions(parsed.value, djotNotesByLabel(djotFootnotes(parsed.value)), comments, ranges, input) : []
  return { parsed, positioned: located, positions }
}

function djotSpaceSentinel(body: string, input: string, sink: Sink): string | undefined {
  if (!body.includes('{%')) return undefined
  const sentinel = djotSpaceMarker(input)
  if (sentinel !== undefined) sink.djotSentinel = sentinel
  return sentinel
}

/** Word attributes as 0.1.17 reads them; an unpositioned tree gets a positioned parse only when the repair needs it. */
function repairDjotWords(doc: DjotDoc, input: string, positioned: boolean): void {
  repairDjotWordAttributes([doc, ...djotFootnotes(doc)], input, positioned ? undefined : () => {
    const twin = readDjot(input, { sourcePositions: true })
    return [twin, ...djotFootnotes(twin)]
  })
}

/** The normal preparation walk omits detached notes when they need no metadata, so inspect those separately. */
function finishDjotWhitespaceLosses(doc: DjotDoc, sink: Sink, losses: ImportDiagnostic[] | undefined,
  positioned: boolean, sentinel: string | undefined): void {
  if (losses === undefined) return
  if (!positioned && sentinel === undefined) {
    const pending: unknown[] = [...djotFootnotes(doc)]
    while (pending.length > 0) {
      const node = pending.pop()
      if (node !== null && typeof node === 'object') pushDjotChildren(pending, node, losses)
    }
  }
  if (losses.length > 0) (sink.losses ??= []).push(...losses)
}

function djotUnresolved(doc: DjotDoc, input: string, sink: Sink): ReturnType<typeof unresolvedReferences> | undefined {
  if (!input.includes('][')) return undefined
  const losses: ImportDiagnostic[] = []
  const references = unresolvedReferences(doc, input, losses)
  if (losses.length > 0) (sink.losses ??= []).push(...losses)
  return references
}

/** Djot to HTML with djot.js, the reference implementation; raw content of every format is carried as in Markdown. */
export function djotHtml(input: string, sink: Sink): string {
  const originalInput = input
  const altCarrier = djotAltCarrier(input)
  sink.djotAltCarrier = altCarrier
  const envelope = siteFrontmatter(input)
  if (envelope !== undefined) { sink.format = 'yaml'; sink.value = envelope.value; input = envelope.body }
  const sentinel = djotSpaceSentinel(input, originalInput, sink)
  // Detached footnotes and table captions can reorder code nodes relative to the event stream.
  const hasCodeMark = input.includes('`')
  const notePositions = input.includes('[^') && !singleTerminalDjotNote(input)
  const { value: { parsed, positioned, positions }, dropped } = withDroppedBlockAttributes(() => parseDjotNotes(input, notePositions,
    sink.constructs !== undefined || (hasCodeMark && (input.includes('[^') || input.includes('|') || input.includes('^')))))
  const doc = parsed.value
  ensureForeignDepth(doc, 'djot')
  const headingRefs = djotHeadingRefs(doc, input)
  sink.djotHeadingRefs = headingRefs
  const unresolved = djotUnresolved(doc, input, sink)
  const noteLosses = input.includes('{') && input.includes('[^') && mayHaveNoteAttributeLoss(doc, input)
    ? djotNoteAttributeLosses(input) : []
  const attributeLosses = [...noteLosses, ...djotBlockAttributeLosses(input, dropped, noteLosses)]
  if (attributeLosses.length > 0) sink.attributeLosses = attributeLosses
  if (input.includes('{')) repairDjotWords(doc, input, positioned)
  sink.djotNotePositions = positions
  const constructs = sink.constructs !== undefined
  const whitespaceLosses: ImportDiagnostic[] | undefined = mayLoseDjotWhitespace(input) ? [] : undefined
  const unmatched = prepareDjotTree(doc, parsed.kinds, positioned, !constructs, sentinel, whitespaceLosses)
  finishDjotWhitespaceLosses(doc, sink, whitespaceLosses, positioned, sentinel)
  if (constructs) {
    sink.constructs = [...(envelope === undefined ? [] : [{ construct: 'yaml', node: 'frontmatter', start: 0, end: envelope.end }]),
      ...djotConstructs(doc, input.length)]
    prepareDjotTree(doc, [], true)
  }
  markDjotHeadings(headingRefs)
  encodeDjotDestinations(doc)
  const marks = djotBreakMarkTargets(input, doc)
  sink.djotBreakMark = undefined
  const references = djotReferenceOverrides(unresolved, altCarrier)
  const nestedLinks = djotNestedLinks(input, node => unresolved?.has(node) === true,
    node => node.reference !== undefined && headingRefs?.byKey.has(node.reference) === true)
  sink.djotNestedLinks = nestedLinks
  const link = (node: Link, htmlRenderer: HTMLRenderer): string => nestedLinks.render(node, htmlRenderer,
    () => renderDjotHeadingReference(node, htmlRenderer, headingRefs,
      () => references.link?.(node, htmlRenderer) ?? htmlRenderer.renderAstNodeDefault(node)))
  const renderer = new HTMLRenderer({ overrides: {
    para: djotParagraph,
    raw_inline: node => `<span data-carve-raw="${escapeHtml(node.format)}">${escapeHtml(node.text)}</span>`,
    raw_block: node => `${rawBlockPlaceholder(sink, node.format, node.text)}\n`,
    definition: djotDefinition,
    ...references,
    image: (node, htmlRenderer) => renderDjotHeadingReference(node, htmlRenderer, headingRefs,
      () => references.image(node, htmlRenderer)),
    link,
    email: djotEmail,
    superscript: (node, renderer) => {
      if (hasDjotNoteReference(node.children)) sink.djotNoteLikeMarkup = true
      return renderer.renderAstNodeDefault(node)
    },
    hard_break: (node, renderer) => {
      if (marks?.breaks.has(node) !== true) return renderer.renderAstNodeDefault(node)
      sink.djotBreakMark = marks.mark
      return `<br>${marks.mark}`
    },
    // Empty Djot code has no 0.2 code spelling; keep its unmatched marker as text.
    verbatim: (node, renderer) => unmatched.has(node) ? '&#96;' : renderer.renderAstNodeDefault(node),
    bullet_list: (node, renderer) => (renderer as unknown as InTags).inTags('ul', node, 2, djotTight(node)),
    task_list: (node, renderer) => (renderer as unknown as InTags).inTags('ul', node, 2, { class: 'task-list', ...djotTight(node) }),
    // djot.js leaves out `start="0"`, which C2-B-041 keeps.
    ordered_list: (node, renderer) => (renderer as unknown as InTags).inTags('ol', node, 2, {
      ...djotTight(node),
      ...(node.start !== undefined && node.start !== 1 ? { start: String(node.start) } : {}),
      ...(node.style && !/1/u.test(node.style) ? { type: node.style.replace(/[().]/gu, '') } : {}),
      ...(node.style?.endsWith(')') && !node.style.startsWith('(') ? { 'data-delim': ')' } : {}),
    }),
  } })
  carryDjotNoteKeys(renderer, input)
  watchDjotAttributes(renderer, sink)
  return renderDjot(renderer, doc)
}

/** Apply the optional GFM heading fragment fixup to the tree the HTML bridge produced. */
function appendHeadingFragmentFixups(
  format: HubFormat, enabled: boolean, input: string, children: DocumentNode['children'], fixups: ImportDiagnostic[],
): void {
  if (format === 'gfm' && enabled) {
    fixups.push(...rewriteHeadingFragmentCase(documentOf({ format: 'html', input, diagnostics: [] }, children)))
  }
}

function respellNotes(children: DocumentNode['children'], labels: Map<string, string> | undefined): void {
  const respelled = respellNoteKeys(children)
  if (respelled.size === 0 || labels === undefined) return
  for (const [id, label] of labels) labels.set(id, respelled.get(label) ?? label)
}

function finishImportedChildren(
  children: DocumentNode['children'], sink: Sink, lead: DocumentNode['children'], format: HubFormat,
  fragmentCase: boolean, input: string, fixups: ImportDiagnostic[], enableMath: boolean,
): DocumentNode['children'] {
  const hasGfmComment = format === 'gfm' && input.includes('<!--')
  const restored = sink.raw.length > 0 || hasGfmComment ? restoreRaw(children, sink.raw, format) : children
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
    orderNotesBySource(all, rankOf(sink.references.notes.map(note => note.key), gfmNoteKey(sink.tableFootnotes)))
    restoreGfmReferences(all, sink.references)
    sink.noteLabels = restoreNoteLabels(all, sink.references, sink.tableFootnotes)
  }
  separateMathFromCode(all, enableMath)
  restoreDjotHeadingRefs(all, sink.djotHeadingRefs)
  appendHeadingFragmentFixups(format, fragmentCase, input, all, fixups)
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

function abbreviationScope(children: readonly Node[], inherited: Map<string, string>): Map<string, string> {
  let terms: Map<string, string> | undefined
  for (const child of children) {
    if (child.type !== 'abbreviation_def') continue
    terms ??= new Map()
    if (!terms.has(child.key)) terms.set(child.key, child.expansion)
  }
  if (terms === undefined) return inherited
  for (const [key, expansion] of inherited) if (!terms.has(key)) terms.set(key, expansion)
  return terms
}

function resolveAbbreviationsInNode(node: Node, inherited: Map<string, string>, ctx: TreeContext): void {
  if (isInlineParent(node)) {
    ctx.abbreviations = inherited
    if (inherited.size > 0) applyAbbreviations(ctx, node.children)
    return
  }
  const children = childNodes(node)
  if (children.length === 0) return
  const terms = abbreviationScope(children, inherited)
  for (const child of children) resolveAbbreviationsInNode(child, terms, ctx)
}

/** Resolve authored definitions before the HTML importer writes the tree. */
function resolveImportedAbbreviations(children: DocumentNode['children'], sink: Sink): Map<AbbreviationNode, string> {
  const imported = new Map<AbbreviationNode, string>()
  if (sink.abbreviationParagraphs?.some(entry => entry.lines.some(line => line?.authored === true)) !== true) return imported
  const document: DocumentNode = { type: 'document', astVersion: '2.0', children }
  const ctx = {
    src: '', positions: false, abbreviations: new Map() as ReadonlyMap<string, string>,
    abbreviationBytesLeft: derivedTextBudget(document, undefined),
    abbreviationCosts: new Map<string, number>(), importedAbbreviations: imported, atoms: new Map(), resolvable: false,
  } as TreeContext
  resolveAbbreviationsInNode(document, new Map(), ctx)
  return imported
}

/** A source longer than the fixed minimum can fund expansions omitted by the provisional write. */
function reconcileImportedAbbreviations(result: ImportResult, imported: Map<AbbreviationNode, string>): ImportResult {
  if (imported.size === 0) return result
  let bytesLeft = derivedTextBudget(result.tree, result.source)
  let changed = false
  for (const [node, expansion] of imported) {
    const cost = utf8Length(expansion)
    const value = cost <= bytesLeft ? expansion : undefined
    if (value !== undefined) bytesLeft -= cost
    if (node.expansion === value) continue
    if (value === undefined) delete node.expansion
    else node.expansion = value
    changed = true
  }
  if (!changed) return result
  const rewritten = writeWithDiagnostics(result.tree)
  return { ...result, source: rewritten.source, diagnostics: [
    ...result.diagnostics.filter(entry => entry.code !== 'field-unspellable'),
    ...rewritten.diagnostics.filter(entry => entry.code === 'field-unspellable'),
  ] }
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

function hubSink(format: HubFormat, constructs: boolean): Sink {
  return { raw: [], ...(constructs ? { constructs: [] } : {}),
    ...(format === 'gfm' ? { assessments: [], paragraphParents: new Map() } : {}) }
}

function hubHtml(input: string, format: HubFormat, sink: Sink, enableMath: boolean,
  highlight: boolean, superscript: boolean): string {
  try {
    return format === 'djot' ? djotHtml(input, sink)
      : withScopedEditMap(() => markdownHtml(input, format, sink, enableMath, highlight, superscript))
  } catch (error) {
    if (error instanceof ImportInputError) throw error
    throw new ImportInputError(error instanceof Error ? error.message : String(error), format)
  }
}

/** Imports through the hub: library HTML, then the 0.2 HTML importer with raw HTML kept, then the frontmatter. */
export function importThroughHtml(input: string, format: HubFormat, constructs = false, enableMath = false,
  fragmentCase = true, highlight = false, superscript = false,
  headingIds?: readonly string[], dialect?: MarkdownDialectFlags): ImportResult {
  // djot.js breaks lines at LF and CRLF only; a lone CR becomes LF as in 0.1, keeping every offset and line number.
  if (format === 'djot' && input.includes('\r')) input = input.replace(/\r(?!\n)/gu, '\n')
  const sink = hubSink(format, constructs)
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
    markdownEdges: format !== 'djot', commentEmptyTerms: true,
    djotImageAlt: sink.djotAltCarrier,
    prepare: nodes => prepareHubNodes(nodes, format, input, html, sink),
    finish: children => {
      const fragments = fragmentCase && (format !== 'gfm' || hasFragmentHref(html))
      const finished = finishImportedChildren(children, sink, lead, format, fragments, input, fixups, enableMath)
      if (headingIds !== undefined) applyPublishedHeadingIds(finished, headingIds, format)
      if (sink.passThrough !== undefined) passThroughTree(finished)
      respellNotes(finished, sink.noteLabels)
      imported = resolveImportedAbbreviations(finished, sink)
      return finished
    } }, headLocation)
  result = reconcileImportedAbbreviations(result, imported)
  if (sink.tableFootnotes !== undefined && sink.tableFootnotes.size > 0) restoreTableFootnotes(result, sink.tableFootnotes)
  if (sink.attributeLosses !== undefined) fixups.push(...sink.attributeLosses)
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
    pending.push(...childNodes(node))
  }
  for (const [temporary, key] of keys) result.source = result.source.replaceAll(temporary, key)
}
