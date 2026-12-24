import type { DocumentNode, Node } from './ast.ts'
import type { ByteRange } from './byte-range.ts'
import { type Diagnostic, walkPlaces } from './diagnostics.ts'
import {
  bulletMarkerEnd, definitionDestinationEnd, isLinkDefinition, orderedDelimiter, orderedMarkerEnd, skipSpaceRun, taskBoxEnd,
  trimEnd,
} from './lines.ts'
import { definitionLabel } from './opener.ts'
import { ByteCursor, utf8Length } from './positions.ts'
import { withoutUnpairedSurrogates } from './unicode.ts'
import { nodeAt } from './write.ts'

/** C2-B-083: read the token before the parser removes destination escapes. */
function destination(raw: string, base: number): ByteRange | undefined {
  let offset = 0
  for (const physical of raw.split('\n')) {
    offset += physical.length + 1
    const line = offset <= raw.length && physical.endsWith('\r') ? physical.slice(0, -1) : physical
    const start = line.search(/[^ \t]/)
    if (start >= 0 && isLinkDefinition(line, start, line.length)) {
      const from = skipSpaceRun(line, definitionLabel(line, start)[1] + 2, line.length)
      const to = definitionDestinationEnd(line, from, line.length)
      return { startOffset: base + utf8Length(line.slice(0, from)), endOffset: base + utf8Length(line.slice(0, to)) }
    }
    base += utf8Length(physical) + 1
  }
  return undefined
}

/** C2-B-084 joins continuation lines with spaces. The expansion begins one space after the colon. */
function expansion(raw: string, base: number): ByteRange | undefined {
  const match = /(?:^|\n)[ \t]*\*\[[a-zA-Z0-9]+\]: /.exec(raw)
  if (match === null) return undefined
  const start = match.index + match[0].length
  const end = trimEnd(raw, start, raw.length)
  return { startOffset: base + utf8Length(raw.slice(0, start)), endOffset: base + utf8Length(raw.slice(0, end)) }
}

/** C2-B-046: the brackets of the task box behind the marker that starts `raw`. */
function taskBox(raw: string, base: number): ByteRange | undefined {
  const end = lineEnd(raw, 0)
  const delimiter = orderedDelimiter(raw, 0, end)
  const start = delimiter < 0 ? bulletMarkerEnd(raw, 0, end) : orderedMarkerEnd(raw, 0, delimiter, end)
  if (start < 0 || taskBoxEnd(raw, start, end) < 0) return undefined
  const startOffset = base + utf8Length(raw.slice(0, start))
  return { startOffset, endOffset: startOffset + '[x]'.length }
}

