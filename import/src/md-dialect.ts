// The 0.1 Markdown dialect flags that read a Carve spelling in Markdown source as Carve (carve#7193): `fencedDivs`,
// `attributes` and `inlineFootnotes`. The Carve engine decides what each spelling means; the hub only carries it.
import type { Code, CompileContext, Construct, Effects, Extension, HtmlExtension, State, Token,
  TokenizeContext } from 'micromark-util-types'
import { defaultTreeAdapter, parseFragment, type DefaultTreeAdapterTypes as Html } from 'parse5'
import { render, type DocumentNode } from '../../src/index.ts'
import { settleNoteMarkup } from './html-notes.ts'
import { append } from '../../src/append.ts'
import { spliceAll } from '../../src/arrays.ts'

declare module 'micromark-util-types' {
  interface TokenTypeMap {
    carveFenceLine: 'carveFenceLine'
    carveAttributeLine: 'carveAttributeLine'
    carveAttributes: 'carveAttributes'
    carveSpan: 'carveSpan'
    carveSpanMarker: 'carveSpanMarker'
    carveSpanText: 'carveSpanText'
    carveInlineNote: 'carveInlineNote'
    carveInlineNoteMarker: 'carveInlineNoteMarker'
    carveInlineNoteText: 'carveInlineNoteText'
  }
  interface CompileData {
    carveAttributeLine?: boolean
  }
}

export interface PassThroughDialect {
  fencedDivs: boolean
  attributes: boolean
  inlineFootnotes: boolean
}

const COLON = 58
const LEFT_BRACE = 123
const RIGHT_BRACE = 125
const LEFT_BRACKET = 91
const RIGHT_BRACKET = 93
const CARET = 94
const BACKSLASH = 92
const FENCE_ATTRIBUTE = 'data-carve-import-fence'
const ATTRIBUTES_ATTRIBUTE = 'data-carve-import-attrs'
const NOTE_ATTRIBUTE = 'data-carve-import-note'
// The importer reads the id of a GFM note call as generated (C2-H-088), so an authored one travels beside it.
const ID_ATTRIBUTE = 'data-carve-import-id'
const BODY_MARK = 'carveimportbodymark7193'
const MAX_DEPTH = 32
const CACHE_SIZE = 1024

/** The characters that end what an attribute list attaches to: emphasis, code, link, autolink, span, another list. */
const INLINE_CLOSERS = new Set<Code>([42, 95, 126, 96, 41, 62, RIGHT_BRACKET, RIGHT_BRACE])

function lineEnding(code: Code): boolean {
  return code === null || code < -2
}

function space(code: Code): boolean {
  return code === -2 || code === -1 || code === 32
}

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

const ATTRIBUTE_CACHE = new Map<string, Html.Element['attrs'] | undefined>()

function renderedSpanAttributes(payload: string): Html.Element['attrs'] | undefined {
  let html: string
  try { html = render(`[x]${payload}`) } catch { return undefined }
  const paragraph = parseFragment(html).childNodes.find(node => defaultTreeAdapter.isElementNode(node))
  if (paragraph === undefined || !defaultTreeAdapter.isElementNode(paragraph) || paragraph.tagName !== 'p') return undefined
  const [span, ...rest] = paragraph.childNodes
  if (rest.length > 0 || span === undefined || !defaultTreeAdapter.isElementNode(span) || span.tagName !== 'span') return undefined
  const [text, ...more] = span.childNodes
  if (more.length > 0 || text === undefined || !defaultTreeAdapter.isTextNode(text) || text.value !== 'x') return undefined
  return span.attrs
}

/** The HTML attributes the Carve renderer writes for an attribute list, or undefined where Carve reads none. */
export function carveAttributes(payload: string): Html.Element['attrs'] | undefined {
  if (ATTRIBUTE_CACHE.has(payload)) return ATTRIBUTE_CACHE.get(payload)
  if (ATTRIBUTE_CACHE.size >= CACHE_SIZE) ATTRIBUTE_CACHE.clear()
  const attrs = renderedSpanAttributes(payload)
  ATTRIBUTE_CACHE.set(payload, attrs)
  return attrs
}

/** Where a list scan reached its line end, and the last `}` it passed; a later `{` with none after it cannot close. */
interface OpenList { end: number, lastBrace: number }

const OPEN_LISTS = new WeakMap<object, OpenList>()

