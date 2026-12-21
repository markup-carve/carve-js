import { writtenInlines, type Node } from '../src/ast.ts'
import { type LintContext } from './types.ts'
import { type ModelInline } from './data-model.ts'
import { emptyBlockEnd, emptyMemo, readAttributeBlock } from '../src/attributes.ts'

interface Span { start: number, end: number }

class MaskIndex {
  readonly spans: Span[]
  private readonly maxEnds: number[] = []
  private previous = -1
  private next = 0

  constructor(spans: Span[]) {
    this.spans = spans
    for (const span of spans) this.maxEnds.push(Math.max(span.end, this.maxEnds.at(-1) ?? 0))
  }

  first(start: number): number {
    let low = 0
    if (start >= this.previous) {
      low = this.next
      while (low < this.spans.length && (this.maxEnds[low] ?? Infinity) <= start) low++
    } else {
      let high = this.spans.length
      while (low < high) {
        const middle = (low + high) >> 1
        if ((this.maxEnds[middle] ?? Infinity) <= start) low = middle + 1
        else high = middle
      }
    }
    this.previous = start
    this.next = low
    return low
  }
}

const maskedSpans = new WeakMap<readonly ModelInline[], MaskIndex>()
const OPAQUE_INLINE: ReadonlySet<ModelInline['type']> = new Set(['autolink', 'code', 'comment', 'critic_comment', 'footnote_ref', 'image',
  'literal_inline', 'math', 'raw_inline', 'snippet_use', 'symbol'])

/** The closing parenthesis of a parsed link destination, including nested parentheses. */
function destinationEnd(text: string, open: number): number {
  let depth = 1
  let quote = ''
  for (let at = open + 1; at < text.length; at++) {
    const char = text.charAt(at)
    if (char === '\\') { at++; continue }
    if (quote !== '') { if (char === quote) quote = ''; continue }
    if (char === '"' || char === "'") { quote = char; continue }
    if (char === '(') depth++
    if (char === ')' && --depth === 0) return at + 1
  }
  return text.length
}

/** Start of the parsed attribute suffix, or -1 when the source has none. */
function attributeSuffixStart(text: string, from: number, allowEmpty: boolean): number {
  const first = text.indexOf('{', from)
  if (first < 0) return -1
  // The parser already formed the attached block. One opener in this tail
  // identifies its boundary without reading the attribute grammar again.
  if (text.endsWith('}') && text.indexOf('{', first + 1) < 0) return first
  const memo = emptyMemo()
  for (let at = first; at >= 0; at = text.indexOf('{', at + 1)) {
    if (attributeRunEnd(text, at, allowEmpty, memo) === text.length) return at
  }
  return -1
}

function attributeBlockEnd(text: string, at: number, allowEmpty: boolean, memo: ReturnType<typeof emptyMemo>): number {
  const end = readAttributeBlock(text, at, text.length, memo, null)
  return end < 0 && allowEmpty ? emptyBlockEnd(text, at, text.length) : end
}

function attributeRunEnd(text: string, at: number, allowEmpty: boolean, memo: ReturnType<typeof emptyMemo>): number {
  let end = attributeBlockEnd(text, at, allowEmpty, memo)
  if (end < 0) return end
  while (text[end] === '{') {
    const next = attributeBlockEnd(text, end, allowEmpty, memo)
    if (next < 0) break
    end = next
  }
  return end
}

/** Keep every closing delimiter visible to an enclosing candidate, including in a glued run. */
function* attributeMasks(record: ModelInline): Generator<Span, void, void> {
  if (!record.has_attrs) return
  const text = record.text
  const tail = record.tail_start
  const from = record.type === 'link' && tail !== undefined
    ? destinationEnd(text, tail - record.start - 1) : 0
  const allowEmpty = record.type === 'span' || record.type === 'inline_extension'
  let start = attributeSuffixStart(text, from, allowEmpty)
  const memo = emptyMemo()
  while (start >= 0 && start < text.length) {
    const end = attributeBlockEnd(text, start, allowEmpty, memo)
    if (end <= start) return
    yield { start: record.start + start, end: record.start + end - 1 }
    start = end
  }
}

function linkTailMask(record: ModelInline): Span | undefined {
  if (record.type !== 'link') return undefined
  const tailStart = record.tail_start
  if (tailStart === undefined) return undefined
  const open = tailStart - record.start - 1
  return { start: tailStart, end: record.start + destinationEnd(record.text, open) }
}

/** Spans the parser consumed as a link or image destination or a snippet use. */
function maskSpans(records: readonly ModelInline[]): MaskIndex {
  const cached = maskedSpans.get(records)
  if (cached !== undefined) return cached
  const spans: Span[] = []
  for (const record of records) {
    if (OPAQUE_INLINE.has(record.type)) { spans.push({ start: record.start, end: record.end }); continue }
    // Parsed attribute values cannot pair with text after the host (C2-W-107).
    if (record.has_attrs) for (const span of attributeMasks(record)) spans.push(span)
    const tail = linkTailMask(record)
    if (tail !== undefined) spans.push(tail)
  }
  spans.sort((a, b) => a.start - b.start)
  const index = new MaskIndex(spans)
  maskedSpans.set(records, index)
  return index
}

