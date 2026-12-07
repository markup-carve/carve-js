// Parser patches of the Markdown and GFM routes: micromark syntax extensions, alerts, line ending repairs, the
// destinations micromark refuses, frontmatter and the GFM reach and compile extensions.
import { parse as parseMarkdown, postprocess, preprocess } from 'micromark'
import {
  type CompileContext, type Construct, type Event, type Extension, type HtmlExtension, type Options, type State, type Token,
} from 'micromark-util-types'
import { parseLinear } from './micromark-linear.ts'
import { gfmNotes, noteBoundaryHtml } from './gfm-note-blocks.ts'
import { gfmAutolinkLiteral, gfmAutolinkLiteralHtml } from 'micromark-extension-gfm-autolink-literal'
import { gfmFootnoteHtml } from 'micromark-extension-gfm-footnote'
import { gfmStrikethrough, gfmStrikethroughHtml } from 'micromark-extension-gfm-strikethrough'
import { gfmTable, gfmTableHtml } from 'micromark-extension-gfm-table'
import { gfmTaskListItem, gfmTaskListItemHtml } from 'micromark-extension-gfm-task-list-item'
import { decodeString } from 'micromark-util-decode-string'
import { frontmatter } from 'micromark-extension-frontmatter'
import { directive } from 'micromark-extension-directive'
import { isUrlAllowed } from '../../src/html-attributes.ts'
import { type ImportResult } from './kit.ts'
import { defaultTreeAdapter, type DefaultTreeAdapterTypes as Html } from 'parse5'
import { type LinkCandidate, linkCandidates } from './gfm-recovery-candidates.ts'
import { scopedGfmTasks } from './gfm-task-scope.ts'
import { gfmLiteralUrlSpaces } from './gfm-literal-url-spaces.ts'
import { gfmMailtoSchemes } from './gfm-mailto-schemes.ts'
import { linkedTextEmails } from './gfm-text-emails.ts'
import { gfmStrikeFlanks } from './gfm-strike-flanks.ts'
import { gfmAutolinkTail } from './gfm-autolink-tail.ts'
import { gfmControlUrl } from './gfm-control-url.ts'
import { flattenMediaText } from './gfm-media-text.ts'
import { dollarMath } from './gfm-dollar-math.ts'
import { passThroughSyntax } from './md-dialect.ts'
import type { Sink } from './hub-sink.ts'

const ALERT_KINDS: Record<string, string> = { NOTE: 'note', TIP: 'tip', IMPORTANT: 'info', WARNING: 'warning', CAUTION: 'danger' }
const ALERT = /^>[ \t]*\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]([ \t]*)(?:\r?\n|\r|$)/u
export const ALERT_CONTAINERS = new Set(['blockQuote', 'listOrdered', 'listUnordered', 'listItem', 'directiveContainer',
  'gfmFootnoteDefinition'])

export function authoredAlertMarker(source: string): boolean {
  const match = ALERT.exec(source)
  return match !== null && !match[1]!.endsWith('  ')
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
export function githubAlerts(nodes: Html.ChildNode[], eligible: readonly boolean[]): boolean[] {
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
export function dropNoteLabelPointers(nodes: Html.ChildNode[]): void {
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
export function unclosedFenceLineEndings(events: Event[]): HtmlExtension {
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

export function tableUrlOriginal(sink: Sink): (token: Token) => string | undefined {
  return token => {
    const line = token.start.line
    const at = sink.tableUrlUses?.get(line) ?? 0
    sink.tableUrlUses?.set(line, at + 1)
    return sink.tableUrls?.get(line)?.[at]
  }
}

export function gfmHtml(input: string, table: boolean): HtmlExtension[] {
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
export function recoverNativeDestinations(input: string, events: readonly Event[]): RecoveredDestinations | undefined {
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
export const TYPED_FRONTMATTER = /^\uFEFF?(--- ?(yaml|toml|json))[ \t]*(?:\r\n?|\n)(?:[^\n\r]*(?:\r\n?|\n))*?---[ \t]*(?:\r\n?|\n|$)/u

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

export function markDeniedDefinition(definition: ImportResult['diagnostics'][number] | undefined, token: Token, source: string): void {
  if (definition === undefined || token.type !== 'definitionDestinationString' ||
    isUrlAllowed(decodeString(source.slice(token.start.offset, token.end.offset)))) return
  definition.severity = 'warning'
  definition.fidelity = 'dropped'
  definition.message = 'Denied URL scheme in reference definition'
}

export function parsedEvents(input: string, options: Options): Event[] {
  return postprocess(parseLinear(options, input.includes('[')).document().write(preprocess()(input, undefined, true)))
}

/** A construct cannot tokenize if its required source marker is absent. */
export function hasGfmLiteralUrlStart(input: string): boolean {
  return /https?:\/\/|www\.|@/iu.test(input)
}

function hasGfmMediaStart(input: string): boolean {
  return input.includes('[') || input.includes('<') || hasGfmLiteralUrlStart(input)
}

/** A fragment fixup can only change a link whose HTML href starts with a hash or a character reference for one. */
export function hasFragmentHref(html: string): boolean {
  if (!html.includes('#') && !html.includes('&')) return false
  return /(?:^|[^A-Za-z0-9_-])href\s*=\s*['"]?[#&]/iu.test(html)
}

export function hasGfmTableMarker(input: string): boolean {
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

export function markdownSyntax(input: string, format: 'markdown' | 'gfm', enableMath: boolean,
  typed: RegExpExecArray | null, table: boolean, sink: Sink): Extension[] {
  return [...frontmatterExtension(input, typed),
    ...(enableMath ? [dollarMath()] : []), ...(sink.passThrough ? passThroughSyntax(sink.passThrough) : []),
    ...(input.includes(':::') ? [containerDirectives()] : []),
    ...(/(?: {4}|\t)/u.test(input) ? [indentedCodeDoesNotInterrupt()] : []),
    ...(/0+1[.)]/u.test(input) ? [zeroPaddedListStart()] : []),
    ...(format === 'gfm' ? gfmSyntax(input, table) : [])]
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

export function gfmCompileExtensions(input: string, source: string, events: readonly Event[], sink: Sink,
  dialect: boolean): HtmlExtension[] {
  return [...(input.includes('\t  ') ? [tabbedTrailingBreaks(events)] : []),
    ...gfmReachExtensions(source, events, sink, dialect)]
}

/**
 * A blank line after a list's last content does not make that list loose. Where a quote prefix keeps it inside, the list
 * ends before it, as outside a quote, so the blank line still counts for the list around it.
 */
export function terminalListBlanks(events: Event[]): void {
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

export function compiledGfmEvents(source: string, events: Event[]): Event[] {
  const flattened = hasGfmMediaStart(source) ? flattenMediaText(events) : events
  return gfmMailtoSchemes(source, linkedTextEmails(source, flattened))
}
