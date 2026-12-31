// The Markdown and GFM routes of the hub: micromark events, the evidence the import needs from them, the HTML
// handlers and dialect pairs, and the rendered HTML.
import { compile } from 'micromark'
import { type CompileContext, type Event, type Handle, type HtmlExtension, type Options, type Token } from 'micromark-util-types'
import { gfmTableHtml } from 'micromark-extension-gfm-table'
import { type ImportResult } from './kit.ts'
import { GFM_ASSESSMENT_TYPES, gfmAssessment, markdownConstructs } from './hub-constructs.ts'
import { codeBlockLines, joinedIndentedCode } from './gfm-code-lines.ts'
import { gfmTableCodeBackslashes, gfmTableLabels, gfmTablePipeEscapes } from './gfm-table-labels.ts'
import { excessCellLosses } from './gfm-table-excess.ts'
import { gfmTableLinks, type TableLinks } from './gfm-table-links.ts'
import { gfmShortcutFollowers } from './gfm-shortcut-followers.ts'
import { gfmTableUrls } from './gfm-table-urls.ts'
import { authoredDestinations } from './authored-destinations.ts'
import { cappedGfmQuotes } from './gfm-quote-cap.ts'
import { escapedGfmEmails } from './gfm-email-escapes.ts'
import { commonmarkReferences } from './character-references.ts'
import { flattenMediaText } from './gfm-media-text.ts'
import { gfmReferences, withTableMedia } from './gfm-references.ts'
import { dollarMathHtml, stripDollarMathFlowIndent } from './gfm-dollar-math.ts'
import { passThroughHtml } from './md-dialect.ts'
import { escapeHtml, type Sink } from './hub-sink.ts'
import { abbreviationParagraphs } from './hub-abbreviations.ts'
import { codeLineEndings, codeTextContinuations, pairedSemanticTags, rawHtmlCarrier } from './hub-raw.ts'
import {
  ALERT_CONTAINERS, authoredAlertMarker, compiledGfmEvents, gfmCompileExtensions, gfmHtml, hasGfmLiteralUrlStart, hasGfmTableMarker,
  markDeniedDefinition, markdownSyntax, parsedEvents, recoverNativeDestinations, tableUrlOriginal, terminalListBlanks, TYPED_FRONTMATTER,
  unclosedFenceLineEndings,
} from './hub-markdown-patches.ts'
import { directiveHandlers } from './hub-node-fixes.ts'
import { fenceMetaLosses, fenceLineOptionsHtml } from './fence-meta.ts'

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

/** Renamed table-cell labels resolve only in the edited source, so the note order comes from there (carve#7142). */
function recordTableNoteKeys(sink: Sink, prepared: MarkdownEvents, enableMath: boolean): void {
  if (sink.tableFootnotes === undefined || sink.references === undefined) return
  sink.tableNoteKeys = gfmReferences(prepared.events, prepared.source, enableMath).notes.map(note => note.key)
}

function recordTableReferences(sink: Sink, prepared: MarkdownEvents, enableMath: boolean): void {
  if (prepared.linkRows.length === 0 || sink.references === undefined) return
  const cells = gfmReferences(prepared.events, prepared.source, enableMath)
  sink.references = withTableMedia(sink.references, cells, prepared.linkRows, prepared.originalOffset)
}

/** Offsets of tokens in the input: micromark drops a leading byte-order mark and counts from the character behind it. */
function tokenOffset(input: string, { originalOffset }: MarkdownEvents): (at: number) => number {
  const mark = input.charCodeAt(0) === 0xFEFF ? 1 : 0
  return at => originalOffset(at + mark)
}

function recordFenceMeta(sink: Sink, input: string, prepared: MarkdownEvents): void {
  const losses = fenceMetaLosses(prepared.events, input, tokenOffset(input, prepared))
  if (losses.length > 0) sink.losses = [...sink.losses ?? [], ...losses]
}

function recordExcessCells(sink: Sink, input: string, format: 'markdown' | 'gfm', prepared: MarkdownEvents): void {
  if (format !== 'gfm' || !hasGfmTableMarker(input)) return
  const losses = excessCellLosses(prepared.events, input, tokenOffset(input, prepared))
  if (losses.length > 0) sink.losses = [...sink.losses ?? [], ...losses]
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
  if (/`{3}|~{3}/u.test(input)) recordFenceMeta(sink, input, prepared)
  recordExcessCells(sink, input, format, prepared)
  recordSemanticTags(sink, format, prepared.source, prepared.events)
  recordGfmReferences(sink, format, referenceEvents(input, prepared, options), input, enableMath)
  recordRecoveredShortcutReferences(sink, prepared, enableMath)
  recordTableReferences(sink, prepared, enableMath)
  recordTableNoteKeys(sink, prepared, enableMath)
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
  const htmlExtensions = [...options.htmlExtensions ?? [], fenceLineOptionsHtml(compiled, prepared.source),
    ...(email.extension === undefined ? [] : [email.extension]),
    ...(/`{3}|~{3}/u.test(input) ? [unclosedFenceLineEndings(compiled)] : []),
    ...(format === 'gfm' ? gfmCompileExtensions(input, prepared.source, compiled, sink, highlight || superscript) : [])]
  const html = email.restore(authored.restore(compile({ ...options, htmlExtensions })(
    highlight || superscript ? joinDialectData(compiled) : compiled)))
  return finalizedMarkdownHtml(input, format, prepared, joinedIndentedCode(prepared.source, compiled, html))
}