function listCannotClose(context: TokenizeContext, offset: number): boolean {
  const open = OPEN_LISTS.get(context.parser)
  return open !== undefined && offset < open.end && open.lastBrace < offset
}

/** A `{...}` list on one line, quotes respected; `done` receives the list's text once it closed. */
function attributeList(context: TokenizeContext, effects: Effects, done: (payload: string) => State, nok: State): State {
  let payload = ''
  let quote: Code | undefined
  let escaped = false
  let lastBrace = -1
  const inside: State = code => {
    if (lineEnding(code)) {
      OPEN_LISTS.set(context.parser, { end: context.now().offset, lastBrace })
      return nok(code)
    }
    if (code === RIGHT_BRACE) lastBrace = context.now().offset
    payload += String.fromCodePoint(code === -2 || code === -1 ? 32 : code as number)
    effects.consume(code)
    if (quote !== undefined) {
      if (!escaped && code === quote) quote = undefined
      escaped = !escaped && code === BACKSLASH
      return inside
    }
    if (code === 34 || code === 39) quote = code
    if (code === LEFT_BRACE) return nok
    return code === RIGHT_BRACE ? done(`{${payload}`) : inside
  }
  return code => {
    if (listCannotClose(context, context.now().offset)) return nok(code)
    effects.enter('carveAttributes')
    effects.consume(code)
    return inside
  }
}

/** Carve reads an empty list only behind a bracketed span (`[t]{}`); elsewhere it is text. */
function closeAttributes(effects: Effects, payload: string, next: State, nok: State, empty = false): State {
  if (carveAttributes(payload) === undefined || (!empty && payload.slice(1, -1).trim() === '')) return nok
  effects.exit('carveAttributes')
  return next
}

const ATTRIBUTE_PAYLOADS = new WeakMap<Token, string>()

function rememberPayload(context: TokenizeContext, payload: string): void {
  const token = context.events.at(-1)?.[1]
  if (token?.type === 'carveAttributes') ATTRIBUTE_PAYLOADS.set(token, payload)
}

function tokenizeInlineAttributes(this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
  if (!INLINE_CLOSERS.has(this.previous)) return nok
  return attributeList(this, effects, payload => closeAttributes(effects, payload, code => {
    rememberPayload(this, payload)
    return ok(code)
  }, nok), nok)
}

/** The next line holds text; `null` there is a container that starts on it, which flushes the flow first. */
function tokenizeNonBlankLine(this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
  const after: State = code => (code === null ? ok(code) : lineEnding(code) ? nok(code) : space(code) ? skip(code) : ok(code))
  const skip: State = code => {
    if (!space(code)) return after(code)
    effects.consume(code)
    return skip
  }
  return code => {
    effects.enter('lineEnding')
    effects.consume(code)
    effects.exit('lineEnding')
    return after
  }
}

const NON_BLANK_LINE: Construct = { tokenize: tokenizeNonBlankLine, partial: true }

/** `{...}` alone on a line, directly above the block it gives attributes. */
function tokenizeAttributeLine(this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
  if (this.interrupt) return nok
  const end: State = code => {
    if (space(code)) {
      effects.consume(code)
      return end
    }
    if (code === null || !lineEnding(code)) return nok(code)
    effects.exit('carveAttributeLine')
    return effects.check(NON_BLANK_LINE, ok, nok)(code)
  }
  return code => {
    effects.enter('carveAttributeLine')
    return attributeList(this, effects, payload => closeAttributes(effects, payload, code => {
      rememberPayload(this, payload)
      return end(code)
    }, nok), nok)(code)
  }
}

/** A line of three or more colons followed by a space, a tab or the line end (C2-B-108, C2-B-119). */
function tokenizeFenceLine(this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
  let size = 0
  const rest: State = code => {
    if (lineEnding(code)) {
      effects.exit('carveFenceLine')
      return ok(code)
    }
    effects.consume(code)
    return rest
  }
  const run: State = code => {
    if (code === COLON) {
      effects.consume(code)
      size++
      return run
    }
    return size >= 3 && (lineEnding(code) || space(code)) ? rest(code) : nok(code)
  }
  return code => {
    effects.enter('carveFenceLine')
    return run(code)
  }
}

/** The bracket levels a scan passed, after each counted bracket; kept when the scan ran off the end of its text. */
interface BracketScan { offsets: number[], levels: number[], lowest: number[] }

