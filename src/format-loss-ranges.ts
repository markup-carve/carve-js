import type { DocumentNode, Node } from './ast.ts'
import type { ByteRange } from './byte-range.ts'
import { type Diagnostic, walkPlaces } from './diagnostics.ts'
import { definitionDestinationEnd, isLinkDefinition, skipSpaceRun } from './lines.ts'
import { definitionLabel } from './opener.ts'
import { ByteCursor, utf8Length } from './positions.ts'
import { nodeAt } from './write.ts'

/** C2-B-083: read the token before the parser removes destination escapes. */
function destination(raw: string, base: number): ByteRange | undefined {
  for (const line of raw.split('\n')) {
    const start = line.indexOf('[')
    if (start >= 0 && isLinkDefinition(line, start, line.length)) {
      const from = skipSpaceRun(line, definitionLabel(line, start)[1] + 2, line.length)
      const to = definitionDestinationEnd(line, from, line.length)
      return { startOffset: base + utf8Length(line.slice(0, from)), endOffset: base + utf8Length(line.slice(0, to)) }
    }
    base += utf8Length(line) + 1
  }
  return undefined
}

/** The first content line ends before a physical CRLF. Keep intervening container prefixes in the range. */
function content(raw: string, value: string, base: number): ByteRange | undefined {
  if (value === '') return undefined
  const lines = value.split('\n')
  const last = lines.at(-1)!
  const at = raw.lastIndexOf(last)
  if (at < 0) return undefined
  let start = at
  if (lines.length > 1) {
    let edge = at
    for (let i = 1; i < lines.length; i++) {
      if (edge === 0) return undefined
      edge = raw.lastIndexOf('\n', edge - 1)
      if (edge < 0) return undefined
    }
    if (raw[edge - 1] === '\r') edge--
    if (!raw.endsWith(lines[0]!, edge)) return undefined
    start = edge - lines[0]!.length
  }
  return { startOffset: base + utf8Length(raw.slice(0, start)), endOffset: base + utf8Length(raw.slice(0, at + last.length)) }
}

function fieldRange(node: Node, field: string, cursor: ByteCursor): ByteRange | undefined {
  if (node.pos === undefined) return undefined
  const { startOffset, endOffset } = node.pos
  const raw = cursor.src.slice(cursor.stringOffset(startOffset), cursor.stringOffset(endOffset))
  if (node.type === 'link_reference_definition' && field === 'href') return destination(raw, startOffset)
  if (node.type === 'abbreviation_def' && field === 'expansion') return content(raw, node.expansion, startOffset)
  if (field !== 'value') return undefined
  if (node.type === 'comment' || node.type === 'code') return content(raw, node.value, startOffset)
  if (node.type !== 'code_block' && node.type !== 'raw_block') return undefined
  // The parser adds one LF even when the last content line has no terminator.
  return content(raw, node.value.replace(/\n$/, ''), startOffset)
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
