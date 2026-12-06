import { type ModelInline } from './data-model.ts'

interface Span { start: number, end: number }
interface MaskIndex { spans: Span[], maxEnds: number[] }

const maskedSpans = new WeakMap<readonly ModelInline[], MaskIndex>()

/** The closing parenthesis of a parsed link destination, including nested parentheses. */
function destinationEnd(text: string, open: number): number {
  let depth = 1
  let quote = ''
  for (let at = open + 1; at < text.length; at++) {
    const char = text[at]!
    if (char === '\\') { at++; continue }
    if (quote !== '') { if (char === quote) quote = ''; continue }
    if (char === '"' || char === "'") { quote = char; continue }
    if (char === '(') depth++
    if (char === ')' && --depth === 0) return at + 1
  }
  return text.length
}

/** Spans the parser consumed as a link or image destination or a snippet use. */
function maskSpans(records: readonly ModelInline[]): MaskIndex {
  const cached = maskedSpans.get(records)
  if (cached !== undefined) return cached
  const spans: Span[] = []
  for (const record of records) {
    if (record.type === 'snippet_use') { spans.push({ start: record.start, end: record.end }); continue }
    if (record.type !== 'link' && record.type !== 'image') continue
    const text = record.text
    const open = text.lastIndexOf('](')
    if (open < 0) continue
    spans.push({ start: record.start + open + 2, end: record.start + destinationEnd(text, open + 1) })
  }
  spans.sort((a, b) => a.start - b.start)
  const maxEnds: number[] = []
  for (const span of spans) maxEnds.push(Math.max(span.end, maxEnds.at(-1) ?? 0))
  const index = { spans, maxEnds }
  maskedSpans.set(records, index)
  return index
}

/** The line text with parsed destination and snippet characters masked without shifting offsets. */
export function attributeScanText(text: string, start: number, records: readonly ModelInline[]): string {
  if (!text.includes('{')) return text
  const end = start + text.length
  const chunks: string[] = []
  let cursor = 0
  const { spans, maxEnds } = maskSpans(records)
  let low = 0
  let high = spans.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (maxEnds[middle]! <= start) low = middle + 1
    else high = middle
  }
  for (let index = low; index < spans.length; index++) {
    const span = spans[index]!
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

/** Bracket pair ends in each text leaf, carrying open brackets across its soft lines. */
export function bracketPairEndsForLines(lines: readonly { text: string, start: number }[], leafIds: readonly string[],
  leafTypes: readonly string[]): number[][] {
  const all: number[][] = []
  const opens: number[] = []
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!
    if (leafIds[index] !== leafIds[index - 1]) opens.length = 0
    all.push(TEXT_LEAVES.has(leafTypes[index] ?? '') ? scanBracketLine(line, opens) : [])
  }
  return all
}