const UNCLOSED = new WeakMap<object, BracketScan>()

function lowestAfter(levels: readonly number[]): number[] {
  const lowest = new Array<number>(levels.length + 1).fill(Infinity)
  for (let at = levels.length - 1; at >= 0; at--) lowest[at] = Math.min(levels[at]!, lowest[at + 1]!)
  return lowest
}

function findOffset(offsets: readonly number[], offset: number): number {
  let low = 0
  let high = offsets.length - 1
  while (low <= high) {
    const middle = (low + high) >> 1
    if (offsets[middle] === offset) return middle
    if (offsets[middle]! < offset) low = middle + 1
    else high = middle - 1
  }
  return -1
}

/**
 * A bracket at `offset` that an unclosed scan passed closes only where the level drops below the one it opened. Asked
 * once per bracket, this keeps unbalanced input linear: no `[` scans to the end of a text twice.
 */
function cannotClose(context: TokenizeContext, offset: number): boolean {
  const scan = UNCLOSED.get(context.parser)
  if (scan === undefined) return false
  const at = findOffset(scan.offsets, offset)
  return at >= 0 && scan.lowest[at + 1]! > scan.levels[at]! - 1
}

const BACKTICK = 96

/** A backtick run of `size` with no run of that size after `from`, up to `end` of its text. */
interface CodeMiss { from: number, end: number }

const CODE_MISSES = new WeakMap<object, Map<number, CodeMiss>>()

/** Whether a backtick run opens a code span, as in Markdown: a later run of the same size closes it. */
function tokenizeCodeCloses(this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
  const start = this.now().offset
  const misses = CODE_MISSES.get(this.parser) ?? new Map<number, CodeMiss>()
  CODE_MISSES.set(this.parser, misses)
  let size = 0
  let run = 0
  const body: State = code => {
    if (code === BACKTICK) {
      run++
      effects.consume(code)
      return body
    }
    if (run === size) {
      effects.exit('data')
      return ok(code)
    }
    run = 0
    if (code === null) {
      misses.set(size, { from: start, end: this.now().offset })
      return nok(code)
    }
    effects.consume(code)
    return body
  }
  const opening: State = code => {
    if (code === BACKTICK) {
      effects.consume(code)
      size++
      return opening
    }
    const miss = misses.get(size)
    return miss !== undefined && start > miss.from && start < miss.end ? nok(code) : body(code)
  }
  return code => {
    effects.enter('data')
    return opening(code)
  }
}

const CODE_CLOSES: Construct = { tokenize: tokenizeCodeCloses, partial: true }

interface LabelTypes { label: 'carveSpan' | 'carveInlineNote', marker: 'carveSpanMarker' | 'carveInlineNoteMarker',
  text: 'carveSpanText' | 'carveInlineNoteText' }