/** The line text with parsed opaque content masked without shifting offsets. */
function maskedLineText(text: string, start: number, records: readonly ModelInline[]): string {
  const end = start + text.length
  const chunks: string[] = []
  let cursor = 0
  const mask = maskSpans(records)
  for (let index = mask.first(start); index < mask.spans.length; index++) {
    const span = mask.spans[index]
    if (span === undefined) break
    if (span.start >= end) break
    if (span.end <= start) continue
    const from = Math.max(start, span.start) - start
    const to = Math.min(end, span.end) - start
    if (to <= cursor) continue
    if (from > cursor) chunks.push(text.slice(cursor, from))
    chunks.push('\0'.repeat(to - Math.max(from, cursor)))
    cursor = to
  }
  if (cursor === 0) return text
  chunks.push(text.slice(cursor))
  return chunks.join('')
}

interface ScanText { readonly text: string, readonly masked: string }
const scanTexts = new WeakMap<readonly ModelInline[], Map<number, ScanText>>()

/** The masked line, once per line and walk: a rule reads it for every match, and masking a long line costs its length. */
export function attributeScanText(text: string, start: number, records: readonly ModelInline[]): string {
  if (!text.includes('{')) return text
  let byStart = scanTexts.get(records)
  if (byStart === undefined) scanTexts.set(records, byStart = new Map<number, ScanText>())
  const known = byStart.get(start)
  if (known?.text === text) return known.masked
  const masked = maskedLineText(text, start, records)
  byStart.set(start, { text, masked })
  return masked
}

const TEXT_LEAVES = new Set(['paragraph', 'caption', 'definition_term', 'heading', 'line', 'table_cell'])

function scanBracketLine(line: { text: string, start: number }, opens: number[]): number[] {
  const ends: number[] = []
  for (let at = 0; at < line.text.length; at++) {
    const char = line.text[at]
    if (char === '\\') { at++; continue }
    if (char === '[') opens.push(line.start + at)
    if (char === ']' && opens.length > 0) {
      opens.pop()
      if (line.text[at + 1] === '{') ends.push(line.start + at + 1)
    }
  }
  return ends
}

/** Whether a line of this leaf type is scanned for bracket pairs. */
export function scansBrackets(leafType: string | undefined): boolean {
  return TEXT_LEAVES.has(leafType ?? '')
}

/** Bracket pair ends of the text leaf lines `[from, to]`, carrying open brackets across its soft lines. */
export function bracketPairEndsForLeaf(lines: readonly { text: string, start: number }[], from: number, to: number,
  records: readonly ModelInline[]): number[][] {
  const all: number[][] = []
  const opens: number[] = []
  for (let index = from; index <= to; index++) {
    const line = lines[index]
    if (line === undefined) break
    // Masking only turns characters into NUL, so a line without brackets yields none either way.
    if (!line.text.includes('[') && !line.text.includes(']')) {
      all.push([])
      continue
    }
    all.push(scanBracketLine({ text: maskedLineText(line.text, line.start, records), start: line.start }, opens))
  }
  return all
}

/** C2-W-107: search visible text, never an attribute, destination or braced delimiter. */
function hasVisibleSlash(text: string): boolean {
  for (let at = text.indexOf('/'); at >= 0; at = text.indexOf('/', at + 1)) {
    let from = at
    while (text[from - 1] === '\\') from--
    if ((at - from) % 2 !== 0 || text[at + 1] === '}') continue
    if (text[at - 1] !== '{') return true
    let brace = at - 1
    while (text[brace - 1] === '\\') brace--
    if ((at - 1 - brace) % 2 !== 0) return true
  }
  return false
}

function visibleTextSlash(node: Node, context: LintContext): boolean {
  if (node.type !== 'text' || node.pos === undefined) return false
  return hasVisibleSlash(context.source.slice(context.chars[node.pos.startOffset], context.chars[node.pos.endOffset]))
}

export function globSlash(node: Node, context: LintContext): boolean {
  const pending = [...writtenInlines(node)]
  for (let child = pending.pop(); child !== undefined; child = pending.pop()) {
    if (OPAQUE_INLINE.has(child.type)) continue
    if (visibleTextSlash(child, context)) return true
    if (child.type === 'emphasis' && child.pos !== undefined) {
      const start = context.chars[child.pos.startOffset]
      if (start !== undefined && context.source[start] === '/') return true
    }
    for (const nested of writtenInlines(child)) pending.push(nested)
  }
  return false
}
