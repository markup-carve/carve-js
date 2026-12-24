// Whitespace in source-backed leaf content used by the writer's repair fallback.
import { pushAll } from './arrays.ts'
import { COMMENT_OPEN, QUOTE_CODE, QUOTE_PREFIX } from './write-tables.ts'
import { childNodes, inlineTitleOf, type Inline, type LineNode, type Node, type ParagraphNode } from './ast.ts'
import type { LayoutTrace } from './ast-inline.ts'
import { AuthoredWraps } from './write-recovered-rows.ts'
import { emitLines, trimEnd, type Writer } from './write-state.ts'

/** C2-B-024: the trailing lazy comments are written separately from the stanza line. A line of comments alone has no content. */
export function stanzaInlines(line: LineNode): readonly Inline[] {
  let end = line.children.length
  while (end > 0 && isLineComment(line.children[end - 1])) end--
  return end === line.children.length ? line.children : line.children.slice(0, end)
}

function isLineComment(node: Node | undefined): boolean {
  return node?.type === 'comment' && node.form === 'line'
}

/** A byte slice inside the document may start with U+FEFF as content. Only byte zero can start a BOM. */
function authoredSlice(source: Uint8Array, start: number, end: number): string {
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
  for (const { pos } of multilineComments(nodes)) {
    if (pos !== undefined) for (let line = pos.startLine + 1; line <= pos.endLine; line++) lines.add(line)
  }
  return lines
}

function multilineComments(nodes: readonly Node[]): Node[] {
  const found: Node[] = []
  const pending = [...nodes]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'comment' && node.form === 'braced' && node.value.includes('\n')) found.push(node)
    pushAll(pending, childNodes(node))
  }
  return found
}