/** A bracketed text with balanced brackets whose content is inline Markdown; only a note may be empty. */
function bracketText(context: TokenizeContext, effects: Effects, types: LabelTypes, ok: State, nok: State): State {
  const empty = types.label === 'carveInlineNote'
  let balance = 0
  let ticks = 0
  let run = 0
  const scan: BracketScan = { offsets: [], levels: [], lowest: [] }
  const count = (change: number): void => {
    balance += change
    scan.offsets.push(context.now().offset)
    scan.levels.push(balance)
  }
  let previous: Token | undefined
  const marker: State = code => {
    effects.enter(types.marker)
    effects.consume(code)
    effects.exit(types.marker)
    effects.exit(types.label)
    return ok
  }
  const close: State = code => {
    effects.exit(types.text)
    return marker(code)
  }
  const escape: State = code => {
    if (code !== LEFT_BRACKET && code !== RIGHT_BRACKET && code !== BACKSLASH && code !== BACKTICK) return data(code)
    effects.consume(code)
    return data
  }
  const unclosed: State = code => {
    scan.lowest = lowestAfter(scan.levels)
    UNCLOSED.set(context.parser, scan)
    return nok(code)
  }
  // Brackets inside a code span are code, as Carve reads them.
  const inCode: State = code => {
    if (code === BACKTICK) {
      run++
      effects.consume(code)
      return inCode
    }
    if (run === ticks) {
      ticks = 0
      run = 0
      return data(code)
    }
    run = 0
    if (code === null) return unclosed(code)
    effects.consume(code)
    if (lineEnding(code)) {
      effects.exit('chunkText')
      return lineStart
    }
    return inCode
  }
  const openCode: State = code => {
    if (code !== BACKTICK) return inCode(code)
    ticks++
    effects.consume(code)
    return openCode
  }
  const literalTicks: State = code => {
    if (code !== BACKTICK) return data(code)
    effects.consume(code)
    return literalTicks
  }
  const data: State = code => {
    if (code === null) return unclosed(code)
    if (code === BACKTICK) return effects.check(CODE_CLOSES, openCode, literalTicks)(code)
    if (code === RIGHT_BRACKET && balance === 0) {
      effects.exit('chunkText')
      return close(code)
    }
    if (code === LEFT_BRACKET && balance === MAX_DEPTH) return nok(code)
    if (code === LEFT_BRACKET || code === RIGHT_BRACKET) count(code === LEFT_BRACKET ? 1 : -1)
    effects.consume(code)
    if (lineEnding(code)) {
      effects.exit('chunkText')
      return lineStart
    }
    return code === BACKSLASH ? escape : data
  }
  const lineStart: State = code => {
    if (ticks === 0 && code === RIGHT_BRACKET && balance === 0) return close(code)
    const token = effects.enter('chunkText', { _contentTypeTextTrailing: true, contentType: 'text', previous })
    if (previous) previous.next = token
    previous = token
    return ticks > 0 ? inCode(code) : data(code)
  }
  const first: State = code => {
    if (code === RIGHT_BRACKET && empty) return marker(code)
    if (code === RIGHT_BRACKET || (code === CARET && !empty) || code === null) return nok(code)
    effects.enter(types.text)
    return lineStart(code)
  }
  return code => {
    if (cannotClose(context, context.now().offset)) return nok(code)
    effects.enter(types.label)
    effects.enter(types.marker)
    effects.consume(code)
    effects.exit(types.marker)
    return first
  }
}

const SPAN_TYPES: LabelTypes = { label: 'carveSpan', marker: 'carveSpanMarker', text: 'carveSpanText' }
const NOTE_TYPES: LabelTypes = { label: 'carveInlineNote', marker: 'carveInlineNoteMarker', text: 'carveInlineNoteText' }

/** One list glued to a span; behind a span Carve reads an empty list too. */
function tokenizeSpanList(this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
  return attributeList(this, effects, payload => closeAttributes(effects, payload, next => {
    rememberPayload(this, payload)
    return ok(next)
  }, nok, true), nok)
}

const SPAN_LIST: Construct = { tokenize: tokenizeSpanList, partial: true }

/** `[text]{...}`: a span with attributes, and every list glued behind the first. */
function tokenizeSpan(this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
  const more: State = code => (code === LEFT_BRACE ? effects.attempt(SPAN_LIST, more, ok)(code) : ok(code))
  const attributes: State = code => (code === LEFT_BRACE ? effects.attempt(SPAN_LIST, more, nok)(code) : nok(code))
  return bracketText(this, effects, SPAN_TYPES, attributes, nok)
}

/** `^[body]`: an inline footnote. */
function tokenizeInlineNote(this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
  const bracket: State = code => (code === LEFT_BRACKET ? bracketText(this, effects, NOTE_TYPES, ok, nok)(code) : nok(code))
  return code => {
    effects.enter('carveInlineNoteMarker')
    effects.consume(code)
    effects.exit('carveInlineNoteMarker')
    return bracket
  }
}

/** The syntax of the selected flags. */
export function passThroughSyntax(dialect: PassThroughDialect): Extension[] {
  const extensions: Extension[] = []
  if (dialect.fencedDivs) extensions.push({ flow: { [COLON]: { name: 'carveFenceLine', tokenize: tokenizeFenceLine } } })
  if (dialect.attributes) {
    extensions.push({
      flow: { [LEFT_BRACE]: { name: 'carveAttributeLine', tokenize: tokenizeAttributeLine } },
      text: { [LEFT_BRACE]: { name: 'carveInlineAttributes', tokenize: tokenizeInlineAttributes },
        [LEFT_BRACKET]: { name: 'carveSpan', tokenize: tokenizeSpan, add: 'before' } },
    })
  }
  if (dialect.inlineFootnotes) extensions.push({ text: { [CARET]: { name: 'carveInlineNote', tokenize: tokenizeInlineNote } } })
  return extensions
}

