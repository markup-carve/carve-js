// Raw HTML through the hub: placeholders for authored raw spans and blocks, the semantic tags GFM pairs, and their
// restoration as raw nodes after the HTML import.
import { type CompileContext, type Event, type Handle, type HtmlExtension, type Token } from 'micromark-util-types'
import { isBlockParent, type Node } from '../../src/ast.ts'
import { RAW_LINE_END_SPACE, type RawEntry, type RawPlaceholders } from './raw-placeholders.ts'
import { escapeHtml, type HubFormat, type Sink } from './hub-sink.ts'

const GFM_COMMENT = /^[ \t]*<!--[ \t]*([\s\S]*?)[ \t]*-->[ \t]*(?:\r?\n|\r)?$/u
/** Text without ASCII punctuation, tabs and line breaks. */
const PLAIN = String.raw`[^\0\t\n\r\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7f]*`
const REFERENCE = '(?:<!---->&#10;<!---->|&#64;<!---->|&#[0-9]{1,7};)'
/**
 * The `<code>` of the Markdown export. It writes each ASCII punctuation character in it as a reference, so nothing in it can
 * be Markdown; a `<code>` around anything else stays raw HTML.
 */
const CODE_ELEMENT = new RegExp(String.raw`<code>(?!<\/)(${PLAIN}(?:${REFERENCE}${PLAIN})*)<\/code>`, 'gu')
const CODE_GUARD = '<!---->'
const DEFINITION_LINE = /^(?:[ \t]*>[ \t]?)*[ \t]*\*\[[^\]\r\n]+\]:/u
const TAG_NAME = /^<(\/?)((?:b|del|em|i|ins|mark|s|strike|strong|sub|sup|u))(?:\s[^<>]*)?\s*>$/iu

export function pairedSemanticTags(events: readonly Event[], input: string): Set<number> {
  const pairs = new Set<number>()
  const codeElements = codeElementTags(input)
  const open: OpenTag[] = []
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
    // An escaped `<code>` is text, and so is one in a code span or a link destination.
    for (const at of codeElements.get(token.start.offset) ?? []) pairs.add(at)
    const start = closedBy(open, token, input.slice(token.start.offset, token.end.offset))
    if (start !== undefined) addPair(pairs, definition, start, token.start.offset)
  }
  return pairs
}

interface OpenTag { name: string, at: number }

/** The start of the last tag in `open` where `token` closes it. */
function closedBy(open: OpenTag[], token: Token, html: string): number | undefined {
  const tag = TAG_NAME.exec(html)
  if (tag === null) return undefined
  const name = tag[2]!.toLowerCase()
  if (tag[1] === '') { open.push({ name, at: token.start.offset }); return undefined }
  if (open.at(-1)?.name === name) return open.pop()?.at
  open.length = 0
  return undefined
}

/** The offsets of the tags of each code element and of the empty comments between them, by the offset of the element. */
function codeElementTags(input: string): Map<number, number[]> {
  const elements = new Map<number, number[]>()
  for (const { 0: { length }, 1: content = '', index } of input.matchAll(CODE_ELEMENT)) {
    const tags = [index, index + length - '</code>'.length]
    const from = index + '<code>'.length
    for (let at = content.indexOf(CODE_GUARD); at >= 0; at = content.indexOf(CODE_GUARD, at + 1)) tags.push(from + at)
    elements.set(index, tags)
  }
  return elements
}

function addPair(pairs: Set<number>, definition: DefinitionTags, from: number, to: number): void {
  pairs.add(from)
  pairs.add(to)
  definition.tags.push(from, to)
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
export function rawHtmlCarrier(sink: Sink, format: 'markdown' | 'gfm'): HtmlExtension {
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
        this.tag(format === 'gfm' && sink.semanticTags?.has(token.start.offset) === true ? semanticTag(value)
          : `<span data-carve-raw="html">${escapeHtml(trimmedRawSpan(sink, value, token.start.line))}</span>`)
      },
    },
  }
}

/** The space keeps the element apart from the code spans that `gfmTableCodeBackslashes` counts. */
function semanticTag(tag: string): string {
  if (tag === CODE_GUARD) return ''
  return tag === '<code>' ? '<code >' : tag
}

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
export function codeLineEndings(): HtmlExtension {
  const clear: Handle = function () { this.setData('slurpAllLineEndings') }
  return { enter: { codeFencedFence: clear, codeFlowValue: clear } }
}

/** A paragraph strips each line's initial whitespace (CommonMark 4.8); micromark keeps it inside a wrapped code span. */
export function codeTextContinuations(data: Handle | undefined): HtmlExtension {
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
export function rawBlockPlaceholder(sink: Sink, format: string, value: string): string {
  return sink.raw.add(format, value.replace(/\r\n?/gu, '\n'))
}

/** The raw content a placeholder node stands for: a block ends in a line ending, inline content drops it. */
function keptRaw(record: Record<string, unknown>, raw: RawPlaceholders): RawEntry | undefined {
  const block = record['type'] === 'raw_block'
  // A block in inline position, such as one after text in a tight list item, reaches the tree as inline raw content.
  if ((!block && record['type'] !== 'raw_inline') || typeof record['value'] !== 'string') return undefined
  const kept = raw.fromComment(record['value'], block)
  if (kept === undefined) return undefined
  if (block) return kept.value.endsWith('\n') ? kept : { format: kept.format, value: `${kept.value}\n` }
  return { format: kept.format, value: kept.value.replace(/(?:\r?\n|\r)+$/u, '') }
}

function nativeGfmComment(record: Record<string, unknown>, raw: RawEntry | undefined):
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

function blockPlaceholder(node: unknown, raw: RawPlaceholders): RawEntry | undefined {
  if (node === null || typeof node !== 'object' || Reflect.get(node, 'type') !== 'raw_inline') return undefined
  const value: unknown = Reflect.get(node, 'value')
  return typeof value === 'string' ? raw.fromComment(value, false) : undefined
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
function splitBlockPlaceholders(children: unknown[], raw: RawPlaceholders, format: HubFormat): unknown[] {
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

function restoredChildren(record: Record<string, unknown>, raw: RawPlaceholders, format: HubFormat): unknown {
  const own = record['children'] as unknown[]
  const hasBlocks = record['type'] === 'document' || isBlockParent(record as unknown as Node)
  const children = restoreRaw(hasBlocks ? splitBlockPlaceholders(own, raw, format) : own, raw, format)
  const first = children[0] as Record<string, unknown> | undefined
  if (format === 'gfm' && record['type'] === 'paragraph' && children.length === 1 && first?.['type'] === 'comment') {
    return { ...first, form: 'line' }
  }
  return { ...record, children }
}

export function restoreRaw<T>(value: T, raw: RawPlaceholders, format: HubFormat): T {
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