/** C2-W-022, C2-W-024, C2-W-059: trim line ends and remove only container indentation after a comment's break. */
function normalizeAuthoredContent(text: string, children: readonly Node[], leaf: Node,
  context: SourcePrefix): string | null {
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
function quoteMarkers(source: Uint8Array, from: number, to: number): RegExp | null {
  // Only a continuation needs a prefix. Scanning the row before every single-line table cell is quadratic.
  if (!source.subarray(from, to).includes(0x0a)) return null
  let depth = 0
  for (let at = source.lastIndexOf(0x0a, from - 1) + 1; at < from; at++) if (source[at] === QUOTE_CODE) depth++
  return depth === 0 ? null : new RegExp(`^(?:[ \\t]*>[ \\t]?){1,${depth}}`, 'u')
}

/** Source bytes from the first inline to the end of the last, if the content is contiguous. */
function authoredRange(leaf: Node, nodes: readonly Node[]): [number, number] | null | typeof MISSING_POSITION {
  if (nodes.length === 0) return null
  const first = nodes[0]?.pos
  const last = nodes.at(-1)?.pos
  if (first === undefined || last === undefined) return MISSING_POSITION
  // C2-L-013: a wide cell can even have separate fragments on a single continuation row.
  if (leaf.type === 'cell_paragraph' && (first.startLine !== last.endLine || nodes.some(node => !node.pos))) return MISSING_POSITION
  return last.endOffset < first.startOffset ? null : [first.startOffset, last.endOffset]
}

/** A backslash before a closing quote or bracket needs a separator. At a line end it stands alone. */
function terminalBreak(leaf: Node, spelled: string): string {
  const closed = leaf.type === 'leaf_extension' || inlineTitleOf(leaf) !== undefined
  return spelled.replace(/[ \t]+$/u, '') + (closed ? ' ' : '')
}

/**
 * `text` with `prefix` taken off each line after the first that holds it. A line that does not, as one whose prefix
 * no break node showed, drops the leading quote markers `quotes` matches; a lazy line has none.
 */
function withoutPrefixes(text: string, prefix: string, quotes: RegExp | null): string {
  if (!text.includes('\n') || (prefix === '' && quotes === null)) return text
  return text.split('\n').map((line, at) => {
    if (at === 0) return line
    if (prefix !== '' && line.startsWith(prefix)) return line.slice(prefix.length)
    return quotes === null ? line : line.replace(quotes, '')
  }).join('\n')
}

/** Preserve the original byte offsets while borrowing positions, even on CRLF input (C2-L-012). */
export function authoredGroupSource(w: Pick<Writer, 'authored' | 'facts'>, group: readonly Node[]) {
  if (w.authored === null) return null
  let start = w.authored.length
  let end = 0
  // A caption on an earlier host can extend beyond the final intervening comment.
  for (const node of group) {
    const range = node.pos ?? w.facts?.get(node)
    if (range?.startOffset === undefined || range.endOffset === undefined) continue
    start = Math.min(start, range.startOffset)
    end = Math.max(end, range.endOffset)
  }
  if (start < 0 || end > w.authored.length || end <= start) return null
  return { start, source: new TextDecoder('utf-8', { ignoreBOM: true }).decode(w.authored.subarray(start, end)) }
}

/** C2-B-184: read each fragment independently. The intervening pipes and neighboring cells are not content. */
export function cellFragments(source: string, trace: LayoutTrace): Map<Node, string> {
  const fragments = new Map<Node, string>()
  for (const [node, block] of trace.blocks) {
    const spans = block.spans
    if (node.type !== 'table_cell' || !spans || spans.length <= 2 || !node.children[0]) continue
    const pieces: string[] = []
    for (let at = 0; at < spans.length; at += 2) {
      const start = spans[at]
      const end = spans[at + 1]
      if (start === undefined || end === undefined) break
      const part = source.slice(start, end)
      if (part || at === 0) pieces.push(part)
    }
    fragments.set(node.children[0], pieces.join('\n'))
  }
  return fragments
}

/** Source recovery borrows inline syntax. A supplied layout still owns the cell's wrap points. */
export function authoredSlot(w: Writer, bytes: Uint8Array | null, leaf: Node, host: Node, fragments?: string) {
  const content = fragments ?? authoredContent(bytes, host)
  if (typeof content !== 'string' || leaf.type !== 'cell_paragraph' || !bytes) return content
  return new AuthoredWraps(bytes).apply(w, leaf, host, content)
}

export const MISSING_POSITION = Symbol('missing inline position')

/**
 * C2-W-088: the content of a leaf block as authored, from the sidecar's source: its inline nodes' byte range, each line
 * break without the container prefix that follows it and the spaces before it. Null where it cannot be cut out.
 */
export function authoredContent(source: Uint8Array | null, leaf: Node): string | null | typeof MISSING_POSITION {
  const children = leaf.type === 'line' ? stanzaInlines(leaf) : inlineTitleOf(leaf) ?? childNodes(leaf)
  if (source === null) return null
  const range = authoredRange(leaf, children)
  if (range === null || range === MISSING_POSITION) return range
  const [from, to] = range
  // C2-B-010: a CR directly before an LF of the source is part of the line ending.
  const decode = (start: number, end: number): string => authoredSlice(source, start, end)
  const breaks = lineBreaks(children)
  // A line break inside a node that holds no break node, as the alternative text of an image, loses the prefix the
  // break before it shows, or the first one, where its line holds it.
  let prefix = firstPrefix(breaks, decode)
  const quotes = quoteMarkers(source, from, to)
  let text = ''
  let at = from
  for (const node of breaks) {
    if (node.pos === undefined) return MISSING_POSITION
    if (node.pos.startOffset < at) return null
    const spelled = decode(node.pos.startOffset, node.pos.endOffset)
    const end = spelled.indexOf('\n')
    if (end < 0) {
      // A terminal hard break must not escape a closing delimiter (C2-W-079).
      if (node.pos.endOffset !== to) return null
      text += `${withoutPrefixes(decode(at, node.pos.startOffset), prefix, quotes)}${terminalBreak(leaf, spelled)}`
      at = to
      continue
    }
    const before = withoutPrefixes(decode(at, node.pos.startOffset), prefix, quotes)
    // A bare newline can be a hard break too. A backslash in a preceding comment is part of the comment.
    const marker = spelled.slice(0, end).replace(/[ \t\r]+$/u, '')
    text += `${marker === '' ? trimEnd(before) : before}${marker}\n`
    prefix = spelled.slice(end + 1)
    at = node.pos.endOffset
  }
  text += withoutPrefixes(decode(at, to), prefix, quotes)
  return normalizeAuthoredContent(text, children, leaf, { source, from, to, prefix, quotes })
}

/** The container prefix the first line break of `breaks` spells behind its line end, or '' where it shows none. */
function firstPrefix(breaks: readonly Node[], decode: (start: number, end: number) => string): string {
  const first = breaks[0]?.pos
  if (first === undefined) return ''
  const spelled = decode(first.startOffset, first.endOffset)
  const end = spelled.indexOf('\n')
  return end < 0 ? '' : spelled.slice(end + 1)
}

/** The soft and hard breaks below `nodes`, in document order. */
function lineBreaks(nodes: readonly Node[]): Node[] {
  const breaks: Node[] = []
  const pending: Node[] = [...nodes].reverse()
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === 'soft_break' || node.type === 'hard_break') breaks.push(node)
    const below = childNodes(node)
    for (let at = below.length - 1; at >= 0; at--) pending.push(below[at]!)
  }
  return breaks
}