function attributeMarker(this: CompileContext, token: Token, element: 'span' | 'div'): void {
  const payload = ATTRIBUTE_PAYLOADS.get(token)
  if (payload !== undefined) this.tag(`<${element} ${ATTRIBUTES_ATTRIBUTE}="${escapeHtml(payload)}"></${element}>`)
}

/** Each construct as an empty carrier element; the DOM pass and the tree pass give it its meaning. */
export function passThroughHtml(): HtmlExtension {
  return {
    enter: {
      carveAttributeLine(this: CompileContext) { this.setData('carveAttributeLine', true) },
      carveSpanText(this: CompileContext) { this.tag('<span>') },
      carveInlineNote(this: CompileContext) { this.tag(`<span ${NOTE_ATTRIBUTE}="">`) },
    },
    exit: {
      carveAttributeLine(this: CompileContext) { this.setData('carveAttributeLine') },
      carveFenceLine(this: CompileContext, token: Token) {
        this.tag(`<div ${FENCE_ATTRIBUTE}="${escapeHtml(this.sliceSerialize(token))}"></div>`)
      },
      carveAttributes(this: CompileContext, token: Token) {
        attributeMarker.call(this, token, this.getData('carveAttributeLine') === true ? 'div' : 'span')
      },
      carveSpanText(this: CompileContext) { this.tag('</span>') },
      carveInlineNote(this: CompileContext) { this.tag('</span>') },
    },
  }
}

function attributeOf(node: Html.ChildNode, name: string): string | undefined {
  return defaultTreeAdapter.isElementNode(node) ? node.attrs.find(entry => entry.name === name)?.value : undefined
}

function textParagraph(value: string, parent: Html.ParentNode): Html.Element {
  const paragraph = defaultTreeAdapter.createElement('p', 'http://www.w3.org/1999/xhtml' as Html.Element['namespaceURI'], [])
  defaultTreeAdapter.insertText(paragraph, value)
  paragraph.parentNode = parent
  return paragraph
}

function findBodyMark(node: Html.ParentNode): Html.Element | undefined {
  for (const child of node.childNodes) {
    if (!defaultTreeAdapter.isElementNode(child)) continue
    const [text] = child.childNodes
    if (child.tagName === 'p' && child.childNodes.length === 1 && text !== undefined && defaultTreeAdapter.isTextNode(text)
      && text.value === BODY_MARK) return child
    const found = findBodyMark(child)
    if (found !== undefined) return found
  }
  return undefined
}

interface Fence { size: number, line: string, children: Html.ChildNode[] }

function runLength(line: string): number {
  return /^:*/u.exec(line)?.[0].length ?? 0
}

/** The element the Carve renderer writes for a div opener, with its body spliced in where the mark stood. */
function renderedDiv(fence: Fence, parent: Html.ParentNode): Html.Element | undefined {
  let html: string
  try { html = render(`${fence.line}\n${BODY_MARK}\n${':'.repeat(fence.size)}\n`, { roundtrip: true }) } catch { return undefined }
  const fragment = parseFragment(html)
  const elements = fragment.childNodes.filter(node => defaultTreeAdapter.isElementNode(node))
  const [element] = elements
  if (elements.length !== 1 || element === undefined || !defaultTreeAdapter.isElementNode(element)) return undefined
  const mark = findBodyMark(element)
  if (mark === undefined || mark.parentNode === null) return undefined
  const holder = mark.parentNode
  const at = holder.childNodes.indexOf(mark)
  for (const child of fence.children) child.parentNode = holder
  holder.childNodes.splice(at, 1, ...fence.children)
  element.parentNode = parent
  return element
}

function opens(line: string): boolean {
  try {
    const html = render(`${line}\n${BODY_MARK}\n${':'.repeat(runLength(line))}\n`, { roundtrip: true })
    return findBodyMark(parseFragment(html)) !== undefined
  } catch {
    return false
  }
}

/** C2-B-125: a bare run closes the innermost open div it is long enough for, and otherwise opens one. */
function closingFence(stack: readonly Fence[], line: string): number {
  if (line.slice(runLength(line)).trim() !== '') return -1
  const size = runLength(line)
  for (let at = stack.length - 1; at >= 0; at--) if (stack[at]!.size <= size) return at
  return -1
}

