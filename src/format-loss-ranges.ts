import type { DocumentNode, Node } from './ast.ts'
import type { ByteRange } from './byte-range.ts'
import { type Diagnostic, walkPlaces } from './diagnostics.ts'
import { definitionDestinationEnd, isLinkDefinition, skipSpaceRun, trimEnd } from './lines.ts'
import { definitionLabel } from './opener.ts'
import { ByteCursor, utf8Length } from './positions.ts'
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
  const match = /^[ \t]*\*\[[a-zA-Z0-9]+\]: /m.exec(raw)
  if (match === null) return undefined
  const start = match.index + match[0].length
  const end = trimEnd(raw, start, raw.length)
  return { startOffset: base + utf8Length(raw.slice(0, start)), endOffset: base + utf8Length(raw.slice(0, end)) }
}

/** Find the content lines before searching for text that could also appear in a closer or attribute. */
function content(raw: string, value: string, base: number, fenced: boolean): ByteRange | undefined {
  if (value === '') return undefined
  const lines = value.split('\n')
  const text = raw.replaceAll('\0', '\uFFFD')
  let from = 0
  if (fenced) {
    const opener = /^[ >\t]*(?:`{3,}|%{3,})[^\n]*\n/m.exec(text)
    if (opener === null) return undefined
    from = opener.index + opener[0].length
  }
  const first = lines[0] ?? value
  const last = lines.at(-1) ?? value
  const firstEnd = lineEnd(text, from)
  const start = firstEnd - first.length
  if (start < from || !text.endsWith(first, firstEnd)) return undefined
  for (let i = 1; i < lines.length; i++) {
    from = text.indexOf('\n', from) + 1
    if (from === 0) return undefined
  }
  const end = lineEnd(text, from)
  const at = fenced || lines.length === 1 ? end - last.length : text.indexOf(last, from)
  if (at < from || at + last.length > end || !text.startsWith(last, at)) return undefined
  return { startOffset: base + utf8Length(raw.slice(0, start)), endOffset: base + utf8Length(raw.slice(0, at + last.length)) }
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
  if (field !== 'value') return undefined
  if (node.type === 'comment' || node.type === 'code') {
    return content(raw, node.value, startOffset, node.type === 'comment' && node.form === 'block')
  }
  if (node.type !== 'code_block' && node.type !== 'raw_block') return undefined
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