/** C2-W-088: a lazy continuation can become a new block at the writer's content column. Restore the
 * original prefixes of one more paragraph at a time, up to the first state that reads back. Every
 * sibling keeps its current spelling, and the prefixes stay for the later writes of the group. */
export function restoreLazyPrefixes(w: Writer, reads: () => boolean): boolean {
  const kept = new Map<Node, Map<number, string>>()
  const lines = w.lines.slice()
  const written = w.lines
  w.lines = lines
  const lazy = [...w.authoredLeaves].flatMap(([leaf, content]) => {
    if (leaf.type !== 'paragraph') return []
    const prefixes = lazyLines(w, leaf, content)
    return prefixes ? [{ leaf, content: content.split('\n'), prefixes }] : []
  })
  for (const [index, { leaf, content, prefixes }] of lazy.entries()) {
    const start = w.authoredStarts.get(leaf) ?? 0
    for (const [at, prefix] of prefixes) lines[start + at] = prefix + (content[at] ?? '')
    kept.set(leaf, prefixes)
    // C2-W-133: the last trial takes all remaining paragraphs.
    if (index + 1 < lazy.length && index + 1 >= MAX_LAZY_TRIALS) continue
    w.lazyPrefixes = kept
    if (reads()) return true
  }
  w.lines = written
  w.lazyPrefixes = undefined
  return false
}

const MAX_LAZY_TRIALS = 8

/** CC-3453: the lines of a paragraph whose indentation is content of a braced comment, or null without the positions. */
function commentLines(leaf: ParagraphNode): Set<number> | null {
  if (multilineComments(leaf.children).some(({ pos }) => pos === undefined)) return null
  const lines = bracedCommentContinuationLines(leaf.children)
  if (lines.size === 0) return lines
  const first = leaf.children[0]?.pos?.startLine ?? leaf.pos?.startLine
  return first === undefined ? null : new Set([...lines].map((line) => line - first))
}

/** The original prefixes of the lazy lines in an authored paragraph, by line. */
function lazyLines(w: Writer, leaf: ParagraphNode, content: string): Map<number, string> | null {
  if (!content.includes('\n')) return null
  const start = w.authoredStarts.get(leaf)
  const original = start === undefined ? undefined : leafSource(w, leaf)?.split(/\r?\n/u)
  if (start === undefined || !original) return null
  const comment = commentLines(leaf)
  if (comment === null) return null
  const lines = content.split('\n')
  const prefixes = new Map<number, string>()
  for (const [at, line] of lines.entries()) {
    const raw = trimEnd(original[at] ?? '')
    if (at === 0 || comment.has(at) || !lessIndented(raw, w.lines[start + at], line)) continue
    prefixes.set(at, raw.slice(0, raw.length - line.length))
  }
  return prefixes.size > 0 ? prefixes : null
}

function leafSource(w: Writer, leaf: Node): string | undefined {
  const range = w.authoredRanges.get(leaf)
  if (range === undefined || w.authored === null) return authoredGroupSource(w, [leaf])?.source
  return authoredSlice(w.authored, range[0], range[1])
}

/** Emit an authored leaf, with the prefixes recovery kept on its lazy lines. */
export function emitAuthored(w: Writer, leaf: Node, prefix: string, indent: string, content: string): void {
  const first = w.lines.length
  w.authoredStarts.set(leaf, first)
  emitLines(w, prefix, indent, content)
  const prefixes = w.lazyPrefixes?.get(leaf)
  if (prefixes === undefined) return
  const lines = content.split('\n')
  for (const [at, lazy] of prefixes) if (lines[at] !== undefined) w.lines[first + at] = lazy + lines[at]
}

function lessIndented(raw: string, written: string | undefined, content: string): boolean {
  if (!content || !written || raw.length >= written.length) return false
  if (!raw.endsWith(content) || !written.endsWith(content)) return false
  return raw.trimStart() === written.trimStart() || quoteDepth(raw, content) < quoteDepth(written, content)
}

/** The quote marks before `content` on `line`. A lazy line can leave some out (C2-B-024). NaN where more than marks stands there. */
function quoteDepth(line: string, content: string): number {
  const prefix = line.slice(0, line.length - content.length)
  return /^[ \t>]*$/u.test(prefix) ? prefix.split('>').length : NaN
}

/** C2-W-088: the leaf blocks whose authored source can stand in for their spelling. */
export function isAuthoredBlock(leaf: Node): boolean {
  return leaf.type === 'paragraph' || leaf.type === 'heading' || leaf.type === 'definition_term' || leaf.type === 'cell_paragraph'
}