function groupFences(nodes: Html.ChildNode[], parent: Html.ParentNode): Html.ChildNode[] {
  const root: Html.ChildNode[] = []
  const stack: Fence[] = []
  const top = (): Html.ChildNode[] => stack.at(-1)?.children ?? root
  const close = (): void => {
    const fence = stack.pop()!
    const element = renderedDiv(fence, parent)
    append(top(), element === undefined ? [textParagraph(fence.line, parent), ...fence.children] : [element])
  }
  for (const node of nodes) {
    const line = attributeOf(node, FENCE_ATTRIBUTE)
    if (line === undefined) {
      top().push(node)
      continue
    }
    const closes = closingFence(stack, line)
    if (closes >= 0) {
      while (stack.length > closes) close()
    } else if (opens(line)) {
      stack.push({ size: runLength(line), line, children: [] })
    } else {
      top().push(textParagraph(line, parent))
    }
  }
  while (stack.length > 0) close()
  return root
}

function isFootnoteCall(element: Html.Element): boolean {
  return element.tagName === 'a' && element.attrs.some(entry => entry.name === 'data-footnote-ref')
}

const FROM_LISTS = new WeakMap<Html.Element, Set<string>>()

function mergeAttributes(element: Html.Element, attrs: Html.Element['attrs']): void {
  const listed = FROM_LISTS.get(element) ?? new Set<string>()
  FROM_LISTS.set(element, listed)
  const call = isFootnoteCall(element)
  // carve#7561: the attributes of a list never make an element note markup. micromark writes no other section than the notes.
  if (listed.size === 0) settleNoteMarkup(element, call || element.tagName === 'section')
  for (const { name, value } of attrs) {
    const entry = { name: call && name === 'id' ? ID_ATTRIBUTE : name, value }
    const existing = element.attrs.find(attribute => attribute.name === entry.name)
    if (existing === undefined) element.attrs.push({ ...entry })
    else if (entry.name === 'class') existing.value = `${existing.value} ${entry.value}`.trim()
    // A later list wins over an earlier one; the element's own destination, text or title wins over both, as in Carve.
    else if (listed.has(entry.name)) existing.value = entry.value
    listed.add(entry.name)
  }
}

const BLOCK_ELEMENTS = new Set(['address', 'aside', 'blockquote', 'details', 'div', 'dl', 'figure', 'h1', 'h2', 'h3', 'h4',
  'h5', 'h6', 'hr', 'li', 'ol', 'p', 'pre', 'section', 'table', 'template', 'ul'])

function isBlock(node: Html.ChildNode): boolean {
  return defaultTreeAdapter.isElementNode(node) && BLOCK_ELEMENTS.has(node.tagName)
}

/** A tight item writes its paragraph bare; the run of inline nodes up to the next block becomes that paragraph. */
function wrapInlineRun(nodes: Html.ChildNode[], from: number, parent: Html.ParentNode): Html.Element {
  let end = from
  while (end < nodes.length && !isBlock(nodes[end]!)) end++
  const paragraph = textParagraph('', parent)
  const run = nodes.splice(from, end - from, paragraph)
  for (const child of run) child.parentNode = paragraph
  paragraph.childNodes = attachAttributes(run, paragraph)
  return paragraph
}

/** GFM writes a footnote call as `<sup><a>`; Carve puts its attributes on the `<a>`. */
function footnoteCall(element: Html.Element): Html.Element {
  const [only, ...rest] = element.childNodes
  return element.tagName === 'sup' && rest.length === 0 && only !== undefined && defaultTreeAdapter.isElementNode(only)
    && isFootnoteCall(only) ? only : element
}

function blockTarget(nodes: Html.ChildNode[], at: number, parent: Html.ParentNode): Html.Element | undefined {
  for (let index = at + 1; index < nodes.length; index++) {
    const node = nodes[index]!
    if (attributeOf(node, ATTRIBUTES_ATTRIBUTE) !== undefined) continue
    if (defaultTreeAdapter.isTextNode(node) && node.value.trim() === '') continue
    return isBlock(node) ? node as Html.Element : wrapInlineRun(nodes, index, parent)
  }
  return undefined
}

