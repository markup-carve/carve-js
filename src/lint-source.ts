import type { Node } from './ast.ts'
import { isAscii, unitBytes } from './positions.ts'

export interface Line {
  text: string
  start: number
  end: number
  number: number
  path: string
  opaque: boolean
  paragraph: boolean
  paragraphLeaf: boolean
  /** Where the text of the line's leaf block starts, behind every container prefix. */
  content?: number
}

interface LineSource {
  lines: Line[]
  chars: Uint32Array
}

interface MaskSource {
  source: string
  chars: Uint32Array
  leafMask: Uint8Array
}

/** C2-W-103: one source pass builds line and byte positions. */
export function sourceLines(source: string): { bytes: Uint32Array, chars: Uint32Array, offsetLines: Uint32Array, lines: Line[] } {
  const bytes = new Uint32Array(source.length + 1)
  const offsetLines = new Uint32Array(source.length + 1)
  const lines: Line[] = []
  let start = source.startsWith('\uFEFF') ? 1 : 0
  const ascii = isAscii(source)
  for (let at = 0; at < source.length; at++) {
    bytes[at + 1] = ascii ? at + 1 : bytes[at]! + unitBytes(source, at)
    offsetLines[at] = lines.length + 1
    if (source.charCodeAt(at) !== 10) continue
    let end = at
    if (end > start && source.charCodeAt(end - 1) === 13) end--
    lines.push({ text: source.slice(start, end), start, end, number: lines.length + 1, path: '', opaque: false,
      paragraph: false, paragraphLeaf: false })
    start = at + 1
  }
  lines.push({ text: source.slice(start), start, end: source.length, number: lines.length + 1, path: '', opaque: false,
    paragraph: false, paragraphLeaf: false })
  offsetLines[source.length] = lines.length
  if (ascii) return { bytes, chars: bytes, offsetLines, lines }
  const chars = new Uint32Array(bytes[source.length]! + 1)
  for (let at = 0; at < source.length; at++) {
    for (let byte = bytes[at]!; byte < bytes[at + 1]!; byte++) chars[byte] = at
  }
  chars[chars.length - 1] = source.length
  return { bytes, chars, offsetLines, lines }
}

export const CONTENT_TYPES: ReadonlySet<Node['type']> = new Set([
  'paragraph', 'caption', 'line', 'heading', 'definition_term', 'thematic_break', 'table_row',
])
export function markContent(node: Node, context: LineSource): void {
  const pos = node.pos
  if (pos === undefined) return
  const offset = CONTENT_TYPES.has(node.type) ? pos.startOffset
    : node.type === 'soft_break' || node.type === 'hard_break' ? pos.endOffset : undefined
  if (offset === undefined) return
  const line = context.lines[(node.type === 'soft_break' || node.type === 'hard_break' ? pos.endLine : pos.startLine) - 1]
  const at = context.chars[offset] ?? line?.start
  // A caption's paragraph starts behind the caption's own marker, which stays part of the line's text.
  if (line !== undefined && at !== undefined && (line.content === undefined || at < line.content)) line.content = at
}

export const OPAQUE_LEAF_TYPES: ReadonlySet<Node['type']> = new Set(['autolink', 'code', 'raw_inline', 'literal_inline', 'math', 'comment',
  'code_block', 'raw_block', 'frontmatter', 'include', 'link_reference_definition', 'abbreviation_def'])

export function maskLeaf(node: Node, layout: { startOffset: number, endOffset: number } | undefined,
  context: MaskSource, quotes: number): void {
  if (!OPAQUE_LEAF_TYPES.has(node.type)) return
  const startOffset = node.pos?.startOffset ?? layout?.startOffset
  const endOffset = node.pos?.endOffset ?? layout?.endOffset
  if (startOffset === undefined || endOffset === undefined) return
  const start = context.chars[startOffset] ?? 0
  const end = context.chars[endOffset] ?? context.source.length
  context.leafMask.fill(1, start, end)
  if (node.pos !== undefined && node.pos.startLine === node.pos.endLine) return
  if (!BLOCK_OPAQUE.has(node.type)) unmaskQuotePrefixes(quotes, start, end, context)
}

// C2-B-027: the quote marks that prefix a later line of an inline span in a quote are no characters of the span.
function unmaskQuotePrefixes(quotes: number, start: number, end: number, context: MaskSource): void {
  if (quotes === 0) return
  const span = context.source.slice(start, end)
  for (let line = span.indexOf('\n'); line >= 0 && line + 1 < span.length; line = span.indexOf('\n', line + 1)) {
    context.leafMask.fill(0, start + line + 1, start + quotePrefixEnd(span, line + 1, quotes))
  }
}

/** The end of up to `quotes` quote marks, each with its leading and one following space or tab, from `at`. */
function quotePrefixEnd(source: string, at: number, quotes: number): number {
  const blank = (char: string | undefined): boolean => char === ' ' || char === '\t'
  for (let mark = 0; mark < quotes; mark++) {
    while (blank(source[at])) at++
    if (source[at] !== '>') break
    at++
    if (blank(source[at])) at++
  }
  return at
}

const BLOCK_OPAQUE: ReadonlySet<Node['type']> = new Set([
  'code_block', 'raw_block', 'frontmatter', 'link_reference_definition', 'abbreviation_def',
])

function needsMasking(line: Line, mask: Uint8Array): boolean {
  return !line.opaque && (line.text.includes('\\') || mask.subarray(line.start, line.end).includes(1))
}

export function maskLine(line: Line, mask: Uint8Array): Line {
  if (!needsMasking(line, mask)) return line
  const chars = line.text.split('')
  let changed = false
  // The backslashes right before `at`, counted as the loop goes: counting back from each one made a run quadratic.
  let slashes = 0
  for (let at = 0; at < chars.length; at++) {
    const code = line.text.charCodeAt(at)
    const punct = (code >= 33 && code <= 47) || (code >= 58 && code <= 64) || (code >= 91 && code <= 96)
      || (code >= 123 && code <= 126)
    const before = punct ? slashes : 0
    slashes = code === 92 ? slashes + 1 : 0
    if (mask[line.start + at] !== 1 && before % 2 === 0) continue
    chars[at] = '\0'
    changed = true
  }
  return changed ? { ...line, text: chars.join('') } : line
}

const isSpace = (code: number): boolean => code === 32 || code === 9

/** Behind leading spaces and tabs and every quote mark followed by a space or the line end (C2-B-031), at most `marks` of them. */
export function quotedStart(line: Line, marks = Infinity): number {
  const text = line.text
  let at = 0
  let left = marks
  while (isSpace(text.charCodeAt(at))) at++
  while (left-- > 0 && text.charCodeAt(at) === 62 && (text.charCodeAt(at + 1) === 32 || at + 1 === text.length)) {
    at = Math.min(at + 2, text.length)
    while (isSpace(text.charCodeAt(at))) at++
  }
  return line.start + at
}

export function trimEndAt(text: string, from: number): number {
  let end = text.length
  while (end > from && isSpace(text.charCodeAt(end - 1))) end--
  return end
}

/** A block can start on an attribute line before its first text run. */
export function bodyStartOf(line: Line, marks = Infinity): number {
  return line.content !== undefined && line.content >= line.start && line.content <= line.end
    ? line.content : quotedStart(line, marks)
}