function bodyStart(text: string): number {
  const match = /(?:^|\n)[ >\t]*(`{3,}|%{3,}|---)[ \t]*/.exec(text)
  if (match === null) return -1
  const after = match.index + match[0].length
  if (match[1]?.startsWith('%') && after < lineEnd(text, after)) return after
  const lf = text.indexOf('\n', after)
  return lf < 0 ? -1 : lf + 1
}

function inlineEnd(text: string, from: number, last: string): number {
  const ticks = /^[!$]*(`+)/.exec(text)?.[1]
  if (ticks === undefined) {
    const close = text.indexOf('%}', from)
    return text[close - 1] === ' ' ? close - 1 : close
  }
  for (const run of text.slice(from).matchAll(/`+/g)) {
    if (run[0] !== ticks) continue
    const close = from + run.index
    return last.endsWith('`') && text[close - 1] === ' ' ? close - 1 : close
  }
  return -1
}

/** Find the content lines before searching for text that could also appear in a closer or attribute. */
function content(raw: string, value: string, base: number, fenced: boolean): ByteRange | undefined {
  if (value === '') return undefined
  const text = withoutUnpairedSurrogates(raw.replaceAll('\0', '\uFFFD'))
  const bounds = contentBounds(text, value, fenced)
  if (bounds === undefined) return undefined
  const startOffset = base + utf8Length(raw.slice(0, bounds.start))
  return { startOffset, endOffset: startOffset + utf8Length(raw.slice(bounds.start, bounds.end)) }
}

function contentBounds(text: string, value: string, fenced: boolean): { start: number, end: number } | undefined {
  const lines = value.split('\n')
  let from = fenced ? bodyStart(text) : 0
  if (from < 0) return undefined
  const first = lines[0] ?? value
  const last = lines.at(-1) ?? value
  const edge = lineEnd(text, from)
  const firstEnd = fenced ? edge : trimEnd(text, from, edge)
  const start = firstEnd - first.length
  if (start < from || !text.endsWith(first, firstEnd)) return undefined
  for (let i = 1; i < lines.length; i++) {
    from = text.indexOf('\n', from) + 1
    if (from === 0) return undefined
  }
  const end = lineEnd(text, from)
  const to = fenced || lines.length === 1 ? end : inlineEnd(text, from, last)
  if (to < from || to > end || !text.endsWith(last, to)) return undefined
  return { start, end: to }
}

function lineEnd(text: string, from: number): number {
  const lf = text.indexOf('\n', from)
  if (lf < 0) return text.length
  return text[lf - 1] === '\r' ? lf - 1 : lf
}

function fieldRange(node: Node, field: string, cursor: ByteCursor): ByteRange | undefined {
  if (node.pos === undefined) return undefined
  const { startOffset, endOffset } = node.pos
  const raw = cursor.src.slice(cursor.stringOffset(startOffset), cursor.stringOffset(endOffset))
  if (node.type === 'link_reference_definition' && field === 'href') return destination(raw, startOffset)
  if (node.type === 'abbreviation_def' && field === 'expansion') return expansion(raw, startOffset)
  if (node.type === 'list_item' && field === 'task') return taskBox(raw, startOffset)
  if (field !== 'value') return undefined
  return valueRange(node, raw, startOffset)
}

function valueRange(node: Node, raw: string, startOffset: number): ByteRange | undefined {
  if (node.type === 'comment') {
    const body = node.form === 'line' ? raw.slice(0, trimEnd(raw, 0, raw.length)) : raw
    return content(body, node.value, startOffset, node.form === 'block')
  }
  if (node.type === 'code' || node.type === 'math' || node.type === 'literal_inline' || node.type === 'raw_inline') {
    return content(raw, node.value, startOffset, false)
  }
  if (node.type !== 'frontmatter' && node.type !== 'code_block' && node.type !== 'raw_block') return undefined
  // The parser adds one LF even when the last content line has no terminator.
  return content(raw, node.value.replace(/\n$/, ''), startOffset, true)
}

function definitions(tree: DocumentNode, cursor: ByteCursor): Map<string, ByteRange> {
  const ranges = new Map<string, ByteRange>()
  walkPlaces(tree, ({ node }) => {
    if (node.type !== 'link_reference_definition' || ranges.has(node.key)) return
    const range = fieldRange(node, 'href', cursor)
    if (range !== undefined) ranges.set(node.key, range)
  })
  return ranges
}

/** C2-W-138: a resolved destination is authored at the winning definition, even for an earlier use. */
export function locateFormatFields(tree: DocumentNode, source: string, diagnostics: Diagnostic[]): void {
  let refs: Map<string, ByteRange> | undefined
  const cursor = new ByteCursor(source)
  for (const entry of diagnostics) {
    if (entry.code !== 'field-unspellable' || !entry.path) continue
    const slash = entry.path.lastIndexOf('/')
    const node = nodeAt(tree, entry.path.slice(0, slash))
    if (node === null) continue
    const field = entry.path.slice(slash + 1)
    if ((node.type === 'link' || node.type === 'image') && node.key !== undefined && (field === 'href' || field === 'src')) {
      refs ??= definitions(tree, new ByteCursor(source))
      const range = refs.get(node.key)
      if (range !== undefined) entry.range = range
    } else {
      const range = fieldRange(node, field, cursor)
      if (range !== undefined) entry.range = range
    }
  }
}