function inlineTarget(nodes: readonly Html.ChildNode[], at: number): Html.Element | undefined {
  for (let index = at - 1; index >= 0; index--) {
    const node = nodes[index]!
    if (attributeOf(node, ATTRIBUTES_ATTRIBUTE) !== undefined) continue
    return defaultTreeAdapter.isElementNode(node) ? footnoteCall(node) : undefined
  }
  return undefined
}

function textNode(value: string, parent: Html.ParentNode): Html.TextNode {
  return { nodeName: '#text', value, parentNode: parent }
}

/** Moves each attribute carrier's attributes onto the element it attaches to, or leaves its list as text. */
function attachAttributes(nodes: Html.ChildNode[], parent: Html.ParentNode): Html.ChildNode[] {
  const out: Html.ChildNode[] = []
  for (let at = 0; at < nodes.length; at++) {
    const node = nodes[at]!
    const payload = attributeOf(node, ATTRIBUTES_ATTRIBUTE)
    if (payload === undefined) {
      out.push(node)
      continue
    }
    const block = defaultTreeAdapter.isElementNode(node) && node.tagName === 'div'
    const target = block ? blockTarget(nodes, at, parent) : inlineTarget(nodes, at)
    const attrs = carveAttributes(payload)
    if (target !== undefined && attrs !== undefined) mergeAttributes(target, attrs)
    else out.push(block ? textParagraph(payload, parent) : textNode(payload, parent))
  }
  return out
}

type ChildPass = (nodes: Html.ChildNode[], parent: Html.ParentNode) => Html.ChildNode[]

function rewriteChildren(parent: Html.ParentNode, pass: ChildPass): void {
  for (const child of parent.childNodes) {
    if (defaultTreeAdapter.isElementNode(child)) rewriteChildren(child, pass)
  }
  spliceAll(parent.childNodes, 0, parent.childNodes.length, pass(parent.childNodes, parent))
}

/** The DOM pass: pairs fence lines into divs, then attaches attribute lists, also inside those divs. */
export function applyPassThrough(nodes: Html.ChildNode[], dialect: PassThroughDialect): void {
  if (!dialect.fencedDivs && !dialect.attributes) return
  const parent = nodes[0]?.parentNode
  if (parent === undefined || parent === null) return
  if (dialect.fencedDivs) rewriteChildren(parent, groupFences)
  if (dialect.attributes) rewriteChildren(parent, attachAttributes)
  if (parent.childNodes !== nodes) spliceAll(nodes, 0, nodes.length, parent.childNodes)
}

type TreeNode = DocumentNode['children'][number]

interface CarrierAttrs { keyValues?: [string, string][], id?: string, classes?: string[] }

/** A note carrier is a span marked as one; attributes glued behind the note stay on the `inline_footnote`. */
function noteFromCarrier(node: { type: string, attrs?: CarrierAttrs, children?: unknown }): unknown {
  const attrs = node.attrs
  const at = attrs?.keyValues?.findIndex(([key]) => key === NOTE_ATTRIBUTE) ?? -1
  if (node.type !== 'span' || attrs?.keyValues === undefined || at < 0) return undefined
  attrs.keyValues.splice(at, 1)
  if (attrs.keyValues.length === 0) delete attrs.keyValues
  return { type: 'inline_footnote', children: node.children ?? [], ...(Object.keys(attrs).length > 0 ? { attrs } : {}) }
}

function restoreId(node: { attrs?: CarrierAttrs }): void {
  const attrs = node.attrs
  const at = attrs?.keyValues?.findIndex(([key]) => key === ID_ATTRIBUTE) ?? -1
  if (attrs?.keyValues === undefined || at < 0) return
  const [[, id]] = attrs.keyValues.splice(at, 1) as [[string, string]]
  if (attrs.keyValues.length === 0) delete attrs.keyValues
  node.attrs = { id, ...attrs }
}

function rewriteCarriers(nodes: unknown[]): void {
  nodes.forEach((node, at) => {
    if (typeof node !== 'object' || node === null) return
    const children = (node as { children?: unknown }).children
    if (Array.isArray(children)) rewriteCarriers(children)
    restoreId(node as { attrs?: CarrierAttrs })
    const note = noteFromCarrier(node as { type: string })
    if (note !== undefined) nodes[at] = note
  })
}

/** The tree pass: each inline-note carrier becomes an `inline_footnote`, and a carried id returns to its node. */
export function passThroughTree(children: TreeNode[]): void {
  rewriteCarriers(children)
}
