// Whitespace in source-backed leaf content used by the writer's repair fallback.
import { COMMENT_OPEN, QUOTE_CODE, QUOTE_PREFIX } from './write-tables.ts'
import { childNodes, inlineTitleOf, type Node } from './ast.ts'
import { trimEnd } from './write-state.ts'

/** A byte slice inside the document may start with U+FEFF as content. Only byte zero can start a BOM. */
export function authoredSlice(source: Uint8Array, start: number, end: number): string {
  return new TextDecoder('utf-8', { ignoreBOM: start !== 0 }).decode(source.subarray(start, end)).replaceAll('\r\n', '\n')
}

interface SourcePrefix {
  source: Uint8Array
  from: number
  to: number
  prefix: string
  quotes: RegExp | null
}

/** The nonquote host indentation before the first inline node of a leaf. */
function contentIndent({ source, from, prefix, quotes }: SourcePrefix): number {
  if (prefix !== '') return 0
  const start = source.lastIndexOf(0x0a, from - 1) + 1
  const leading = authoredSlice(source, start, from)
  // A list marker can stand before the quote; only the bytes after its last marker indent the content.
  const quotePrefix = quotes === null ? '' : QUOTE_PREFIX.exec(leading)?.[0] ?? ''
  return leading.length - quotePrefix.length
}

/** Source lines inside a braced comment whose canonical closer needs its leading space. */
function bracedCommentContinuationLines(nodes: readonly Node[]): Set<number> {
  const lines = new Set<number>()
  const pending = [...nodes]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'comment' && node.form === 'braced' && node.value.includes('\n') && node.pos !== undefined) {
      for (let line = node.pos.startLine + 1; line <= node.pos.endLine; line++) lines.add(line)
    }
    pending.push(...childNodes(node))
  }
  return lines
}

/** A closing delimiter after the last inline keeps its carriage return inside the line. */
function atLineEnd({ source, to }: SourcePrefix): boolean {
  let at = to
  while (source[at] === 0x20 || source[at] === 0x09) at++
  return at === source.length || source[at] === 0x0a || (source[at] === 0x0d && source[at + 1] === 0x0a)
}

/** C2-W-022, C2-W-024, C2-W-059: trim line ends and remove only container indentation after a comment's break. */
export function normalizeAuthoredContent(text: string, children: readonly Node[], leaf: Node,
  context: SourcePrefix): string | null {
  if (/\r[ \t]*\n/u.test(text) || (/\r[ \t]*$/u.test(text) && atLineEnd(context))) return null
  const last = children.at(-1)
  const content = last?.type === 'comment' && last.form === 'line' ? trimEnd(text) : text
  const trimmed = content.replace(/(\\*)[ \t]+\n/gu, (_, slashes: string) =>
    slashes.length % 2 === 0 ? `${slashes}\n` : `${slashes} \n`)
  // The common source-backed fallback has no multiline comment and keeps its former trim path.
  if (!trimmed.includes(COMMENT_OPEN) || !trimmed.includes('\n')) return trimmed.replace(/\n[ \t]+/gu, '\n')
  const continuation = bracedCommentContinuationLines(children)
  if (continuation.size === 0) return trimmed.replace(/\n[ \t]+/gu, '\n')
  const firstLine = children[0]?.pos?.startLine ?? leaf.pos?.startLine ?? 1
  const indent = new RegExp(`^[ \t]{0,${contentIndent(context)}}`, 'u')
  return trimmed.split('\n').map((line, index) => {
    if (index === 0) return line
    if (!continuation.has(firstLine + index)) return line.replace(/^[ \t]+/u, '')
    return line.replace(indent, '')
  }).join('\n')
}

/** The leading quote markers of a line, as many as stand before byte `from` on its line; null where none do. */
export function quoteMarkers(source: Uint8Array, from: number, to: number): RegExp | null {
  // Only a continuation needs a prefix. Scanning the row before every single-line table cell is quadratic.
  if (!source.subarray(from, to).includes(0x0a)) return null
  let depth = 0
  for (let at = source.lastIndexOf(0x0a, from - 1) + 1; at < from; at++) if (source[at] === QUOTE_CODE) depth++
  return depth === 0 ? null : new RegExp(`^(?:[ \\t]*>[ \\t]?){1,${depth}}`, 'u')
}

/** Source bytes from the first inline to the end of the last, if the content is contiguous. */
export function authoredRange(leaf: Node, nodes: readonly Node[]): [number, number] | null {
  const first = nodes[0]?.pos
  const last = nodes.at(-1)?.pos
  if (first === undefined || last === undefined || last.endOffset < first.startOffset) return null
  // C2-L-013: only a range across rows can include neighboring cells, even when the cell has no position.
  if (leaf.type === 'cell_paragraph' && first.startLine !== last.endLine) return null
  return [first.startOffset, last.endOffset]
}

/** A backslash before a closing quote or bracket needs a separator. At a line end it stands alone. */
export function terminalBreak(leaf: Node, spelled: string): string {
  const closed = leaf.type === 'leaf_extension' || inlineTitleOf(leaf) !== undefined
  return spelled.replace(/[ \t]+$/u, '') + (closed ? ' ' : '')
}

/**
 * `text` with `prefix` taken off each line after the first that holds it. A line that does not, as one whose prefix
 * no break node showed, drops the leading quote markers `quotes` matches; a lazy line has none.
 */
export function withoutPrefixes(text: string, prefix: string, quotes: RegExp | null): string {
  if (!text.includes('\n') || (prefix === '' && quotes === null)) return text
  return text.split('\n').map((line, at) => {
    if (at === 0) return line
    if (prefix !== '' && line.startsWith(prefix)) return line.slice(prefix.length)
    return quotes === null ? line : line.replace(quotes, '')
  }).join('\n')
}
